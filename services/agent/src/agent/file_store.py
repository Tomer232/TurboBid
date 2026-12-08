"""Reading an uploaded file from S3, read-only, at the location listing-service hands out
(006 overview, section 4). Credentials come from the instance role (NF-22)."""

from __future__ import annotations

import logging
from typing import Any

import boto3
from botocore.exceptions import BotoCoreError, ClientError

log = logging.getLogger("agent.file_store")

MISSING_OBJECT_CODES = {"NoSuchKey", "NoSuchBucket", "404"}


class ObjectNotFound(LookupError):
    """The bucket or key does not exist."""


class StorageUnavailable(RuntimeError):
    """S3 was unreachable or refused the read."""


def s3_client(region: str) -> Any:
    return boto3.client("s3", region_name=region)


class FileStore:
    def __init__(self, s3: Any) -> None:
        self.s3 = s3

    def read(self, bucket: str, key: str, *, max_bytes: int | None = None) -> bytes:
        try:
            body = self.s3.get_object(Bucket=bucket, Key=key)["Body"]
            try:
                if max_bytes is None:
                    return body.read()
                data = body.read(max_bytes + 1)
                if len(data) > max_bytes:
                    raise ObjectNotFound(key)
                return data
            finally:
                body.close()
        except ClientError as error:
            code = error.response.get("Error", {}).get("Code")
            if code in MISSING_OBJECT_CODES:
                raise ObjectNotFound(key) from error
            log.warning("s3 read failed", extra={"error": code})
            raise StorageUnavailable(str(code)) from error
        except BotoCoreError as error:
            log.warning("s3 read failed", extra={"error": type(error).__name__})
            raise StorageUnavailable(type(error).__name__) from error
