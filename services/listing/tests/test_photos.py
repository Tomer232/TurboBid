"""Photos: L-11.a to L-11.e (spec 003 AC-16 to AC-20)."""

from __future__ import annotations

import uuid

from listing.models import Listing, Outbox
from listing.photos import MAX_PHOTO_BYTES
from listing_testkit import (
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
from sqlalchemy import select


def _draft_without_photo(client, add_vehicle, plate: str = "1234567") -> str:
    add_vehicle(plate)
    sign_up(client)
    return create_listing(client, plate, with_photo=False)["id"]


def _photo_ids(listing_json: dict) -> list[str]:
    return [photo["id"] for photo in listing_json["photos"]]


def test_ac16_photo_upload_listing_and_bytes(client, add_vehicle, aws):
    """AC-16 / L-11.a / L-11.c: a photo uploads with 201, appears in the listing's photos,
    and its url returns the same bytes with the right content type."""
    lid = _draft_without_photo(client, add_vehicle)
    data = jpeg_bytes(seed=1)
    resp = upload(client, lid, "photos", data, "front.jpeg", "application/octet-stream")
    assert resp.status_code == 201, resp.text
    photo = resp.json()
    assert photo["content_type"] == "image/jpeg"
    assert photo["size_bytes"] == len(data)
    assert photo["url"] == f"/api/v1/listings/{lid}/photos/{photo['id']}"
    assert object_keys(aws.s3, f"listings/{lid}/photos/") == [
        f"listings/{lid}/photos/{photo['id']}.jpg"
    ]
    listing = client.get(f"/api/v1/listings/{lid}").json()
    assert listing["photos"] == [{"id": photo["id"], "url": photo["url"]}]
    image = client.get(photo["url"])
    assert image.status_code == 200
    assert image.content == data
    assert image.headers["content-type"] == "image/jpeg"


def test_ac16_ninth_photo_is_409(client, add_vehicle):
    """AC-16 / L-11.a: a 9th photo is 409 too_many_photos."""
    lid = _draft_without_photo(client, add_vehicle)
    for seed in range(8):
        assert add_photo(client, lid, png_bytes(seed)).status_code == 201
    ninth = add_photo(client, lid, png_bytes(8))
    assert ninth.status_code == 409
    assert ninth.json()["code"] == "too_many_photos"


def test_ac16_photo_over_5_mb_is_413(client, add_vehicle, aws):
    """AC-16 / L-11.a / NF-28: a photo over 5 MB is 413 file_too_large and is not stored."""
    lid = _draft_without_photo(client, add_vehicle)
    for size in (MAX_PHOTO_BYTES + 1, MAX_PHOTO_BYTES * 3):
        data = png_bytes() + b"\0" * (size - len(png_bytes()))
        resp = add_photo(client, lid, data)
        assert resp.status_code == 413
        assert resp.json()["code"] == "file_too_large"
    assert object_keys(aws.s3, f"listings/{lid}/photos/") == []


def test_ac16_pdf_as_photo_is_415(client, add_vehicle, aws):
    """AC-16 / L-11.a: a PDF sent as a photo (even named .png) is 415."""
    lid = _draft_without_photo(client, add_vehicle)
    resp = upload(client, lid, "photos", pdf_bytes(), "car.png", "image/png")
    assert resp.status_code == 415
    assert resp.json()["code"] == "unsupported_file_type"
    assert object_keys(aws.s3, f"listings/{lid}/photos/") == []


def test_ac17_submit_needs_a_photo(client, add_vehicle, db):
    """AC-17 / L-11.b: submit on a draft with no photo is 409 photo_required, the listing
    stays draft and no outbox row is written; with one photo it is 202. The same holds for
    a retry from check_failed."""
    lid = _draft_without_photo(client, add_vehicle)
    refused = client.post(f"/api/v1/listings/{lid}/submit")
    assert refused.status_code == 409
    assert refused.json()["code"] == "photo_required"
    db.expire_all()
    assert db.get(Listing, uuid.UUID(lid)).status == "draft"
    # Only sign-up's user.created (spec 009 NA-1): nothing from the refused submit.
    assert db.scalars(select(Outbox).where(Outbox.event_type != "user.created")).all() == []

    photo_id = add_photo(client, lid).json()["id"]
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202

    transition(client, lid, "check_failed")
    assert client.delete(f"/api/v1/listings/{lid}/photos/{photo_id}").status_code == 204
    retry = client.post(f"/api/v1/listings/{lid}/submit")
    assert retry.status_code == 409
    assert retry.json()["code"] == "photo_required"
    db.expire_all()
    assert db.get(Listing, uuid.UUID(lid)).status == "check_failed"
    created = select(Outbox).where(Outbox.event_type == "listing.created")
    assert len(db.scalars(created).all()) == 1  # only the first submit's row
    add_photo(client, lid, png_bytes(seed=2))
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202


def test_ac18_photo_visibility_and_cache_headers(client, make_client, add_vehicle):
    """AC-18 / L-11.d: a draft's photo is 404 photo_not_found to a visitor and to another
    signed-in user, 200 to the seller (not cached); once live it is 200 to a visitor with
    the public cache header and an ETag."""
    lid = _draft_without_photo(client, add_vehicle)
    photo = add_photo(client, lid).json()
    visitor = make_client()
    other = make_client()
    sign_up(other)
    for stranger in (visitor, other):
        resp = stranger.get(photo["url"])
        assert resp.status_code == 404
        assert resp.json()["code"] == "photo_not_found"
    own = client.get(photo["url"])
    assert own.status_code == 200
    assert own.headers["cache-control"] == "private, no-store"

    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202
    assert visitor.get(photo["url"]).status_code == 404  # checking is not public yet
    transition(client, lid, "live")
    public = visitor.get(photo["url"])
    assert public.status_code == 200
    assert public.content == png_bytes()
    assert public.headers["cache-control"] == "public, max-age=86400"
    etag = public.headers["etag"]
    assert etag
    again = visitor.get(photo["url"], headers={"If-None-Match": etag})
    assert again.status_code == 304


def test_l11d_unknown_photo_or_wrong_listing_is_404(client, add_vehicle):
    """L-11.d: a photo id that is not on this listing is 404 photo_not_found."""
    add_vehicle("1111111")
    add_vehicle("2222222")
    sign_up(client)
    a = make_live(client, "1111111")
    b = make_live(client, "2222222")
    photo_of_a = a["photos"][0]["id"]
    for url in (
        f"/api/v1/listings/{b['id']}/photos/{photo_of_a}",
        f"/api/v1/listings/{a['id']}/photos/{uuid.uuid4()}",
    ):
        resp = client.get(url)
        assert resp.status_code == 404
        assert resp.json()["code"] == "photo_not_found"


def test_ac19_delete_photo_rules(client, add_vehicle, db, aws):
    """AC-19 / L-11.e: deleting one of two photos on a live listing is 204 and the other
    becomes the cover; deleting the last one is 409 photo_required. On a draft, deleting
    the last photo is 204. Only changes on the live listing announce a review (C-20)."""
    add_vehicle("1111111")
    sign_up(client)
    live = make_live(client, "1111111")
    lid = live["id"]
    first = live["photos"][0]["id"]
    second = add_photo(client, lid, png_bytes(seed=5)).json()["id"]
    photo_events = select(Outbox).where(Outbox.event_type == "listing.photos_changed")
    assert len(db.scalars(photo_events).all()) == 1

    assert client.delete(f"/api/v1/listings/{lid}/photos/{first}").status_code == 204
    assert _photo_ids(client.get(f"/api/v1/listings/{lid}").json()) == [second]
    cover = client.get("/api/v1/listings").json()["items"][0]["photos"]
    assert [photo["id"] for photo in cover] == [second]
    assert object_keys(aws.s3, f"listings/{lid}/photos/") == [f"listings/{lid}/photos/{second}.png"]
    last = client.delete(f"/api/v1/listings/{lid}/photos/{second}")
    assert last.status_code == 409
    assert last.json()["code"] == "photo_required"
    assert len(db.scalars(photo_events).all()) == 2

    draft = _draft_without_photo(client, add_vehicle, "2222222")
    only = add_photo(client, draft).json()["id"]
    assert client.delete(f"/api/v1/listings/{draft}/photos/{only}").status_code == 204
    assert client.get(f"/api/v1/listings/{draft}").json()["photos"] == []
    assert len(db.scalars(photo_events).all()) == 2


def test_l11e_photo_changes_on_checking_and_closed(client, add_vehicle, engine):
    """L-11.a / L-11.e: photos can be added while checking; a closed listing refuses
    upload and delete with 409 listing_not_editable; an unknown photo is 404."""
    add_vehicle()
    sign_up(client)
    lid = create_listing(client)["id"]
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202
    added = add_photo(client, lid, png_bytes(seed=9))
    assert added.status_code == 201
    unknown = client.delete(f"/api/v1/listings/{lid}/photos/{uuid.uuid4()}")
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "photo_not_found"
    transition(client, lid, "live")
    close_now(client, engine, lid)
    for resp in (
        add_photo(client, lid, png_bytes(seed=10)),
        client.delete(f"/api/v1/listings/{lid}/photos/{added.json()['id']}"),
    ):
        assert resp.status_code == 409
        assert resp.json()["code"] == "listing_not_editable"
    # A closed listing's photo stays public.
    assert client.get(added.json()["url"]).status_code == 200


def test_ac20_browse_carries_the_cover_listing_carries_all(client, make_client, add_vehicle):
    """AC-20 / L-11.c: photos in a browse item hold only the cover; in the listing
    response they hold every photo in upload order."""
    add_vehicle()
    sign_up(client)
    lid = create_listing(client, with_photo=False)["id"]
    uploaded = [add_photo(client, lid, png_bytes(seed)).json()["id"] for seed in (3, 1, 2)]
    assert client.post(f"/api/v1/listings/{lid}/submit").status_code == 202
    transition(client, lid, "live")
    anon = make_client()
    assert _photo_ids(anon.get(f"/api/v1/listings/{lid}").json()) == uploaded
    assert _photo_ids(client.get(f"/api/v1/listings/{lid}").json()) == uploaded  # seller view
    browse_item = anon.get("/api/v1/listings").json()["items"][0]
    assert _photo_ids(browse_item) == [uploaded[0]]
    mine = client.get("/api/v1/users/me/listings").json()["items"][0]
    assert _photo_ids(mine) == [uploaded[0]]
