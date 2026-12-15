"""Install or remove the CodexBar plugin and its local bridge (macOS)."""

import argparse
import os
import plistlib
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from bridge import DEFAULT_PORT

LABEL = "io.github.airkyzzz.codexbar-claude-pool"
SOURCE = Path(__file__).resolve().parent
PLUGIN = Path.home() / ".config/codexbar/providers/claude-pool.js"
BRIDGE = Path.home() / "Library/Application Support/codexbar-claude-pool/bridge.py"
LOG = Path.home() / "Library/Logs/codexbar-claude-pool.log"
PLIST = Path.home() / f"Library/LaunchAgents/{LABEL}.plist"
DOMAIN = f"gui/{os.getuid()}"


def stop_bridge():
    subprocess.run(["launchctl", "bootout", f"{DOMAIN}/{LABEL}"], capture_output=True)


def start_bridge():
    for _ in range(10):
        if subprocess.run(["launchctl", "bootstrap", DOMAIN, str(PLIST)], capture_output=True).returncode == 0:
            return
        time.sleep(0.5)
    sys.exit(f"launchd refused to start the bridge, check {PLIST}")


def wait_for_bridge(url):
    for _ in range(20):
        try:
            with urllib.request.urlopen(f"{url}/accounts", timeout=15) as response:
                return response.status == 200
        except urllib.error.HTTPError:
            return False
        except OSError:
            time.sleep(0.5)
    return False


def install(port):
    cswap = shutil.which("cswap")
    if not cswap:
        sys.exit("cswap not found, install claude-swap first: https://github.com/realiti4/claude-swap")

    for source, target in ((SOURCE / "claude-pool.js", PLUGIN), (SOURCE / "bridge.py", BRIDGE)):
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)

    PLIST.parent.mkdir(parents=True, exist_ok=True)
    PLIST.write_bytes(
        plistlib.dumps(
            {
                "Label": LABEL,
                "ProgramArguments": [sys.executable, str(BRIDGE), "--cswap", cswap, "--port", str(port)],
                "RunAtLoad": True,
                "KeepAlive": True,
                "ProcessType": "Background",
                "StandardErrorPath": str(LOG),
            }
        )
    )
    stop_bridge()
    start_bridge()

    url = f"http://127.0.0.1:{port}"
    if not wait_for_bridge(url):
        sys.exit(f"The bridge is installed but cannot read cswap yet, see {LOG}")
    print(f"Bridge running on {url}\nNow open CodexBar > Settings > Plugins > Claude Pool, and set Bridge URL to {url}")


def uninstall():
    stop_bridge()
    for path in (PLIST, BRIDGE, LOG, PLUGIN):
        path.unlink(missing_ok=True)
    if BRIDGE.parent.exists() and not any(BRIDGE.parent.iterdir()):
        BRIDGE.parent.rmdir()
    print("Removed the plugin and the bridge.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--uninstall", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin":
        sys.exit("This installer is for macOS.")
    if args.uninstall:
        uninstall()
    else:
        install(args.port)


if __name__ == "__main__":
    main()
