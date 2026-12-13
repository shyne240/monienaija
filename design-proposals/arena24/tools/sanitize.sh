#!/usr/bin/env bash
# Sanitise repo-recorded Admin Web browser captures for publishing outside the repo.
# Two credential leak classes exist in the recorded evidence and both are removed here:
#   1. sidebar principal row  (a truncated local credential / principal id)
#   2. "Identity & Session" card value region (full local-admin-credential:<id>)
# Nothing else is altered: layout, labels, data and headings are the app's own output.
set -euo pipefail
SRC="$1"; DST="$2"
DEJAVU=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf

sanitize() {  # $1=in $2=out $3=sidebar rect x0,y0,x1,y1 $4=idcard rect
  convert "$1" \
    -fill '#0B3D2E' -draw "rectangle $3" \
    -fill white   -draw "rectangle $4" \
    -font "$DEJAVU" -pointsize 13 -fill '#EAF3ED' \
    -annotate +60+90 'operator ••••••' \
    -font "$DEJAVU" -pointsize 15 -fill '#20302A' \
    -annotate +400+182 'principal •••••••• (redacted)' \
    "$2"
}
