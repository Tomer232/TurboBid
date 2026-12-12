"""052, C-7, C-8, C-13 and D-7: capture dates and chronology."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import pytest
from disclosure_testkit import inputs, odometer
from listing.badge_rules import Evidence, find_rollback, mileage_label
from listing.capture import capture_time, original_time
from listing_testkit import dashboard_photo

pytestmark = pytest.mark.nodb
NOW = datetime(2026, 12, 12, 9, tzinfo=UTC)


def test_camera_time_and_privacy() -> None:
    assert capture_time(dashboard_photo(NOW), NOW) == NOW
    assert capture_time(dashboard_photo(NOW), NOW - timedelta(seconds=1)) is None
    assert capture_time(b"invalid", NOW) is None
    assert original_time("2026:12:12 11:00:00", None) == NOW
    assert original_time("2026:12:12 04:00:00", "-05:00") == NOW
    assert original_time("2026:10:25 01:30:00", None) is None
    assert original_time("2026:03:27 02:30:00", None) is None
    assert original_time("2026:02:30 09:00:00", "+00:00") is None
    assert original_time("2026:12:12 09:00:00", "+20:00") is None


@pytest.mark.parametrize(
    ("age", "label"),
    [
        (timedelta(days=7), "confirmed_by_document"),
        (timedelta(days=7, microseconds=1), "seller_reported"),
        (timedelta(seconds=-1), "seller_reported"),
        (None, "seller_reported"),
    ],
)
def test_submission_boundary_is_stable(age: timedelta | None, label: str) -> None:
    doc, fields = odometer()
    photo = replace(doc, captured_at=NOW - age if age else None, submitted_at=NOW, uploaded_at=NOW)
    evidence = Evidence(inputs((photo, fields), today=(NOW + timedelta(days=30)).date()))
    assert mileage_label(evidence) == label
    if age is None or age < timedelta(0):
        assert not evidence.latest_photos()


def test_capture_order_and_tie() -> None:
    first, a = odometer(31000, key="first")
    second, b = odometer(32000, key="second")
    first = replace(first, uploaded_at=NOW, submitted_at=NOW, captured_at=NOW - timedelta(days=2))
    second = replace(
        second,
        uploaded_at=NOW - timedelta(days=1),
        submitted_at=NOW,
        captured_at=NOW - timedelta(days=1),
    )
    for pair in [((first, a), (second, b)), ((second, b), (first, a))]:
        evidence = Evidence(inputs(*pair, seller={"mileage": 23000}))
        assert evidence.current_photo().km == 32000
        assert find_rollback(evidence.readings) is None
        assert mileage_label(evidence) == "seller_reported"
    tied = replace(first, captured_at=second.captured_at)
    assert Evidence(inputs((tied, a), (second, b))).current_photo() is None
    later = replace(first, captured_at=NOW)
    reversal = Evidence(inputs((later, a), (second, b)))
    assert find_rollback(reversal.readings)
    assert mileage_label(reversal) == "seller_reported"


def test_052_corrupt_and_modified_dates_never_verify() -> None:
    import io

    from PIL import Image

    tags = Image.Exif()
    tags[306] = "2026:12:12 09:00:00"
    data = io.BytesIO()
    Image.new("RGB", (32, 32)).save(data, format="JPEG", exif=tags)
    assert capture_time(data.getvalue(), NOW) is None
    assert capture_time(dashboard_photo(NOW)[:120], NOW) is None


def test_052_tied_readings_require_review_even_when_manual_matches_one() -> None:
    from listing.badge_actions import actions_for

    a = odometer(31000, key="a")
    b = odometer(32000, key="b")
    [action] = [
        a for a in actions_for(inputs(a, b, seller={"mileage": 31000})) if a.item == "mileage"
    ]
    assert action.blocking and action.reason_code == "ambiguous_odometer"
