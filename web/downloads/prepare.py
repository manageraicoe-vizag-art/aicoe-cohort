"""Week 1, step 1: turn your base table and documents into clean, structured records.

    python prepare.py

1. data/table.csv: the base table of your problem statement. Each row becomes one record.
   A row is skipped until it has a source link, so nothing unchecked reaches your app.
2. data/raw/: every file listed in data/sources.csv (PDF, Markdown, text or saved web page).
   Its text is cleaned, personal data is removed, and each section becomes one record.

Both go into data/processed/records.jsonl. You can use the table, documents, or both.
"""
import csv
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from bs4 import BeautifulSoup
from pypdf import PdfReader

# The two columns of your table that users will filter by (your problem statement suggests two).
FILTER_1 = ""   # for example "state": search.py calls it doc_type
FILTER_2 = ""   # for example "government or private": search.py calls it audience
MIN_ROWS = 50   # the programme's minimum number of finished rows

TABLE = Path("data/table.csv")
SOURCE, SOURCE_TYPE, CHECKED = "source link", "source type", "checked on"
PHONE_COLUMNS = ("phone", "helpline")   # public office numbers: kept, unlike phone numbers anywhere else

RAW = Path("data/raw")
SOURCES = Path("data/sources.csv")
OUT = Path("data/processed/records.jsonl")
MIN_SECTION_CHARS = 80   # shorter sections are joined to the one before

# Personal data we never keep. Add patterns for anything else your documents contain.
PII = [
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email removed]"),
    (re.compile(r"(?<!\d)(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)"), "[phone removed]"),
    (re.compile(r"(?<!\d)\d{4}\s\d{4}\s\d{4}(?!\d)"), "[id number removed]"),
]


def read_pages(path):
    """Return a list of (page number or None, text)."""
    suffix = path.suffix.lower()
    if suffix == ".pdf":
        return [(i + 1, p.extract_text() or "") for i, p in enumerate(PdfReader(path).pages)]
    text = path.read_text(encoding="utf-8", errors="ignore")
    if suffix in (".html", ".htm"):
        soup = BeautifulSoup(text, "html.parser")
        for tag in soup(["script", "style", "nav", "header", "footer"]):
            tag.decompose()
        # keep headings recognisable for the section splitter
        for h in soup.find_all(["h1", "h2", "h3", "h4"]):
            h.insert_before("\n# ")
        text = soup.get_text("\n")
    return [(None, text)]


def clean(pages):
    """Remove repeated headers and footers, page numbers, broken hyphenation and personal data."""
    lines_per_page = [[ln.strip() for ln in text.splitlines()] for _, text in pages]
    # a line that appears on more than half of the pages is a header or footer
    counts = Counter(ln for lines in lines_per_page for ln in set(lines) if ln)
    repeated = {ln for ln, n in counts.items() if len(pages) > 2 and n > len(pages) / 2}
    out, removed = [], Counter()
    for (page, _), lines in zip(pages, lines_per_page):
        keep = []
        for ln in lines:
            if ln in repeated or re.fullmatch(r"(page\s*)?\d+(\s*of\s*\d+)?", ln, re.I):
                continue
            keep.append(ln)
        text = "\n".join(keep)
        text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)  # join words broken across lines
        for pattern, label in PII:
            text, n = pattern.subn(label, text)
            removed[label] += n
        out.append((page, text))
    return out, removed


def is_heading(line):
    if line.startswith("#"):
        return True
    if not (3 <= len(line) <= 80) or line.endswith((".", ",", ";", ":")):
        return False
    words = line.split()
    if len(words) > 10:
        return False
    numbered = re.match(r"^(\d+(\.\d+)*\.?|[IVX]+\.)\s+\w", line)
    return bool(numbered) or line.isupper() or sum(w[:1].isupper() for w in words) >= max(1, len(words) - 1)


def sections(pages, title):
    """Split cleaned pages into (section name, first page, text)."""
    out, name, page_start, buf = [], title, pages[0][0] if pages else None, []
    for page, text in pages:
        for line in text.splitlines():
            if not line:
                buf.append("")
                continue
            if is_heading(line):
                if "".join(buf).strip():
                    out.append([name, page_start, "\n".join(buf).strip()])
                name, page_start, buf = line.lstrip("# ").strip()[:120], page, []
            else:
                buf.append(line)
    if "".join(buf).strip():
        out.append([name, page_start, "\n".join(buf).strip()])
    merged = []
    for sec in out:
        if merged and len(sec[2]) < MIN_SECTION_CHARS:
            merged[-1][2] += "\n" + sec[2]
        else:
            merged.append(sec)
    return merged


def slug(text):
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:50]


def read_table(path):
    """One record per finished row of the base table. Returns (records, personal data removed)."""
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        columns = [(c or "").strip() for c in reader.fieldnames or []]
        reader.fieldnames = columns
        rows = [{k: (v or "").strip() for k, v in r.items() if isinstance(v, (str, type(None))) and k} for r in reader]
    if SOURCE not in columns:
        raise SystemExit(f'{path}: there is no "{SOURCE}" column. Keep the header of the base table as it is.')
    for f in (FILTER_1, FILTER_2):
        if f and f not in columns:
            raise SystemExit(f'{path}: there is no "{f}" column. Check FILTER_1 and FILTER_2 in prepare.py.')
    facts = [c for c in columns if c not in (SOURCE, SOURCE_TYPE, CHECKED)]
    name, second = facts[0], facts[1]

    records, used, removed, no_source, repeated, gaps, undated = [], Counter(), Counter(), [], [], [], 0
    seen = set()
    for n, row in enumerate(rows, 2):   # row 1 is the header
        if not any(row.values()):
            continue
        if not row[name] or not re.match(r"https?://\S+\.\S+", row[SOURCE]):
            no_source.append(n)
            continue
        same = tuple(row[c].lower() for c in facts)
        if same in seen:
            repeated.append(n)
            continue
        seen.add(same)
        lines = []
        for c in facts:
            value = row[c]
            if not value:
                gaps.append(f"row {n}: {c}")
                continue
            if not any(w in c.lower() for w in PHONE_COLUMNS):
                for pattern, label in PII:
                    value, k = pattern.subn(label, value)
                    removed[label] += k
            # the name of the column travels with its value, so the row makes sense on its own
            lines.append(f"{c[:1].upper()}{c[1:]}: {value}")
        undated += not row.get(CHECKED)
        # the id comes from the row's first two cells, so sorting the table doesn't break your test questions
        key = slug(f"{row[name]} {row[second]}") or f"row-{n}"
        used[key] += 1
        if used[key] > 1:
            key = f"{key}-{used[key]}"
        records.append({
            "id": f"{key}#1",
            "file": path.name,
            "title": row[name],
            "section": row[second] or row[name],
            "page": None,
            "source_url": row[SOURCE],
            "date": row.get(CHECKED, ""),
            "doc_type": row.get(FILTER_1, "") if FILTER_1 else row.get(SOURCE_TYPE, ""),
            "audience": row.get(FILTER_2, "") if FILTER_2 else "",
            "text": "\n".join(lines),
        })

    print(f"{path}: {len(records)} finished rows" + (f" of the {MIN_ROWS} you need" if len(records) < MIN_ROWS else ""))
    if no_source:
        print(f"  Skipped, no name or source link yet: rows {', '.join(map(str, no_source[:15]))}{'...' if len(no_source) > 15 else ''}")
    if repeated:
        print(f"  Skipped, the same as an earlier row: rows {', '.join(map(str, repeated[:15]))}")
    if gaps:
        print(f'  {len(gaps)} empty cells (write "not found" if the source doesn\'t say): {"; ".join(gaps[:5])}{"..." if len(gaps) > 5 else ""}')
    if undated:
        print(f'  {undated} rows have no "{CHECKED}" date')
    return records, removed


def main():
    sources = {}
    if SOURCES.exists():
        sources = {r["file"].strip(): r for r in csv.DictReader(SOURCES.open(encoding="utf-8-sig"))}
    files = sorted(p for p in RAW.rglob("*") if p.is_file() and not p.name.startswith("."))
    missing = [p.name for p in files if p.name not in sources]
    if missing:
        print("Not in data/sources.csv, skipped (add a row for each):", ", ".join(missing))

    records, seen, total_removed = [], set(), Counter()
    if TABLE.exists():
        records, removed = read_table(TABLE)
        total_removed.update(removed)
    for path in files:
        meta = sources.get(path.name)
        if not meta:
            continue
        pages, removed = clean(read_pages(path))
        total_removed.update(removed)
        text_chars = sum(len(t.strip()) for _, t in pages)
        if text_chars < 100:
            print(f"WARNING {path.name}: almost no text. Scanned PDF? Replace it with a text version.")
            continue
        title = meta.get("title") or path.stem
        for i, (name, page, text) in enumerate(sections(pages, title), 1):
            text = re.sub(r"[ \t]+", " ", text)
            text = re.sub(r"\n{3,}", "\n\n", text).strip()
            h = hashlib.sha1(text.lower().encode()).hexdigest()
            if h in seen:  # the same text twice (a repeated page or copied section)
                continue
            seen.add(h)
            records.append({
                "id": f"{slug(path.stem)}#{i}",
                "file": path.name,
                "title": title,
                "section": name,
                "page": page,
                "source_url": meta.get("source_url", ""),
                "date": meta.get("date", ""),
                "doc_type": meta.get("doc_type", ""),
                "audience": meta.get("audience", ""),
                "text": text,
            })

    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8") as f:
        for r in records:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"{len(records)} records from {len({r['file'] for r in records})} files -> {OUT}")
    if any(total_removed.values()):
        print("Personal data removed:", {k: n for k, n in total_removed.items() if n})


if __name__ == "__main__":
    main()
