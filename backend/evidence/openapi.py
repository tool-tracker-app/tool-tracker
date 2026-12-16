"""Describe streamed files for the pinned CleanForce HTTP endpoint adapter.

Its define_http_endpoint API exposes JSON response schemas only. Keep this
transport adaptation here until that adapter exposes binary response metadata.
"""

PHOTO_MEDIA_TYPES = ("image/png", "image/jpeg", "image/webp")


def describe_streams(api):
    original = api.get_openapi_schema

    def get_schema(*args, **kwargs):
        document = original(*args, **kwargs)
        for path, operations in document["paths"].items():
            if path.endswith("/companies/{company_id}/files/{file_id}"):
                responses = operations["get"]["responses"]
                response = responses.get(200) or responses["200"]
                response["content"] = {
                    media: {"schema": {"type": "string", "format": "binary"}}
                    for media in PHOTO_MEDIA_TYPES
                }
            if path.endswith("/training/{revision}/{filename}"):
                responses = operations["get"]["responses"]
                response = responses.get(200) or responses["200"]
                binary = {"schema": {"type": "string", "format": "binary"}}
                response["content"] = dict.fromkeys(
                    (
                        "video/mp4",
                        "text/vtt",
                        "image/jpeg",
                        "video/mp2t",
                        "application/vnd.apple.mpegurl",
                    ),
                    binary,
                )
                responses[206] = {
                    "description": "Partial content",
                    "content": {"video/mp4": binary, "video/mp2t": binary},
                }
                responses[416] = {"description": "Range not satisfiable"}
        return document

    api.get_openapi_schema = get_schema
