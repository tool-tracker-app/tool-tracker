#!/usr/bin/python3 -I
"""Host-installed release transaction. Only the three validated arguments come from SSH."""

import ctypes
import fcntl
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path

SHA = r"[0-9a-f]{40}"
RUN = r"[1-9][0-9]{0,11}"
GIB = 1024**3


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def exchange(left, right):
    """Atomically exchange two existing directories on the same filesystem."""
    libc = ctypes.CDLL(None, use_errno=True)
    a, b = os.fsencode(left), os.fsencode(right)
    if sys.platform == "darwin":  # Local rehearsal
        rc = libc.renamex_np(a, b, 2)  # RENAME_SWAP
    else:
        rc = libc.renameat2(-100, a, -100, b, 2)  # AT_FDCWD, RENAME_EXCHANGE
    if rc:
        raise OSError(ctypes.get_errno(), "static directory exchange failed")


def record(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(json.dumps(data).encode())
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def receive(archive, digest, image):
    """Bound the stream, then reject unrelated tags before Docker changes any names."""
    sha = hashlib.sha256()
    signal.alarm(900)
    with archive.open("xb") as out:
        while chunk := sys.stdin.buffer.read(1024**2):
            require(out.tell() + len(chunk) <= 4 * GIB, "upload too large")
            sha.update(chunk)
            out.write(chunk)
    signal.alarm(0)
    require(sha.hexdigest() == digest, "transfer checksum mismatch")
    metadata = {}
    with tarfile.open(archive, "r|gz") as tar:
        for entry in tar:
            require(entry.offset_data + entry.size <= 8 * GIB, "expanded image too large")
            name = entry.name.removeprefix("./")
            require(
                (entry.isfile() or entry.isdir())
                and not name.startswith("/")
                and ".." not in Path(name).parts,
                "unexpected image archive entry",
            )
            if name in ("manifest.json", "index.json", "repositories"):
                require(name not in metadata and entry.size < 1024**2, "invalid metadata")
                metadata[name] = json.load(tar.extractfile(entry))
    (manifest,) = metadata["manifest.json"]
    require(manifest["RepoTags"] == [image], "unexpected image tag")
    if "repositories" in metadata:
        repo, tag = image.split(":")
        require(
            list(metadata["repositories"]) == [repo] and list(metadata["repositories"][repo]) == [tag],
            "unexpected repository",
        )
    if "index.json" in metadata:
        (descriptor,) = metadata["index.json"]["manifests"]
        annotations = descriptor.get("annotations", {})
        require(
            annotations.get("io.containerd.image.name", f"docker.io/library/{image}")
            == f"docker.io/library/{image}"
            and annotations.get("org.opencontainers.image.ref.name", image.split(":")[1])
            in (image, image.split(":")[1]),
            "unexpected OCI tag",
        )


class Release:
    # Fixed host contract. Tests use a separate instance, never environment overrides.
    root = Path("/srv/tool-tracker-prod")
    web = Path("/var/www/tool-tracker")
    repository = "tool-tracker"
    api_port = 8001
    https_port = 443
    ca = Path("/etc/nginx/tt-origin/origin.pem")
    health_timeout = 90
    reserve = 2 * GIB

    def run(self, *args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, timeout=180):
        # Compose output, migration errors and application logs stay on the server.
        result = subprocess.run(
            args, cwd=self.root, stdin=stdin, stdout=stdout, stderr=self.log, timeout=timeout, check=True
        )
        return result.stdout

    def compose(self, *args, **kwargs):
        return self.run("docker", "compose", "-f", "compose.yaml", *args, **kwargs)

    def inspect(self, identifier, template):
        return self.run("docker", "inspect", "--format", template, identifier).decode().strip()

    def container(self, service):
        (cid,) = self.compose("ps", "-q", service).decode().split()
        return cid

    def check_stack(self, old):
        config = json.loads(self.compose("config", "--format", "json"))["services"]
        self.db = self.container("db")
        for name in ("api", "worker"):
            service = config[name]
            require(service["image"] == self.live and "build" not in service, "wrong Compose image")
            cid = self.container(name)
            require(self.inspect(cid, "{{.Image}}") == old, "live image drift")
            mounts = json.loads(self.inspect(cid, "{{json .Mounts}}"))
            (media,) = [m for m in mounts if m["Destination"] == "/data/media"]
            (spec,) = [m for m in service["volumes"] if m["target"] == "/data/media"]
            require(
                spec["type"] == media["Type"] == "bind"
                and os.path.realpath(spec["source"]) == media["Source"],
                "media path drift",
            )
            if name == "api":
                self.media = media["Source"]
                self.api = cid
            require(media["Source"] == self.media, "different media mounts")
        # Compare the running app's settings to the resolved configuration, not POSTGRES_DB
        # of the db service (that may be the administrator's maintenance database).
        settings = json.loads(
            self.compose(
                "exec",
                "-T",
                "api",
                "python",
                "-c",
                "import json,config.settings as s; d=s.DATABASES['default']; "
                "print(json.dumps([d['HOST'], d['PORT'], d['NAME'], str(s.MEDIA_ROOT)]))",
            )
        )
        self.database = settings[2]
        require(
            re.fullmatch(r"[A-Za-z0-9_]+", self.database)
            and settings == ["db", "5432", self.database, "/data/media"],
            "unexpected database or media",
        )
        for name in ("api", "worker"):
            env = config[name]["environment"]
            require(
                [
                    env.get(k)
                    for k in ("POSTGRES_HOST", "POSTGRES_PORT", "POSTGRES_DB", "NELSON_MEDIA_ROOT")
                ]
                == settings,
                "environment drift",
            )

    def frontend(self, candidate, staged):
        cid = self.run("docker", "create", "--pull=never", "--network=none", candidate).decode().strip()
        try:
            self.run("docker", "cp", f"{cid}:/app/web/.", str(staged))
        finally:
            self.run("docker", "rm", "-v", cid)
        for item in [staged, *staged.rglob("*")]:
            require(not item.is_symlink() and (item.is_dir() or item.is_file()), "unsafe web tree")
            item.chmod(0o755 if item.is_dir() else 0o644)
        index = (staged / "index.html").read_text()
        assets = re.findall(r'(?:src|href)="(/assets/[^"]+)"', index)
        require(
            assets
            and all((staged / p.lstrip("/")).is_file() for p in assets)
            and (staged / "sw.js").is_file(),
            "incomplete frontend",
        )
        # Old tabs may still lazy-load Vite chunks. Preserve existing hashed files.
        for source in (self.web / "assets").rglob("*"):
            require(not source.is_symlink(), "unexpected asset link")
            target = staged / source.relative_to(self.web)
            if source.is_file() and not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                for parent in target.parents:
                    if parent == staged:
                        break
                    parent.chmod(0o755)
                os.link(source, target)
        return (staged / "index.html").read_bytes(), assets[0]

    def backup(self, directory):
        dump = directory / "database.dump"
        media = directory / "media.tar"
        with dump.open("xb") as out:
            self.compose(
                "exec",
                "-T",
                "db",
                "sh",
                "-ec",
                'exec pg_dump -Fc -U "$POSTGRES_USER" -d "$1"',
                "dump",
                self.database,
                stdout=out,
                timeout=900,
            )
        with dump.open("rb") as src:
            self.compose("exec", "-T", "db", "pg_restore", "--list", stdin=src, stdout=self.log)
        with dump.open("rb") as src:
            self.compose("exec", "-T", "db", "pg_restore", "--file=/dev/null", stdin=src, timeout=900)
        with media.open("xb") as out:
            self.run("docker", "cp", f"{self.api}:/data/media/.", "-", stdout=out, timeout=900)
        # Compare every entry with the stopped app's bind mount. A successful
        # docker cp alone would not detect an empty or incorrectly mounted source.
        source = Path(self.media)
        files = {p.relative_to(source) for p in source.rglob("*") if p.is_file()}
        with tarfile.open(media) as tar:
            for entry in tar:
                require(entry.isdir() or entry.isfile(), "unexpected media entry")
                if entry.isfile():
                    relative = Path(entry.name)
                    require(relative in files, "unexpected media path")
                    files.remove(relative)
                    with (source / relative).open("rb") as original, tar.extractfile(entry) as saved:
                        require(
                            hashlib.file_digest(original, "sha256").digest()
                            == hashlib.file_digest(saved, "sha256").digest(),
                            "media backup mismatch",
                        )
        require(not files, "incomplete media backup")
        require(shutil.disk_usage(self.root).free > self.reserve, "low disk after backup")
        checksums = {}
        for path in (dump, media):
            with path.open("rb") as src:
                os.fsync(src.fileno())
                checksums[path.name] = hashlib.file_digest(src, "sha256").hexdigest()
        record(directory / "complete.json", checksums)

    def https(self, path):
        return self.run(
            "curl",
            "-q",
            "--noproxy",
            "*",
            "-fsS",
            "--max-time",
            "5",
            "--cacert",
            str(self.ca),
            "--resolve",
            f"tool-tracker.app:{self.https_port}:127.0.0.1",
            f"https://tool-tracker.app:{self.https_port}{path}",
            timeout=10,
        )

    def healthy(self, image):
        api, worker = self.container("api"), self.container("worker")
        deadline = time.monotonic() + self.health_timeout
        ready_since = None
        while time.monotonic() < deadline:
            for cid in (api, worker):
                state = self.inspect(cid, "{{.Image}} {{.State.Running}} {{.RestartCount}}")
                require(state == f"{image} true 0", "wrong image or unstable service")
            try:
                body = self.run(
                    "curl",
                    "-q",
                    "--noproxy",
                    "*",
                    "-fsS",
                    "--max-time",
                    "3",
                    f"http://127.0.0.1:{self.api_port}/healthz",
                    timeout=5,
                )
                started = b"Platform worker started" in self.run(
                    "docker", "logs", "--tail", "200", worker
                )
                if json.loads(body) == {"status": "ok"} and started:
                    ready_since = ready_since or time.monotonic()
                    if time.monotonic() - ready_since >= 5:
                        require(self.db == self.container("db"), "database container changed")
                        return
                else:
                    ready_since = None
            except (subprocess.CalledProcessError, json.JSONDecodeError):
                ready_since = None
            time.sleep(1)
        raise RuntimeError("API or worker did not stabilize")

    def restart(self, image):
        self.run("docker", "tag", image, self.live)
        self.compose(
            "up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "api", "worker"
        )
        self.healthy(image)

    def deploy(self, sha, run, digest):
        require(
            re.fullmatch(SHA, sha) and re.fullmatch(RUN, run) and re.fullmatch(r"[0-9a-f]{64}", digest),
            "invalid request",
        )
        self.live = f"{self.repository}:prod-local"
        image = f"{self.repository}:release-{sha}"
        state = self.root / ".deployment-sequence"
        with (self.root / ".deploy.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if state.exists():
                previous = json.loads(state.read_text())
                require(
                    re.fullmatch(RUN, previous["run"])
                    and re.fullmatch(SHA, previous["sha"])
                    and previous["status"] in ("ready", "rejected", "rolled-back"),
                    "inspect interrupted release first",
                )
                require(
                    int(run) > int(previous["run"])
                    or (run == previous["run"] and sha == previous["sha"]),
                    "stale release",
                )
            stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%fZ") + "-" + sha[:12]
            info = {"sha": sha, "run": run, "stamp": stamp}
            # Reserve the generation even on a failed upload. Interrupted cutovers stay latched.
            record(state, dict(info, status="rejected"))
            backups = self.root / "backups"
            backups.mkdir(mode=0o700, exist_ok=True)
            backups.chmod(0o700)
            directory = backups / stamp
            directory.mkdir(mode=0o700)
            with (
                (directory / "release.log").open("xb") as self.log,
                tempfile.TemporaryDirectory(dir=self.root) as scratch,
            ):
                require(self.web.is_dir() and not self.web.is_symlink(), "expected static directory")
                old_index = (self.web / "index.html").read_bytes()
                old = self.inspect(self.live, "{{.Id}}")
                self.check_stack(old)
                require(self.https("/") == old_index, "origin mismatch")
                require(shutil.disk_usage(self.root).free > 4 * GIB + self.reserve, "low disk")
                archive = Path(scratch) / "image.tar.gz"
                receive(archive, digest, image)
                # Finish locally if the SSH connection disappears during the maintenance window.
                signal.signal(signal.SIGHUP, signal.SIG_IGN)
                self.run("docker", "load", "-i", archive, stdout=self.log, timeout=600)
                archive.unlink()
                candidate = self.inspect(image, "{{.Id}}")
                require(
                    self.inspect(
                        candidate, '{{index .Config.Labels "org.opencontainers.image.revision"}}'
                    )
                    == sha
                    and self.inspect(candidate, "{{.Os}}/{{.Architecture}}") == "linux/amd64",
                    "wrong revision or platform",
                )
                require(self.inspect(self.live, "{{.Id}}") == old, "live tag changed")
                self.run("docker", "tag", old, f"{self.repository}:previous-{stamp}")
                staged = self.web.parent / f".tt-swap-{stamp}"
                staged.mkdir()
                index, asset = self.frontend(candidate, staged)
                info.update(old=old, candidate=candidate)
                record(state, dict(info, status="switching"))
                swapped = False
                stage = "backup"
                try:
                    self.compose("stop", "api", "worker")
                    self.backup(directory)
                    stage = "migration"
                    self.run("docker", "tag", candidate, self.live)
                    self.compose(
                        "run",
                        "--rm",
                        "--no-deps",
                        "-T",
                        "--pull",
                        "never",
                        "api",
                        "python",
                        "manage.py",
                        "migrate",
                        "--noinput",
                        stdout=self.log,
                        timeout=900,
                    )
                    stage = "startup"
                    self.restart(candidate)
                    stage = "frontend"
                    exchange(staged, self.web)
                    swapped = True
                    require(
                        self.https("/") == index
                        and self.https(asset) == (self.web / asset.lstrip("/")).read_bytes(),
                        "wrong frontend served",
                    )
                    record(state, dict(info, status="ready"))
                except Exception as error:
                    # A disconnected client must not prevent rollback.
                    try:
                        print(
                            f"Failed during {stage}. No database reversal. Inspect {stamp}.",
                            file=sys.stderr,
                        )
                    except OSError:
                        pass
                    # A timed-out Compose client may leave a running migration. Never race it.
                    if isinstance(error, subprocess.TimeoutExpired) and stage == "migration":
                        raise
                    if swapped:
                        exchange(staged, self.web)
                    self.restart(old)
                    require(self.https("/") == old_index, "static rollback failed")
                    status = "review" if stage == "migration" else "rolled-back"
                    record(state, dict(info, status=status))
                    print(
                        f"Previous app and static verified. Database NOT reversed. Status: {status}",
                        file=sys.stderr,
                    )
                    raise
        print(f"Deployed {sha} (run {run}). Recovery reference {stamp}")


if __name__ == "__main__":
    os.umask(0o077)
    require(os.geteuid() == 0 and len(sys.argv) == 4, "root and three arguments required")
    os.environ.clear()
    os.environ.update(PATH="/usr/sbin:/usr/bin:/sbin:/bin", HOME="/root", LANG="C.UTF-8")
    try:
        Release().deploy(*sys.argv[1:])
    except Exception as error:  # noqa: BLE001 - never print a traceback to public CI
        # Never forward arbitrary CLI errors, paths containing customer data or env to public CI.
        sys.exit(f"Release refused or failed ({type(error).__name__}). Check host release state/log.")
