"""Opt-in, non-root rehearsal with disposable data, unprivileged sshd and real Compose."""

import contextlib
import fcntl
import hashlib
import http.server
import json
import os
import re
import secrets
import shlex
import shutil
import socket
import ssl
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from release import Release


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run(*args, **kwargs):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, **kwargs).stdout


class Origin(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=Path.cwd() / "web")

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == "/" and b"break-origin" in Path("web/index.html").read_bytes():
            self.send_error(503)
        else:
            super().do_GET()


@contextlib.contextmanager
def servers(config):
    # The throwaway SSH user is the current unprivileged account. No sudo or system edits.
    for name in ("client", "host"):
        run("ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", name)
    root = Path.cwd()
    user = run("id", "-un").decode().strip()
    ssh_port = port()
    Path("authorized_keys").write_text("restrict " + Path("client.pub").read_text())
    Path("known_hosts").write_text(f"[127.0.0.1]:{ssh_port} " + Path("host.pub").read_text())
    Path("sudo").write_text(f"""#!/bin/bash
set -eu
[[ "$1" == -n && "$2" == /usr/local/sbin/tool-tracker-release && $# == 5 ]]
shift 2
exec {shlex.quote(sys.executable)} -B {shlex.quote(str(HERE / "stage.py"))} receive "$@"
""")
    Path("entry").write_text(f"""#!/bin/bash
set -eu
cd {shlex.quote(str(root))}
export PATH={shlex.quote(str(root) + ":" + os.environ["PATH"])}
exec /bin/bash {shlex.quote(str(HERE.parent / "receiver.sh"))}
""")
    for name in ("sudo", "entry"):
        Path(name).chmod(0o700)
    Path("sshd_config").write_text(f"""Port {ssh_port}
ListenAddress 127.0.0.1
HostKey {root}/host
PidFile {root}/sshd.pid
AuthorizedKeysFile {root}/authorized_keys
StrictModes no
PasswordAuthentication no
KbdInteractiveAuthentication no
AuthenticationMethods publickey
UsePAM no
PermitUserEnvironment no
PermitUserRC no
PermitTTY no
DisableForwarding yes
ForceCommand {root}/entry
AllowUsers {user}
""")
    run(
        "openssl",
        "req",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-x509",
        "-days",
        "1",
        "-subj",
        "/CN=tool-tracker.app",
        "-addext",
        "subjectAltName=DNS:tool-tracker.app",
        "-keyout",
        "tls.key",
        "-out",
        "tls.crt",
        stderr=subprocess.DEVNULL,
    )
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain("tls.crt", "tls.key")
    with http.server.HTTPServer(("127.0.0.1", config["https_port"]), Origin) as httpd:
        httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        with subprocess.Popen(
            ["/usr/sbin/sshd", "-D", "-e", "-f", str(root / "sshd_config")],
            stderr=Path("sshd.log").open("wb"),
        ) as sshd:
            try:
                time.sleep(0.5)
                assert sshd.poll() is None, Path("sshd.log").read_text()
                yield [
                    "ssh",
                    "-F",
                    "/dev/null",
                    "-T",
                    "-p",
                    str(ssh_port),
                    "-i",
                    "client",
                    "-oBatchMode=yes",
                    "-oIdentitiesOnly=yes",
                    "-oStrictHostKeyChecking=yes",
                    "-oUserKnownHostsFile=known_hosts",
                    "-oGlobalKnownHostsFile=/dev/null",
                    f"{user}@127.0.0.1",
                ]
            finally:
                sshd.terminate()
                httpd.shutdown()


def receive():
    os.umask(0o077)
    release = Release()
    config = json.loads(Path("fixture.json").read_text())
    release.repository = config["project"]
    release.root = Path.cwd()
    release.web = release.root / "web"
    release.api_port = config["api_port"]
    release.https_port = config["https_port"]
    release.ca = release.root / "tls.crt"
    release.health_timeout = 22
    release.deploy(*sys.argv[2:])


def rehearse(base, candidate=None):
    project = "ttstage" + secrets.token_hex(6)
    config = {"project": project, "api_port": port(), "https_port": port()}
    Path("fixture.json").write_text(json.dumps(config))
    Path(".env").write_text(f"PROJECT={project}\nPORT={config['api_port']}\n")
    shutil.copy(HERE / "compose.yaml", ".")
    Path("db.env").write_text("POSTGRES_DB=postgres\nPOSTGRES_USER=admin\nPOSTGRES_PASSWORD=fixture\n")
    Path("app.env").write_text("""POSTGRES_HOST=db
POSTGRES_DB=ttapp
POSTGRES_USER=ttapp
POSTGRES_PASSWORD=fixture
POSTGRES_PORT=5432
NELSON_MEDIA_ROOT=/data/media
DJANGO_SECRET_KEY=synthetic-for-staging-only
DJANGO_DEBUG=0
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
NELSON_ENVIRONMENT=production
GUNICORN_CMD_ARGS=--no-control-socket
""")
    original = {p: Path(p).read_bytes() for p in (".env", "app.env", "db.env", "compose.yaml")}
    Path("media").mkdir()
    Path("media/photo").write_bytes(b"synthetic media")
    Path("web/assets").mkdir(parents=True)
    Path("web/index.html").write_text("previous frontend")
    Path("web/assets/old.js").write_text("old chunk")
    live = f"{project}:prod-local"

    def compose(*args, **kwargs):
        return run("docker", "compose", "-p", project, "-f", "compose.yaml", *args, **kwargs)

    def sql(statement, database="ttapp"):
        return (
            compose(
                "exec",
                "-T",
                "db",
                "psql",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                "admin",
                "-d",
                database,
                "-Atc",
                statement,
            )
            .decode()
            .strip()
        )

    def image(tag):
        return run("docker", "image", "inspect", "--format", "{{.Id}}", tag).strip()

    def check_data():
        assert sql("select n from marker") == "7"
        assert Path("media/photo").read_bytes() == b"synthetic media"
        assert all(Path(k).read_bytes() == v for k, v in original.items())
        assert compose("ps", "-q", "db") == db

    assert not run("docker", "image", "ls", "-q", project)
    assert not run("docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={project}")
    assert not run("docker", "volume", "ls", "-q", "--filter", f"name={project}")
    run("docker", "tag", base, live)
    try:
        compose("up", "-d", "--wait", "db")
        db = compose("ps", "-q", "db")
        sql("CREATE ROLE ttapp LOGIN PASSWORD 'fixture'", "postgres")
        sql("CREATE DATABASE ttapp OWNER ttapp", "postgres")
        sql("CREATE TABLE marker (n int); INSERT INTO marker VALUES (7)")
        compose("run", "--rm", "--no-deps", "-T", "api", "python", "manage.py", "migrate", "--noinput")
        compose("up", "-d", "api", "worker")
        initial = image(live)
        with servers(config) as ssh:

            def request(command, valid, expected, payload=None):
                with open(payload or os.devnull, "rb") as stream:
                    response = subprocess.run(
                        [*ssh, command], check=False, stdin=stream, capture_output=True, timeout=300
                    )
                text = (response.stdout + response.stderr).decode()
                assert (response.returncode == 0) == valid and expected in text, text
                print(expected, flush=True)

            sha = "1" * 40
            dummy = "0" * 64
            for bad in ("status", f"deploy {sha} 01 {dummy}", f"deploy {sha} 1 {dummy}; false"):
                request(bad, False, "Invalid release request")
            with Path(".deploy.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                request(f"deploy {sha} 1 {dummy}", False, "BlockingIOError")
            request(f"deploy {sha} 2 {dummy}", False, "transfer checksum mismatch")
            for n, ref in ((1, sha), (2, "2" * 40)):
                request(f"deploy {ref} {n} {dummy}", False, "stale release")

            def release(n, marker, migration, expected):
                sha = str(n) * 40
                tag = f"{project}:release-{sha}"
                Path("build").mkdir(exist_ok=True)
                name, dependency = (
                    ("0007_broken", "0006_stage") if n == 6 else ("0006_stage", "0005_three_roles")
                )
                worker = ""
                if n == 5:
                    worker = "RUN sed -i '1i import sys; sys.exit(2) if \"run_platform_worker\" in sys.argv else None' manage.py"
                Path("build/migration.py").write_text(f"""from django.db import migrations
class Migration(migrations.Migration):
    dependencies = [('companies', '{dependency}')]
    operations = [migrations.RunSQL({migration!r})]
""")
                Path("build/Dockerfile").write_text(f"""FROM {live}
LABEL org.opencontainers.image.revision={sha}
COPY --chmod=0644 migration.py /app/backend/companies/migrations/{name}.py
USER root
{worker}
RUN echo '<!-- {marker} -->' >> /app/web/index.html
USER 10001:10001
""")
                run(
                    "docker",
                    "build",
                    "--platform",
                    "linux/amd64",
                    "--provenance=false",
                    "--network=none",
                    "-q",
                    "-t",
                    tag,
                    "build",
                )
                return transfer(n, sha, tag, expected)

            def transfer(n, sha, tag, expected):
                new = image(tag)
                with (
                    Path("image.gz").open("wb") as out,
                    subprocess.Popen(["docker", "save", tag], stdout=subprocess.PIPE) as save,
                ):
                    subprocess.run(["gzip", "-1"], stdin=save.stdout, stdout=out, check=True)
                    assert save.wait() == 0
                run("docker", "image", "rm", tag)
                with Path("image.gz").open("rb") as src:
                    digest = hashlib.file_digest(src, "sha256").hexdigest()
                request(f"deploy {sha} {n} {digest}", expected == "Deployed", expected, "image.gz")
                check_data()
                return new

            if candidate:
                original_tag = f"tool-tracker:release-{candidate}"
                tag = f"{project}:release-{candidate}"
                run("docker", "tag", original_tag, tag)
                transfer(3, candidate, tag, "Deployed")
                assert image(live) == image(original_tag)
                assert Path("web/assets/old.js").read_text() == "old chunk"
                assert json.loads(Path(".deployment-sequence").read_text())["status"] == "ready"
                compose("exec", "-T", "api", "python", "manage.py", "migrate", "--check")
                compose("exec", "-T", "api", "python", "manage.py", "check_database_schema")
                print(f"Candidate {candidate} passed", flush=True)
                return

            # Commit a real additive migration before forcing a post-swap origin failure.
            additive = "CREATE TABLE stage_added (id int)"
            release(3, "break-origin", additive, "Previous app and static verified")
            assert image(live) == initial and Path("web/index.html").read_text() == "previous frontend"
            assert sql("SELECT to_regclass('stage_added')") == "stage_added"
            state = json.loads(Path(".deployment-sequence").read_text())
            assert state["status"] == "rolled-back"
            backup = Path("backups") / state["stamp"]
            sql("CREATE DATABASE recovery", "postgres")
            with (backup / "database.dump").open("rb") as src:
                compose(
                    "exec", "-T", "db", "pg_restore", "-e", "-U", "admin", "-d", "recovery", stdin=src
                )
            assert sql("select n from marker", "recovery") == "7"
            assert sql("SELECT to_regclass('stage_added')", "recovery") == ""
            with tarfile.open(backup / "media.tar") as tar:
                (photo,) = [e for e in tar if Path(e.name).name == "photo"]
                assert tar.extractfile(photo).read() == b"synthetic media"
            print("Restored pre-migration dump and verified photo. Live migration retained.", flush=True)
            new = release(4, "good-release", additive, "Deployed")
            assert image(live) == new and b"good-release" in Path("web/index.html").read_bytes()
            assert Path("web/assets/old.js").read_text() == "old chunk"
            request(f"deploy {sha} 3 {dummy}", False, "stale release")
            release(5, "bad-worker", additive, "Failed during startup")
            assert image(live) == new and b"good-release" in Path("web/index.html").read_bytes()
            assert json.loads(Path(".deployment-sequence").read_text())["status"] == "rolled-back"
            release(6, "bad-migration", "SELECT 1 / 0", "Failed during migration")
            assert json.loads(Path(".deployment-sequence").read_text())["status"] == "review"
            assert image(live) == new and b"good-release" in Path("web/index.html").read_bytes()
            request(f"deploy {sha} 7 {dummy}", False, "inspect interrupted release first")
            print("Rehearsal passed", flush=True)
    except Exception:
        for log in sorted(Path("backups").glob("*/release.log"))[-1:]:
            print(log.read_text(errors="replace")[-1800:], file=sys.stderr)
        raise
    finally:
        compose("down", "-v", "--remove-orphans")
        for tag in run(
            "docker", "image", "ls", project, "--format", "{{.Repository}}:{{.Tag}}"
        ).splitlines():
            if tag.startswith(project.encode() + b":"):
                run("docker", "image", "rm", tag)


if __name__ == "__main__":
    if os.geteuid() == 0:
        sys.exit("Use an unprivileged local account")
    if sys.argv[1:] and sys.argv[1] == "receive":
        receive()
    else:
        candidate = sys.argv[2] if len(sys.argv) == 3 else None
        if (
            sys.argv[1:2] != ["--local"]
            or len(sys.argv) > 3
            or (candidate is not None and not re.fullmatch(r"[0-9a-f]{40}", candidate))
            or os.getenv("DOCKER_HOST")
            or os.getenv("DOCKER_CONTEXT")
        ):
            sys.exit("Requires --local and a local Docker socket")
        endpoint = run("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
        if not endpoint.startswith(b"unix://") or not __debug__:
            sys.exit("A local Unix socket and Python assertions are required")
        for key in list(os.environ):
            if key.startswith("COMPOSE_"):
                del os.environ[key]
        os.umask(0o077)
        with tempfile.TemporaryDirectory(prefix="ttstage-", dir="/tmp") as tmp:
            os.chdir(Path(tmp).resolve())
            rehearse("tool-tracker:prod-local", candidate)
