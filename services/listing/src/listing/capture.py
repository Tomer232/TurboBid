"""052: read only the camera's original capture time, before image conversion."""

import io
import re
import struct
import warnings
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from PIL import ExifTags, Image

ISRAEL = ZoneInfo("Asia/Jerusalem")


def original_time(value: object, offset: object) -> datetime | None:
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}:[0-9]{2}:[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}", value
    ):
        return None
    pattern = "%Y:%m:%d %H:%M:%S"
    try:
        if offset is not None:
            if not isinstance(offset, str) or not re.fullmatch(
                r"[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00)", offset
            ):
                return None
            return datetime.strptime(value + offset, pattern + "%z").astimezone(UTC)
        local = datetime.strptime(value, pattern).replace(tzinfo=ISRAEL)
        # Both skipped and repeated wall-clock times have two possible offsets.
        if local.utcoffset() != local.replace(fold=1).utcoffset():
            return None
        return local.astimezone(UTC)
    except (ValueError, OverflowError):
        return None


def capture_time(data: bytes, uploaded: datetime) -> datetime | None:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            with Image.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP")) as image:
                exif = image.getexif()
                fields = exif.get_ifd(ExifTags.IFD.Exif)
                times = {
                    original_time(tags[36867], tags.get(36881, exif.get(36881)))
                    for tags in (fields, exif)
                    if 36867 in tags
                }
                if len(times) != 1:
                    return None
                captured = times.pop()
                if captured is None or captured > uploaded:
                    return None
                image.verify()
                return captured
    except (
        OSError,
        ValueError,
        TypeError,
        SyntaxError,
        IndexError,
        KeyError,
        AttributeError,
        OverflowError,
        struct.error,
        Warning,
        Image.DecompressionBombError,
    ):
        # Malformed image plugins can raise several parser-specific errors. Metadata
        # is optional and exceptions may contain private values.
        return None
