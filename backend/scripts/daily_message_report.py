"""The content quality gate of Thông điệp mỗi ngày: prints the library's counts and every check, and exits non-zero if
any check fails (the same checks app.daily_message.validate_library runs at startup and in the tests).

    python scripts/daily_message_report.py [path/to/daily_messages.json]
"""
import json
import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import daily_message as dm  # noqa: E402

PLACEHOLDER = re.compile(r"(message|thông điệp)\s*\d+|lorem|placeholder|todo|xxx|\.\.\.|…", re.IGNORECASE)


def main(path: Path) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    entries = json.loads(path.read_text(encoding="utf-8"))
    problems = dm.validate_library(entries)
    by_cat = Counter(e.get("category") for e in entries)
    print(f"Total: {len(entries)}\n")
    for c in dm.CATEGORIES:
        print(f"{dm.CATEGORY_ICONS[c]} {dm.CATEGORY_LABELS[c]}: {by_cat.get(c, 0)}/{dm.PER_CATEGORY}")
    tags = Counter(tuple(e.get("audience", [])) for e in entries)
    print("\nAudience:")
    for tag, n in tags.most_common():
        print(f"  {' + '.join(tag)}: {n}")
    words = sorted(len(e["content"].split()) for e in entries if isinstance(e.get("content"), str))
    if words:
        print(f"\nWords per message: min {words[0]}, median {words[len(words) // 2]}, max {words[-1]}")
    print("Forms:", dict(Counter(e.get("form") for e in entries)))
    print("Topics per category:", {c: len({e.get('topic') for e in entries if e.get('category') == c}) for c in dm.CATEGORIES})
    keys = Counter(" ".join(dm._words(e.get("content") or "")) for e in entries)
    gate = {
        "Exact duplicates": sum(n - 1 for n in keys.values() if n > 1),
        "Near duplicates cần review": len(dm.near_duplicates(entries)),
        "Same core idea": len(dm.same_ideas(entries)),
        "Messages dưới quality threshold": sum(1 for p in problems if "quality" in p),
        "Empty messages": sum(1 for e in entries if not (e.get("content") or "").strip()),
        "Negative/toxic messages": sum(1 for e in entries if dm.banned_in(e.get("content") or "")),
        "Unreviewed sensitive words": sum(1 for p in problems if "reviewedTerms" in p),
        "Placeholder messages": sum(1 for e in entries if PLACEHOLDER.search(e.get("content") or "")),
        "Quote/copyrighted messages": sum(1 for p in problems if "quotation marks" in p),
        "Messages không phù hợp audience": len(dm.audience_misfits(entries)) + sum(1 for p in problems if "audience must" in p),
    }
    print()
    for label, n in gate.items():
        print(f"- {label}: {n}")
    print(f"\nAll checks: {len(problems)} problem(s)")
    for p in problems[:50]:
        print("  ", p)
    return 1 if problems or any(gate.values()) else 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]) if len(sys.argv) > 1 else dm.DATA))
