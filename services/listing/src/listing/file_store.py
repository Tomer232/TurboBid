"""The private S3 bucket that holds listing photos and documents (D-3, L-11)."""

from __future__ import annotations

import logging
import uuid
from collections.abc import Iterator
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from tb_common.errors import ProblemError

from listing.settings import Settings, required

log = logging.getLogger("listing.file_store")

READ_CHUNK_BYTES = 64 * 1024


def aws_client(service: str, settings: Settings) -> Any:
    """A boto3 client in the configured region. Credentials come from boto3's own chain."""
    return boto3.client(
        service,
        region_name=required(settings.aws_region, "AWS_REGION"),
        endpoint_url=settings.aws_endpoint_url,
    )


def document_key(listing_id: uuid.UUID, document_id: uuid.UUID, extension: str) -> str:
    return f"listings/{listing_id}/documents/{document_id}.{extension}"


def draft_file_key(draft_id: uuid.UUID, file_id: uuid.UUID, extension: str) -> str:
    """059G: a draft file's object. The listing the draft becomes reads it at this key."""
    return f"drafts/{draft_id}/files/{file_id}.{extension}"


def photo_key(listing_id: uuid.UUID, photo_id: uuid.UUID, extension: str) -> str:
    return f"listings/{listing_id}/photos/{photo_id}.{extension}"


class FileStore:
    def __init__(self, s3_client: Any, bucket: str) -> None:
        self.s3 = s3_client
        self.bucket = bucket

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.s3.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType=content_type)

    def read_chunks(self, key: str) -> Iterator[bytes]:
        """Opens the object now, so a missing object fails before a response has started;
        the bytes are then read chunk by chunk as the caller iterates."""
        body = self.s3.get_object(Bucket=self.bucket, Key=key)["Body"]
        return body.iter_chunks(READ_CHUNK_BYTES)

    def require_document(self, key: str) -> None:
        try:
            self.s3.head_object(Bucket=self.bucket, Key=key)
        except (BotoCoreError, ClientError) as exc:
            if isinstance(exc, ClientError) and exc.response["Error"]["Code"] in {
                "404",
                "NoSuchKey",
                "NotFound",
            }:
                raise ProblemError(
                    404, "document_file_missing", "Remove this document and upload the file again."
                ) from exc
            raise ProblemError(
                503, "document_storage_unavailable", "Document storage is unavailable."
            ) from exc

    def delete(self, key: str) -> None:
        self.s3.delete_object(Bucket=self.bucket, Key=key)

    def delete_or_log(self, key: str) -> None:
        """Delete an object whose row is gone or was never written. A failure leaves an
        orphan object behind, so it is logged with the key for a manual clean-up."""
        try:
            self.delete(key)
        except (BotoCoreError, ClientError):
            log.exception("could not delete object", extra={"s3_key": key})
