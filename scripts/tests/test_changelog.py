"""scripts/changelog.py: fragment checks and the release fold, on temporary copies only."""

from __future__ import annotations

import shutil
from datetime import date
from pathlib import Path

import changelog
import pytest

GOOD_FRAGMENT = "### Fixed\n\n- The bid form keeps the minimum.\n"


def write_fragments(directory: Path, fragments: dict[str, str]) -> Path:
    directory.mkdir()
    (directory / "README.md").write_text("# Not a fragment\n\nFree text.\n", encoding="utf-8")
    for name, text in fragments.items():
        (directory / name).write_text(text, encoding="utf-8")
    return directory


def test_well_formed_fragments_pass(tmp_path: Path) -> None:
    fragments = write_fragments(
        tmp_path / "changelog.d",
        {
            "feat-a.md": "### Added\n\n- One.\n- Two.\n\n### Changed\n\n- Three.\n",
            "fix-b.md": GOOD_FRAGMENT,
        },
    )
    assert changelog.check_fragments(fragments) == []


def test_the_repository_fragments_are_well_formed() -> None:
    assert changelog.check_fragments(changelog.FRAGMENTS) == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("### Removed\n\n- Gone.\n", "unknown heading '### Removed'"),
        ("### Fixed\n\n", "'### Fixed' has no bullets"),
        ("A sentence first.\n\n### Fixed\n\n- Fine.\n", "line 1: text outside a ### heading"),
        ("### Fixed\n\n- Fine.\nNot a bullet.\n", "line 4: not a '- ' bullet"),
        ("\n", "no ### heading and no bullets"),
    ],
)
def test_malformed_fragment_is_reported_by_name(tmp_path: Path, text: str, expected: str) -> None:
    fragments = write_fragments(
        tmp_path / "changelog.d", {"fix-c.md": text, "ok.md": GOOD_FRAGMENT}
    )
    (problem,) = changelog.check_fragments(fragments)
    assert problem.startswith("fix-c.md: ")
    assert expected in problem


def test_a_fragment_that_is_not_markdown_is_reported(tmp_path: Path) -> None:
    fragments = write_fragments(tmp_path / "changelog.d", {"fix-d.txt": GOOD_FRAGMENT})
    assert changelog.check_fragments(fragments) == ["fix-d.txt: a fragment must be a .md file"]


def test_release_folds_unreleased_and_fragments_into_a_version(tmp_path: Path) -> None:
    log = tmp_path / "CHANGELOG.md"
    log.write_text(
        "# Changelog\n\nIntro.\n\n## Unreleased\n\n### Fixed\n\n- Old fix.\n\n"
        "### Added\n\n- Old feature.\n\n## v0.7.0 - 2026-12-09\n\n### Added\n\n- Earlier.\n",
        encoding="utf-8",
    )
    fragments = write_fragments(
        tmp_path / "changelog.d",
        {"b-second.md": GOOD_FRAGMENT, "a-first.md": "### Changed\n\n- New look.\n"},
    )

    changelog.release(log, fragments, "v0.8.0", date(2026, 12, 11))

    assert log.read_text(encoding="utf-8") == (
        "# Changelog\n\nIntro.\n\n## Unreleased\n\n"
        f"{changelog.UNRELEASED_POINTER}\n\n"
        "## v0.8.0 - 2026-12-11\n\n"
        "### Added\n\n- Old feature.\n\n"
        "### Changed\n\n- New look.\n\n"
        "### Fixed\n\n- Old fix.\n- The bid form keeps the minimum.\n\n"
        "## v0.7.0 - 2026-12-09\n\n### Added\n\n- Earlier.\n"
    )
    assert [path.name for path in fragments.iterdir()] == ["README.md"]


def test_release_after_a_release_reads_only_fragments(tmp_path: Path) -> None:
    log = tmp_path / "CHANGELOG.md"
    log.write_text(
        f"# Changelog\n\n## Unreleased\n\n{changelog.UNRELEASED_POINTER}\n\n"
        "## v0.8.0 - 2026-12-11\n\n### Added\n\n- Earlier.\n",
        encoding="utf-8",
    )
    fragments = write_fragments(tmp_path / "changelog.d", {"fix.md": GOOD_FRAGMENT})

    changelog.release(log, fragments, "v0.8.1", date(2026, 12, 12))

    text = log.read_text(encoding="utf-8")
    assert text.count(changelog.UNRELEASED_POINTER) == 1
    assert (
        "## v0.8.1 - 2026-12-12\n\n### Fixed\n\n- The bid form keeps the minimum.\n\n## v0.8.0"
    ) in text


def test_release_of_the_real_changelog_keeps_every_bullet(tmp_path: Path) -> None:
    log = tmp_path / "CHANGELOG.md"
    shutil.copy(changelog.CHANGELOG, log)
    fragments = tmp_path / "changelog.d"
    shutil.copytree(changelog.FRAGMENTS, fragments)
    before = log.read_text(encoding="utf-8")
    fragment_bullets = [
        line
        for path in changelog.fragment_files(fragments)
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.startswith("- ")
    ]

    changelog.release(log, fragments, "v9.9.9", date(2026, 12, 31))

    after = log.read_text(encoding="utf-8")
    bullets_before = [line for line in before.splitlines() if line.startswith("- ")]
    bullets_after = [line for line in after.splitlines() if line.startswith("- ")]
    assert sorted(bullets_after) == sorted(bullets_before + fragment_bullets)
    assert after.index("## Unreleased") < after.index("## v9.9.9") < after.index("## v0.7.0")


@pytest.mark.parametrize(
    ("version", "message"),
    [("0.8.0", "version must look like v0.8.0"), ("v0.7.0", "already has v0.7.0")],
)
def test_release_refuses_a_bad_or_existing_version(
    tmp_path: Path, version: str, message: str
) -> None:
    log = tmp_path / "CHANGELOG.md"
    log.write_text("## Unreleased\n\n- x\n\n## v0.7.0 - 2026-12-09\n\n- y\n", encoding="utf-8")
    with pytest.raises(changelog.ReleaseError, match=message):
        changelog.release(log, write_fragments(tmp_path / "d", {}), version, date(2026, 12, 11))


def test_release_with_a_malformed_fragment_changes_nothing(tmp_path: Path) -> None:
    log = tmp_path / "CHANGELOG.md"
    original = "## Unreleased\n\n### Fixed\n\n- Old fix.\n"
    log.write_text(original, encoding="utf-8")
    fragments = write_fragments(tmp_path / "changelog.d", {"bad.md": "### Removed\n\n- x\n"})

    with pytest.raises(changelog.ReleaseError, match=r"bad\.md: unknown heading"):
        changelog.release(log, fragments, "v0.8.0", date(2026, 12, 11))

    assert log.read_text(encoding="utf-8") == original
    assert (fragments / "bad.md").exists()


def test_release_with_nothing_to_release_fails(tmp_path: Path) -> None:
    log = tmp_path / "CHANGELOG.md"
    log.write_text(f"## Unreleased\n\n{changelog.UNRELEASED_POINTER}\n", encoding="utf-8")
    with pytest.raises(changelog.ReleaseError, match="nothing to release"):
        changelog.release(log, write_fragments(tmp_path / "d", {}), "v0.8.0", date(2026, 12, 11))


def test_check_command_exit_code(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    fragments = write_fragments(tmp_path / "changelog.d", {"bad.md": "### Removed\n\n- x\n"})
    monkeypatch.setattr(changelog, "FRAGMENTS", fragments)
    assert changelog.main(["check"]) == 1
    (fragments / "bad.md").write_text(GOOD_FRAGMENT, encoding="utf-8")
    assert changelog.main(["check"]) == 0
