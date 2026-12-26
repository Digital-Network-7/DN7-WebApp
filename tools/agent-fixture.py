"""Create two disposable local installations and keep their codes in private pipes."""

import contextlib
import http.client
import json
import os
from pathlib import Path
import signal
import socket
import stat
import subprocess
import sys
import tempfile
import time


def require(value):
    if not value:
        raise RuntimeError("fixture failed")


def send(event, **values):
    print(json.dumps(dict(event=event, **values)), flush=True)


def receive(command):
    require(sys.stdin.readline(64).strip() == command)


@contextlib.contextmanager
def child(*command, output=False, notices=False):
    with subprocess.Popen(
        command,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE if output else subprocess.DEVNULL,
        stderr=subprocess.PIPE if notices else subprocess.DEVNULL,
    ) as process:
        try:
            yield process
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


def available(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind(("127.0.0.1", port))
        sock.listen(1)


def ready(server):
    until = time.monotonic() + 10
    while time.monotonic() < until:
        require(server.poll() is None)
        try:
            with socket.create_connection(("127.0.0.1", 18700), timeout=0.5):
                return
        except OSError:
            time.sleep(0.05)
    require(False)


def relay_ready(relay):
    until = time.monotonic() + 10
    while time.monotonic() < until:
        require(relay.poll() is None)
        client = http.client.HTTPConnection("127.0.0.1", 19092, timeout=0.5)
        try:
            client.request("GET", "/readyz")
            if client.getresponse().status == 200:
                return
        except (OSError, http.client.HTTPException):
            pass
        finally:
            client.close()
        time.sleep(0.1)
    require(False)


def pair(binary, path, name, scope, routes, metrics=False):
    # DN7 Agent requires a true FIFO for private operator output. Node's
    # Unix child stdio can be a socket pair, so use subprocess.PIPE here.
    with child(binary, "pair", path, name, "--operator-pipe", output=True) as pairing:
        prompt = json.loads(pairing.stdout.readline(4096))
        require(prompt["device_name"] == name and len(prompt["code"]) == 8)
        send("pending", name=name, pairing=prompt["pairing_id"], code=prompt["code"])
        require(pairing.wait(timeout=25) == 0)
    flags = ["--routes"] if routes else []
    if metrics:
        require(sys.platform == "linux")
        flags.append("--metrics")
    service = scope.enter_context(child(binary, "run", path, *flags, notices=True))
    require(service.stderr.readline(512).strip() == b"Registered.")
    return service


def retired(process, path):
    require(process.wait(timeout=12) != 0 and (path / "retired").is_file())


def exercise(server, bindir, root, relay):
    available(18700)
    available(18444)
    setup = root / "fixture"
    agent = bindir / "dn7-agent-local"
    if relay:
        for port in (18446, 17446, 19092):
            available(port)
    networks = os.environ.get("DN7_TEST_NETWORKS") == "1"
    flags = ["--routes"] if relay else []
    if networks:
        require(relay)
        available(18448)
        flags.append("--networks")
    route_args = ["--routes-dir", setup / "server-routes"] if relay else []
    with child(bindir / "examples" / "provision", setup, "--second", *flags) as init:
        require(init.wait(timeout=10) == 0)
    with child(
        server,
        "--listen", "127.0.0.1:18700",
        "--origin", "http://localhost:5173",
        "--agent-dir", setup / "server",
        "--data-dir", root / "store",
        *route_args,
    ) as api, contextlib.ExitStack() as scope:
        ready(api)
        send("ready")
        receive("pair")
        first = pair(agent, setup / "agent", "Studio NAS", scope, relay)
        send("first")
        receive("replace")
        if relay:
            # The first Agent is online without a standby route. Start the
            # local Relay before confirming the replacement installation.
            node = scope.enter_context(child(relay, "--local-routes", setup / "relay-routes"))
            relay_ready(node)
        second = pair(
            agent, setup / "agent2", "Studio NAS 2", scope, relay,
            metrics=os.environ.get("DN7_TEST_AGENT_METRICS") == "1",
        )
        retired(first, setup / "agent")
        send("second")
        if networks:
            receive("notices")
            receiver = scope.enter_context(child(relay, "--local-networks", setup / "relay-network"))
            send("notices")
        receive("revoked")
        if networks:
            require(receiver.poll() is None)
        retired(second, setup / "agent2")
        send("done")


def stop(*_):
    raise SystemExit(1)


if __name__ == "__main__":
    try:
        # Refuse direct CLI output or file redirection of the OTP.
        for stream in (sys.stdin, sys.stdout):
            mode = os.fstat(stream.fileno()).st_mode
            require(stat.S_ISSOCK(mode) or stat.S_ISFIFO(mode))
        signal.signal(signal.SIGTERM, stop)
        signal.signal(signal.SIGINT, stop)
        os.umask(0o077)
        with tempfile.TemporaryDirectory(prefix="dn7-web-agent-") as private:
            relay = Path(sys.argv[3]).resolve() if len(sys.argv) > 3 else None
            exercise(Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve(), Path(private), relay)
    except Exception:
        # Raw transport errors may contain secrets.
        sys.exit("Agent fixture failed")
