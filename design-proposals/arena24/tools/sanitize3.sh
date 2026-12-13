#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Sanitise repo-recorded Admin Web browser captures before publication.
#
# The recorded evidence leaks exactly one class of sensitive value: the local
# development credential string the app prints on its own dashboard surface
#   https://idp.example.com:local-admin-credential:<id>
# and the truncated form of the same id in the sidebar principal pill.
#
# Every rectangle below was measured from the pixels (row/column ink scans) and
# then verified by re-cropping the result. Nothing else is painted over.
#
#   family A = docs/admin-m2/evidence/design-real/*-1440.png  (1440 wide)
#   family B = docs/integration/*/evidence/screenshots/*.png   (1500x1000)
# ---------------------------------------------------------------------------
set -euo pipefail
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
NAVY='#0B3D2E'

family_of() {
  case "$1" in
    *design-real*) echo A ;;
    *)             echo B ;;
  esac
}

sanitize() {
  local in=$1 out=$2 fam=$3
  if [ "$fam" = "A" ]; then
    convert "$in" \
      -fill "$NAVY" -draw "rectangle 54,70 268,98" \
      -fill white -draw "rectangle 326,246 976,282" \
      -font "$FONT" -pointsize 11 -fill "#EAF3ED" -annotate +58+87 "operator ••••••" \
      -font "$FONT" -pointsize 12 -fill "#20302A" -annotate +330+266 "local-admin-credential principal •••••••• redacted" \
      -strip "$out"
  else
    convert "$in" \
      -fill "$NAVY" -draw "rectangle 54,70 262,98" \
      -fill white -draw "rectangle 392,160 860,194" \
      -font "$FONT" -pointsize 11 -fill "#EAF3ED" -annotate +58+87 "operator ••••••" \
      -font "$FONT" -pointsize 12 -fill "#20302A" -annotate +396+180 "local-admin-credential principal •••••••• redacted" \
      -strip "$out"
  fi
}
