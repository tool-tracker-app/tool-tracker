"""Build native HLS from a reviewed online ZIP, without touching the original MP4s."""

import hashlib
import subprocess
import sys
import tempfile
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def encode(source, output, code):
    subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-loglevel",
            "error",
            "-xerror",
            "-i",
            str(source),
            "-map",
            "0:v:0",
            "-map",
            "0:a:0",
            "-map_metadata",
            "-1",
            "-c:v",
            "libx264",
            "-threads",
            "4",
            "-preset",
            "veryfast",
            "-profile:v",
            "high",
            "-level:v",
            "4.0",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "18",
            "-maxrate",
            "4M",
            "-bufsize",
            "8M",
            "-r",
            "25",
            "-g",
            "50",
            "-keyint_min",
            "50",
            "-sc_threshold",
            "0",
            "-c:a",
            "aac",
            "-ar",
            "48000",
            "-ac",
            "2",
            "-b:a",
            "96k",
            "-af",
            "apad",
            "-shortest",
            "-f",
            "hls",
            "-hls_time",
            "6",
            "-hls_playlist_type",
            "vod",
            "-hls_flags",
            "independent_segments",
            "-hls_segment_filename",
            f"{code}-%03d.ts",
            f"{code}.m3u8",
        ],
        cwd=output,
        check=True,
    )
    print(f"Encoded {code}", flush=True)


def build(bundle, destination):
    with bundle.open("rb") as stream:
        revision = hashlib.file_digest(stream, "sha256").hexdigest()
    with tempfile.TemporaryDirectory() as work:
        folder = Path(work)
        output = folder / "hls"
        output.mkdir()
        with zipfile.ZipFile(bundle) as z, ThreadPoolExecutor(max_workers=4) as pool:
            jobs = []
            for i in range(1, 14):
                code = f"{i:02}"
                source = folder / f"{code}.mp4"
                source.write_bytes(z.read(source.name))
                jobs.append(pool.submit(encode, source, output, code))
            for job in jobs:
                job.result()
        with zipfile.ZipFile(destination, "x") as z:
            z.writestr("revision.txt", revision)
            for asset in sorted(output.iterdir()):
                z.write(asset, asset.name)


if __name__ == "__main__":
    build(Path(sys.argv[1]), Path(sys.argv[2]))
