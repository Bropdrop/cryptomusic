"""Single-business evaluation workspace. Drafts share no public lookup until release."""

from contextlib import contextmanager
from pathlib import Path
import hashlib
import io
import json
import re
import secrets
import sqlite3
from urllib.parse import urlsplit
import zipfile

from flask import Blueprint, current_app, request, send_file, send_from_directory
from PIL import Image, ImageOps, UnidentifiedImageError
import qrcode
from werkzeug.exceptions import RequestEntityTooLarge
from werkzeug.utils import secure_filename

from .ledger import Ledger, valid_id, valid_key
from .manage import MODE, ORIGIN, connect, iso, parse, utc

studio = Blueprint("studio", __name__)
MIB = 1024 * 1024
MAX_AUDIO = 12 * MIB
MAX_PICTURE = 3 * MIB
MEDIA = {
    "ad.mp3": ("mp3", "audio/mpeg"),
    "ad.wav": ("wav", "audio/wav"),
    "art.png": ("art", "image/png"),
    "logo.png": ("logo", "image/png"),
    "original": ("original", "application/octet-stream"),
}
COLUMNS = """id,revision,created_at,updated_at,offer,original_name,report,phone_token,
             logo IS NOT NULL AS has_logo,art IS NOT NULL AS has_art,
             rights_at,released_at,release_origin,release_key"""


class Problem(Exception):
    def __init__(self, message, status=400):
        self.message, self.status = message, status


@studio.errorhandler(Problem)
def problem(error):
    return {"outcome": "error", "message": error.message}, error.status


@studio.errorhandler(RequestEntityTooLarge)
def large(_):
    return problem(Problem("Keep audio under 12 MiB and each image under 3 MiB.", 413))


@studio.errorhandler(sqlite3.OperationalError)
def unavailable(_):
    return problem(Problem("Storage is unavailable. Check the saved draft before retrying.", 503))


def check(value, message="Check the submitted fields.", status=400):
    if not value:
        raise Problem(message, status)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def pack(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, allow_nan=False)


def now():
    if MODE == "test" and request.headers.get("X-Now"):
        try:
            return parse(request.headers["X-Now"])
        except ValueError:
            raise Problem("Invalid test date.") from None
    return utc()


@studio.before_request
def evaluation_only():
    check(MODE in ("demo", "test"), "Studio is available only in the evaluation workspace.", 404)
    if request.method in ("POST", "DELETE"):
        site = request.headers.get("Sec-Fetch-Site")
        preview = MODE == "demo" and not ORIGIN and site == "same-origin"
        valid = (ORIGIN,) if ORIGIN else ("https://" + request.host, "http://" + request.host)
        check(
            site != "cross-site" and (not request.origin or preview or request.origin in valid),
            "Open Studio on this service.",
            403,
        )
        if request.endpoint in ("studio.generate_ad", "studio.distribution"):
            request.max_content_length = 19 * MIB
            request.max_form_parts = 12


@studio.after_request
def private(response):
    response.headers["Cache-Control"] = "private, no-store"
    return response


@contextmanager
def database(write=False, manager=True):
    db = connect()
    try:
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        if manager:
            role = current_app.config["CM_OPERATOR"](Ledger(db, now(), "operator"))
            check(role, "Sign in as a campaign manager.", 401)
            check(role == "manager", "Campaign manager access required.", 403)
        yield db
        db.commit()
    finally:
        db.close()


def body():
    data = request.get_json(silent=True)
    check(isinstance(data, dict))
    return data


def text_field(data, field, size, optional=False):
    value = data.get(field, "")
    check(
        isinstance(value, str)
        and (optional or value.strip())
        and len(value) <= size
        and all(ch in "\r\n\t" or ch.isprintable() for ch in value),
        f"Check {field.replace('_', ' ')}. Use up to {size} characters.",
    )
    return " ".join(value.split())


def number(data, field, high, low=1):
    n = data.get(field)
    check(
        type(n) is int and low <= n <= high,
        f"Enter {field.replace('_',' ')} between {low:,} and {high:,}.",
    )
    return n


def offer_fields(data):
    fields = {
        k: text_field(data, k, n, k == "restrictions")
        for k, n in (("name", 60), ("offer", 90), ("eligible", 160), ("restrictions", 320))
    }
    locations = data.get("locations")
    check(
        isinstance(locations, list) and 1 <= len(locations) <= 12, "Add between one and twelve locations."
    )
    names = [text_field({"location": loc}, "location", 60) for loc in locations]
    check(len({loc.casefold() for loc in names}) == len(names), "Enter each location only once.")
    fields["locations"] = names
    for attr, cap in (
        ("quantity", 1000000),
        ("budget_cents", 100000000),
        ("face_cents", 1000000),
        ("lifetime_minutes", 43200),
    ):
        fields[attr] = number(data, attr, cap)
    check(fields["budget_cents"] >= fields["face_cents"], "The budget must fund at least one coupon.")
    try:
        fields.update({k: iso(parse(data[k])) for k in ("starts_at", "ends_at")})
    except (ValueError, KeyError, TypeError, OverflowError):
        raise Problem("Enter a start and end with a time zone.") from None
    check(
        fields["ends_at"] > max(fields["starts_at"], iso(now())), "End after the start and in the future."
    )

    def sentence(value):
        return value + "." if value and value[-1] not in ".?!" else value

    fields["terms"] = " ".join(
        filter(
            None,
            (
                "Eligible purchase • " + sentence(fields["eligible"]),
                sentence(fields["restrictions"]),
                "One redemption per browser session.",
            ),
        )
    )
    return fields


def get_row(db, cid):
    row = db.execute(f"SELECT {COLUMNS} FROM studio WHERE id=?", (cid,)).fetchone()
    check(row, "Campaign not found.", 404)
    return row


def check_revision(row, data, editable=True):
    check(
        str(row["revision"]) == str(data.get("revision")),
        "Another change was saved. Reload to review the latest version.",
        409,
    )
    check(not editable or not row["released_at"], "Released terms and files are locked.", 409)


def trial_rows(db, row):
    records = db.execute(
        """SELECT kind,at,details,passed FROM studio_trials
                            WHERE id=? AND revision=? ORDER BY rowid DESC""",
        (row["id"], row["revision"]),
    )
    return [
        dict(kind=t["kind"], at=t["at"], passed=bool(t["passed"]), **json.loads(t["details"]))
        for t in records
    ]


def describe(db, row, detail=True):
    data = {
        **json.loads(row["offer"]),
        **{
            k: row[k]
            for k in (
                "id",
                "revision",
                "created_at",
                "updated_at",
                "released_at",
                "original_name",
                "rights_at",
                "release_origin",
            )
        },
    }
    data.update(
        has_logo=bool(row["has_logo"]),
        has_art=bool(row["has_art"]),
        report=json.loads(row["report"]) if row["report"] else None,
        status="draft",
    )
    if row["released_at"]:
        b = Ledger(db, now(), "operator", row["id"])
        b.expire()
        data.update(b.campaign())
    if detail:
        data.update(phone_token=row["phone_token"], trials=trial_rows(db, row))
    return data


def present(db, cid):
    return dict(outcome="success", campaign=describe(db, get_row(db, cid)))


@studio.get("/studio")
def workspace():
    return current_app.send_static_file("studio.html")


@studio.get("/studio/sample/<file>")
def sample(file):
    check(file in ("luna.wav", "popcorn.png", "luna.png"), "Unknown sample.", 404)
    return send_from_directory(Path(__file__).parent / "studio-film" / "sample", file, as_attachment=True)


@studio.get("/studio/phone/<token>")
def phone_page(token):
    return current_app.send_static_file("studio-phone.html")


@studio.route("/api/studio", methods=["GET", "POST"])
def index():
    with database(write=True) as db:
        if request.method == "GET":
            rows = db.execute(f"SELECT {COLUMNS} FROM studio ORDER BY updated_at DESC").fetchall()
            return dict(outcome="success", campaigns=[describe(db, row, False) for row in rows])
        data = body()
        key = data.get("key")
        check(valid_key(key))
        fingerprint = sha(json.dumps(data, sort_keys=True).encode())
        old = db.execute("SELECT id,create_digest FROM studio WHERE create_key=?", (key,)).fetchone()
        if old:
            check(old["create_digest"] == fingerprint, "This save belongs to another draft.", 409)
            return present(db, old["id"])
        fields = offer_fields(data)
        check(
            db.execute("SELECT count(*) FROM studio").fetchone()[0] < 50,
            "This evaluation workspace has reached its 50-campaign limit.",
            409,
        )
        while True:
            cid = secrets.token_hex(6).upper()
            if not db.execute(
                "SELECT 1 FROM campaign WHERE id=? UNION SELECT 1 FROM studio WHERE id=?", (cid, cid)
            ).fetchone():
                break
        at = iso(now())
        db.execute(
            """INSERT INTO studio(id,created_at,updated_at,offer,create_key,create_digest)
                      VALUES(?,?,?,?,?,?)""",
            (cid, at, at, pack(fields), key, fingerprint),
        )
        return present(db, cid)


@studio.route("/api/studio/<cid>", methods=["GET", "POST", "DELETE"])
def draft(cid):
    with database(write=True) as db:
        row = get_row(db, cid)
        if request.method == "POST":
            data = body()
            check_revision(row, data)
            fields = offer_fields(data)
            # Keep audio intact. Rotate the trial link so the previous terms cannot be attested.
            if pack(fields) != row["offer"]:
                db.execute(
                    """UPDATE studio SET offer=?, updated_at=?,revision=revision+1,phone_token=?
                              WHERE id=?""",
                    (pack(fields), iso(now()), secrets.token_urlsafe(24) if row["report"] else None, cid),
                )
        elif request.method == "DELETE":
            check_revision(row, body())
            db.execute("DELETE FROM studio WHERE id=?", (cid,))
            return dict(outcome="success")
        return present(db, cid)


def read_file(field, limit):
    f = request.files.get(field)
    check(f and f.filename, "Choose a file to upload.")
    raw = f.read(limit + 1)
    check(0 < len(raw) <= limit, f"Choose a nonempty file up to {limit//MIB} MiB.")
    return raw


def picture(field):
    raw = read_file(field, MAX_PICTURE)
    try:
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG"]) as img:
            check(
                img.width * img.height <= 8000000 and not getattr(img, "is_animated", False),
                "Choose a still image up to 8 megapixels.",
            )
            img.thumbnail((1280, 1280))
            img = ImageOps.exif_transpose(img).convert("RGBA")
            clean = Image.new("RGBA", img.size)
            clean.paste(img)
            out = io.BytesIO()
            clean.save(out, "PNG")
            return out.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        raise Problem("Choose a readable PNG or JPEG image.") from None


@studio.post("/api/studio/<cid>/generate")
def generate_ad(cid):
    # Never hold SQLite's writer lock during upload or signal processing.
    with database() as db:
        row = get_row(db, cid)
    form = request.form
    check_revision(row, form)
    check(form.get("rights") == "yes", "Confirm that you have permission to use these files.")
    mode = form.get("mode")
    check(mode in ("upload", "template", "reuse"), "Select an invitation format.")
    original = name = None
    check("audio" not in request.files or mode == "upload", "Choose upload to add your audio.")
    if mode == "upload":
        original = read_file("audio", MAX_AUDIO)
        name = secure_filename(request.files["audio"].filename)[:100] or "original"
    elif mode == "reuse":
        with database() as db:
            original = db.execute("SELECT original FROM studio WHERE id=?", (cid,)).fetchone()[0]
        name = row["original_name"]
        check(original, "Choose your audio file.")
    images = {}
    for k in ("logo", "art"):
        if k in request.files:
            images[k] = picture(k)
        elif form.get("remove_" + k) == "yes":
            images[k] = None
    from .studio_audio import generate

    try:
        wav, mp3, report = generate(cid, original)
    except ValueError as exc:
        raise Problem(str(exc)) from None
    check(report["passed"], "The exported files failed the digital check. Try the template.")
    with database(write=True) as db:
        check_revision(get_row(db, cid), form)
        at = iso(now())
        db.execute(
            """UPDATE studio SET revision=revision+1,updated_at=?,rights_at=?,original=?,original_name=?,
                      wav=?,mp3=?,report=?,phone_token=? WHERE id=?""",
            (at, at, original, name, wav, mp3, pack(report), secrets.token_urlsafe(24), cid),
        )
        for k, raw in images.items():
            db.execute(f"UPDATE studio SET {k}=? WHERE id=?", (raw, cid))
        return present(db, cid)


@studio.get("/studio/media/<cid>/<file>")
def media(cid, file):
    check(file in MEDIA and valid_id(cid), "Unknown asset.", 404)
    column, mime = MEDIA[file]
    with database(manager=False) as db:
        row = get_row(db, cid)
        if file == "original" or not row["released_at"]:
            role = current_app.config["CM_OPERATOR"](Ledger(db, now(), "operator"))
            check(role == "manager", "Manager access required.", 403 if role else 401)
        raw = db.execute(f"SELECT {column} FROM studio WHERE id=?", (cid,)).fetchone()[0]
    check(raw, "This file is unavailable.", 404)
    name = row["original_name"] if file == "original" else file
    return send_file(
        io.BytesIO(raw),
        mimetype=mime,
        download_name=name,
        as_attachment=file == "original" or request.args.get("download") == "1",
    )


def origin_for_release(data):
    candidate = data.get("origin", request.origin or request.host_url.rstrip("/"))
    check(isinstance(candidate, str) and len(candidate) <= 250, "Check this listener address.")
    trusted = ORIGIN or request.origin or request.host_url.rstrip("/")
    try:
        u = urlsplit(candidate)
    except ValueError:
        raise Problem("Invalid release address.") from None
    check(
        candidate == trusted
        and u.hostname
        and not u.username
        and not u.password
        and candidate == u.scheme + "://" + u.netloc
        and u.scheme in ("https", "http"),
        "Open the intended listener origin to release.",
        400,
    )
    return candidate


def verify_assets(db, row):
    check(row["report"] and row["rights_at"], "Generate the finished audio first.", 409)
    report = json.loads(row["report"])
    files = db.execute("SELECT wav,mp3 FROM studio WHERE id=?", (row["id"],)).fetchone()
    for k in ("wav", "mp3"):
        result = report[k]
        check(
            report["passed"]
            and result["passed"]
            and result["recovered_id"] == row["id"]
            and sha(files[k]) == result["sha256"],
            "File verification failed. Rebuild the invitation.",
            409,
        )


@studio.post("/api/studio/<cid>/release")
def release(cid):
    with database(write=True) as db:
        row, data = get_row(db, cid), body()
        check_revision(row, data, False)
        key = data.get("key")
        check(valid_key(key) and data.get("approved") is True, "Approve the final terms and limits.")
        origin = origin_for_release(data)
        if row["released_at"]:
            check(row["release_key"] == key and row["release_origin"] == origin, "Already released.", 409)
            return present(db, cid)
        check(
            not db.execute("SELECT 1 FROM studio WHERE release_key=?", (key,)).fetchone(),
            "That release key is already in use.",
            409,
        )
        verify_assets(db, row)
        c = json.loads(row["offer"])
        at = iso(now())
        check(c["ends_at"] > at, "Update the campaign dates before release.", 409)
        db.execute(
            """INSERT INTO campaign(id,mode,name,offer,terms,locations,placement,starts_at,ends_at,quantity,
                      budget_cents,face_cents,lifetime_minutes,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'active')""",
            (
                cid,
                MODE,
                c["name"],
                c["offer"],
                c["terms"],
                json.dumps(c["locations"]),
                "studio-" + cid,
                c["starts_at"],
                c["ends_at"],
                c["quantity"],
                c["budget_cents"],
                c["face_cents"],
                c["lifetime_minutes"],
            ),
        )
        db.execute(
            "UPDATE studio SET released_at=?,updated_at=?,release_key=?,release_origin=? WHERE id=?",
            (at, at, key, origin, cid),
        )
        Ledger(db, now(), "operator", cid).audit(
            "manager",
            "released",
            f"Evaluation • {c['quantity']} items, {c['budget_cents']} CAD cents • revision {row['revision']}",
        )
        return present(db, cid)


def save_trial(db, row, key, kind, details, passed):
    check(valid_key(key))
    args = (row["id"], row["revision"], key)
    old = db.execute("SELECT * FROM studio_trials WHERE id=? AND revision=? AND key=?", args).fetchone()
    if old:
        check(old["kind"] == kind and old["details"] == pack(details), "Conflicting trial key.", 409)
        return bool(old["passed"])
    check(
        db.execute("SELECT count(*) FROM studio_trials WHERE id=? AND revision=?", args[:2]).fetchone()[0]
        < 200,
        "This version has reached the evaluation limit of 200 test records.",
        409,
    )
    db.execute(
        "INSERT INTO studio_trials VALUES(?,?,?,?,?,?,?)",
        (*args, iso(now()), kind, pack(details), int(passed)),
    )
    return passed


@studio.route("/api/studio/phone/<token>", methods=["GET", "POST"])
def phone(token):
    with database(write=request.method == "POST", manager=False) as db:
        row = db.execute(f"SELECT {COLUMNS} FROM studio WHERE phone_token=?", (token,)).fetchone()
        check(row, "Test link unavailable. Reopen the current test from Studio.", 404)
        data = json.loads(row["offer"])
        report = json.loads(row["report"])
        expected = report["mp3"]["sha256"]
        if request.method == "GET":
            return dict(
                outcome="success",
                id=row["id"],
                revision=row["revision"],
                name=data["name"],
                offer=data["offer"],
                mp3_sha256=expected,
                seconds=report["seconds"],
            )
        data = body()
        check_revision(row, data, False)
        check(data.get("mp3_sha256") == expected, "The audio version changed.", 409)
        mode = data.get("mode")
        check(mode in ("physical", "virtual", "unverified"))
        conditions = data.get("conditions")
        check(isinstance(conditions, dict))
        details = {
            "mode": mode,
            "conditions": {
                k: text_field(conditions, k, 90)
                for k in (
                    "receiver",
                    "os",
                    "browser",
                    "speaker",
                    "volume",
                    "environment",
                    "distance",
                    "orientation",
                )
            },
        }
        decoded = data.get("decoded_id")
        result = data.get("outcome")
        check(
            result
            in ("decoded", "denied", "unsupported", "background", "stopped", "no_offer", "audio_error")
        )
        check((result == "decoded" and valid_id(decoded)) or (result != "decoded" and decoded is None))
        details.update(
            mp3_sha256=expected,
            decoded_id=decoded,
            outcome=result,
            candidates=number(data, "candidates", 10000, 0),
            elapsed_ms=number(data, "elapsed_ms", 180000, 0),
            sample_rate=(
                number(data, "sample_rate", 384000) if data.get("sample_rate") is not None else None
            ),
        )
        ok = (
            mode == "physical"
            and decoded == row["id"]
            and details["candidates"] > 0
            and details["sample_rate"] is not None
            and details["elapsed_ms"] > 0
        )
        saved = save_trial(db, row, data.get("key"), "phone", details, ok)
        return dict(outcome="success", saved=True, passed=saved)


@studio.post("/api/studio/<cid>/distribution")
def distribution(cid):
    with database() as db:
        row = get_row(db, cid)
    form = request.form
    check_revision(row, form, False)
    check(row["report"], "Generate a creative before testing.", 409)
    channel = text_field(form, "channel", 80)
    check(form.get("attest") == "yes", "Confirm this file came back from the named channel.")
    raw = read_file("audio", MAX_AUDIO)
    from .studio_audio import verify

    try:
        result = verify(raw)
    except ValueError as exc:
        raise Problem(str(exc)) from None
    with database(write=True) as db:
        row = get_row(db, cid)
        check_revision(row, form, False)
        details = dict(
            channel=channel,
            decoded_id=result["recovered_id"],
            sha256=result["sha256"],
            seconds=result["seconds"],
            candidates=result["candidates"],
        )
        passed = result["passed"] and result["recovered_id"] == cid
        save_trial(db, row, form.get("key"), "distribution", details, passed)
        return present(db, cid)


def png_qr(url):
    image = io.BytesIO()
    qrcode.make(url).save(image, format="PNG")
    return image.getvalue()


@studio.get("/api/studio/<cid>/package")
def package(cid):
    with database() as db:
        row = get_row(db, cid)
        check(row["released_at"], "Release this campaign to prepare a package.", 409)
        verify_assets(db, row)
        assets = db.execute("SELECT wav,mp3,art,logo FROM studio WHERE id=?", (cid,)).fetchone()
        history = trial_rows(db, row)
    root = row["release_origin"]
    links = {
        "listen": root + "/listen?id=" + cid,
        "claim": root + "/c?id=" + cid + "&source=link",
        "qr": root + "/c?id=" + cid,
    }
    offer = {
        **json.loads(row["offer"]),
        "id": cid,
        "currency": "CAD",
        "evaluation": True,
        "released_at": row["released_at"],
        "revision": row["revision"],
    }
    files = {
        "offer.json": pack(offer).encode(),
        "ad.wav": assets["wav"],
        "ad.mp3": assets["mp3"],
        "listener-qr.png": png_qr(links["listen"]),
        "offer-qr.png": png_qr(links["qr"]),
    }
    for k in ("logo", "art"):
        if assets[k]:
            files[k + ".png"] = assets[k]
    notes = [
        "CRYPTOMUSIC STUDIO • EVALUATION ONLY",
        "",
        offer["name"],
        offer["offer"],
        offer["terms"],
        "Participating locations • " + ", ".join(offer["locations"]),
        "Start (UTC) • " + offer["starts_at"],
        "End (UTC) • " + offer["ends_at"],
        f"Up to {offer['quantity']} coupons, {offer['lifetime_minutes']} minutes each or until close.",
        f"Each coupon CAD {offer['face_cents']/100:.2f} • discount cap CAD {offer['budget_cents']/100:.2f}",
        "",
        "EXTERNAL SPEAKER",
        "Use listener-qr.png or " + links["listen"],
        "Open the offer page, tap Listen, allow the mic, then play ad.mp3 or ad.wav on a separate speaker.",
        "Allow a replay for late arrivals. A trusted HTTPS origin is required on phones.",
        "Use an origin reachable by the intended devices. Loopback links only work on this computer.",
        "",
        "DIRECT ACCESS",
        "Use offer-qr.png or enter " + cid + " on the listener.",
        "For a social ad on the same phone, link Claim offer to " + links["claim"],
        "",
        "Confirm the eligible purchase and redeem online once. Pause stops new claims and honours existing holds.",
        "Terms in offer.json govern. Any supplied imagery is illustrative.",
        "Digital file checks cannot predict reception in a store. Review phone and channel observations in Studio.",
        "No publishing to third-party accounts took place. Only use approved creative and test infrastructure.",
    ]
    files["instructions.txt"] = "\n".join(notes).encode()
    # Never export a manager cookie, original upload, trial capability or tester notes.
    checks = {
        k: {"attempts": len(subset), "passed": sum(t["passed"] for t in subset)}
        for k in ("phone", "distribution")
        for subset in [[t for t in history if t["kind"] == k and t.get("mode", "physical") == "physical"]]
    }
    manifest = dict(
        id=cid,
        revision=row["revision"],
        evaluation=True,
        links=links,
        report=json.loads(row["report"]),
        self_reported_checks=checks,
        sha256={name: sha(raw) for name, raw in files.items()},
    )
    files["manifest.json"] = json.dumps(manifest, ensure_ascii=False, indent=2).encode()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for filename, raw in files.items():
            archive.writestr(filename, raw)
    out.seek(0)
    return send_file(
        out, download_name="Cryptomusic-" + cid + ".zip", mimetype="application/zip", as_attachment=True
    )
