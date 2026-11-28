# Humite 2FA Extension — Opaque-Box & Adversarial E2E Test Suite (Tiers 1–5)

Independent, zero-dependency Node 22+ ESM (`node:test`) E2E test suite verifying the Humite 2FA production extension across **88 requirement-driven test cases (Tiers 1–4)** plus **4 Tier 5 adversarial concurrency & edge-case tests (92 total)**:

- **Tier 1 (`specs/tier1-feature-coverage.test.mjs`)**: 34 feature coverage tests across Areas A–F (`>= 5` per area)
- **Tier 2 (`specs/tier2-part1-account-vault-recovery.test.mjs` + `specs/tier2-part2-recovery-policy-login.test.mjs` + `specs/tier2-rate-limits.test.mjs` + `specs/unconfigured-key.test.mjs`)**: 34 boundary/corner/security tests across Areas A–F (`>= 5` per area, partitioned across isolated JVM boots so `2fa-reset-ip` and `recovery:request-ip` rate limits never cross-talk, plus blank `HUMITE_TWO_FACTOR_ENCRYPTION_KEY` boot)
- **Tier 3 (`specs/tier3-cross-feature.test.mjs`)**: 14 pairwise cross-feature combination tests (`T3-01`..`T3-14`)
- **Tier 4 (`specs/tier4-real-world.test.mjs` + `specs/tier4-takeover-defense.test.mjs`)**: 6 real-world multi-actor end-to-end scenarios (`T4-01`..`T4-04`, `T4-06`, plus `T4-05` in its own isolated boot)
- **Tier 5 (`specs/tier5-adversarial.test.mjs`)**: 4 adversarial concurrency & edge-case regression tests (`T5-01`..`T5-04`)

## Quick Usage

### 1. Pre-flight Validation (No DB or Running Backend Required)
Checks syntax/imports on all `.mjs` modules, validates 1:1 traceability between `lib/catalog.mjs` (92 IDs) and `specs/*.test.mjs`, and runs self-tests on `totp.mjs` (RFC 6238 vectors), `mock-smtp.mjs` (MIME Base64/QP + `/recover#(bind|reset)=<token>`), and `http-client.mjs` (`HUMITE_SESSION` + `XSRF-TOKEN` rotation):

```bash
node tests/e2e-2fa/run.mjs --validate
# alias:
node tests/e2e-2fa/run.mjs --dry-run
```

### 2. Full Live E2E Run (Auto-Boot Isolated DB + JVM per Spec Group)
Allocates free ephemeral TCP ports, creates an ephemeral PostgreSQL database (`humite_e2e_<runId>`, `OWNER humite`), starts `java -jar apps/server/target/humite-1.0.0.jar --spring.profiles.active=api`, runs a local `MockSmtpServer` (`127.0.0.1:0`), executes each spec group cleanly, and drops the ephemeral database in `finally`:

```bash
# Run all 9 spec groups (92 tests):
node tests/e2e-2fa/run.mjs

# Rebuild backend JAR first:
node tests/e2e-2fa/run.mjs --build

# Run specific tier(s) or group IDs: 1, 2, 2a, 2b, 2rl, 3, 4, 4b, 5, unconfigured
node tests/e2e-2fa/run.mjs --tier=1
node tests/e2e-2fa/run.mjs --tier=5
node tests/e2e-2fa/run.mjs --tier=1,2,3,4 --skip-unconfigured
```

### 3. External Target Mode
Run against an already-running Humite API server (plus optional `HUMITE_E2E_WEB_URL` for SPA HTML route smoke checks on `/setup`, `/login`, `/register`, `/forgot-password`, `/recover`, `/profile`, `/settings`, `/vault`; note that `HUMITE_E2E_WEB_URL` requires an external Vite or Docker SPA server because auto-boot mode only starts the Spring Boot API JAR):

```bash
HUMITE_E2E_BASE_URL=http://127.0.0.1:8080 \
HUMITE_E2E_OWNER_USERNAME=e2e_owner \
HUMITE_E2E_OWNER_PASSWORD='HumiteOwner!2026' \
node tests/e2e-2fa/run.mjs
```

In external target mode, `specs/unconfigured-key.test.mjs` (`T2-E3`) automatically skips with a clear reason if the target reports `twoFactorConfigured: true`.
