#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Sanitise repo-recorded Admin Web browser captures before publication.
#
# Two distinct leak sites exist, and they are NOT on every page:
#
#   1. sidebar principal pill  — present on every authenticated page.
#      Measured: x 54–268, y 70–98 (1440-wide family)
#                x 54–262, y 70–98 (1500-wide family)
#
#   2. "Identity & Session" card — ONLY on the dashboard screen, which prints
#      the full local development credential
#        https://idp.example.com:local-admin-credential:<id>
#      Measured on dashboard-1440.png: value rows y 246–282, ink to x 969.
#      Applying this rectangle to any other page paints over real UI, which is
#      why it is gated behind the `identity` argument.
#
# Nothing else is altered.
# ---------------------------------------------------------------------------
set -euo pipefail
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
NAVY='#0B3D2E'

sanitize() {           # in out family identity(yes|no)
  local in=$1 out=$2 fam=$3 ident=${4:-no}
  if [ "$fam" = "A" ]; then
    convert "$in" -fill "$NAVY" -draw "rectangle 54,70 268,98" \
      -font "$FONT" -pointsize 11 -fill "#EAF3ED" -annotate +58+87 "operator ••••••" /tmp/_s1.png
    if [ "$ident" = "yes" ]; then
      convert /tmp/_s1.png -fill white -draw "rectangle 326,244 984,284" \
        -font "$FONT" -pointsize 12 -fill "#20302A" \
        -annotate +330+266 "local-admin-credential principal •••••••• redacted" /tmp/_s2.png
    else
      cp /tmp/_s1.png /tmp/_s2.png
    fi
  else
    convert "$in" -fill "$NAVY" -draw "rectangle 54,70 262,98" \
      -font "$FONT" -pointsize 11 -fill "#EAF3ED" -annotate +58+87 "operator ••••••" /tmp/_s1.png
    if [ "$ident" = "yes" ]; then
      convert /tmp/_s1.png -fill white -draw "rectangle 392,160 860,196" \
        -font "$FONT" -pointsize 12 -fill "#20302A" \
        -annotate +396+180 "local-admin-credential principal •••••••• redacted" /tmp/_s2.png
    else
      cp /tmp/_s1.png /tmp/_s2.png
    fi
  fi
  convert /tmp/_s2.png -strip "$out"
}
