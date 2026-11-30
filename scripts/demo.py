"""Run Fieldline's local Mac development services until Ctrl+C."""
import os
import shutil
import signal
import socket
import subprocess
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
ADB = shutil.which("adb") or str(Path(os.getenv("ANDROID_HOME", Path.home() / "Library/Android/sdk")) / "platform-tools/adb")
children = []


def ready(port):
    try:
        if port in (5433, 5173):
            with socket.create_connection(("localhost", port), timeout=1):
                return True
        path = {3000: "/devices", 5173: "/", 8081: "/status"}[port]
        with urlopen(f"http://localhost:{port}{path}", timeout=2) as response:
            if port == 8081:
                return response.read(100) == b"packager-status:running"
            return response.status == 200
    except HTTPError as error:
        return port == 3000 and error.code == 401
    except (URLError, OSError):
        return False


def check_children():
    for name, process in children:
        if process.poll() is not None:
            raise SystemExit(f"{name} exited. Check its output above.")


def service(name, port, command):
    if ready(port):
        print(f"Using existing {name} on {port}.", flush=True)
        return
    process = subprocess.Popen(command, cwd=ROOT, start_new_session=True)
    children.append((name, process))
    deadline = time.monotonic() + 120
    while not ready(port):
        check_children()
        if time.monotonic() >= deadline:
            raise SystemExit(f"{name} did not become ready on port {port} within two minutes.")
        time.sleep(1)


def watch_phone():
    connected = None
    while True:
        check_children()
        if os.path.isfile(ADB):
            try:
                rows = subprocess.check_output([ADB, "devices"], text=True, timeout=10)
                phones = [line.split()[0] for line in rows.splitlines() if line.endswith("\tdevice")]
                if len(phones) == 1 and phones[0] != connected:
                    device = [ADB, "-s", phones[0]]
                    for port in ("tcp:3000", "tcp:8081"):
                        subprocess.run(device + ["reverse", port, port], check=True, timeout=10)
                    subprocess.run(device + ["shell", "am", "start", "-a", "android.intent.action.VIEW",
                                   "-d", "exp+fieldline://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8081",
                                   "org.fieldline.demo"], check=True, timeout=10)
                    connected = phones[0]
                    print("Phone connected.", flush=True)
                elif len(phones) != 1:
                    connected = None
            except subprocess.SubprocessError:
                print("Waiting for the Android connection.", flush=True)
                connected = None
        time.sleep(5)


def stop(*_):
    raise KeyboardInterrupt


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, stop)
    try:
        service("database", 5433, ["npm", "run", "db:embedded"])
        subprocess.run(["npm", "run", "migrate"], cwd=ROOT, check=True)
        service("API", 3000, ["npm", "run", "api"])
        service("dashboard", 5173, ["npm", "run", "admin"])
        service("Metro", 8081, ["npm", "run", "start", "-w", "@field/mobile", "--", "--localhost", "--port", "8081"])
        print("Dashboard: http://localhost:5173  |  Watching for one paired Android device.", flush=True)
        watch_phone()
    except KeyboardInterrupt:
        pass
    finally:
        for _, process in reversed(children):
            try:
                os.killpg(process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
