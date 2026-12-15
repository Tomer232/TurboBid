"""065P P2/P3: Q-11, Q-12, Q-14, C-16, DJ-5."""

from dataclasses import replace
from uuid import UUID

import pytest
from listing import find, find_sort
from listing.find_criteria import Search, criteria_of, request_text
from listing.schemas import FindFilters, FindSort

pytestmark = pytest.mark.nodb


@pytest.mark.parametrize("language", ["en", "he"])
def test_removing_other_conditions_preserves_family_and_sort(language: str) -> None:
    search = Search(FindFilters(max_price=80000, min_seats=5), family=True, sort="price_asc")
    kept = search.without("max_price")
    criteria = criteria_of(kept, language)
    assert [part.key for part in criteria] == ["family", "min_seats", "sort"]
    words = request_text(language, criteria, "")
    assert words and find_sort.read_sort(words).sort == "price_asc"
    assert search.without("sort") == replace(search, sort="relevance")
    for sort, label in find_sort.LABELS[language].items():
        assert find_sort.read_sort(label) == find_sort.SortWords(sort, "")


@pytest.mark.parametrize(
    ("words", "sort", "rest"),
    [
        ("רכב המשפחה הזול ביותר", "price_asc", "רכב המשפחה"),
        ("automatic, newest first\nועכשיו הכי זול", "price_asc", "automatic"),
        ("manual, most expensive\nby relevance", "relevance", "manual"),
        ("up to 80000", None, "up to 80000"),
        ("cheap for a student", None, "cheap for a student"),
        ("רכב זול לסטודנט", None, "רכב זול לסטודנט"),
        ("sort by price descending", "price_desc", ""),
        ("sort by year ascending", "year_asc", ""),
        ("sort by mileage high to low", "mileage_desc", ""),
        ("the cheapest\nmost expensive first", "price_desc", ""),
    ],
)
def test_order_words(words: str, sort: FindSort | None, rest: str) -> None:
    assert find_sort.read_sort(words) == find_sort.SortWords(sort, rest)


@pytest.mark.parametrize(
    ("sort", "first"),
    [
        ("price_asc", 1),
        ("price_desc", 2),
        ("mileage_asc", 1),
        ("mileage_desc", 2),
        ("year_asc", 1),
        ("year_desc", 2),
        ("documentation_desc", 2),
        ("relevance", 1),
    ],
)
def test_order_before_badges_and_preferences(sort: FindSort, first: int) -> None:
    a = find.Candidate(
        UUID(int=1), None, 0, price=0, mileage=0, year=2010, documentation=1, badges=2
    )
    b = find.Candidate(
        UUID(int=2), None, 5, price=1, mileage=10, year=2022, documentation=2, badges=1
    )
    assert sorted([b, a], key=find.order_key(sort))[0].id.int == first
    assert sorted([replace(a, badges=1), a], key=find.order_key(sort))[0] == a
    if sort.startswith(("mileage", "year")):
        unknown = replace(a, mileage=None, year=None, badges=3)
        assert sorted([unknown, a, b], key=find.order_key(sort))[-1] == unknown
