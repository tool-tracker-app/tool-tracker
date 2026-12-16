"""Add a verified, immutable HLS rendition for the currently published lessons."""

import hashlib
import json
import os
import re
import sys
import tempfile
import zipfile
from pathlib import Path

LIMIT = 256 * 1024**2
HEADER = """#EXTM3U
#EXT-X-VERSION:6
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXT-X-INDEPENDENT-SEGMENTS
"""


def require(ok):
    if not ok:
        raise ValueError("Invalid or incomplete HLS bundle")


def assemble(archive, stage, current):
    expected = {"revision.txt"}
    with zipfile.ZipFile(archive) as z:
        require(sum(item.file_size for item in z.infolist()) <= LIMIT)
        require(z.read("revision.txt").decode() == current["revision"])
        require(len(current["durations"]) == 13)
        for number, duration in enumerate(current["durations"], 1):
            code = f"{number:02}"
            name = f"{code}.m3u8"
            expected.add(name)
            require(z.getinfo(name).file_size <= 65536)
            playlist = z.read(name).decode("ascii")
            require(
                playlist.startswith(HEADER) and playlist.endswith("#EXT-X-ENDLIST\n")
            )
            entries = (
                playlist.removeprefix(HEADER)
                .removesuffix("#EXT-X-ENDLIST\n")
                .splitlines()
            )
            require(0 < len(entries) <= 1200 and len(entries) % 2 == 0)
            total = 0
            for index in range(0, len(entries), 2):
                info, segment = entries[index : index + 2]
                match = re.fullmatch(r"#EXTINF:([0-6]\.[0-9]{6}),", info)
                require(match and 0 < float(match[1]) <= 6)
                total += float(match[1])
                require(segment == f"{code}-{index // 2:03}.ts")
                expected.add(segment)
                data = z.read(segment)
                require(data.startswith(b"\x47") and len(data) % 188 == 0)
                (stage / segment).write_bytes(data)
            require(abs(total - duration) < 0.6)
            (stage / name).write_bytes(playlist.encode("ascii"))
        require(len(z.namelist()) == len(expected) and set(z.namelist()) == expected)


def publish(source, digest, media):
    root = media / "training"
    require(root.is_dir() and not root.is_symlink())
    current = json.loads((root / "current.json").read_text())
    require(re.fullmatch("[a-f0-9]{64}", current["revision"]))
    streams = root / "hls"
    require(not streams.is_symlink())
    streams.mkdir(exist_ok=True)
    final = streams / current["revision"]
    require(not final.exists() and not final.is_symlink())
    with tempfile.TemporaryDirectory(dir=streams) as work:
        stage = Path(work) / "assets"
        stage.mkdir()
        archive = Path(work) / "hls.zip"
        with archive.open("xb") as out:
            while chunk := source.read(1024**2):
                require(out.tell() + len(chunk) <= LIMIT)
                out.write(chunk)
        with archive.open("rb") as fd:
            require(hashlib.file_digest(fd, "sha256").hexdigest() == digest)
        assemble(archive, stage, current)
        require(json.loads((root / "current.json").read_text()) == current)
        stage.rename(final)


if __name__ == "__main__":
    os.umask(0o077)
    publish(sys.stdin.buffer, sys.argv[1], Path(sys.argv[2]))
    print("Published HLS for 13 lessons.")
