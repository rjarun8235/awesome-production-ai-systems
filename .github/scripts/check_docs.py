"""Check every Markdown file: internal links and anchors, the 7-section template, tables, labels.

Standard library only, so it runs before anything is installed:

    python .github/scripts/check_docs.py
"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
SKIP_DIRS = {"node_modules", ".git", ".venv", ".venv311", "dist", ".pytest_cache"}

SECTIONS = [
    "1. Bottom Line (30-Second Summary)",
    "2. Reference Architecture",
    "3. Production Numbers & Budget Table",
    "4. Top 5 Production Failure Modes & Mitigations",
    "5. Implementation Checklist",
    "6. Staff / Principal Interview Traps",
    "7. Runnable Blueprint Link",
    "Further Reading",
]
FAILURE_HEADER = ["Failure Mode", "Symptom", "Root Cause", "Concrete Fix"]
BASIS_LABELS = ("Cited", "Measured", "Simulated", "Planning estimate", "Derived")
# Blueprint 05 calculates. Nothing it prints was measured.
SIMULATOR = re.compile(r"simulator|main\.py (levers|queue|gpu)|blueprint 05")
POSTMORTEM_FIELDS = [
    "Type",
    "Impact",
    "Trigger",
    "Root cause",
    "Why it was not caught",
    "Fix",
    "Detection you can add today",
]
PLACEHOLDER = re.compile(r"\b(TODO|TBD|FIXME|XXX|lorem ipsum|coming soon)\b", re.IGNORECASE)
# These resolve on github.com (repo-relative web routes), not on disk.
GITHUB_ROUTES = ("../../issues", "../../discussions", "../../pulls", "../../actions")

FENCE = re.compile(r"^(`{3,}|~{3,})")
HEADING = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
MD_LINK = re.compile(r"\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
HTML_LINK = re.compile(r"(?:href|src|srcset)=\"([^\"]+)\"")


def markdown_files() -> list[Path]:
    return sorted(
        p
        for p in ROOT.rglob("*.md")
        if not SKIP_DIRS.intersection(p.relative_to(ROOT).parts) and p.name != "report.md"
    )


def strip_fences(text: str) -> str:
    """Blank out fenced blocks but keep line numbers. Longer fences may contain shorter ones."""
    out, fence = [], None
    for line in text.splitlines():
        match = FENCE.match(line.strip())
        if fence is None and match:
            fence = match.group(1)
            out.append("")
        elif fence is not None:
            if match and line.strip() == match.group(1) and len(match.group(1)) >= len(fence):
                fence = None
            out.append("")
        else:
            out.append(line)
    return "\n".join(out)


def slug(heading: str) -> str:
    """GitHub's anchor rule: lowercase, drop punctuation, spaces to hyphens."""
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", heading)
    text = re.sub(r"[^\w\- ]", "", text.lower())
    return text.replace(" ", "-")


def anchors(path: Path) -> set[str]:
    seen: dict[str, int] = {}
    result = set()
    body = strip_fences(path.read_text(encoding="utf-8"))
    for line in body.splitlines():
        match = HEADING.match(line)
        if match:
            base = slug(match.group(2))
            count = seen.get(base, 0)
            result.add(base if count == 0 else f"{base}-{count}")
            seen[base] = count + 1
    result.update(re.findall(r"(?:id|name)=\"([^\"]+)\"", body))
    return result


def check_links(path: Path, body: str) -> list[str]:
    errors = []
    for number, raw_line in enumerate(body.splitlines(), 1):
        line = re.sub(r"`[^`]*`", "", raw_line)
        for target in MD_LINK.findall(line) + HTML_LINK.findall(line):
            if re.match(r"^(https?:|mailto:)", target) or target.startswith(GITHUB_ROUTES):
                continue
            file_part, _, anchor = target.partition("#")
            linked = (path.parent / unquote(file_part)).resolve() if file_part else path
            if not linked.exists():
                errors.append(f"line {number}: broken link {target}")
            elif anchor and linked.suffix == ".md" and anchor not in anchors(linked):
                errors.append(f"line {number}: no heading for anchor {target}")
    return errors


def cells(row: str) -> list[str]:
    return [c.strip() for c in re.split(r"(?<!\\)\|", row.strip().strip("|"))]


def tables(text: str) -> list[list[list[str]]]:
    """Every table as rows of cells, without the separator row."""
    found, current = [], []
    for line in [*text.splitlines(), ""]:
        if line.lstrip().startswith("|"):
            current.append(cells(line))
        elif current:
            found.append([r for i, r in enumerate(current) if i != 1])
            current = []
    return found


def split_sections(text: str) -> dict[str, str]:
    """Split on '## ' outside fences, keeping fenced content (Mermaid) in the result."""
    masked, original = strip_fences(text).splitlines(), text.splitlines()
    sections: dict[str, list[str]] = {}
    name = None
    for mask, line in zip(masked, original, strict=False):
        if mask.startswith("## "):
            name = mask[3:].strip()
            sections[name] = []
        elif name:
            sections[name].append(line)
    return {k: "\n".join(v) for k, v in sections.items()}


def check_pattern(path: Path, text: str) -> list[str]:
    errors = []
    number = path.parent.name[:2]
    if not re.match(rf"^# {number}\. \S", text):
        errors.append(f"title must start with '# {number}. '")
    sections = split_sections(text)
    if list(sections) != SECTIONS:
        return [*errors, f"sections must be exactly {SECTIONS}, got {list(sections)}"]

    bottom, arch, numbers, failures, checklist, traps, blueprint, reading = (
        sections[s] for s in SECTIONS
    )
    for phrase in ("**Use it when**", "**Do not use it when**"):
        if phrase not in bottom:
            errors.append(f"section 1 needs {phrase}")
    if "```mermaid" not in arch or "-.->" not in arch:
        errors.append("section 2 needs a Mermaid diagram with a dashed fallback path (-.->)")

    budget = tables(numbers)
    labelled = [t for t in budget if t[0][-1] == "Basis"]
    if not any({"p50", "p95"} <= set(t[0]) for t in labelled):
        errors.append("section 3 needs a table with p50, p95 and Basis columns")
    for table in labelled:
        for row in table[1:]:
            if not row[-1].startswith(BASIS_LABELS):
                errors.append(f"section 3: basis of '{row[0]}' must start with {BASIS_LABELS}")
            elif row[-1].startswith("Measured") and SIMULATOR.search(row[-1]):
                errors.append(f"section 3: basis of '{row[0]}' is Simulated, not Measured")
    for word in ("per 1K", "Failure budget", "First bottleneck"):
        if word.lower() not in numbers.lower():
            errors.append(f"section 3 does not mention '{word}'")

    failure_tables = [t for t in tables(failures) if t[0] == FAILURE_HEADER]
    if len(failure_tables) != 1 or len(failure_tables[0]) != 6:
        errors.append(f"section 4 needs one table {FAILURE_HEADER} with exactly 5 rows")
    checks = len(re.findall(r"^- \[ \] ", checklist, re.MULTILINE))
    if not 8 <= checks <= 10:
        errors.append(f"section 5 needs 8-10 checks, got {checks}")
    if len(re.findall(r"^### Trap \d: ", traps, re.MULTILINE)) != 3:
        errors.append("section 6 needs exactly 3 '### Trap N: ' headings")
    for phrase in ("**Sounds right:**", "**High-bar answer:**"):
        if traps.count(phrase) != 3:
            errors.append(f"section 6 needs {phrase} three times")
    if "../../blueprints/" not in blueprint:
        errors.append("section 7 must link a folder in blueprints/")
    if len(re.findall(r"^- \[.+?\]\(https?://", reading, re.MULTILINE)) < 3:
        errors.append("Further Reading needs at least 3 public links")
    return errors


def check_postmortems(text: str) -> list[str]:
    errors = []
    parts = re.split(r"^## (PM-\d\d): ", text, flags=re.MULTILINE)[1:]
    ids = parts[::2]
    if len(ids) < 10 or ids != [f"PM-{i:02d}" for i in range(1, len(ids) + 1)]:
        errors.append(f"expected at least 10 postmortems numbered from PM-01, got {ids}")
    for name, body in zip(ids, parts[1::2], strict=True):
        found = re.findall(r"^- \*\*(.+?):\*\*", body, re.MULTILINE)
        if found[: len(POSTMORTEM_FIELDS)] != POSTMORTEM_FIELDS:
            errors.append(f"{name}: fields must be {POSTMORTEM_FIELDS}, got {found}")
    return errors


def check_table_shape(body: str) -> list[str]:
    errors = []
    for table in tables(body):
        width = len(table[0])
        errors.extend(
            f"table row has {len(row)} cells, header has {width}: {row[0][:40]}"
            for row in table[1:]
            if len(row) != width
        )
    return errors


def main() -> int:
    failures = 0
    files = markdown_files()
    patterns = 0
    for path in files:
        text = path.read_text(encoding="utf-8")
        body = strip_fences(text)
        errors = check_links(path, body) + check_table_shape(body)
        relative = path.relative_to(ROOT).as_posix()
        if relative.startswith(("docs/", "blueprints/")) or relative == "README.md":
            errors += [f"placeholder text: {m}" for m in PLACEHOLDER.findall(body)]
        if re.fullmatch(r"docs/\d\d-[^/]+/README\.md", relative):
            patterns += 1
            errors += check_pattern(path, text)
        if path.name == "postmortems.md":
            errors += check_postmortems(text)
        for error in errors:
            print(f"{relative}: {error}")
        failures += len(errors)
    if patterns != 12:
        print(f"expected 12 pattern guides, found {patterns}")
        failures += 1
    print(f"{len(files)} Markdown files, {patterns} pattern guides, {failures} problem(s)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
