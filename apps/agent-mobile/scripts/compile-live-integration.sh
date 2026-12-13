#!/usr/bin/env bash
# Compiles the shipped push client modules to CommonJS so the live integration check can drive
# the REAL code against a real server, without adding a Babel register hook to the app's deps.
set -euo pipefail
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${1:-/tmp/a22-live/out}"
CFG="$(mktemp /tmp/tsconfig.live.XXXXXX.json)"
cat > "$CFG" <<JSON
{
  "extends": "$APP_DIR/tsconfig.json",
  "compilerOptions": {
    "noEmit": false,
    "outDir": "$OUT",
    "module": "commonjs",
    "moduleResolution": "node",
    "target": "ES2022",
    "jsx": "react-jsx",
    "skipLibCheck": true,
    "allowJs": true,
    "esModuleInterop": true,
    "declaration": false,
    "sourceMap": false
  },
  "include": [
    "$APP_DIR/src/services/push-binding.ts",
    "$APP_DIR/src/services/api-client.ts",
    "$APP_DIR/src/services/secure-storage.ts",
    "$APP_DIR/src/services/push-navigation-agent.ts"
  ]
}
JSON
cd "$APP_DIR" && npx tsc -p "$CFG"
echo "compiled shipped modules -> $OUT"
