"""Run as the API user under the release lock, with a reviewed online ZIP on stdin."""

import hashlib
import json
import os
import sys
import tempfile
import zipfile
from pathlib import Path

LIMIT = 256 * 1024**2
ASSETS = {f"{i:02}.{ext}" for i in range(1, 14) for ext in ("mp4", "jpg", "vtt")}


def require(ok):
    if not ok:
        raise ValueError("Invalid or incomplete training release")


def publish(source, digest, media):
    require(media.is_dir())
    root = media / "training"
    require(not root.is_symlink())
    root.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=root) as work:
        stage = Path(work) / "assets"
        stage.mkdir()
        archive = Path(work) / "bundle.zip"
        with archive.open("xb") as out:
            while chunk := source.read(1024**2):
                require(out.tell() + len(chunk) <= LIMIT)
                out.write(chunk)
        with archive.open("rb") as stream:
            require(hashlib.file_digest(stream, "sha256").hexdigest() == digest)
        with zipfile.ZipFile(archive) as z:
            require(
                len(z.namelist()) == 40
                and set(z.namelist()) == ASSETS | {"durations.json"}
            )
            require(sum(entry.file_size for entry in z.infolist()) <= LIMIT)
            require(z.getinfo("durations.json").file_size < 1024)
            durations = json.loads(z.read("durations.json"))
            require(isinstance(durations, list) and len(durations) == 13)
            require(all(type(d) is int and 0 < d < 3600 for d in durations))
            for name in sorted(ASSETS):
                data = z.read(name)
                if name.endswith(".vtt"):
                    require(data.startswith(b"WEBVTT") and b" --> " in data)
                    require("nelson" not in data.decode().lower())
                elif name.endswith(".jpg"):
                    require(data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9"))
                else:
                    require(data[4:8] == b"ftyp")
                (stage / name).write_bytes(data)
        final = root / digest
        if final.exists():
            require(
                not final.is_symlink() and {p.name for p in final.iterdir()} == ASSETS
            )
            for name in ASSETS:
                require(not (final / name).is_symlink())
                require((stage / name).read_bytes() == (final / name).read_bytes())
        else:
            stage.rename(final)
        pointer = Path(work) / "current.json"
        pointer.write_text(json.dumps({"revision": digest, "durations": durations}))
        pointer.replace(root / "current.json")


if __name__ == "__main__":
    os.umask(0o077)
    publish(sys.stdin.buffer, sys.argv[1], Path(sys.argv[2]))
    print("Published 13 lessons with posters and captions.")
