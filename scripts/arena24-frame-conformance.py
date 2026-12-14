#!/usr/bin/env python3
"""ARENA 24 — per-frame design-conformance tracker generator.

Reads the approved 168-frame package inventory (`DESIGN-COVERAGE.csv`, the authoritative
title/module/role/keep/improve/dependency source) and an overlay of what has actually been
assessed for each frame, then emits `docs/integration/arena24/FRAME-CONFORMANCE.csv`.

The tracker keeps FOUR SEPARATE AXES per frame. They are different questions and are never
collapsed into one "done" flag:

  1. layout_interaction     How the screen is arranged and behaves, against the frame drawing.
  2. api_wiring             Which real endpoints the screen reads/writes, and whether the write
                            paths are observed. A screen can match the drawing and still be
                            un-wired; a wire-level screen can still differ from the drawing.
  3. browser_acceptance     What was actually driven in a real browser, and WITH WHAT EVIDENCE.
     + evidence                `real-backend` = real API + real PostgreSQL, no interception.
                               `mocked-api`   = API stubbed at the browser network layer.
                               `jest`         = unit/jsdom only.
                               `none`         = not driven in a browser.
  4. remaining_dependency   The exact backend/authority contract still missing, if any. A frame
                            whose conditional layout exists but whose write contract does not is
                            recorded as blocked on that contract — the missing contract blocks
                            the OPERATION, not the layout work around it.

Values are honest defaults. A frame with no overlay entry is `not-assessed` on every axis, which
is the truth: it has not been looked at against its drawing.

Usage:
  python3 scripts/arena24-frame-conformance.py            # write the CSV, print a summary
  python3 scripts/arena24-frame-conformance.py --check    # fail if the CSV is stale
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
COVERAGE = ROOT / "docs/integration/arena24/package/DESIGN-COVERAGE.csv"
OVERLAY = ROOT / "docs/integration/arena24/frame-conformance-overlay.json"
OUT = ROOT / "docs/integration/arena24/FRAME-CONFORMANCE.csv"

AXES = [
    "layout_interaction",
    "api_wiring",
    "browser_acceptance",
    "evidence_type",
    "remaining_dependency",
    "notes",
]

DEFAULTS = {
    "layout_interaction": "not-assessed",
    "api_wiring": "not-assessed",
    "browser_acceptance": "not-driven",
    "evidence_type": "none",
    "remaining_dependency": "none-recorded",
    "notes": "",
}


def build() -> str:
    with COVERAGE.open(encoding="utf-8-sig", newline="") as fh:
        frames = list(csv.DictReader(fh))
    if len(frames) != 168:
        raise SystemExit(f"expected 168 frames in {COVERAGE}, found {len(frames)}")
    overlay = json.loads(OVERLAY.read_text()) if OVERLAY.exists() else {}

    buf = io.StringIO(newline="")
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(
        [
            "id",
            "title",
            "module",
            "intended_role",
            "layout_interaction",
            "api_wiring",
            "browser_acceptance",
            "evidence_type",
            "remaining_dependency",
            "notes",
        ]
    )
    seen = set()
    for frame in frames:
        fid = frame["id"]
        seen.add(fid)
        entry = overlay.get(fid, {})
        row = [
            fid,
            frame["title"],
            frame["module"],
            frame["role"],
            entry.get("layout_interaction", DEFAULTS["layout_interaction"]),
            entry.get("api_wiring", DEFAULTS["api_wiring"]),
            entry.get("browser_acceptance", DEFAULTS["browser_acceptance"]),
            entry.get("evidence_type", DEFAULTS["evidence_type"]),
            entry.get("remaining_dependency", DEFAULTS["remaining_dependency"]),
            entry.get("notes", DEFAULTS["notes"]),
        ]
        writer.writerow(row)
    unknown = sorted(set(overlay) - seen)
    if unknown:
        raise SystemExit(f"overlay names frames not in the package: {', '.join(unknown)}")
    return buf.getvalue()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    content = build()
    if args.check:
        current = OUT.read_text() if OUT.exists() else ""
        if current != content:
            print("FRAME-CONFORMANCE.csv is stale; run scripts/arena24-frame-conformance.py")
            return 1
        print("FRAME-CONFORMANCE.csv is up to date")
        return 0
    OUT.write_text(content)
    rows = list(csv.DictReader(io.StringIO(content)))
    from collections import Counter

    print(f"wrote {OUT.relative_to(ROOT)} ({len(rows)} frames)")
    for axis in ("layout_interaction", "api_wiring", "browser_acceptance", "evidence_type"):
        counts = Counter(r[axis] for r in rows)
        print(f"  {axis}: {dict(sorted(counts.items(), key=lambda kv: -kv[1]))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
