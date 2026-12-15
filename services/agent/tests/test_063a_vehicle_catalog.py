"""Spec 063A A1, A6: agent-service builds with the same vehicle catalog dictionary as
listing-service, from the shared package, and can read the parser vocabulary and the
localized definitions without a database or a model call."""

from __future__ import annotations

import pytest
from tb_common.vehicle_catalog import vehicle_catalog

pytestmark = pytest.mark.nodb


def test_a1_the_shared_dictionary_loads_in_agent_service():
    catalog = vehicle_catalog()
    assert catalog.revision == "063A.2"
    assert len(catalog.fields) == 95


def test_a6_find_vocabulary_and_ask_definitions_are_available():
    catalog = vehicle_catalog()
    vocabulary = {entry["key"]: entry for entry in catalog.parser_vocabulary()}
    assert vocabulary["catalog.halon_bagg_ind"]["operations"] == ["eq"]
    assert "sunroof" in vocabulary["catalog.halon_bagg_ind"]["en"]
    definitions = {d["key"]: d for d in catalog.definitions("he")}
    assert definitions["catalog.halon_bagg_ind"]["label"] == "חלון בגג"
    assert definitions["catalog.kamut_CO2"]["policy"] == "R"
