"""Session token codec shared by every service (F-2, U-7.c, AC-5)."""

from __future__ import annotations

import time
import uuid

import pytest
from tb_common.session import SessionCodec
from tb_common.settings import SettingsError

SECRET = "k" * 40


def test_issue_and_verify_round_trip():
    """U-7.c: the token holds the user id and an expiry 7 days ahead."""
    codec = SessionCodec(SECRET)
    uid = uuid.uuid4()
    token, exp = codec.issue(uid, now=1_000_000)
    claims = codec.verify(token, now=1_000_001)
    assert claims is not None
    assert claims.user_id == uid
    assert exp == claims.expires_at == 1_000_000 + 7 * 24 * 3600


def test_ac5_expired_token_rejected():
    """AC-5: an expired token is rejected."""
    codec = SessionCodec(SECRET)
    token, _ = codec.issue(uuid.uuid4(), now=time.time() - 8 * 24 * 3600)
    assert codec.verify(token) is None


def test_ac5_tampered_token_rejected():
    """AC-5: changing the payload, the signature or the key invalidates the token."""
    codec = SessionCodec(SECRET)
    token, _ = codec.issue(uuid.uuid4())
    version, payload, sig = token.split(".")
    other_payload = SessionCodec(SECRET).issue(uuid.uuid4())[0].split(".")[1]
    assert codec.verify(f"{version}.{other_payload}.{sig}") is None
    assert codec.verify(f"{version}.{payload}.{sig[::-1]}") is None
    assert SessionCodec("x" * 40).verify(token) is None
    for junk in (None, "", "a.b", "v2.a.b", "v1..", "x" * 1000):
        assert codec.verify(junk) is None


def test_nf22_secret_required():
    """NF-22: no secret, no codec."""
    with pytest.raises(SettingsError):
        SessionCodec("")
    with pytest.raises(SettingsError):
        SessionCodec("short")


@pytest.mark.parametrize(
    "segment_to_replace",
    ["payload", "signature"],
)
def test_ac5_non_ascii_segment_rejected(segment_to_replace: str):
    """AC-5: a non-ASCII payload or signature is an invalid session, not an error."""
    codec = SessionCodec(SECRET)
    token, _ = codec.issue(uuid.uuid4(), now=1_000_000)
    version, payload, signature = token.split(".")
    if segment_to_replace == "payload":
        malformed = f"{version}.{payload}é.{signature}"
    else:
        malformed = f"{version}.{payload}.{signature[:-1]}ש"
    assert codec.verify(malformed, now=1_000_001) is None
    assert codec.verify(token, now=1_000_001) is not None
