"""Read-only, shared training library. Company uploads use UUID-prefixed keys."""

import json
import re
from pathlib import Path
from uuid import UUID

from backend_platform.api import define_http_endpoint, not_found
from cleanforce_identity.users.facade import current_identity
from django.conf import settings
from django.http import FileResponse, HttpRequest, HttpResponse, StreamingHttpResponse
from ninja import Router, Schema

from companies.access import require_member


class TrainingRouter(Router):
    # The platform calls a verb-named decorator. Ninja has no HEAD shortcut.
    def head(self, path, **kwargs):
        return self.api_operation(["HEAD"], path, **kwargs)


router = TrainingRouter(tags=["training"])
ASSET_PATH = "/companies/{company_id}/training/{revision}/{filename}"
TYPES = {
    "mp4": "video/mp4",
    "vtt": "text/vtt",
    "jpg": "image/jpeg",
    "ts": "video/mp2t",
    "m3u8": "application/vnd.apple.mpegurl",
}
LESSON = r"(?:0[1-9]|1[0-3])"


class TrainingLibrary(Schema):
    revision: str | None
    durations: list[int]
    hls: bool


def library(request: HttpRequest, company_id: UUID):
    require_member(current_identity(request), company_id, "company.read")
    try:
        manifest = (Path(settings.MEDIA_ROOT) / "training/current.json").read_text()
    except FileNotFoundError:
        return TrainingLibrary(revision=None, durations=[], hls=False)
    data = json.loads(manifest)
    revision = data["revision"]
    if not re.fullmatch("[a-f0-9]{64}", revision):
        raise not_found("Training library unavailable.")
    streams = Path(settings.MEDIA_ROOT) / "training/hls" / revision
    data["hls"] = streams.is_dir() and not streams.is_symlink() and not streams.parent.is_symlink()
    return TrainingLibrary.model_validate(data)


def byte_range(header, size):
    """One inclusive HTTP byte range, including open-ended and suffix requests."""
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header.strip(), re.IGNORECASE)
    if not match or not any(match.groups()):
        return None
    first, last = match.groups()
    start = int(first) if first else max(0, size - int(last))
    end = min(size - 1, int(last)) if first and last else size - 1
    return (start, end) if start <= end else None


def chunks(path, start, remaining):
    with path.open("rb") as stream:
        stream.seek(start)
        while remaining and (chunk := stream.read(min(remaining, 65536))):
            yield chunk
            remaining -= len(chunk)


def video_range(path, header, content_type):
    size = path.stat().st_size
    span = byte_range(header, size)
    if span is None:
        return HttpResponse(status=416, headers={"Content-Range": f"bytes */{size}"})
    start, end = span
    length = end - start + 1
    return StreamingHttpResponse(
        chunks(path, start, length),
        status=206,
        content_type=content_type,
        headers={"Content-Range": f"bytes {start}-{end}/{size}", "Content-Length": str(length)},
    )


def asset(request: HttpRequest, company_id: UUID, revision: str, filename: str):
    current = library(request, company_id)
    if revision != current.revision:
        raise not_found("Training file unavailable.")
    root = Path(settings.MEDIA_ROOT) / "training"
    if re.fullmatch(LESSON + r"\.(mp4|vtt|jpg)", filename):
        path = root / revision / filename
    elif current.hls and re.fullmatch(LESSON + r"(?:\.m3u8|-[0-9]{3}\.ts)", filename):
        path = root / "hls" / revision / filename
    else:
        raise not_found("Training file unavailable.")
    if path.is_symlink() or path.parent.is_symlink() or not path.is_file():
        raise not_found("Training file unavailable.")
    extension = filename.split(".")[1]
    seekable = extension in ("mp4", "ts")
    if request.method == "HEAD":
        response = HttpResponse(
            content_type=TYPES[extension], headers={"Content-Length": str(path.stat().st_size)}
        )
    elif seekable and "Range" in request.headers:
        response = video_range(path, request.headers["Range"], TYPES[extension])
    else:
        response = FileResponse(path.open("rb"), content_type=TYPES[extension])
    if seekable:
        response["Accept-Ranges"] = "bytes"
    response["Cache-Control"] = "private, no-store, no-transform"
    response["X-Content-Type-Options"] = "nosniff"
    return response


define_http_endpoint(
    router,
    method="get",
    path="/companies/{company_id}/training",
    endpoint=library,
    response=TrainingLibrary,
)
define_http_endpoint(
    router,
    method="get",
    path=ASSET_PATH,
    endpoint=asset,
    response=bytes,
)


def asset_headers(request: HttpRequest, company_id: UUID, revision: str, filename: str):
    return asset(request, company_id, revision, filename)


define_http_endpoint(
    router, method="head", path=ASSET_PATH, endpoint=asset_headers, response={200: None}
)
