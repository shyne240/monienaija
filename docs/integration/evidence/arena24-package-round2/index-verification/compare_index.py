#!/usr/bin/env python3
"""Compare the retrieved live index export with the intended post-write text.

Read-only. Normalises encoding (UTF-8), line endings (CRLF/LF) and blank-line runs,
then reports exact differences in headings, URLs, totals and the batch-10 block.
"""
import difflib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    with open(os.path.join(HERE, name), encoding="utf-8", newline="") as fh:
        raw = fh.read()
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    return raw, text


def normalise_blank(text):
    # Collapse runs of blank lines: the Drive export pads paragraphs with blank lines.
    lines = [ln.rstrip() for ln in text.split("\n")]
    out = []
    for ln in lines:
        if ln == "" and out and out[-1] == "":
            continue
        out.append(ln)
    return "\n".join(out).strip() + "\n"


def headings(text):
    return [ln for ln in text.split("\n") if ln.startswith("#")]


def urls(text):
    return re.findall(r"https?://[^\s`)]+", text)


def main():
    live_name = "live-export-retrieved-2026-12-16.txt"
    intended_name = "intended-after-write.txt"
    prewrite_name = "pre-write-recovery-22647-bytes.txt"

    live_raw, live = load(live_name)
    intended_raw, intended = load(intended_name)
    _, prewrite = load(prewrite_name)

    live_n = normalise_blank(live)
    intended_n = normalise_blank(intended)
    prewrite_n = normalise_blank(prewrite)

    report = {
        "bytes": {
            "live_export": len(live_raw.encode("utf-8")),
            "intended_LF": len(intended.encode("utf-8")),
            "intended_CRLF": len(intended.replace("\n", "\r\n").encode("utf-8")),
            "prewrite_recovery": len(prewrite_n.encode("utf-8")),
        },
        "exact_after_blank_normalisation": live_n == intended_n,
        "headings_equal": headings(live) == headings(intended),
        "urls_equal_as_list": urls(live) == urls(intended),
        "url_count": {"live": len(urls(live)), "intended": len(urls(intended))},
        "totals_lines": [
            ln for ln in live.split("\n")
            if ln.startswith(("Layout:", "API wiring:", "Evidence type"))
        ],
        "batch10_section_present": "## Batch 10 (groups 2 and 3" in live,
        "stale_totals_present": "67 partial" in live or "59 not assessed" in live,
    }

    # Line-level diff of normalised texts, written as evidence.
    diff = list(difflib.unified_diff(
        intended_n.split("\n"), live_n.split("\n"),
        fromfile="intended-after-write (normalised)",
        tofile="live-export (normalised)", lineterm=""))
    with open(os.path.join(HERE, "diff-intended-vs-live.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(diff) + "\n")

    url_missing = sorted(set(urls(intended)) - set(urls(live)))
    url_extra = sorted(set(urls(live)) - set(urls(intended)))
    report["urls_missing_in_live"] = url_missing
    report["urls_extra_in_live"] = url_extra
    report["diff_line_count"] = len(diff)

    # Nothing from the pre-write text may be lost (blank-normalised, line-level).
    lost = [ln for ln in prewrite_n.split("\n") if ln and ln not in set(live_n.split("\n"))]
    report["prewrite_lines_missing_from_live"] = lost
    report["prewrite_line_count"] = len([ln for ln in prewrite_n.split("\n") if ln])

    with open(os.path.join(HERE, "compare-report.json"), "w", encoding="utf-8") as fh:
        json.dump(report, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
