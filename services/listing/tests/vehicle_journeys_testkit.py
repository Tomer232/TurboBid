"""Spec 063D: listing-service and agent-service together over in-process HTTP.

Both apps are the real ones on local Postgres (pgvector for agent-service). Only the outside
world is faked: Bedrock (`FakeBedrockRuntime`, scripted replies), S3 and SQS (moto). A find
request goes listing → agent `/internal/v1/find/filters` → listing SQL; a question goes
listing → agent `/internal/v1/answers` → listing persistence. The scripted find replies are
what a correct parse of the words would be, so they test wiring, not model accuracy.

The inventory is made up and is the oracle: each car's catalog values are written here, and
each journey's expected cars are worked out by hand from this table, never from a response.
"""

from __future__ import annotations

import json
import re
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, timedelta
from typing import Any

from agent_testkit import FakeBedrockRuntime, FakeMessage
from find_testkit import live_car
from listing.models import Dataset, Listing, ModelSpec
from sqlalchemy import Engine, event, select, update
from sqlalchemy.orm import Session

ROOF = "catalog.halon_bagg_ind"
CAMERA = "safety.reverse_camera"
REVERSE_BRAKING = "safety.reverse_auto_braking"
LANE_WARNING = "safety.lane_departure_warning"
LANE_WARNING_SOURCE = "catalog.bakarat_stiya_menativ_makor_hatkana"
DRIVE = "catalog.hanaa_nm"
DOORS = "catalog.mispar_dlatot"
ADAPTIVE_CRUISE = "safety.adaptive_cruise_control"
BRAKED_TOWING = "catalog.kosher_grira_im_blamim"
FAMILY_SIGNALS = ["family_access", "larger_body", "performance"]


@dataclass(frozen=True)
class Car:
    """One made-up car: its card (live_car arguments), catalog flags and extra columns."""

    plate: str
    card: dict[str, Any]
    safety: dict[str, bool] = field(default_factory=dict)
    extra: dict[str, str] = field(default_factory=dict)
    trust: int = 5


SUV, WAGON, HATCH, SEDAN, CABRIO = "פנאי-שטח", "סטיישן", "הצ'בק", "סדאן", "קבריולט"

# The oracle. Every journey's expectation below is derived from these rows by hand.
INVENTORY: dict[str, Car] = {
    # 5 seats, 5 doors, SUV, 207 hp, roof, camera, auto high beams, adaptive cruise, 4X4,
    # braked towing 1,500 kg. ₪590,000.
    "suv_a": Car(
        "6300001",
        dict(merkav=SUV, price=590_000, horsepower=207, commercial_name="RAV4", trim="ADV"),
        {"reverse_camera": True, "automatic_high_beams": True, "adaptive_cruise_control": True},
        {
            "halon_bagg_ind": "1",
            "mispar_dlatot": "5",
            "hanaa_nm": "4X4",
            "kosher_grira_im_blamim": "1500",
            "kosher_grira_bli_blamim": "750",
        },
        trust=4,
    ),
    # Station wagon at exactly ₪600,000: 150 hp, roof, reverse auto braking (no camera),
    # automatic headlights, braked towing exactly 900 kg, unbraked 2,000 kg. First by trust.
    "wagon_b": Car(
        "6300002",
        dict(merkav=WAGON, price=600_000, horsepower=150, commercial_name="OCTAVIA", trim="STYLE"),
        {
            "reverse_camera": False,
            "reverse_auto_braking": True,
            "automatic_headlights": True,
            "adaptive_cruise_control": False,
        },
        {
            "halon_bagg_ind": "1",
            "mispar_dlatot": "5",
            "hanaa_nm": "4X2",
            "kosher_grira_im_blamim": "900",
            "kosher_grira_bli_blamim": "2000",
        },
        trust=1,
    ),
    # Hatchback with no catalog values beyond seats: roof, camera, towing, power unknown.
    "hatch_c": Car(
        "6300003",
        dict(merkav=HATCH, price=300_000, horsepower=None, commercial_name="I30", trim="PRIME"),
        {},
        {"mispar_dlatot": "5"},
        trust=2,
    ),
    # Four-seat convertible sports car with a roof window: family seats rule it out.
    "sports_d": Car(
        "6300004",
        dict(
            make_he="מאזדה",
            make_en="Mazda",
            commercial_name="MX 5",
            trim="S",
            merkav=CABRIO,
            seats="4",
            price=400_000,
            horsepower=184,
            gearbox="manual",
        ),
        {},
        {"halon_bagg_ind": "1", "mispar_dlatot": "2"},
        trust=3,
    ),
    # ₪1 over the budget: SUV, 250 hp, roof, camera, adaptive cruise, 4X4, braked 2,500 kg.
    "suv_e": Car(
        "6300005",
        dict(merkav=SUV, price=600_001, horsepower=250, commercial_name="TOUAREG", trim="ELEG"),
        {"reverse_camera": True, "adaptive_cruise_control": True},
        {
            "halon_bagg_ind": "1",
            "mispar_dlatot": "5",
            "hanaa_nm": "4X4",
            "kosher_grira_im_blamim": "2500",
        },
        trust=6,
    ),
    # Manual sedan, four doors, explicitly no roof window. Camera and reverse braking.
    # A locally installed lane warning. Braked towing 800 kg, unbraked 900 kg.
    "sedan_f": Car(
        "6300006",
        dict(
            merkav=SEDAN,
            price=250_000,
            horsepower=120,
            commercial_name="ELANTRA",
            trim="SE",
            gearbox="manual",
        ),
        {"reverse_camera": True, "reverse_auto_braking": True, "lane_departure_warning": True},
        {
            "halon_bagg_ind": "0",
            "mispar_dlatot": "4",
            "kosher_grira_im_blamim": "800",
            "kosher_grira_bli_blamim": "900",
            "bakarat_stiya_menativ_makor_hatkana": "מקומי",
        },
        trust=7,
    ),
    # Seven-seat SUV, 4X2, no roof window, factory lane warning, no camera, no reverse
    # braking, no adaptive cruise; blind spot detection unknown.
    "suv_g": Car(
        "6300007",
        dict(
            merkav=SUV,
            price=450_000,
            horsepower=180,
            commercial_name="SORENTO",
            trim="EX",
            seats="7",
        ),
        {
            "lane_departure_warning": True,
            "reverse_camera": False,
            "reverse_auto_braking": False,
            "adaptive_cruise_control": False,
        },
        {
            "halon_bagg_ind": "0",
            "mispar_dlatot": "5",
            "hanaa_nm": "4X2",
            "bakarat_stiya_menativ_makor_hatkana": "יצרן",
        },
        trust=8,
    ),
    # Automatic sedan with active lane keeping only (no lane departure warning).
    "sedan_h": Car(
        "6300008",
        dict(merkav=SEDAN, price=350_000, horsepower=140, commercial_name="CAMRY", trim="HYB"),
        {"lane_keeping": True, "lane_departure_warning": False},
        {"halon_bagg_ind": "1", "mispar_dlatot": "4"},
        trust=9,
    ),
    # Electric hatchback with a reported 400 V battery and an alcohol interlock indicator.
    "ev_i": Car(
        "6300009",
        dict(
            merkav=HATCH,
            price=200_000,
            horsepower=204,
            commercial_name="ID3",
            trim="PRO",
            fuel="electric",
        ),
        {},
        {"mispar_dlatot": "5", "dg_metach_solela": "400", "alco_lock": "1"},
        trust=10,
    ),
    # The same Polo GTI name three times: roof listed, roof explicitly absent, roof unknown.
    "polo_yes": Car(
        "6300010",
        dict(
            make_he="פולקסווגן",
            make_en="Volkswagen",
            commercial_name="POLO",
            trim="GTI",
            merkav=HATCH,
            price=150_000,
            horsepower=207,
        ),
        {},
        {"halon_bagg_ind": "1", "mispar_dlatot": "5"},
        trust=11,
    ),
    "polo_no": Car(
        "6300011",
        dict(
            make_he="פולקסווגן",
            make_en="Volkswagen",
            commercial_name="POLO",
            trim="GTI",
            merkav=HATCH,
            price=150_000,
            horsepower=207,
        ),
        {},
        {"halon_bagg_ind": "0", "mispar_dlatot": "5"},
        trust=12,
    ),
    "polo_unknown": Car(
        "6300012",
        dict(
            make_he="פולקסווגן",
            make_en="Volkswagen",
            commercial_name="POLO",
            trim="GTI",
            merkav=HATCH,
            price=150_000,
            horsepower=207,
        ),
        {},
        {"mispar_dlatot": "5"},
        trust=13,
    ),
}


def catalog_loaded(engine: Engine, days_ago: int = 0) -> None:
    """The model_specs load the catalog snapshot reads its age from."""
    with Session(engine) as db:
        db.merge(
            Dataset(
                name="model_specs",
                resource_id="made-up-063d",
                data_date=date.today() - timedelta(days=days_ago),
            )
        )
        db.commit()


def set_catalog(engine: Engine, listing_id: str, car: Car) -> None:
    with Session(engine) as db:
        card = db.get(Listing, uuid.UUID(listing_id)).car
        spec = db.scalars(select(ModelSpec).where(ModelSpec.model_code == card["model_code"])).one()
        spec.safety = dict(car.safety)
        spec.extra = {**(spec.extra or {}), **car.extra}
        db.commit()


def change_catalog(engine: Engine, listing_id: str, **extra: str) -> None:
    """A refreshed catalog value for the listing's model key; the listing is untouched."""
    with Session(engine) as db:
        card = db.get(Listing, uuid.UUID(listing_id)).car
        spec = db.scalars(select(ModelSpec).where(ModelSpec.model_code == card["model_code"])).one()
        spec.extra = {**(spec.extra or {}), **extra}
        db.commit()


def set_trust(engine: Engine, listing_id: str, rank_key: int) -> None:
    with Session(engine) as db:
        db.execute(
            update(Listing).where(Listing.id == uuid.UUID(listing_id)).values(rank_key=rank_key)
        )
        db.commit()


def set_price(engine: Engine, listing_id: str, price: int) -> None:
    with Session(engine) as db:
        db.execute(
            update(Listing).where(Listing.id == uuid.UUID(listing_id)).values(current_price=price)
        )
        db.commit()


def build_inventory(client, engine: Engine, add_vehicle) -> dict[str, str]:
    """Every car in INVENTORY, live, with its catalog values; returns name → listing id."""
    catalog_loaded(engine)
    ids = {}
    for name, car in INVENTORY.items():
        ids[name] = live_car(client, engine, add_vehicle, car.plate, **car.card)
        set_catalog(engine, ids[name], car)
        set_trust(engine, ids[name], car.trust)
    return ids


# ---------- scripted model replies ----------


def parse(language: str, conditions: dict[str, Any], intent: str = "find") -> dict[str, Any]:
    """The find model's reply for a correct reading of the words."""
    return {
        "query": "",
        "language": language,
        "intent": intent,
        "conditions": json.dumps(conditions, ensure_ascii=False),
    }


def alternative(key: str, op: str, value: Any, unit: str | None = None) -> dict[str, Any]:
    item = {"key": key, "op": op, "value": value}
    return item | ({"unit": unit} if unit else {})


def any_of(*alternatives: dict[str, Any]) -> dict[str, Any]:
    return {"any_of": list(alternatives)}


def tool_call(name: str, **arguments: Any) -> FakeMessage:
    return FakeMessage(
        [
            {
                "type": "tool_use",
                "id": f"call_{uuid.uuid4().hex[:8]}",
                "name": name,
                "input": arguments,
            }
        ],
        "tool_use",
    )


def final_answer(
    outcome: str,
    sentences: list[tuple[str, list[tuple[str, str]]]],
    note: str | None = None,
) -> dict[str, Any]:
    return {
        "outcome": outcome,
        "sentences": [
            {"text": text, "citations": [{"source_id": s, "quote": q} for s, q in citations]}
            for text, citations in sentences
        ],
        "suggested_document_type": None,
        "unanswered_note": note,
    }


# ---------- observation: query counts and stage time ----------


@dataclass
class StatementLog:
    """Every SQL statement one engine ran while active, with its time."""

    count: int = 0
    seconds: float = 0.0
    active: bool = False
    _started: dict[int, float] = field(default_factory=dict)

    def attach(self, engine: Engine) -> None:
        event.listen(engine, "before_cursor_execute", self._before)
        event.listen(engine, "after_cursor_execute", self._after)

    def detach(self, engine: Engine) -> None:
        event.remove(engine, "before_cursor_execute", self._before)
        event.remove(engine, "after_cursor_execute", self._after)

    def _before(self, conn, cursor, statement, parameters, context, executemany) -> None:
        if self.active:
            self._started[id(cursor)] = time.perf_counter()

    def _after(self, conn, cursor, statement, parameters, context, executemany) -> None:
        started = self._started.pop(id(cursor), None)
        if self.active and started is not None:
            self.count += 1
            self.seconds += time.perf_counter() - started

    @contextmanager
    def measuring(self) -> Iterator[StatementLog]:
        self.count, self.seconds, self.active = 0, 0.0, True
        try:
            yield self
        finally:
            self.active = False


def nearest_rank_p95(samples: list[float]) -> float:
    ordered = sorted(samples)
    rank = max(1, -(-95 * len(ordered) // 100))  # ceil(0.95 n)
    return ordered[rank - 1]


def median(samples: list[float]) -> float:
    ordered = sorted(samples)
    middle = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[middle]
    return (ordered[middle - 1] + ordered[middle]) / 2


def bedrock_messages(bedrock: FakeBedrockRuntime) -> int:
    return len(bedrock.message_calls)


# ---------- a model that reads what the tools returned ----------

_SOURCE = re.compile(
    r'<source id="([^"]+)"[^>]*>\s*<note>.*?</note>\s*<text>\n(.*?)\n</text>', re.S
)


def tool_sources(request: dict[str, Any]) -> dict[str, str]:
    """source id → text, from every tool result the assistant has been given so far."""
    sources: dict[str, str] = {}
    for message in request["messages"]:
        content = message.get("content")
        if not isinstance(content, list):
            continue
        for block in content:
            if block.get("type") == "tool_result" and isinstance(block.get("content"), str):
                sources.update(_SOURCE.findall(block["content"]))
    return sources


class ReadingReplies(list):
    """Scripted replies where an item may be a function of the request it answers, so a
    final answer can quote exactly what get_facts returned. `FakeBedrockRuntime` pops
    replies with `pop(0)` and records the request just before."""

    def __init__(self, bedrock: FakeBedrockRuntime, items: list[Any]) -> None:
        super().__init__(items)
        self._bedrock = bedrock

    def pop(self, index: int = -1) -> Any:
        item = super().pop(index)
        return item(self._bedrock.message_calls[-1]) if callable(item) else item


def quoting(
    outcome: str,
    picks: list[tuple[tuple[str, ...], str]],
    note: str | None = None,
) -> Callable[[dict[str, Any]], dict[str, Any]]:
    """A final answer with one sentence per pick: (words any of which the source text must
    contain, sentence text, or "" to repeat the quote). Each sentence quotes the first line
    of that source. A pick whose source is missing is left out, as a careful model would, and
    with nothing left to cite the answer is `not_provided`."""

    def reply(request: dict[str, Any]) -> dict[str, Any]:
        sources = tool_sources(request)
        sentences = []
        for needles, text in picks:
            for source_id, source_text in sources.items():
                if any(needle in source_text for needle in needles):
                    quote = source_text.splitlines()[0]
                    sentences.append((text or quote, [(source_id, quote)]))
                    break
        if not sentences and outcome in ("answer", "partly_answered"):
            return final_answer("not_provided", [], None)
        return final_answer(outcome, sentences, note)

    return reply
