"""Studio acceptance through real controls, on a new local demo database."""
import hashlib
from importlib.metadata import version
import json
from pathlib import Path
import re
import shutil
import subprocess as sp
import sys
import time
from urllib.parse import urlsplit, parse_qs
from zipfile import ZipFile

from playwright.sync_api import sync_playwright, expect

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT))
from pilot.film.capture import private_demo
from pilot.studio_audio import verify

DESKTOP = {"width": 1200, "height": 940}
PHONE = {"width": 394, "height": 828}
FORM = dict(name="Luna Cinema", offer="Free small popcorn", eligible="One adult cinema ticket",
            locations="Riverside, Uptown", face="5.00", budget="200.00", quantity="40")
FILES = dict(audio="luna.wav", logo="luna.png", art="popcorn.png")
SAMPLE = HERE / "sample"


def sha(data):
    return hashlib.sha256(data).hexdigest()


def inputs():
    names = [ROOT / "pilot" / name for name in
             ("static", "studio_assets", "migrations")]
    paths = [p for folder in names for p in folder.rglob("*")
             if p.is_file() and "__pycache__" not in p.parts]
    paths.extend((ROOT / "pilot").glob("*.py"))
    paths.extend(SAMPLE / name for name in FILES.values())
    return {str(p.relative_to(ROOT)): sha(p.read_bytes()) for p in sorted(paths)}


def capture(work):
    work.mkdir(mode=0o700, parents=True, exist_ok=False)
    errors, taps, progress, steps = [], {}, [], []
    info = dict(type="automated UI journey", human_acceptance=False, physical=False,
                transaction="fictional, merchant-attested", input="digital playback",
                form=FORM, files=FILES, desktop=DESKTOP, phone=PHONE,
                playwright=version("playwright"), sha256=inputs(), steps=steps)
    if shutil.which("git"):
        rev = sp.run(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True, capture_output=True)
        if rev.returncode == 0:
            info["checkout"] = rev.stdout.strip()

    with private_demo() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        info["browser"] = browser.version

        def start(route, phone=False, host=browser):
            page = host.new_page(viewport=PHONE if phone else DESKTOP,
                                    device_scale_factor=1.5 if phone else 1,
                                    is_mobile=phone, has_touch=phone, timezone_id="UTC")
            page.set_default_timeout(25_000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(origin + route)
            page.wait_for_load_state("networkidle")
            page.evaluate("document.fonts.ready")
            return page

        def shot(page, name, target=None):
            if page.viewport_size == DESKTOP:
                page.evaluate("window.scrollTo(0,0)")
            if target:
                control = page.locator(target)
                control.scroll_into_view_if_needed()
                box = control.bounding_box()
                taps[name] = [box["x"] + box["width"]/2, box["y"] + box["height"]/2]
                assert 0 < taps[name][1] < page.viewport_size["height"], name
            page.wait_for_timeout(300)
            page.screenshot(path=work / f"{name}.png")
            print(name, flush=True)
            steps.append(name)

        manager = start("/studio")
        manager.click("#login")
        shot(manager, "studio", "#new")
        manager.click("#new")
        for key, value in FORM.items():
            manager.fill(f'[name="{key}"]', value)
        shot(manager, "terms", "#save")
        manager.click("#save")
        for field, file in FILES.items():
            manager.set_input_files(f'[name="{field}"]', SAMPLE / file)
        manager.check("#rights")
        shot(manager, "assets", "#generate")
        manager.click("#generate")
        player = manager.locator("#listenPreview")
        player.wait_for(timeout=75_000)
        player.evaluate("el => el.play()")
        for _ in range(60):
            if player.evaluate("el => el.currentTime") > .6:
                break
            manager.wait_for_timeout(100)
        else:
            raise TimeoutError("Preview never started")
        shot(manager, "preview", "#toTest")
        info["preview_seconds"] = player.evaluate("el => { el.pause(); return el.duration }")
        manager.click("#toTest")
        expect(manager.locator("#toRelease")).to_be_enabled(timeout=60_000)
        shot(manager, "checks", "#toRelease")
        manager.click("#toRelease")
        manager.check("#approve")
        shot(manager, "approve", "#release")
        manager.click("#release")
        shot(manager, "release", "#package")
        with manager.expect_download() as download:
            manager.click("#package")
        download.value.save_as(work / "release.zip")
        route = manager.locator("#results").get_attribute("href")
        cid = parse_qs(urlsplit(route).query)["id"][0]
        assert re.fullmatch("[0-9A-F]{12}", cid) and cid != "53B10C0FFEE1"
        info["campaign_id"] = cid
        info["zip_sha256"] = sha((work / "release.zip").read_bytes())

        # Compare only after a fresh decode of both exports, with no expected ID argument.
        with ZipFile(work / "release.zip") as bundle:
            assert bundle.testzip() is None
            files = bundle.namelist()
            info["download"] = files
            manifest = json.loads(bundle.read("manifest.json"))
            assert manifest["id"] == cid
            assert all(sha(bundle.read(file)) == digest for file,digest in manifest["sha256"].items())
            assert manifest["report"]["input"]["sha256"] == sha((SAMPLE / "luna.wav").read_bytes())
            assert manifest["links"]["listen"] == origin + "/listen?id=" + cid
            assert all(name in files for name in ("logo.png", "art.png", "listener-qr.png", "offer-qr.png"))
            info["release_checks"] = manifest["self_reported_checks"]
            info["release_hashes_verified"] = True
            for fmt in ("wav", "mp3"):
                file, = [f for f in files if f.lower().endswith("." + fmt)]
                data = bundle.read(file)
                check = verify(data)
                assert check["passed"] and check["recovered_id"] == cid, check
                assert abs(check["seconds"] - 23.4) < .01
                info[fmt] = check
                (work / ("ad." + fmt)).write_bytes(data)

        guest_browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        guest = start(manifest["links"]["listen"].removeprefix(origin), True, guest_browser)
        expect(guest.locator("body")).to_contain_text(FORM["name"])
        shot(guest, "listener", "#demo")
        with guest.expect_response("**/ad.mp3") as play:
            guest.click("#demo")
        audio = play.value.body()
        assert sha(audio) == info["mp3"]["sha256"]
        info["same_mp3"] = True
        start_time = time.monotonic()
        while not guest.locator("#claim").is_visible():
            stamp = time.monotonic() - start_time
            if stamp > 40:
                raise TimeoutError(guest.locator("body").inner_text())
            name = f"track-{len(progress):03}"
            guest.screenshot(path=work / (name + ".png"))
            progress.append([round(stamp, 3), name])
            guest.wait_for_timeout(100)
        info["seconds_until_claim_control"] = round(time.monotonic() - start_time, 3)
        for term in ("Free small popcorn", "adult cinema ticket", "Riverside", "Uptown"):
            expect(guest.locator("body")).to_contain_text(term)
        shot(guest, "offer", "#claim")
        with guest.expect_response("**/api/claim") as claim:
            guest.click("#claim")
        coupon = claim.value.json()["coupon"]
        assert (coupon["id"], coupon["status"], coupon["face_cents"]) == (cid, "reserved", 500)
        code = "".join(guest.locator(".credential").inner_text().split())
        assert code == coupon["code"]
        info["wallet_demo_code_sha256"] = sha(code.encode("ascii"))
        shot(guest, "wallet")
        guest_browser.close()

        till = start("/merchant?id="+cid, True)
        till.click("#login")
        till.select_option("#location", label="Riverside")
        till.fill("#code", code)
        shot(till, "till", "#validate")
        with till.expect_response("**/api/validate") as validation:
            till.click("#validate")
        assert validation.value.json()["coupon"]["id"] == cid
        expect(till.locator("#redeem")).to_be_disabled()
        till.check("#eligible")
        shot(till, "attested", "#redeem")
        with till.expect_response("**/api/redeem") as receipt:
            till.click("#redeem")
        redeemed = receipt.value.json()["coupon"]
        assert (redeemed["code"], redeemed["status"]) == (code, "redeemed")
        expect(till.locator("#next")).to_be_visible()
        shot(till, "redeemed")
        till.close()

        manager.click("#results")
        manager.wait_for_load_state("networkidle")
        manager.locator(".grid3").wait_for()
        shot(manager, "results")
        d = manager.request.get(origin + "/api/dashboard?id=" + cid).json()
        c = d["campaign"]
        fields = ("remaining", "reserved", "redeemed", "reserved_cents", "settled_cents", "remaining_cents")
        assert [c[k] for k in fields] == [39, 0, 1, 0, 500, 19500], c
        info["campaign"] = c
        info["counts"] = d["counts"]
        assert all(d["counts"][k] == 1 for k in ("coupon_issued", "coupon_redeemed"))
        old = manager.request.get(origin + "/api/dashboard").json()["campaign"]
        assert old["id"] == "53B10C0FFEE1" and old["remaining"] == 100
        info["original_remaining"] = old["remaining"]
        assert not errors, errors
        browser.close()
    (work / "acceptance.json").write_text(json.dumps(info, indent=2) + "\n")
    (work / "shots.json").write_text(json.dumps(dict(taps=taps, progress=progress), indent=2))


if __name__ == "__main__":
    capture(Path(sys.argv[1]))
