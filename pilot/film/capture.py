"""Exercise the real browser controls on an ephemeral, loopback demo database."""
from contextlib import contextmanager
from importlib.metadata import version
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess as sp
import sys
import tempfile
import time
from urllib.request import urlopen

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
SIZE = {"width": 394, "height": 828}


@contextmanager
def private_demo():
    """No URL argument. Never point the film at an existing till or customer DB."""
    with tempfile.TemporaryDirectory(prefix="film-demo-") as home:
        env = {k: v for k, v in os.environ.items() if not k.startswith("CM_")}
        env.update(CM_HOME=home, CM_MODE="demo")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            bind = "127.0.0.1:%s" % sock.getsockname()[1]
        origin = "http://" + bind
        sp.run([sys.executable, "-m", "pilot.manage", "init"], cwd=ROOT,
               env=env, check=True, stdout=sp.DEVNULL)
        with sp.Popen([sys.executable, "-m", "gunicorn", "-w", "4", "--graceful-timeout", "3", "-b", bind,
                       "pilot.app:app"], cwd=ROOT, env=env) as proc:
            try:
                for _ in range(60):
                    if proc.poll() is not None:
                        raise RuntimeError("Film server stopped early")
                    try:
                        with urlopen(origin + "/api/session", timeout=1) as res:
                            assert json.load(res)["demo"] is True
                            break
                    except OSError:
                        time.sleep(.15)
                else:
                    raise TimeoutError("Film server did not start")
                yield origin
            finally:
                proc.terminate()


def capture(output):
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    assert not list(output.glob("*.png")), "Use an empty directory for each run"
    taps, progress, errors = {}, [], []
    with private_demo() as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which("chromium"))
        info = {"browser": browser.version, "playwright": version("playwright"),
                "viewport": SIZE, "deviceScaleFactor": 1.5,
                "input": "Digital replay of side-b-15.mp3", "physical": False,
                "fictional_transactions": True, "steps": [], "progress": progress,
                "taps": taps}

        if shutil.which("git"):
            revision = sp.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True)
            if not revision.returncode:
                info["checkout"] = revision.stdout.strip()
        sources = [ROOT / "pilot/audio/side-b-15.mp3", ROOT / "pilot/audio/manifest.json",
                   *sorted((ROOT / "pilot/static").rglob("*")),
                   *sorted((ROOT / "pilot").glob("*.py")),
                   *sorted((ROOT / "pilot/migrations").glob("*.sql"))]
        info["app_sha256"] = {str(path.relative_to(ROOT)): hashlib.sha256(path.read_bytes()).hexdigest()
                              for path in sources if path.is_file()}

        def open_view(route):
            page = browser.new_page(viewport=SIZE, device_scale_factor=1.5,
                                    has_touch=True, is_mobile=True, timezone_id="UTC")
            page.set_default_timeout(20_000)
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(origin + route)
            page.wait_for_load_state("networkidle")
            page.evaluate("document.fonts.ready")
            return page

        def shot(page, name, target=None, *, settle=True):
            if settle:
                page.wait_for_timeout(450)
            if target:
                page.locator(target).scroll_into_view_if_needed()
                box = page.locator(target).bounding_box()
                assert box, (name, target)
                taps[name] = [box["x"] + box["width"]/2, box["y"] + box["height"]/2]
                assert 0 <= taps[name][1] <= SIZE["height"], (name, taps[name])
            page.screenshot(path=output / (name + ".png"))
            if settle:
                info["steps"].append(name)
                print(name, flush=True)

        def customer(name):
            page = open_view("/")
            if name == "wallet":
                shot(page, "listener", "#demo")
            page.click("#demo")
            start = time.monotonic()
            while not page.locator("#claim").is_visible():
                at = time.monotonic() - start
                if at > 25:
                    raise RuntimeError(page.locator("body").inner_text())
                if name == "wallet":
                    frame = f"play-{len(progress):03}"
                    shot(page, frame, settle=False)
                    progress.append([round(at, 3), frame])
                page.wait_for_timeout(100)
            if name == "wallet":
                info["wall_seconds_to_claim_button"] = round(time.monotonic() - start, 3)
                shot(page, "offer", "#claim")
            page.click("#claim")
            expect(page.locator(".credential")).to_be_visible()
            code = "".join(page.locator(".credential").inner_text().split())
            assert len(code) == 26
            shot(page, name)
            page.close()
            return code

        info["merchant_outcomes"] = []

        def till_action(button, route, expected):
            with merchant.expect_response(origin + "/api/" + route) as response:
                merchant.click(button)
            result = response.value.json()["outcome"]
            assert result == expected, (route, result)
            info["merchant_outcomes"].append([route, result])

        first = customer("wallet")
        second = customer("another")
        assert second != first
        info["distinct_codes"] = True
        merchant = open_view("/merchant")
        merchant.click("#login")
        merchant.fill("#code", first)
        shot(merchant, "entered", "#validate")
        till_action("#validate", "validate", "success")
        shot(merchant, "attest", "#coffee")
        merchant.check("#coffee")
        shot(merchant, "eligible", "#redeem")
        till_action("#redeem", "redeem", "success")
        expect(merchant.locator("#next")).to_be_visible()
        shot(merchant, "redeemed")
        merchant.click("#next")
        merchant.fill("#code", first)
        till_action("#validate", "validate", "already_used")
        expect(merchant.locator("body")).to_contain_text("Already used")
        shot(merchant, "repeat")
        merchant.close()
        manager = open_view("/campaign")
        manager.click("#login")
        manager.wait_for_load_state("networkidle")
        manager.locator(".grid3").evaluate("cards => cards.scrollIntoView({block:'center'})")
        shot(manager, "totals")
        manager.evaluate("window.scrollTo(0,0)")
        shot(manager, "dashboard", "#settings")
        dashboard = manager.request.get(origin + "/api/dashboard").json()
        c = dashboard["campaign"]
        info["final"] = {k: c[k] for k in ("reserved", "redeemed", "remaining",
                                           "reserved_cents", "settled_cents")}
        assert list(info["final"].values()) == [1, 1, 98, 350, 350], info
        info["counts"] = dashboard["counts"]
        manager.click("#settings")
        shot(manager, "settings")
        manager.close()
        browser.close()
    assert not errors, errors
    (output / "shots.json").write_text(json.dumps(info, indent=2) + "\n")


if __name__ == "__main__":
    capture(Path(sys.argv[1]))
