#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Sanitise repo-recorded Admin Web browser captures before publishing them
# outside this repository.
#
# The recorded evidence contains exactly one class of sensitive content: the
# local development credential string that the app prints on its own dashboard
# ("https://idp.example.com:local-admin-credential:<id>") plus the truncated
# form of the same id in the sidebar principal pill. Both are replaced with an
# explicit redaction marker. Nothing else is painted over: headings, labels,
# tables, counts and layout are the application's own output.
#
# Two geometry families exist in the repo's evidence; both are handled.
# ---------------------------------------------------------------------------
set -euo pipefail
FONT=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf
SIDE_FILL='#0B3D2E'

# family: design-real (1440 wide) or mission-25e (1500x1000)
sanitize() {
  local in=$1 out=$2 family=$3
  if [ "$family" = "1440" ]; then
    # sidebar pill 56,72–266,96 ; identity value 322,218–780,264
    convert "$in" \
      -fill "$SIDE_FILL" -draw "rectangle 54,70 268,98" \
      -fill white      -draw "rectangle 322,216 782,266" \
      -font "$FONT" -pointsize 11 -fill '#EAF3ED' -annotate +58+87 'operator ••••••' \
      -font "$FONT" -pointsize 12 -fill '#20302A' -annotate +325+238 'principal ••••••••  (redacted for distribution)'
  else
    # sidebar pill 58,74–258,96 ; identity value 396,156–876,208
    convert "$in" \
      -fill "$SIDE_FILL" -draw "rectangle 54,70 262,98" \
      -fill white      -draw "rectangle 394,154 880,210" \
      -font "$FONT" -pointsize 11 -fill '#EAF3ED' -annotate +58+87 'operator ••••••' \
      -font "$FONT" -pointsize 13 -fill '#20302A' -annotate +398+180 'principal ••••••••  (redacted)'
  fi
  convert "$out" -strip "$out"
}
