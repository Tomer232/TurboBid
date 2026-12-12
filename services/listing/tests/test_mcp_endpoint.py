"""Spec 012 through the MCP SDK and an in-process HTTP connection (NF-34)."""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import date
from typing import Any

import httpx
import pytest
from car_documents_testkit import add_car_and_check_only_documents
from fastapi import FastAPI
from fastapi.testclient import TestClient
from find_testkit import live_car
from listing.app import create_app
from listing.listing_card import badge_name, label, reason_text, ui_catalogue
from listing.mcp_endpoint import ListingMCP
from listing.models import Badge, Document, Fact, Listing, Question
from listing.settings import Settings
from listing_testkit import create_listing, sign_up
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client
from mcp.types import CallToolResult, TextContent
from sqlalchemy import select
from sqlalchemy.orm import Session

pytestmark = pytest.mark.anyio
SITE_URL = "https://example.test"


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
def mcp_app(settings: Settings) -> Iterator[FastAPI]:
    app = create_app(replace(settings, site_base_url=SITE_URL + "/"), configure_logs=False)
    yield app
    app.state.engine.dispose()


@asynccontextmanager
async def connect(
    app: FastAPI, *, peer: str = "192.0.2.10", headers: dict[str, str] | None = None
) -> AsyncIterator[ClientSession]:
    transport = httpx.ASGITransport(app=app, client=(peer, 12345))
    async with (
        httpx.AsyncClient(transport=transport, headers=headers) as http_client,
        streamable_http_client(f"{SITE_URL}/mcp", http_client=http_client) as (read, write, _),
        ClientSession(read, write) as session,
    ):
        await session.initialize()
        yield session


def result_data(result: CallToolResult) -> dict[str, Any]:
    assert not result.isError, result
    assert result.structuredContent is not None
    return result.structuredContent


def tool_error(result: CallToolResult) -> str:
    assert result.isError
    assert isinstance(result.content[0], TextContent)
    return result.content[0].text


@pytest.mark.nodb
def test_mcp_initialization_reports_listing_version() -> None:
    app = FastAPI(version="0.1.0", description="TurboBid listing-service description")
    options = ListingMCP(app).server.create_initialization_options()

    assert options.server_name == "TurboBid"
    assert options.server_version == app.version


@pytest.mark.nodb
async def test_ac1_tool_allow_list_and_input_schemas(mcp_app: FastAPI) -> None:
    """AC-1, MC-1, MC-2, M-3.a: mounting another route cannot add a tool."""

    @mcp_app.post("/unrelated", operation_id="unrelated")
    def unrelated() -> dict[str, bool]:
        raise AssertionError("MCP must never call this route")

    async with connect(mcp_app) as session:
        tools = {tool.name: tool for tool in (await session.list_tools()).tools}
        assert set(tools) == {"search_listings", "get_listing"}
        for tool in tools.values():
            assert "Grey means no evidence" in tool.description
            assert "seller statements as unverified" in tool.description
            assert tool.inputSchema["properties"]["lang"]["enum"] == ["he", "en"]
        search = tools["search_listings"].inputSchema["properties"]
        assert set(search) == {
            "max_price",
            "min_year",
            "body_type",
            "fuel",
            "gearbox",
            "min_seats",
            "max_owners",
            "make",
            "min_seller_level",
            "no_red",
            "green",
            "limit",
            "lang",
        }
        assert search["limit"]["maximum"] == 20
        assert tools["get_listing"].inputSchema["required"] == ["listing_id"]
        assert tool_error(await session.call_tool("unrelated")) == "Unknown tool."
        assert "validation" in tool_error(await session.call_tool("search_listings", {"limit": 21}))


async def test_ac2_search_matches_filtered_rest_order(
    mcp_app: FastAPI, client: TestClient, add_vehicle: Any, db: Session
) -> None:
    """AC-2, M-1.a: the same live rows in the same order, with the public card fields."""
    sign_up(client)
    first = live_car(
        client,
        db.bind,
        add_vehicle,
        "1000001",
        price=70_000,
        badges={"seller": "green", "car": "grey"},
    )
    second = live_car(
        client,
        db.bind,
        add_vehicle,
        "1000002",
        price=75_000,
        badges={"seller": "green", "car": "grey"},
    )
    live_car(client, db.bind, add_vehicle, "1000003", price=90_001)
    first_listing = db.get(Listing, uuid.UUID(first))
    first_listing.car = {**first_listing.car, "owner_count": 1}
    second_listing = db.get(Listing, uuid.UUID(second))
    second_listing.car = {**second_listing.car, "owner_count": 2}
    second_listing.current_price = 76_000
    second_listing.bid_count = 2
    db.commit()
    filters = {
        "max_price": 80_000,
        "min_year": 2019,
        "body_type": ["suv", "sedan"],
        "fuel": ["hybrid_petrol", "petrol"],
        "gearbox": "automatic",
        "min_seats": 5,
        "max_owners": 2,
        "make": "Toyota",
        "no_red": True,
        "green": ["seller"],
    }
    rest = client.get("/api/v1/listings", params=filters).json()["items"]
    assert {item["id"] for item in rest} == {first, second}
    async with connect(mcp_app) as session:
        found = result_data(await session.call_tool("search_listings", filters))["items"]
        first_hand = result_data(
            await session.call_tool("search_listings", {**filters, "max_owners": 1})
        )["items"]
        limited = result_data(await session.call_tool("search_listings", {**filters, "limit": 1}))[
            "items"
        ]
    assert [item["id"] for item in found] == [item["id"] for item in rest]
    assert [item["id"] for item in first_hand] == [first]  # Spec 038 OC-4
    assert limited == found[:1]
    for item, public in zip(found, rest, strict=True):
        assert item["title"] == public["title"]["en"]
        assert item["price_nis"] == (public["current_price"] or public["starting_price"])
        assert item["bid_count"] == public["bid_count"]
        assert item["url"] == f"{SITE_URL}/en/listings/{item['id']}"
        assert [(b["badge"], b["colour"]) for b in item["badges"]] == [
            (b["badge"], b["colour"]) for b in public["badges"]
        ]


async def test_spec036_ac5_mcp_search_and_detail_use_the_hybrid_drive(
    mcp_app: FastAPI, client: TestClient, add_vehicle: Any, db: Session
) -> None:
    """HD-6: MCP uses the shared list filter and localizes the car card's enum."""
    sign_up(client)
    hybrid = live_car(client, db.bind, add_vehicle, "1000001", drive_technology_he="היברידי רגיל")
    live_car(client, db.bind, add_vehicle, "1000002", drive_technology_he="הנעה רגילה")
    async with connect(mcp_app) as session:
        search = result_data(
            await session.call_tool("search_listings", {"fuel": ["hybrid_petrol"]})
        )
        assert [item["id"] for item in search["items"]] == [hybrid]
        for lang, label_text in (("en", "Hybrid"), ("he", "היברידי")):
            detail = result_data(
                await session.call_tool("get_listing", {"listing_id": hybrid, "lang": lang})
            )
            assert detail["car"]["specs"]["drive_technology"] == "hybrid"
            assert detail["car"]["specs"]["drive_technology_label"] == label_text


@pytest.fixture
def listing_with_evidence(client: TestClient, db: Session, add_vehicle: Any) -> str:
    sign_up(client, email="private@example.com", display_name="Private Seller Name")
    listing_id = live_car(
        client,
        db.bind,
        add_vehicle,
        "1000001",
        badges={"seller": "green", "car": "grey"},
    )
    key = uuid.UUID(listing_id)
    listing = db.get(Listing, key)
    listing.reserve_price = 90_012
    doc_id = uuid.uuid4()
    source_date = date(2026, 12, 2)
    db.add(
        Document(
            id=doc_id,
            listing_id=key,
            s3_key="private-key",
            original_filename="private-name.pdf",
            document_type="vehicle_licence",
            issue_date=source_date,
            issue_date_found=True,
            content_type="application/pdf",
            size_bytes=28,
            sha256="0" * 64,
            status="read",
        )
    )
    db.flush()
    licence = uuid.uuid4()
    db.add(
        Fact(
            id=licence,
            listing_id=key,
            document_id=doc_id,
            source="document",
            name="plate",
            value=listing.plate,
            quote="private-name.pdf",
            status="verified",
            page=1,
            as_of=source_date,
        )
    )
    facts = {
        (fact.source, fact.name): str(fact.id)
        for fact in db.scalars(select(Fact).where(Fact.listing_id == key))
    }
    seller = db.get(Badge, (key, "seller"))
    seller.colour = "yellow"
    seller.coverage = {
        "present": 3,
        "possible": 5,
        "missing": ["mileage", "service_records"],
    }
    seller.reasons = [
        {
            "rule_id": "seller.mileage_unverified",
            "level": "colour",
            "params": {"mileage": listing.mileage},
            "fact_ids": [str(licence), facts["registry", "plate"], facts["seller", "mileage"]],
        }
    ]
    car = db.get(Badge, (key, "car"))
    car.coverage = {
        "present": 2,
        "possible": 4,
        "missing": ["registry", "inspection_report"],
    }
    car.reasons = [
        {
            "rule_id": "car.not_enough_shown",
            "level": "colour",
            "params": {"from": "2025-01-01", "to": "2026-11-09"},
            "fact_ids": [],
        }
    ]
    db.commit()
    return listing_id


async def test_ac3_ac4_ac6_detail_localizes_public_evidence(
    mcp_app: FastAPI, listing_with_evidence: str, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """AC-3, AC-4, AC-6, M-2.a, MC-3, I-14, M-3.a: facts and public sources in both languages."""
    # I-1, I-6, C-14: changing the catalogue must change the MCP result.
    for lang in ("en", "he"):
        badges = ui_catalogue(lang)["badges"]
        for key in ("not_checked", "source_coverage"):
            monkeypatch.setitem(badges, key, f"{badges[key]} (catalogue {lang})")

    listing_id = listing_with_evidence
    async with connect(mcp_app) as session:
        english = result_data(await session.call_tool("get_listing", {"listing_id": listing_id}))
        hebrew = result_data(
            await session.call_tool("get_listing", {"listing_id": listing_id, "lang": "he"})
        )
        search = result_data(await session.call_tool("search_listings"))
        listing = db.get(Listing, uuid.UUID(listing_id))
        listing.status = "closed"
        document = db.scalar(select(Document).where(Document.listing_id == listing.id))
        document.issue_date_found = False
        db.commit()
        closed = result_data(await session.call_tool("get_listing", {"listing_id": listing_id}))

    assert english["id"] == hebrew["id"] == listing_id
    assert english["title"] != hebrew["title"]
    assert english["car"]["year"] == hebrew["car"]["year"] == 2019
    assert english["car"]["fuel_label"] != hebrew["car"]["fuel_label"]
    assert english["registry_data_date"] == hebrew["registry_data_date"] == "2026-12-01"
    assert hebrew["url"] == f"{SITE_URL}/he/listings/{listing_id}"
    for lang, result in (("en", english), ("he", hebrew)):
        messages = ui_catalogue(lang)
        coverage_labels = messages["badges"]["coverage_sources"]
        seller_coverage, car_coverage = [badge["coverage"] for badge in result["badges"]]
        assert seller_coverage["missing"] == [
            coverage_labels["mileage"],
            coverage_labels["service_records"],
        ]
        assert car_coverage["missing"] == [
            coverage_labels["registry"],
            messages["document_types"]["inspection_report"],
        ]
        assert [badge["colour"] for badge in result["badges"]] == ["yellow", "grey"]
        for badge in result["badges"]:
            assert "present" in badge["coverage"]
            assert badge["colour_label"] == label(lang, f"badge_colours.{badge['colour']}")
            assert badge["reasons"][0]["sources"]
        seller, car = [badge["reasons"][0] for badge in result["badges"]]
        assert [badge["label"] for badge in result["badges"]] == [
            badge_name(lang, "seller"),
            badge_name(lang, "car"),
        ]
        assert (
            seller["text"]
            == reason_text(lang, "seller.mileage_unverified", {"mileage": result["mileage"]}) + "."
        )
        assert seller["level"] == car["level"] == "colour"
        assert seller["sources"][0]["date"] == "2026-12-02"
        assert seller["sources"][0]["date_kind"] == "document_issued"
        assert seller["sources"][1]["date"] == "2026-12-01"
        assert car["sources"][0]["date"] is None
        assert car["sources"][0]["label"] == ui_catalogue(lang)["badges"]["source_coverage"]
        assert list(result)[-1] == "not_checked"
        assert result["not_checked"] == ui_catalogue(lang)["badges"]["not_checked"]
    closed_source = closed["badges"][0]["reasons"][0]["sources"][0]
    assert closed_source["date"] == "2026-12-02"
    assert closed_source["date_kind"] == "document_uploaded"
    assert "not verified" in english["badges"][0]["reasons"][0]["sources"][2]["label"]
    assert "document authenticity" in english["not_checked"]
    assert english["not_checked"] != hebrew["not_checked"]
    displayed = json.dumps([search, english, hebrew, closed])
    for private in (
        "private@example.com",
        "Private Seller Name",
        "90012",
        "reserve_price",
        "private-name.pdf",
        "private-key",
        '"plate"',
        '"1000001"',
        "TESTVIN",
    ):
        assert private not in displayed


async def test_ac5_unknown_and_draft_listing_return_tool_errors(
    mcp_app: FastAPI, client: TestClient, add_vehicle: Any
) -> None:
    """AC-5, M-3.a: even a caller sending the owner's cookie gets the public result."""
    sign_up(client)
    add_vehicle()
    draft = create_listing(client, with_photo=False)
    headers = {"Cookie": "; ".join(f"{key}={value}" for key, value in client.cookies.items())}
    async with connect(mcp_app, headers=headers) as session:
        for listing_id in (str(uuid.uuid4()), draft["id"]):
            result = await session.call_tool("get_listing", {"listing_id": listing_id})
            assert tool_error(result) == "listing not found"


async def test_ac7_rate_limit_is_per_client_and_audited(
    mcp_app: FastAPI, caplog: pytest.LogCaptureFixture
) -> None:
    """AC-7, M-3.b, NF-30: attempts count by address across sessions and log once each."""
    caplog.set_level(logging.INFO, logger="listing.mcp")
    listing_id = str(uuid.uuid4())
    async with connect(mcp_app, headers={"X-Request-Id": "mcp-rate-test"}) as session:
        for _ in range(60):
            assert tool_error(
                await session.call_tool("get_listing", {"listing_id": listing_id})
            ) == ("listing not found")
    async with connect(mcp_app) as session:
        refused = tool_error(await session.call_tool("get_listing", {"listing_id": listing_id}))
        assert "Retry in " in refused
    async with connect(mcp_app, peer="192.0.2.11") as session:
        assert result_data(await session.call_tool("search_listings")) == {"items": []}
    records = [record for record in caplog.records if record.name == "listing.mcp"]
    assert len(records) == 62
    assert records[0].tool == "get_listing"
    assert records[0].arguments == {"listing_id": listing_id}
    assert records[0].duration_ms >= 0
    assert [record.outcome for record in records[-3:]] == [
        "listing_not_found",
        "rate_limited",
        "ok",
    ]


PLANTED = ("052-123-4567", "owner.planted@example.com", "123456782", "4455667788")
PLANTED_VIN = "WAUZZZF30N1234567"


async def test_043_ac9_ac14_mcp_output_holds_no_private_detail(
    mcp_app: FastAPI, listing_with_evidence: str, db: Session
) -> None:
    """043 AC-14 / GD-4f: a public fact quote and an answered question holding a phone, an
    email, an ID and a policy number reach neither MCP tool; nor does a `vin` fact (AC-9)."""
    key = uuid.UUID(listing_with_evidence)
    planted = "Phone 052-123-4567, owner.planted@example.com, ID 123456782, policy no. 4455667788"
    fact = db.scalars(select(Fact).where(Fact.listing_id == key, Fact.source == "document")).one()
    fact.quote = planted
    db.add(
        Fact(
            id=uuid.uuid4(),
            listing_id=key,
            document_id=fact.document_id,
            source="document",
            name="vin",
            value=PLANTED_VIN,
            quote=f"VIN {PLANTED_VIN}",
            status="verified",
            page=1,
            as_of=fact.as_of,
        )
    )
    asker = db.get(Listing, key).seller_id
    db.add(
        Question(
            id=uuid.uuid4(),
            listing_id=key,
            asker_id=asker,
            text="Who is the owner?",
            language="en",
            status="answered",
            sentences=[
                {
                    "text": planted,
                    "citations": [
                        {"kind": "fact", "source_id": f"fact:{fact.id}", "quote": planted}
                    ],
                }
            ],
        )
    )
    db.commit()
    async with connect(mcp_app) as session:
        found = await session.call_tool("search_listings", {})
        detail = await session.call_tool("get_listing", {"listing_id": listing_with_evidence})
    for result in (found, detail):
        text = json.dumps(result_data(result), ensure_ascii=False)
        assert not [value for value in (*PLANTED, PLANTED_VIN) if value in text]


async def test_spec047_ac4_ac5_get_listing_names_no_check_only_document(
    mcp_app: FastAPI, client: TestClient, db: Session, add_vehicle: Any
) -> None:
    """047 AC-4, AC-5 / SC-3, SC-4: no policy, claims report or `other` document and none of
    their facts; the Car badge keeps both reasons, each with a source line."""
    sign_up(client, display_name="Seller")
    listing_id = live_car(
        client, db.bind, add_vehicle, "1000047", badges={"seller": "green", "car": "green"}
    )
    evidence = add_car_and_check_only_documents(db, listing_id)

    async with connect(mcp_app) as session:
        for lang in ("en", "he"):
            detail = result_data(
                await session.call_tool("get_listing", {"listing_id": listing_id, "lang": lang})
            )
            text = json.dumps(detail, ensure_ascii=False)
            assert not [hidden for hidden in evidence.hidden_ids if hidden in text]
            assert not [quote for quote in evidence.hidden_quotes if quote in text]
            types = ui_catalogue(lang)["document_types"]
            for document_type in ("insurance_policy", "claims_report", "other"):
                assert types[document_type] not in text
            seller, car = detail["badges"]
            assert seller["reasons"][0]["sources"][0]["label"] == types["garage_invoice"]
            assert [reason["text"] for reason in car["reasons"]] == [
                reason_text(lang, "car.claims_found", {}).rstrip(".") + ".",
                reason_text(
                    lang, "car.not_enough_shown", {"from": "2024-01-01", "to": "2026-11-30"}
                ).rstrip(".")
                + ".",
            ]
            assert all(reason["sources"] for reason in car["reasons"])
