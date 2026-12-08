"""Reading an uploaded file: size limit, type from the first bytes, PDF page count."""

from __future__ import annotations

import hashlib
import io
from dataclasses import dataclass

from fastapi import UploadFile
from pypdf import PdfReader
from pypdf.errors import PyPdfError
from tb_common.errors import ProblemError

MIB = 1024 * 1024
READ_CHUNK_BYTES = 64 * 1024
# Room for the multipart boundaries and part headers around the file itself.
MULTIPART_OVERHEAD_BYTES = 64 * 1024


@dataclass(frozen=True)
class FileType:
    content_type: str
    extension: str
    signature: bytes


PDF = FileType("application/pdf", "pdf", b"%PDF-")
JPEG = FileType("image/jpeg", "jpg", b"\xff\xd8\xff")
PNG = FileType("image/png", "png", b"\x89PNG\r\n\x1a\n")


@dataclass(frozen=True)
class UploadedFile:
    data: bytes
    file_type: FileType
    sha256: str


def read_upload(
    upload: UploadFile,
    max_bytes: int,
    allowed: tuple[FileType, ...],
    *,
    too_large_code: str = "file_too_large",
    unsupported_code: str = "unsupported_file_type",
) -> UploadedFile:
    """The file's bytes, refused with 413 as soon as they pass `max_bytes` (NF-28), and its
    type decided from the first bytes, never from the name or declared type (D-2.a). The
    codes are the route's own (spec 024 SL-9 names its two differently)."""
    data = _read_at_most(upload, max_bytes, too_large_code)
    file_type = next((t for t in allowed if data.startswith(t.signature)), None)
    if file_type is None:
        raise ProblemError(415, unsupported_code, _unsupported_detail(allowed))
    return UploadedFile(data, file_type, hashlib.sha256(data).hexdigest())


def _read_at_most(upload: UploadFile, max_bytes: int, too_large_code: str) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while chunk := upload.file.read(READ_CHUNK_BYTES):
        total += len(chunk)
        if total > max_bytes:
            raise ProblemError(
                413, too_large_code, f"Files here are limited to {max_bytes // MIB} MB."
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _unsupported_detail(allowed: tuple[FileType, ...]) -> str:
    names = ", ".join(t.extension.upper() for t in allowed)
    return f"Only {names} files are accepted."


def count_pdf_pages(data: bytes) -> int:
    """The page count, or 415 when the PDF cannot be opened to count them (D-2.a)."""
    try:
        return len(PdfReader(io.BytesIO(data)).pages)
    # pypdf raises its own errors for most broken files, and plain ones for the rest.
    except (PyPdfError, ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise ProblemError(
            415, "unsupported_file_type", "The PDF cannot be opened to count its pages."
        ) from exc
