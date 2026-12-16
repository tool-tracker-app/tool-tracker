import json

import pytest

REVISION = "f" * 64


@pytest.fixture
def training(settings, tmp_path, world):
    settings.MEDIA_ROOT = tmp_path
    root = tmp_path / "training"
    folder = root / REVISION
    folder.mkdir(parents=True)
    (folder / "01.mp4").write_bytes(b"0123456789")
    (folder / "01.vtt").write_bytes(b"WEBVTT")
    (folder / "01.jpg").write_bytes(b"poster")
    (folder / "02.mp4").symlink_to(folder / "01.mp4")
    (root / "current.json").write_text(json.dumps({"revision": REVISION, "durations": [90] * 13}))
    return f"/api/companies/{world.company.pk}/training"


def test_pending_and_published_library(api_client, training, settings):
    assert api_client.get(training).json() == {
        "revision": REVISION,
        "durations": [90] * 13,
        "hls": False,
    }
    (settings.MEDIA_ROOT / "training/current.json").unlink()
    assert api_client.get(training).json() == {"revision": None, "durations": [], "hls": False}
    assert api_client.get(f"{training}/{REVISION}/01.mp4").status_code == 404


def test_membership_required_for_each_request(client, api_client, world, training):
    for suffix in ("", *(f"/{REVISION}/01.{ext}" for ext in ("mp4", "jpg", "vtt"))):
        assert client.get(training + suffix).status_code in (401, 403)
        other = f"/api/companies/{world.other_company.pk}/training"
        assert api_client.get(other + suffix).status_code == 403
    world.member.access_state = "suspended"
    world.member.save()
    assert api_client.get(f"{training}/{REVISION}/01.mp4", HTTP_RANGE="bytes=1-").status_code == 403


def test_only_published_assets(api_client, training):
    for name, mime, body in (
        ("01.mp4", "video/mp4", b"0123456789"),
        ("01.vtt", "text/vtt", b"WEBVTT"),
        ("01.jpg", "image/jpeg", b"poster"),
    ):
        response = api_client.get(f"{training}/{REVISION}/{name}")
        assert response.status_code == 200
        assert response["Content-Type"] == mime
        assert "no-store" in response["Cache-Control"]
        assert b"".join(response.streaming_content) == body
    for name in ("00.mp4", "02.mp4", "14.vtt", "01.txt", "current.json", "01.mp4.bak"):
        assert api_client.get(f"{training}/{REVISION}/{name}").status_code == 404
    assert api_client.get(f"{training}/{'a' * 64}/01.mp4").status_code == 404


def test_video_seeking(api_client, training):
    url = f"{training}/{REVISION}/01.mp4"
    for header, span, data in (
        ("0-1", "0-1", b"01"),
        ("2-4", "2-4", b"234"),
        ("0-18446744073709551615", "0-9", b"0123456789"),
        ("8-", "8-9", b"89"),
        ("-3", "7-9", b"789"),
        ("9-200", "9-9", b"9"),
    ):
        response = api_client.get(url, HTTP_RANGE="bytes=" + header)
        assert response.status_code == 206
        assert response["Content-Range"] == f"bytes {span}/10"
        assert response["Accept-Ranges"] == "bytes"
        assert "no-transform" in response["Cache-Control"]
        assert int(response["Content-Length"]) == len(data)
        assert b"".join(response.streaming_content) == data
    for invalid in ("10-", "-", "3-1", "-0", "0-1,3-4", "bad"):
        response = api_client.get(url, HTTP_RANGE="bytes=" + invalid)
        assert response.status_code == 416
        assert response["Content-Range"] == "bytes */10"


def test_media_metadata_probes_share_access_checks(client, api_client, world, training):
    url = f"{training}/{REVISION}/01.mp4"
    assert client.head(url).status_code in (401, 403)
    assert (
        api_client.head(
            f"/api/companies/{world.other_company.pk}/training/{REVISION}/01.mp4"
        ).status_code
        == 403
    )
    assert api_client.head(f"{training}/{REVISION}/02.mp4").status_code == 404
    response = api_client.head(url, HTTP_RANGE="bytes=0-1")
    assert response.status_code == 200
    assert response.content == b""
    assert response["Content-Type"] == "video/mp4"
    assert response["Content-Length"] == "10"
    assert response["Accept-Ranges"] == "bytes"
    assert "no-store" in response["Cache-Control"]


def test_native_streams_require_active_membership_and_current_rendition(
    client, api_client, world, training, settings
):
    folder = settings.MEDIA_ROOT / "training/hls" / REVISION
    folder.mkdir(parents=True)
    (folder / "01.m3u8").write_bytes(b"#EXTM3U\n01-000.ts\n")
    (folder / "01-000.ts").write_bytes(b"segment")
    (folder / "01-001.ts").symlink_to(folder / "01-000.ts")
    assert api_client.get(training).json()["hls"] is True
    base = f"{training}/{REVISION}"
    for name, mime in (("01.m3u8", "application/vnd.apple.mpegurl"), ("01-000.ts", "video/mp2t")):
        url = f"{base}/{name}"
        assert client.get(url).status_code in (401, 403)
        assert (
            api_client.get(
                url.replace(str(world.company.pk), str(world.other_company.pk))
            ).status_code
            == 403
        )
        response = api_client.get(url)
        assert response["Content-Type"] == mime
        assert "no-store" in response["Cache-Control"]
        assert b"".join(response.streaming_content) == (folder / name).read_bytes()
    response = api_client.get(f"{base}/01-000.ts", HTTP_RANGE="bytes=0-1")
    assert response.status_code == 206 and response["Content-Type"] == "video/mp2t"
    assert b"".join(response.streaming_content) == b"se"
    for name in ("01-001.ts", "01-0000.ts", "14.m3u8", "01.ts", "01-000.ts.bak"):
        assert api_client.get(f"{base}/{name}").status_code == 404
    assert api_client.get(f"{training}/{'a' * 64}/01-000.ts").status_code == 404
    folder.rename(folder.with_name("withdrawn"))
    assert api_client.get(training).json()["hls"] is False
    assert api_client.get(f"{base}/01.m3u8").status_code == 404
    assert api_client.head(f"{base}/01.mp4").status_code == 200
