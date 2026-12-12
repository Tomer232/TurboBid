"""Documents: D-1 to D-3, D-14, D-15, D-list, D-orphan (spec 003 AC-1 to AC-10)."""

from __future__ import annotations

import hashlib
import uuid

import pytest
from listing.documents import MAX_DOCUMENT_BYTES
from listing.models import Document, Outbox
from listing_testkit import (
    FILES_BUCKET,
    add_document,
    add_photo,
    close_now,
    create_listing,
    jpeg_bytes,
    make_live,
    object_keys,
    pdf_bytes,
    png_bytes,
    sign_up,
    transition,
    upload,
)
from sqlalchemy import select, text


def _draft(client, add_vehicle) -> str:
    add_vehicle()
    sign_up(client)
    return create_listing(client)["id"]


def _document_events(db, event_type: str) -> list[Outbox]:
    return list(db.scalars(select(Outbox).where(Outbox.event_type == event_type)))


@pytest.mark.parametrize(
    ("data", "filename", "content_type", "extension", "pages"),
    [
        (pdf_bytes(pages=3), "licence.pdf", "application/pdf", "pdf", 3),
        (jpeg_bytes(), "odometer.jpg", "image/jpeg", "jpg", None),
        (png_bytes(), "claims.png", "image/png", "png", None),
    ],
)
def test_ac1_valid_files_upload(
    client, add_vehicle, aws, db, data, filename, content_type, extension, pages
):
    """AC-1 / D-1.a / D-3.a: PDF, JPG and PNG upload with 201; the object is under the
    expected key and the row has the right type, size, page count and hash."""
    lid = _draft(client, add_vehicle)
    resp = upload(client, lid, "documents", data, filename, "application/octet-stream")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["original_filename"] == filename
    assert body["content_type"] == content_type
    assert body["size_bytes"] == len(data)
    assert body["page_count"] == pages
    assert body["status"] == "uploaded"
    row = db.get(Document, uuid.UUID(body["id"]))
    key = f"listings/{lid}/documents/{body['id']}.{extension}"
    assert row.s3_key == key
    assert row.content_type == content_type
    assert row.size_bytes == len(data)
    assert row.page_count == pages
    assert row.sha256 == hashlib.sha256(data).hexdigest()
    stored = aws.s3.get_object(Bucket=FILES_BUCKET, Key=key)
    assert stored["Body"].read() == data
    assert stored["ContentType"] == content_type


def test_ac2_type_comes_from_first_bytes(client, add_vehicle, aws):
    """AC-2 / D-2.a: a text file named .pdf with a PDF content type is 415; a real PNG
    named .pdf is stored as a PNG."""
    lid = _draft(client, add_vehicle)
    text_file = upload(
        client, lid, "documents", b"just some text, not a PDF", "fake.pdf", "application/pdf"
    )
    assert text_file.status_code == 415
    assert text_file.json()["code"] == "unsupported_file_type"
    png_named_pdf = upload(client, lid, "documents", png_bytes(), "scan.pdf", "application/pdf")
    assert png_named_pdf.status_code == 201, png_named_pdf.text
    body = png_named_pdf.json()
    assert body["content_type"] == "image/png"
    assert body["page_count"] is None
    assert object_keys(aws.s3, f"listings/{lid}/documents/") == [
        f"listings/{lid}/documents/{body['id']}.png"
    ]


def test_ac2_pdf_that_cannot_be_opened_is_unsupported(client, add_vehicle):
    """AC-2 / D-2.a: PDF magic bytes on a file pypdf cannot open is 415, not stored."""
    lid = _draft(client, add_vehicle)
    resp = add_document(client, lid, b"%PDF-1.7\nthis is not really a pdf")
    assert resp.status_code == 415
    assert resp.json()["code"] == "unsupported_file_type"


def test_ac3_document_over_10_mb_is_413_and_not_stored(client, add_vehicle, aws):
    """AC-3 / D-1.a / NF-28: a document over 10 MB is 413 file_too_large and nothing
    reaches S3, whether it is just over or far over the limit."""
    lid = _draft(client, add_vehicle)
    just_over = pdf_bytes() + b"\0" * (MAX_DOCUMENT_BYTES + 1 - len(pdf_bytes()))
    far_over = b"\0" * (MAX_DOCUMENT_BYTES * 2)
    for data in (just_over, far_over):
        resp = add_document(client, lid, data)
        assert resp.status_code == 413, resp.text
        assert resp.json()["code"] == "file_too_large"
    assert object_keys(aws.s3, f"listings/{lid}/documents/") == []


def test_ac3_document_of_exactly_10_mb_is_accepted(client, add_vehicle):
    """D-1.a: the limit itself is allowed."""
    lid = _draft(client, add_vehicle)
    data = png_bytes() + b"\0" * (MAX_DOCUMENT_BYTES - len(png_bytes()))
    assert add_document(client, lid, data, "big.png").status_code == 201


def test_037b_ac21_pdf_limit(client, add_vehicle, aws) -> None:
    """SR-3, D-1: accept schedules up to 20 pages."""
    lid = _draft(client, add_vehicle)
    resp = add_document(client, lid, pdf_bytes(pages=21))
    assert resp.status_code == 422
    assert resp.json()["code"] == "too_many_pages"
    assert resp.json()["max_pages"] == 20
    assert object_keys(aws.s3, f"listings/{lid}/documents/") == []
    assert add_document(client, lid, pdf_bytes(pages=11)).status_code == 201
    assert add_document(client, lid, pdf_bytes(pages=20)).status_code == 201


def test_ac4_eleventh_document_and_duplicates_are_409(client, add_vehicle):
    """AC-4 / D-1.a / D-dup: the 11th document is 409 too_many_documents; the same bytes
    twice is 409 duplicate_document."""
    lid = _draft(client, add_vehicle)
    first = add_document(client, lid, pdf_bytes(seed=0))
    assert first.status_code == 201
    again = add_document(client, lid, pdf_bytes(seed=0), "same-bytes-new-name.pdf")
    assert again.status_code == 409
    assert again.json()["code"] == "duplicate_document"
    for seed in range(1, 10):
        assert add_document(client, lid, pdf_bytes(seed=seed)).status_code == 201
    eleventh = add_document(client, lid, pdf_bytes(seed=10))
    assert eleventh.status_code == 409
    assert eleventh.json()["code"] == "too_many_documents"
    assert len(client.get(f"/api/v1/listings/{lid}/documents").json()["items"]) == 10


def test_dup_same_file_on_another_listing_is_fine(client, add_vehicle):
    """D-dup is per listing: the same file may back two different listings."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    a = create_listing(client, "1111111")["id"]
    b = create_listing(client, "2222222")["id"]
    assert add_document(client, a, pdf_bytes()).status_code == 201
    assert add_document(client, b, pdf_bytes()).status_code == 201


def test_ac5_non_seller_gets_403(client, make_client, add_vehicle):
    """AC-5 / D-up / NF-24: a non-seller gets 403 not_owner on document upload, list and
    delete, and on photo upload and delete."""
    lid = _draft(client, add_vehicle)
    document_id = add_document(client, lid, pdf_bytes()).json()["id"]
    photo_id = add_photo(client, lid, png_bytes(seed=7)).json()["id"]
    other = make_client()
    sign_up(other)
    responses = [
        add_document(other, lid, pdf_bytes(seed=1)),
        other.get(f"/api/v1/listings/{lid}/documents"),
        other.delete(f"/api/v1/listings/{lid}/documents/{document_id}"),
        add_photo(other, lid, png_bytes(seed=8)),
        other.delete(f"/api/v1/listings/{lid}/photos/{photo_id}"),
    ]
    for resp in responses:
        assert resp.status_code == 403, resp.text
        assert resp.json()["code"] == "not_owner"


def test_documents_need_a_session_and_a_listing(client, make_client, add_vehicle):
    """D-up / D-list: 401 without a session; 404 listing_not_found for an unknown listing."""
    lid = _draft(client, add_vehicle)
    anon = make_client()
    assert add_document(anon, lid, pdf_bytes()).status_code == 401
    assert anon.get(f"/api/v1/listings/{lid}/documents").status_code == 401
    missing = uuid.uuid4()
    for resp in (
        add_document(client, str(missing), pdf_bytes()),
        client.get(f"/api/v1/listings/{missing}/documents"),
    ):
        assert resp.status_code == 404
        assert resp.json()["code"] == "listing_not_found"


def test_ac6_upload_to_checking_or_closed_is_409(client, add_vehicle, engine):
    """AC-6 / D-up: upload to a checking listing is 409 listing_busy; to a closed one,
    409 listing_not_editable. check_failed is allowed."""
    lid = _draft(client, add_vehicle)
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202
    busy = add_document(client, lid, pdf_bytes())
    assert busy.status_code == 409
    assert busy.json()["code"] == "listing_busy"
    transition(client, lid, "check_failed")
    assert add_document(client, lid, pdf_bytes(seed=1)).status_code == 201
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202
    transition(client, lid, "live")
    close_now(client, engine, lid)
    closed = add_document(client, lid, pdf_bytes(seed=2))
    assert closed.status_code == 409
    assert closed.json()["code"] == "listing_not_editable"


def test_ac7_upload_to_live_emits_document_added_and_draft_emits_nothing(client, add_vehicle, db):
    """AC-7 / D-14.a: upload to a live listing leaves one document.added outbox row;
    upload to a draft leaves none."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    draft = create_listing(client, "1111111")["id"]
    assert add_document(client, draft, pdf_bytes()).status_code == 201
    assert _document_events(db, "document.added") == []

    live = make_live(client, "2222222")["id"]
    resp = client.post(
        f"/api/v1/listings/{live}/documents",
        files={"file": ("licence.pdf", pdf_bytes(seed=1), "application/pdf")},
        headers={"X-Request-Id": "req-ac7"},
    )
    assert resp.status_code == 201
    events = _document_events(db, "document.added")
    assert len(events) == 1
    payload = events[0].payload
    assert set(payload) == {
        "event_id",
        "listing_id",
        "document_id",
        "request_id",
        "occurred_at",
        "document_check_attempt",
    }
    assert payload["document_check_attempt"] == resp.json()["check_attempt"] == 1
    assert payload["listing_id"] == live
    assert payload["document_id"] == resp.json()["id"]
    assert payload["request_id"] == "req-ac7"
    assert payload["event_id"] == str(events[0].id)
    assert events[0].sent_at is None


def test_ac8_database_failure_after_s3_write_removes_the_object(
    client, add_vehicle, aws, engine, db
):
    """AC-8 / D-orphan: if the database write fails after the S3 write, the object is gone
    afterwards and the response is a 5xx problem."""
    lid = _draft(client, add_vehicle)
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE FUNCTION listing.fail_documents() RETURNS trigger LANGUAGE plpgsql AS "
                "$$ BEGIN RAISE EXCEPTION 'documents unavailable (test)'; END $$"
            )
        )
        conn.execute(
            text(
                "CREATE TRIGGER fail_documents BEFORE INSERT ON listing.documents "
                "FOR EACH ROW EXECUTE FUNCTION listing.fail_documents()"
            )
        )
    try:
        resp = add_document(client, lid, pdf_bytes())
    finally:
        with engine.begin() as conn:
            conn.execute(text("DROP TRIGGER fail_documents ON listing.documents"))
            conn.execute(text("DROP FUNCTION listing.fail_documents()"))
    assert resp.status_code >= 500
    assert resp.headers["content-type"].startswith("application/problem+json")
    assert resp.json()["code"] == "internal_error"
    assert object_keys(aws.s3, f"listings/{lid}/documents/") == []
    assert db.scalars(select(Document)).all() == []


def test_d_orphan_failed_cleanup_is_logged_with_the_key(app, caplog):
    """D-orphan: when deleting the orphan object also fails, the key is logged."""
    store = app.state.file_store
    original_bucket = store.bucket
    store.bucket = "bucket-that-does-not-exist"
    try:
        with caplog.at_level("ERROR", logger="listing.file_store"):
            store.delete_or_log("listings/x/documents/y.pdf")
    finally:
        store.bucket = original_bucket
    record = next(r for r in caplog.records if r.message == "could not delete object")
    assert record.s3_key == "listings/x/documents/y.pdf"


def test_d_list_returns_the_sellers_documents(client, add_vehicle):
    """D-list: id, original file name, content type, size, pages, status, upload time."""
    lid = _draft(client, add_vehicle)
    a = add_document(client, lid, pdf_bytes(pages=2), "רישיון רכב.pdf").json()
    b = add_document(client, lid, jpeg_bytes(), "odometer.jpg").json()
    items = client.get(f"/api/v1/listings/{lid}/documents").json()["items"]
    assert [item["id"] for item in items] == [a["id"], b["id"]]
    assert set(items[0]) == {
        "id",
        "original_filename",
        "content_type",
        "size_bytes",
        "page_count",
        "status",
        "created_at",
        "document_type",
        "issue_date",
        "issue_date_found",
        "unreadable_reason",
        "licence_issue",
        "summary",
        "facts",
        "check_status",
        "check_attempt",
        "check_failure",
        "prior_result",
    }
    assert items[0]["original_filename"] == "רישיון רכב.pdf"  # stored exactly as given
    assert items[0]["page_count"] == 2
    assert items[0]["licence_issue"] is None


def test_ac9_no_bucket_key_or_bytes_in_public_responses(client, make_client, add_vehicle, aws):
    """AC-9 / D-3.a / D-12: no public response from this spec's routes contains the bucket
    or an S3 key, and no public route returns a document's bytes. The internal list does
    return s3_bucket and s3_key."""
    add_vehicle()
    sign_up(client)
    listing = make_live(client)
    lid = listing["id"]
    document = add_document(client, lid, pdf_bytes()).json()
    photo = add_photo(client, lid, png_bytes(seed=3)).json()
    keys = object_keys(aws.s3)
    assert keys  # the objects exist, so a leak would be visible
    anon = make_client()
    public = [
        document,
        photo,
        client.get(f"/api/v1/listings/{lid}/documents").json(),
        client.get(f"/api/v1/listings/{lid}").json(),
        anon.get(f"/api/v1/listings/{lid}").json(),
        anon.get("/api/v1/listings").json(),
        client.get("/api/v1/users/me/listings").json(),
    ]
    for body in public:
        text_of = str(body)
        assert FILES_BUCKET not in text_of
        assert "s3_key" not in text_of
        for key in keys:
            assert key not in text_of
    # No public route serves a document: the only file route is photos, and it does not
    # know document ids.
    assert anon.get(f"/api/v1/listings/{lid}/documents/{document['id']}").status_code == 405
    assert client.get(f"/api/v1/listings/{lid}/photos/{document['id']}").status_code == 404
    public_reads = [
        path
        for path, operations in client.app.openapi()["paths"].items()
        if path.startswith("/api/v1") and "get" in operations
    ]
    assert not any("document_id" in path for path in public_reads)

    internal = client.get(f"/internal/v1/listings/{lid}/documents")
    assert internal.status_code == 200
    item = internal.json()["items"][0]
    assert item["id"] == document["id"]
    assert item["s3_bucket"] == FILES_BUCKET
    assert item["s3_key"] == f"listings/{lid}/documents/{document['id']}.pdf"
    missing = client.get(f"/internal/v1/listings/{uuid.uuid4()}/documents")
    assert missing.status_code == 404
    assert missing.json()["code"] == "listing_not_found"


def test_ac10_delete_removes_row_and_object_and_announces_on_live(client, add_vehicle, aws, db):
    """AC-10 / D-15.a: delete removes the row and the object; on a live listing it leaves
    one document.removed outbox row, on a draft none."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    draft = create_listing(client, "1111111")["id"]
    draft_doc = add_document(client, draft, pdf_bytes()).json()["id"]
    assert client.delete(f"/api/v1/listings/{draft}/documents/{draft_doc}").status_code == 204
    assert _document_events(db, "document.removed") == []

    live = make_live(client, "2222222")["id"]
    document_id = add_document(client, live, pdf_bytes(seed=1)).json()["id"]
    resp = client.delete(f"/api/v1/listings/{live}/documents/{document_id}")
    assert resp.status_code == 204
    db.expire_all()
    assert db.get(Document, uuid.UUID(document_id)) is None
    assert object_keys(aws.s3, f"listings/{live}/documents/") == []
    assert object_keys(aws.s3, f"listings/{draft}/documents/") == []
    events = _document_events(db, "document.removed")
    assert len(events) == 1
    assert events[0].payload["document_id"] == document_id
    assert events[0].payload["listing_id"] == live
    assert set(events[0].payload) == {
        "event_id",
        "listing_id",
        "document_id",
        "request_id",
        "occurred_at",
    }


def test_050_delete_after_a_failed_check_announces_the_removal(client, add_vehicle, db):
    """043 RT-1: a failed check may have read the document, so deleting it from a
    check_failed listing leaves one document.removed row."""
    add_vehicle("1111111")
    sign_up(client)
    listing_id = create_listing(client, "1111111")["id"]
    document_id = add_document(client, listing_id, pdf_bytes()).json()["id"]
    assert client.post(f"/api/v1/listings/{listing_id}/submit").status_code == 202
    assert transition(client, listing_id, "check_failed").status_code == 200

    resp = client.delete(f"/api/v1/listings/{listing_id}/documents/{document_id}")
    assert resp.status_code == 204
    [event] = _document_events(db, "document.removed")
    assert (event.payload["listing_id"], event.payload["document_id"]) == (listing_id, document_id)


def test_d15_delete_status_rules_and_unknown_ids(client, add_vehicle, engine):
    """D-15.a: delete follows the upload statuses; an unknown document is 404."""
    lid = _draft(client, add_vehicle)
    document_id = add_document(client, lid, pdf_bytes()).json()["id"]
    unknown = client.delete(f"/api/v1/listings/{lid}/documents/{uuid.uuid4()}")
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "document_not_found"
    no_listing = client.delete(f"/api/v1/listings/{uuid.uuid4()}/documents/{document_id}")
    assert no_listing.status_code == 404
    assert no_listing.json()["code"] == "document_not_found"
    client.post(f"/api/v1/listings/{lid}/submit")
    busy = client.delete(f"/api/v1/listings/{lid}/documents/{document_id}")
    assert busy.status_code == 409
    assert busy.json()["code"] == "listing_busy"
    transition(client, lid, "live")
    close_now(client, engine, lid)
    closed = client.delete(f"/api/v1/listings/{lid}/documents/{document_id}")
    assert closed.status_code == 409
    assert closed.json()["code"] == "listing_not_editable"
