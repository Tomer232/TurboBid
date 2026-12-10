"""Check changelog fragments and fold them into CHANGELOG.md at a release.

Each PR adds its own file under changelog.d/ instead of editing CHANGELOG.md, so parallel
PRs never clash on one file. Usage:

    python scripts/changelog.py check
    python scripts/changelog.py release vX.Y.Z [--date YYYY-MM-DD]
"""

from __future__ import annotations

import argparse
import re
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CHANGELOG = REPO / "CHANGELOG.md"
FRAGMENTS = REPO / "changelog.d"
FRAGMENTS_README = "README.md"
SECTIONS = ("Added", "Changed", "Fixed")
UNRELEASED_POINTER = "Changes waiting for the next release are fragments in `changelog.d/`."
VERSION = re.compile(r"v\d+\.\d+\.\d+")
UNRELEASED_SECTION = re.compile(r"^## Unreleased\n(.*?)(?=^## |\Z)", re.MULTILINE | re.DOTALL)

Entries = dict[str, list[str]]


class ReleaseError(Exception):
    pass


def parse_entries(text: str) -> tuple[Entries, list[str]]:
    """Read `### Section` headings and their `- ` bullets; return them and any problems."""
    entries: Entries = {}
    problems: list[str] = []
    section: str | None = None
    for number, line in enumerate(text.splitlines(), start=1):
        stripped = line.strip()
        if not stripped or stripped == UNRELEASED_POINTER:
            continue
        if stripped.startswith("### "):
            section = stripped.removeprefix("### ").strip()
            entries.setdefault(section, [])
        elif section is None:
            problems.append(f"line {number}: text outside a ### heading: {stripped!r}")
        elif stripped.startswith("- "):
            entries[section].append(stripped)
        else:
            problems.append(f"line {number}: not a '- ' bullet: {stripped!r}")
    for name, bullets in entries.items():
        if name not in SECTIONS:
            problems.append(f"unknown heading '### {name}', use one of {', '.join(SECTIONS)}")
        elif not bullets:
            problems.append(f"'### {name}' has no bullets")
    return {name: entries[name] for name in SECTIONS if name in entries}, problems


def fragment_files(directory: Path) -> list[Path]:
    return sorted(path for path in directory.iterdir() if path.name != FRAGMENTS_README)


def check_fragments(directory: Path) -> list[str]:
    """Every problem in every fragment, each prefixed with its file name."""
    problems: list[str] = []
    for path in fragment_files(directory):
        if path.suffix != ".md":
            problems.append(f"{path.name}: a fragment must be a .md file")
            continue
        entries, fragment_problems = parse_entries(path.read_text(encoding="utf-8"))
        if not entries and not fragment_problems:
            fragment_problems = ["no ### heading and no bullets"]
        problems.extend(f"{path.name}: {problem}" for problem in fragment_problems)
    return problems


def render_release(version: str, release_date: date, entries: Entries) -> str:
    blocks = [f"## {version} - {release_date.isoformat()}"]
    blocks += [f"### {name}\n\n" + "\n".join(bullets) for name, bullets in entries.items()]
    return "\n\n".join(blocks)


def release(changelog: Path, fragments: Path, version: str, release_date: date) -> None:
    """Move the Unreleased bullets and every fragment into a new version section, then
    delete the fragments."""
    if not VERSION.fullmatch(version):
        raise ReleaseError(f"version must look like v0.8.0, not {version!r}")
    text = changelog.read_text(encoding="utf-8")
    if re.search(rf"^## {re.escape(version)} ", text, re.MULTILINE):
        raise ReleaseError(f"{changelog.name} already has {version}")
    unreleased = UNRELEASED_SECTION.search(text)
    if unreleased is None:
        raise ReleaseError(f"{changelog.name} has no '## Unreleased' section")

    merged: Entries = {name: [] for name in SECTIONS}
    problems: list[str] = []
    sources = [(changelog.name, unreleased.group(1))]
    sources += [(path.name, path.read_text(encoding="utf-8")) for path in fragment_files(fragments)]
    for name, source_text in sources:
        entries, source_problems = parse_entries(source_text)
        problems.extend(f"{name}: {problem}" for problem in source_problems)
        for section, bullets in entries.items():
            merged[section].extend(bullets)
    if problems:
        raise ReleaseError("\n".join(problems))
    merged = {name: bullets for name, bullets in merged.items() if bullets}
    if not merged:
        raise ReleaseError("nothing to release: no Unreleased bullets and no fragments")

    head = f"## Unreleased\n\n{UNRELEASED_POINTER}\n\n" + render_release(
        version, release_date, merged
    )
    rest = text[unreleased.end() :]
    tail = f"\n\n{rest}" if rest else "\n"
    changelog.write_text(text[: unreleased.start()] + head + tail, encoding="utf-8")
    for path in fragment_files(fragments):
        path.unlink()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("check", help="fail on a malformed fragment in changelog.d/")
    release_command = commands.add_parser("release", help="fold fragments into CHANGELOG.md")
    release_command.add_argument("version", help="for example v0.8.0")
    release_command.add_argument(
        "--date", type=date.fromisoformat, default=date.today(), help="YYYY-MM-DD, default today"
    )
    arguments = parser.parse_args(argv)

    if arguments.command == "check":
        problems = check_fragments(FRAGMENTS)
        for problem in problems:
            print(f"changelog.d/{problem}", file=sys.stderr)
        if problems:
            return 1
        print(f"{len(fragment_files(FRAGMENTS))} changelog fragments are well formed")
        return 0

    try:
        release(CHANGELOG, FRAGMENTS, arguments.version, arguments.date)
    except ReleaseError as error:
        print(error, file=sys.stderr)
        return 1
    print(f"Folded the fragments into {arguments.version} in CHANGELOG.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
