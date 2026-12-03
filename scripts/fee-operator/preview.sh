#!/usr/bin/env bash
# Node 22 / Linux x64. Never connect this fixture to an existing database or provider.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ${FEE_PREVIEW_CONFIRM:-} != synthetic-only || -e .env || $(id -u) == 0 ]]; then
  echo 'Use a disposable, .env-free checkout as non-root with FEE_PREVIEW_CONFIRM=synthetic-only.' >&2
  exit 1
fi
[[ $# == 0 || ( $# == 1 && ( $1 == --verify || $1 == --verify-commission ) ) ]] || { echo 'Usage: preview.sh [--verify|--verify-commission]' >&2; exit 2; }
# No inherited app configuration, provider credentials or database URLs. Keep only local tools,
# optional system Chromium libraries, and the public parameters for this disposable run.
if [[ ${FEE_CLEAN_SHELL:-} != yes ]]; then
  default_output=data/validation/fee-operator
  if [[ ${1:-} == --verify-commission ]]; then default_output=data/validation/commission-operator; fi
  exec env -i HOME="$HOME" PATH="$PATH" LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-}" \
    FEE_CLEAN_SHELL=yes FEE_PREVIEW_CONFIRM=synthetic-only \
    FEE_PG_PORT="${FEE_PG_PORT:-55486}" FEE_API_PORT="${FEE_API_PORT:-4752}" \
    FEE_WEB_PORT="${FEE_WEB_PORT:-4753}" FEE_CHROMIUM_PATH="${FEE_CHROMIUM_PATH:-}" \
    FEE_EVIDENCE_DIR="${FEE_EVIDENCE_DIR:-$default_output}" \
    bash scripts/fee-operator/preview.sh "$@"
fi
umask 077
pg="$PWD/node_modules/@embedded-postgres/linux-x64/native"
export LD_LIBRARY_PATH="$pg/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
[[ -x "$pg/bin/initdb" && -f dist/app.module.js && -f apps/admin-web/dist/index.html ]] || {
  echo 'Install dependencies and build root + Admin Web first (see evidence README).' >&2; exit 1;
}
if [[ -z ${FEE_CHROMIUM_PATH:-} ]]; then unset FEE_CHROMIUM_PATH; fi
scratch=$(mktemp -d)
api_pid=''; pg_started=''
cleanup() {
  if [[ -n $api_pid ]]; then kill "$api_pid" 2>/dev/null || :; wait "$api_pid" 2>/dev/null || :; fi
  if [[ -n $pg_started ]]; then "$pg/bin/pg_ctl" -D "$scratch/db" -m fast -w stop >/dev/null; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
mkdir -p "$scratch/scripts" "$scratch/docs/deployment/config" "$scratch/sock"
cp scripts/prepare-pg-test-env.js "$scratch/scripts/"
cp .env.example "$scratch/"
cp docs/deployment/config/v1-workforce-bootstrap.env.template "$scratch/docs/deployment/config/"
node "$scratch/scripts/prepare-pg-test-env.js" --create-if-missing
run() { node --env-file="$scratch/.env" "$@"; }
random() { node -p "require('node:crypto').randomBytes(24).toString('hex')"; }
export NODE_ENV=test DB_HOST=127.0.0.1 DB_ADMIN_NAME=postgres DB_PORT=${FEE_PG_PORT:-55486}
export DB_NAME=disposable_a11_fee DB_USER=fee_preview_owner DB_SSL=false
export MIGRATOR_DB_USER=fee_preview_migrator RUNTIME_DB_USER=fee_preview_runtime AUTHORITY_DB_USER=fee_preview_checker
DB_PASSWORD=$(random); MIGRATOR_DB_PASSWORD=$(random); RUNTIME_DB_PASSWORD=$(random); AUTHORITY_DB_PASSWORD=$(random)
export DB_PASSWORD MIGRATOR_DB_PASSWORD RUNTIME_DB_PASSWORD AUTHORITY_DB_PASSWORD
export PROTECTED_AUTHORITY_DB_HOST=$DB_HOST PROTECTED_AUTHORITY_DB_PORT=$DB_PORT PROTECTED_AUTHORITY_DB_NAME=$DB_NAME
export PROTECTED_AUTHORITY_DB_USER=$AUTHORITY_DB_USER PROTECTED_AUTHORITY_DB_PASSWORD=$AUTHORITY_DB_PASSWORD
export LOCAL_DEV_SEED_CONFIRM=disposable-local-database NOTIFICATION_WORKER_ENABLED=false
export CASH_TO_CASH_EXPIRY_WORKER_ENABLED=false KYC_TIER_WORKER_ENABLED=false BANKING_DISPATCH_WORKER_ENABLED=false
export B9_PREVIEW_PORT=${FEE_WEB_PORT:-4753} B9_API_PORT=${FEE_API_PORT:-4752}
for port in "$DB_PORT" "$B9_API_PORT" "$B9_PREVIEW_PORT"; do
  [[ $port =~ ^[1-9][0-9]{0,4}$ && $port -lt 65536 ]] || { echo 'Invalid port.' >&2; exit 2; }
done
printf '%s\n' "$DB_PASSWORD" >"$scratch/pw"
"$pg/bin/initdb" -D "$scratch/db" -U "$DB_USER" --pwfile="$scratch/pw" \
  --auth=scram-sha-256 --locale=C --encoding=UTF8 >"$scratch/init.log"
"$pg/bin/pg_ctl" -D "$scratch/db" -o "-h 127.0.0.1 -p $DB_PORT -k $scratch/sock" \
  -l "$scratch/pg.log" -w start
pg_started=yes
# Create logins first: the new database must be owned by the migrator, not the superuser.
run scripts/provision-database-roles.js --phase=cluster
PROVISION_DATABASE=true run scripts/provision-database-roles.js --phase=cluster
run scripts/provision-database-roles.js --phase=before-migrations
DB_USER=$MIGRATOR_DB_USER DB_PASSWORD=$MIGRATOR_DB_PASSWORD \
  run node_modules/typeorm/cli.js migration:run -d dist/config/data-source.js >"$scratch/migrate.log"
run scripts/provision-database-roles.js --phase=after-migrations
for seed in scripts/local-dev-seed-11-roles.js scripts/local-dev-seed-20-agent-network.js scripts/fee-operator/fixture.cjs; do
  DB_USER=$MIGRATOR_DB_USER DB_PASSWORD=$MIGRATOR_DB_PASSWORD run "$seed"
done
DB_USER=$RUNTIME_DB_USER DB_PASSWORD=$RUNTIME_DB_PASSWORD node --env-file="$scratch/.env" \
  scripts/b9-real-session-server.cjs apps/admin-web/dist >"$scratch/server.log" 2>&1 & api_pid=$!
# Require THIS child's readiness, not another process that could already own the port.
for ((i=0; i<120; i++)); do
  if grep -q B9_SERVER_READY "$scratch/server.log"; then break; fi
  kill -0 "$api_pid" 2>/dev/null || { tail -8 "$scratch/server.log"; exit 1; }
  sleep .25
done
grep -q B9_SERVER_READY "$scratch/server.log" || { echo 'Preview did not become ready'; exit 1; }
echo "Synthetic fee console: http://127.0.0.1:$B9_PREVIEW_PORT (Ctrl-C discards this cluster)"
if [[ ${1:-} == --verify ]]; then
  DB_USER=$MIGRATOR_DB_USER DB_PASSWORD=$MIGRATOR_DB_PASSWORD run scripts/fee-operator/browser.cjs
elif [[ ${1:-} == --verify-commission ]]; then
  DB_USER=$MIGRATOR_DB_USER DB_PASSWORD=$MIGRATOR_DB_PASSWORD run scripts/commission-operator/browser.cjs
else
  wait "$api_pid"
fi
