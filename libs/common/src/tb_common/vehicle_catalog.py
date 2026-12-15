"""The vehicle catalog dictionary shared by Ask and Find (spec 063A, ADR 016).

`vehicle_catalog.json` names every column of the Ministry model spec sheet, says what it
means in English and Hebrew, how to read its value and what a buyer flow may do with it.
It is loaded and validated once per process. Policies (docs/specs/063/fields.md):

- I: internal join or provenance only; explained, never shown as a value.
- T: a category or registry name, compared by exact normalized value.
- N: a whole number in a fixed range, compared by equality or inclusive bounds.
- B: a catalog equipment flag, strictly 1 or 0, compared by equality.
- R: reported with its source and caveat only; never filtered, ranked or converted.

A key in a predicate always comes from this dictionary, never from user text, so a request
can only reach the columns listed here.
"""

from __future__ import annotations

import json
import re
from functools import cache
from importlib.resources import files
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Policy = Literal["I", "T", "N", "B", "R"]
Operation = Literal["explain", "report", "eq", "ne", "min", "max"]
Language = Literal["en", "he"]

FIELD_COUNT = 95
FILTER_OPERATIONS: dict[str, frozenset[str]] = {
    "I": frozenset(),
    "R": frozenset(),
    "B": frozenset({"eq"}),
    "N": frozenset({"eq", "min", "max"}),
    "T": frozenset({"eq", "ne"}),
}
# Keys the listing facts and filters already use; every other field is catalog.<source>.
REUSED_KEYS = frozenset(
    {
        "year",
        "engine_cc",
        "weight_kg",
        "airbags",
        "gearbox",
        "body_type",
        "horsepower",
        "seats",
        "drive_technology",
    }
)
_SAFETY_KEY = re.compile(r"^safety\.[a-z_]+$")
_REVISION = re.compile(r"^063A\.[0-9]+$")
_SPACES = re.compile(r"\s+")


class CatalogError(ValueError):
    """A request the dictionary cannot serve: `code` is stable, the message is for logs."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


class Bilingual(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    en: Annotated[str, Field(min_length=1)]
    he: Annotated[str, Field(min_length=1)]

    def text(self, language: Language) -> str:
        return self.he if language == "he" else self.en


class Aliases(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    en: list[Annotated[str, Field(min_length=1)]]
    he: list[Annotated[str, Field(min_length=1)]]


class Domain(BaseModel):
    """The values a field accepts. `normalizer` names the existing listing-service map for
    body type, fuel, drive technology and gearbox; `table` maps raw spellings otherwise."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    kind: Literal["flag", "integer", "enum", "registry_name", "decimal", "code"]
    min: int | None = None
    max: int | None = None
    values: list[str] | None = None
    normalizer: Literal["table", "body_type", "fuel", "drive_technology", "gearbox"] | None = None
    table: dict[str, str] | None = None
    value_labels: dict[str, Bilingual] | None = None
    max_length: int | None = None
    greater_than: str | None = None

    @model_validator(mode="after")
    def _complete(self) -> Domain:
        if self.kind == "integer" and (self.min is None or self.max is None or self.min > self.max):
            raise ValueError("an integer domain needs min <= max")
        if self.kind == "enum":
            if not self.values or self.normalizer is None:
                raise ValueError("an enum domain needs values and a normalizer")
            if set(self.value_labels or {}) != set(self.values):
                raise ValueError("every enum value needs a label")
            if self.normalizer == "table" and set((self.table or {}).values()) - set(self.values):
                raise ValueError("a table maps only to listed values")
        if self.kind == "registry_name" and not self.max_length:
            raise ValueError("a registry name needs a max_length")
        return self


class Binding(BaseModel):
    """Where the model_specs row keeps the value: a key column, a typed column, the safety
    flags (by their code) or `extra` (by the source name the importer lowercased)."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    store: Literal["key", "column", "safety", "extra", "not_imported"]
    name: str | None


class CatalogField(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    number: int
    source: Annotated[str, Field(min_length=1)]
    key: Annotated[str, Field(min_length=1)]
    policy: Policy
    type: Literal["boolean", "integer", "enum", "name", "decimal", "code"]
    unit: str | None
    domain: Domain
    binding: Binding
    operations: list[Operation]
    paired_with: str | None
    count_field: str | None
    listing_overlap: Literal["make_he", "model_he", "trim", "fuel", "commercial_name"] | None
    scope: Literal["internal", "model_variant"]
    label: Bilingual
    explanation: Bilingual
    aliases: Aliases
    caveat: Bilingual

    @model_validator(mode="after")
    def _policy_rules(self) -> CatalogField:
        filters = set(self.operations) - {"explain", "report"}
        if not filters <= FILTER_OPERATIONS[self.policy]:
            raise ValueError(f"{self.source}: {sorted(filters)} not allowed for {self.policy}")
        if "explain" not in self.operations:
            raise ValueError(f"{self.source}: every field can be explained")
        if ("report" in self.operations) != (self.policy == "R"):
            raise ValueError(f"{self.source}: only R fields are reported")
        if (self.policy == "I") != (self.scope == "internal"):
            raise ValueError(f"{self.source}: I fields and only they are internal")
        if self.policy == "N" and (self.domain.kind != "integer" or not self.unit):
            raise ValueError(f"{self.source}: N needs an integer domain and a unit")
        if self.policy == "B" and self.domain.kind not in ("flag", "enum"):
            raise ValueError(f"{self.source}: B needs a strict flag")
        if self.policy == "R" and self.type == "decimal" and not self.unit:
            raise ValueError(f"{self.source}: R states its unit, or 'unknown'")
        reused = self.key in REUSED_KEYS or _SAFETY_KEY.match(self.key)
        if not reused and self.key != f"catalog.{self.source}":
            raise ValueError(f"{self.source}: an added key is catalog.<exact source name>")
        return self

    @property
    def filterable(self) -> bool:
        return bool(set(self.operations) & FILTER_OPERATIONS[self.policy])

    def value_label(self, value: str, language: Language) -> str:
        labels = self.domain.value_labels or {}
        return labels[value].text(language) if value in labels else value


class SignalCondition(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    key: str
    op: Literal["eq", "min", "max"]
    value: bool | int | list[str]


class Signal(BaseModel):
    """A soft preference 063C may score. Each condition uses a dictionary key."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str
    label: Bilingual
    explanation: Bilingual
    any_of: list[SignalCondition]
    rule: str | None = None
    tie_break: str | None = None


class Phrase(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    phrase: str
    language: Language
    candidates: list[str] = []
    reason: str


class Phrases(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    ambiguous: list[Phrase]
    unsupported: list[Phrase]


def normalize_phrase(text: str) -> str:
    """How aliases and user phrases are compared: case and spacing do not matter."""
    return _SPACES.sub(" ", text.replace("״", '"').replace("׳", "'")).strip().casefold()


class VehicleCatalog(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    revision: str
    source_dataset: str
    unknown_tokens: list[str]
    fields: list[CatalogField]
    signals: list[Signal]
    phrases: Phrases

    @model_validator(mode="after")
    def _consistent(self) -> VehicleCatalog:
        if not _REVISION.match(self.revision):
            raise ValueError(f"revision {self.revision!r} is not 063A.<n>")
        if len(self.fields) != FIELD_COUNT:
            raise ValueError(f"{len(self.fields)} fields, expected {FIELD_COUNT}")
        for attribute in ("source", "key", "number"):
            values = [getattr(field, attribute) for field in self.fields]
            if len(set(values)) != len(values):
                raise ValueError(f"duplicate {attribute}")
        by_source = {field.source: field for field in self.fields}
        for field in self.fields:
            for reference in (field.paired_with, field.count_field):
                if reference is not None and reference not in by_source:
                    raise ValueError(f"{field.source} refers to unknown {reference}")
            if field.paired_with and by_source[field.paired_with].policy != "B":
                raise ValueError(f"{field.source} pairs with a field that is not a flag")
        self._check_aliases()
        keys = {field.key: field for field in self.fields}
        for signal in self.signals:
            for condition in signal.any_of:
                field = keys.get(condition.key)
                if field is None or condition.op not in field.operations:
                    raise ValueError(f"signal {signal.id} uses {condition.key} {condition.op}")
        for phrase in self.phrases.ambiguous:
            if not set(phrase.candidates) <= set(keys):
                raise ValueError(f"phrase {phrase.phrase} names an unknown key")
        return self

    def _check_aliases(self) -> None:
        """Every label and alias leads to exactly one field, per language."""
        for language in ("en", "he"):
            seen: dict[str, str] = {}
            for field in self.fields:
                names = [field.label.text(language), *getattr(field.aliases, language)]
                for name in {normalize_phrase(n) for n in names}:
                    if seen.setdefault(name, field.key) != field.key:
                        raise ValueError(f"{language} alias {name!r} names two fields")

    def field(self, key: str) -> CatalogField:
        """The field for a canonical key; an unknown key fails closed."""
        for field in self.fields:
            if field.key == key:
                return field
        raise CatalogError("unknown_key", f"no catalog field {key!r}")

    def by_source(self, source: str) -> CatalogField:
        """The field for an exact source name (case matters)."""
        for field in self.fields:
            if field.source == source:
                return field
        raise CatalogError("unknown_source", f"no catalog column {source!r}")

    def resolve_alias(self, phrase: str, language: Language) -> CatalogField | None:
        """The one field a whole phrase names in this language, or None."""
        wanted = normalize_phrase(phrase)
        for field in self.fields:
            names = [field.label.text(language), *getattr(field.aliases, language)]
            if wanted in {normalize_phrase(n) for n in names}:
                return field
        return None

    def stored_names(self) -> frozenset[str]:
        """The `extra` names the importer writes for the columns listed here."""
        return frozenset(
            field.binding.name
            for field in self.fields
            if field.binding.store == "extra" and field.binding.name
        )

    def parser_vocabulary(self) -> list[dict[str, Any]]:
        """The compact list the Find parser reads: filterable fields only."""
        vocabulary = []
        for field in self.fields:
            if not field.filterable:
                continue
            entry: dict[str, Any] = {
                "key": field.key,
                "policy": field.policy,
                "operations": [op for op in field.operations if op != "explain"],
                "en": [field.label.en, *field.aliases.en],
                "he": [field.label.he, *field.aliases.he],
            }
            if field.domain.kind == "integer":
                entry["range"] = [field.domain.min, field.domain.max]
                entry["unit"] = field.unit
            if field.domain.kind == "enum":
                entry["values"] = list(field.domain.values or [])
            if field.paired_with:
                entry["requires"] = self.by_source(field.paired_with).key
            vocabulary.append(entry)
        return vocabulary

    def definitions(self, language: Language) -> list[dict[str, Any]]:
        """Every field's label, meaning and caveat in one language, for Ask."""
        return [
            {
                "key": field.key,
                "source": field.source,
                "policy": field.policy,
                "label": field.label.text(language),
                "explanation": field.explanation.text(language),
                "caveat": field.caveat.text(language),
                "unit": field.unit,
                **(
                    {"use_instead": self.by_source(field.count_field).key}
                    if field.count_field
                    else {}
                ),
            }
            for field in self.fields
        ]


def read_catalog_text() -> str:
    return (files("tb_common") / "vehicle_catalog.json").read_text(encoding="utf-8")


@cache
def vehicle_catalog() -> VehicleCatalog:
    """The validated dictionary, loaded once per process."""
    return VehicleCatalog.model_validate(json.loads(read_catalog_text()))
