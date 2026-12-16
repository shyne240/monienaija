# Customer phone test — offline safeguard handoff

## Status: offline prototype verified; NOT ready for a phone or APK

A disposable backend and default-deny gateway were tested locally. The database is empty: no synthetic customer has been provisioned, so sign-in and authenticated screens have not been demonstrated. There is no configured private HTTPS/DNS connection, no phone connectivity test and no approved deployment. Do not build or expose this prototype yet. The owner must be told when those remaining pieces are genuinely ready, before any build is requested.

The existing recovery candidate `7a286d8711c02c7efa2255ff7920952027fe8b31`, its source manifest, the previous preparation commit `619812476cc12c689d5d91ebac72b7c9e1d5de76`, and the backend source tree at that preparation commit remain preserved. This work adds a separate test-mode seam to the capture harness and changes preview-only app configuration and messaging; it does not replace the candidate or alter the backend `src` tree. This is not provider, banking, native Android, or production verification.

## Controls implemented

- The launcher clears the inherited environment, runs from an empty private directory rather than the repository (so its `.env` is not loaded), creates fresh test-only encryption keys in memory, and forces provider/worker gates off. It boots a fresh socket-only PostgreSQL cluster. No existing database is used.
- Phone mode skips the capture harness's fixture sidecar, provisioning/funding routes, synthetic KYC governance setup and notification-file mirror. Its notification provider rejects sending. The new mode is not imported into production application modules.
- The backend listens only on namespace loopback. The gateway listens only on a mode-0600 Unix socket inside the private instance directory. Only the account owning the socket, or a sufficiently privileged process, can access it. No TCP phone listener, public address or TLS termination is created.
- The gateway exactly matches raw method and path, rejects method overrides, ambiguous/encoded paths, unreviewed queries and all routes not listed below. Transaction-history queries are limited to `page`, `limit`, `type`, `q`, `amount`, `status`, `from`, `to`, with duplicate keys and invalid encodings rejected. Requests are bounded; request/response bodies and untrusted backend logs are not printed. Rejections return a generic unavailable message. Sessions and logout are allowed writes, not financial writes; logout may update session/push-revocation records in the disposable DB.
- The preview app displays a read-only/unavailable notice and keeps the existing push-disable controls. A notice does not disable every app button: the gateway is the enforcement point.

Exact currently reviewed methods and paths:

- POST `/api/v1/customers/sessions`
- POST `/api/v1/customers/sessions/logout`
- GET `/api/v1/customers/me`
- GET `/api/v1/customers/me/profile`
- GET `/api/v1/customers/me/status`
- GET `/api/v1/customers/me/limits`
- GET `/api/v1/customers/me/wallets`
- GET `/api/v1/customers/me/dashboard`
- GET `/api/v1/customers/me/transactions` with only the query keys above

All other routes, including registration, recovery, financial execution, provider dispatch, push registration, and sending notifications, are denied. Other read-only app views may also be unavailable; do not treat the list as a complete working mobile journey.

## What was verified offline

- Four scoped Node tests passed. A dummy upstream received each listed route, while prohibited writes, method/URL overrides, alternate path spellings, unknown routes and invalid queries were refused. Error responses did not echo the synthetic secret marker. Configuration and namespace checks reject missing safeguards.
- A separate integration test started the real app with a fresh isolated database, without the fixture sidecar. Through the Unix gateway, unauthenticated `me` and paginated transactions returned 401 from the real backend; a synthetic transfer request and encoded alternate path returned gateway 503. No financial execution or provider call was attempted. Authenticated functionality is untested.
- The integration test supplied a synthetic inherited credential marker and checked it and session-field names were absent from emitted diagnostics. It sent SIGTERM to the exact launcher PID and verified the owned instance directory was removed. The pre-existing shared PostgreSQL process was not stopped or changed. Abrupt SIGKILL, machine crash, and every possible startup failure were not exhaustively tested.
- A separate Python socket test, without the Node network guard, attempted a TCP connection to documentation-only address `192.0.2.1` in the isolated network namespace and got `ENETUNREACH`. Only loopback was present and effective capabilities were dropped with no-new-privileges. This demonstrates the tested kernel IPv4 route restriction, not a general proof against every exfiltration path. Local Unix-domain sockets and the shared filesystem remain outside network-namespace isolation and require trusted local users and filesystem permissions. The additional Node guard is defense in depth, not a substitute for OS isolation. The namespace check is for accidental misuse, not a defense against a malicious owner who controls the launcher.
- Preview configuration checks, customer TypeScript, changed-file ESLint and formatting checks passed. No app bundle export, navigation capture, APK build, installation, provider request, payment, push, public endpoint, deployment or paid service was used.

## Local offline reproduction prerequisites

Use an already prepared **Linux x86-64** workstation or WSL2 environment with the current branch and its existing matching Node dependencies, embedded PostgreSQL Linux x64 binaries, Node, `unshare`, `ip`, `setpriv`, `readlink`, a writable private temporary directory, and kernel policy allowing unprivileged user, network and capability namespaces. Tested here with Node 22.22.3. Root is rejected. Do not install packages or run `npm ci` without separate authorization. Unsupported namespace policy or missing tools must stop the test; do not remove the checks or fall back to a host-network backend. All required resources and time/capacity must already exist.

From the repository root, the following runs only the local scoped tests:

```text
node --test scripts/arena20-phone-gateway.test.cjs scripts/arena20-phone-offline.test.cjs
node scripts/arena20-preview-config.check.cjs
```

For a manual offline-only run, start `sh scripts/arena20-phone-offline.sh` with `ARENA20_PHONE_CONFIRM` set to `read-only-offline-test`. The launcher prints its own PID and Unix socket path. Stop **that exact printed launcher PID** with SIGTERM and wait for `PHONE_CLEANUP_COMPLETE`; do not assume the PID of a terminal wrapper is the launcher. The process may print a startup-failed/incomplete-cleanup message instead. If cleanup is incomplete, stop and inspect only that run's private directory and marked cluster; do not remove unknown resources or touch shared PostgreSQL. Killing the wrapper alone was observed to leave the launcher running; SIGKILL or a host crash can also prevent cleanup. Never expose the raw backend or original sidecar.

## One private-connectivity design to finish later — not deployed or validated

The candidate design is an owner-controlled VPN connecting the phone to the workstation, with a TLS reverse proxy bound **only** to the VPN interface, forwarding to the launcher's Unix socket (not to namespace backend port 3000). The owner would need to already possess or separately authorize and set up: the VPN client/server and its private access controls; an appropriate DNS name resolving privately on that phone; a certificate that the Android app actually trusts for that name; and an owner-run proxy able to access the mode-0600 socket without broadening it to other users. Bind/ACL checks must demonstrate that non-VPN and public clients cannot connect; proxy logging must not capture authorization headers, session data or request bodies. The gateway, not the proxy alone, remains mandatory. Do not use `localhost`, a raw IP, an invented hostname, an untrusted certificate, public forwarding or the existing shared database as a workaround.

This is a proposed option, not a supported tested deployment package: the proxy configuration, network ACLs, DNS, certificate, synthetic account provisioning and authenticated phone path still need implementation and verification. No VPN, DNS, certificate, hosting, tunnel or Android trust is assumed to exist. The owner must identify what is already available and authorize any installation, provisioning, network change or spend before it happens. Incremental cost could be zero only if all needed capabilities already exist; actual VPN, domain, certificate, device, service and usage costs are unknown. No price or quota is asserted.

## Remaining blockers

1. Design a narrowly scoped synthetic sign-in fixture that does not invoke financial operations, send notifications or expose the original fixture sidecar; verify authenticated allowed routes and cleanup.
2. Implement and independently test the chosen private proxy/VPN connection, TLS and DNS, including no public access and no sensitive diagnostics. Review and test the complete phone route set and unavailable-action behavior.
3. Verify owner-side prerequisites, Expo project access, preview environment resolution and any cost. Notify the owner once genuinely ready; obtain separate authorization before an APK build or any deployment.
