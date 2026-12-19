# PLAN.md — OntheGoRentals-OSS: next stage

Status: proposed · Created: 2026-12-19
Scope: deployment unblock, configuration/env cleanup, Nginx gateway + SEO/SSR
split, Flyway migrations, test pyramid + E2E, constructor injection.

> **Secret rule for every phase:** real values live only in portainer / server
> `.env`, never in git. Committed examples contain junk placeholders only.
> `deploy/staging/docker-compose.legacy.yml` and any `deploy/**/.env` stay
> gitignored (see `.gitignore`) and must never be force-added.

---

## 0. Current baseline (facts from the repo, 2026-12-19)

- Monorepo `NemesisGuy/OntheGoRentals-OSS` (`main`), apps under
  `apps/backend` (Spring Boot 3.5.16, Java 21, Maven) and `apps/frontend`
  (Vue 3.5, Vite 8, npm workspace).
- Images published to Docker Hub on every `main` push:
  `nemesisguy/on-the-go-rentals-backend:latest` and `...-frontend:latest`
  (workflow `.github/workflows/publish.yml`).
- Root CI: backend `mvn test` (177 tests, 21 test files, unit + MockMvc only),
  frontend Vite build. No frontend tests, no integration tests, no E2E.
- Backend config is env-driven at runtime: `application.properties` and
  `application-secrets.properties` are local/gitignored and **excluded from the
  Docker image**; 20 Java files use `@Value` and 44 files still use field
  `@Autowired` (26 controllers, 17 services, 1 security/handler).
- Persistence: JPA/Hibernate with `ddl-auto=update`; **no Flyway** yet.
  16 entities (cars/bookings/rentals/users/roles/settings/etc.),
  `DefaultDataInitializer` seeds roles and default users (known-password
  defaults — see §4).
- Frontend SPA is served by Nginx in `apps/frontend/nginx.conf` (SPA fallback +
  runtime `/config.js` from `entrypoint.sh`). Tokens are kept in
  `localStorage` (`token`/`accessToken`) and sent as `Bearer`; refresh endpoint
  `/api/v1/auth/refresh`; Google OAuth starts at
  `${apiBase}/oauth2/authorization/google`.
- Staging compose (`deploy/staging/docker-compose.yml`) publishes 5 services
  (mysql 3307, minio 9012/9013, backend 8087, frontend 8081, phpMyAdmin 8086),
  interpolates 8 Portainer variables and supplies all non-secret Spring
  property defaults as env vars (required because the image ships no
  `application.properties`).

### 0.1 Immediate incident — MinIO image removed from Docker Hub (fixed)

- **Symptom:** `pull access denied for minio/minio, repository does not exist`.
- **Cause:** Docker Hub now returns **404 for both `minio/minio` and
  `minio/mc`** — the official community MinIO images were removed. Not an
  auth/rate-limit issue.
- **Fix applied:** pin both active composes (`deploy/staging/docker-compose.yml`
  and root `docker-compose.yml`) to
  `pgsty/minio:RELEASE.2026-08-04T00-00-00Z`, a community rebuild of the same
  MinIO release. Verified locally: image contains `minio` + `mc`, serves
  `/minio/health/live` with HTTP 200, and the existing healthcheck
  `mc ready local` exits 0. Same `/data` layout, so the existing `minio-data`
  volume is reused unchanged.
- **Notes:** keep the image **pinned** (never `:latest`); confirm digest on
  deploy; consider rebuilding/mirroring the image into our own registry later
  if third-party rebuild trust is a concern. Data stays in `minio-data`; no
  migration needed. Do not rename `MINIO_PUBLIC_URL` casually: existing DB rows
  may contain object URLs under the current public host.
- **Acceptance:** `docker compose pull` succeeds for every service; staging
  stack starts; existing cars/images load; new upload works.

### 0.2 Object storage direction — migrate MinIO → Garage (next release, proposed)

- **Can we just point Garage at the MinIO volume? No.** On-disk formats are
  unrelated: MinIO uses its own object/xl.meta layout under `/data`; Garage
  stores chunks under `data_dir` plus an LMDB/SQLite metadata DB under
  `metadata_dir`. Garage cannot read `minio-data`, and mounting it read-write
  risks nothing useful. Garage gets its **own volume** (`garage-data`); keep
  `minio-data` untouched as rollback until verified.
- **Can the data be kept? Yes — copy it over the S3 API, not the disk.**
  MySQL stores only object keys (`CarImage.fileName` + `imageType`) and serves
  images through the backend `FileController` (`/api/v1/files/...`), so
  **no DB rewrite is needed** provided object keys are preserved.
- **App compatibility:** `MinioStorageService` uses bucketExists/makeBucket,
  putObject, getObject, statObject, removeObject, listObjects(recursive),
  and presigned GET URLs. Garage's S3 compatibility docs mark these
  implemented (incl. presigned URLs and multipart); still run a compat spike
  against a test Garage before cutover.
- **Plan (pinned `dxflrs/garage:v2.6.0`):**
  - [ ] Backup `minio-data` volume + dump volume; record object count/sizes
    (`mc du`/`mc ls --recursive`) before touching anything.
  - [ ] Add Garage alongside MinIO (separate compose profile during
    migration). Single-node staging config: `replication_factor = 1`,
    `metadata_dir=/var/lib/garage/meta`, `data_dir=/var/lib/garage/data`,
    `[s3_api] api_bind_addr = "0.0.0.0:3900"`, admin API internal only,
    `rpc_secret`/`admin_token` from env secrets. Single-node has no redundancy
    — keep backups of both `meta` and `data` dirs (or plan multi-node later).
  - [ ] Set `s3_region = "us-east-1"` in Garage (or pass `.region(...)` to
    `MinioClient`); Garage rejects requests signed for a different region.
  - [ ] Initialise Garage: `garage layout assign ...` + `garage layout apply`,
    `garage key create otg-app`, `garage bucket create car-rental-app`,
    `garage bucket allow --read --write --owner car-rental-app otg-app`.
  - [ ] Maintenance window: stop writes, mirror
    `mc mirror --overwrite --preserve <minio>/car-rental-app <garage>/car-rental-app`
    (or rclone sync), verify counts/sizes/sample checksums, then update
    backend env: `MINIO_URL=http://garage:3900`,
    `MINIO_ACCESS_KEY`/`MINIO_SECRET_KEY` = Garage key ID/secret,
    `MINIO_BUCKET_NAME=car-rental-app`, and route the existing
    `MINIO_PUBLIC_URL` hostname through gateway/TLS to Garage:3900 (do not
    change the public hostname unless necessary).
  - [ ] Verify old images load, new uploads work, delete works, presigned URL
    path works; keep old MinIO volume/container stopped as rollback for a
    retention window (revert env; mirror new objects back if needed).
  - [ ] Replace healthcheck (`mc ready local` is a MinIO-image feature): use
    Garage admin/S3 health check; drop `MINIO_BROWSER_REDIRECT_URL`/MinIO
    console host unless a Garage UI is added.
  - [ ] Add storage integration test (Garage container) + E2E upload/display
    coverage; update docs/CHANGELOG; remove `pgsty/minio` only after the
    retention window.

---

## 1. Extract all configuration into env vars + demo env files

### Goal

One canonical, documented env contract per stack. Compose and app code contain
**no real values**; `.env.example` files contain junk placeholders; Portainer
env vars are the single source of truth on staging.

### Problems found

- Three naming schemes for the same thing:
  `SPRING_DATASOURCE_PASSWORD` / `DB_PASSWORD` / `MYSQL_ROOT_PASSWORD`;
  `MINIO_ACCESS_KEY` / `MINIO_ROOT_USER`; `JWT_EXPIRATION` /
  `JWT_ACCESS_TOKEN_EXPIRATION_MS`.
- Root `.env.example` does not match `deploy/staging/.env.example` or compose.
- Root `docker-compose.yml` has an invalid env name
  `JWT_REFRESH_TOKEN.EXPIRATION-MS` (dot!) and does not pass several backend
  values (`MINIO_PUBLIC_URL`, mail settings, app URLs) that the app needs.
- Hardcoded values still in `deploy/staging/docker-compose.yml`: database name,
  all public URLs, mail host/port/from, frontend backend URL, phpMyAdmin host,
  MySQL/MinIO images.
- Frontend `apps/frontend/env/.env*` contains unused `VITE_*` keys and is
  partially tracked; runtime config is injected via `/config.js`.
- `application.properties` relies on local ignored files; image builds exclude
  them, so behaviour differs between local and Docker.

### Target: canonical variable contract

Track a safe `apps/backend/src/main/resources/application.properties` that
references env vars with safe defaults (`${VAR:default}`) — no secrets — and is
included in the image. Remove the local-only `application-secrets.properties`
indirection. Prefer `@ConfigurationProperties` (see §5) over scattered
`@Value`.

| Group | Canonical env vars (secret marked 🔒) |
|---|---|
| Stack / ports | `STACK_HTTP_PORT`, `BACKEND_IMAGE`, `FRONTEND_IMAGE`, `GATEWAY_IMAGE`, `SSR_IMAGE`, `MINIO_IMAGE` (all with pinned defaults) |
| MySQL | `MYSQL_DATABASE`, `MYSQL_ROOT_PASSWORD` 🔒, `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` 🔒, `SPRING_JPA_HIBERNATE_DDL_AUTO` (→ `validate` after Flyway) |
| MinIO | `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` 🔒, `MINIO_ACCESS_KEY` 🔒, `MINIO_SECRET_KEY` 🔒, `MINIO_URL`, `MINIO_PUBLIC_URL`, `MINIO_BUCKET_NAME`, `MINIO_SERVER_URL`, `MINIO_BROWSER_REDIRECT_URL` |
| Auth / JWT | `JWT_SECRET` 🔒, `JWT_ACCESS_TOKEN_EXPIRATION_MS`, `JWT_REFRESH_TOKEN_EXPIRATION_MS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` 🔒, `GOOGLE_REDIRECT_URI`, `APP_SECURITY_COOKIE_SECURE`, `APP_SECURITY_REFRESH_COOKIE_NAME` |
| Mail | `SPRING_MAIL_HOST`, `SPRING_MAIL_PORT`, `SPRING_MAIL_USERNAME`, `SPRING_MAIL_PASSWORD` 🔒, `SPRING_MAIL_PROPERTIES_MAIL_SMTP_AUTH`, `SPRING_MAIL_PROPERTIES_MAIL_SMTP_STARTTLS_ENABLE`, `APP_EMAIL_FROM` |
| App URLs / runtime | `APP_PUBLIC_API_URL`, `APP_FRONTEND_URL`, `SPRING_PROFILES_ACTIVE`, `SERVER_PORT`, `SPRINGDOC_SWAGGER_UI_ENABLED`, `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE` |
| Gateway / SSR | `PUBLIC_BASE_URL`, `SEO_ENABLED` (default `false`), `BACKEND_INTERNAL_URL` (SSR → `http://backend:8080`), `SSR_PORT`, `ROBOTS_DISALLOW_ALL` (derived from `SEO_ENABLED`) |
| Bootstrap (new, §4) | `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD` 🔒 (only used for one-time admin creation; never committed) |

Rules:

- Backend Spring-style env names are canonical (`SPRING_*`, `JWT_*`,
  `MINIO_*`, `APP_*`); compose derives or passes them directly.
- Compose values that vary per environment use `${VAR:?missing}` for secrets
  and `${VAR:-safe-default}` for non-secrets (URLs, ports, mail host, DB name,
  image tags).
- `MYSQL_ROOT_PASSWORD` remains the single DB password used by MySQL and the
  app unless/until a dedicated app user is introduced (open decision §8).
- Keep the live values in Portainer identical when renaming; update Portainer
  first, then deploy.

### Deliverables

- [ ] Canonical `.env.example` at repo root (and matching
      `deploy/staging/.env.example`) listing every required var with clearly
      junk values (`replace-with-...`, `change-me`), grouped and commented;
      no real hostnames-with-secrets, no real tokens/passwords.
- [ ] Compose files (`deploy/staging/docker-compose.yml`, root
      `docker-compose.yml`) updated to the contract; remove hardcoded URLs,
      mail/DB settings and stray env typos; images pinned via env defaults.
- [ ] `scripts/check-env.mjs` + `npm run check:env`: parses every `${VAR...}`
      in compose, asserts the key exists in `.env.example`, and rejects
      high-entropy/known-secret patterns in tracked files. Run in CI.
- [ ] `apps/backend/src/main/resources/application.properties` tracked with
      placeholders only; backend `.dockerignore` no longer excludes it; local
      ignored copies retired after verifying env-only startup.
- [ ] `docs/ENVIRONMENT.md` (or README section) with the canonical table
      above + Portainer setup notes.
- [ ] Frontend: prune unused `env/` keys; delete dead `.env*` values; keep
      only keys actually read (or move fully to same-origin `/api` in §2).
- [ ] Update `CHANGELOG.md`.

### Acceptance

- `docker compose -f deploy/staging/docker-compose.yml --env-file <dummy.env>
  config` resolves all required variables; missing required vars fail fast.
- `npm run check:env` passes; `git grep` shows no real secrets or secret-like
  values in tracked files.
- Staging starts with the same Portainer values (only names added/changed as
  documented); login, mail, OAuth, DB and uploads still work.
- Root compose + `.env.example` boots locally from a fresh clone.

---

## 2. Single-port Nginx gateway, landing SSR, Vue app, SEO off

### Goal

- **One published port** for the whole staging stack: an Nginx gateway.
- Gateway serves the public landing/SEO pages (SSR), proxies the Vue SPA for
  the app/logged-in area, and proxies the backend API/OAuth under one origin.
- SEO-ready SSR markup for public pages, while **`robots.txt` disallows
  everything** by default (`SEO_ENABLED=false`); turning SEO on later is a
  config flip, not a rewrite.

### Target topology

```
                    (only published port: STACK_HTTP_PORT -> gateway:80)
Internet / TLS terminator
            |
      +-----v------+
      |  gateway   |  nginx (apps/gateway)
      +--+---+---+--+
         |   |   |
  public |   |   +-------------------> frontend  (static Vue SPA, internal :80)
  SSR    |   +-----------------------> backend   (Spring Boot, internal :8080)
  pages  |                              ^ API /api/*, OAuth /oauth2/*, /login/oauth2/*
      +--v---+                          |
      | ssr  | (Node 22, internal :3000)|  server-side data fetch
      +------+--------------------------+
  internal only: mysql:3306, minio:9000 (gateway routes MinIO hostnames), phpMyAdmin off by default
```

### Proposed routing (single origin)

| Path / host | Upstream | Notes |
|---|---|---|
| `/` + public routes (`/cars`, `/about`, `/contact`, `/faq`, ...) | `ssr:3000` | Vue SSR HTML + hydration; dynamic car data fetched server-side |
| `/app/...` | `frontend:80` | existing Vue SPA (router `createWebHistory('/app')`); all app/admin/auth screens |
| `/api/...` | `backend:8080` | same-origin API; no CORS needed |
| `/oauth2/...`, `/login/oauth2/...` | `backend:8080` | Google OAuth start + callback |
| `/robots.txt` | gateway-generated | `User-agent: *` / `Disallow: /` while `SEO_ENABLED=false` |
| `/sitemap.xml` | SSR/gateway | only when SEO enabled |
| `/actuator/health` | `backend:8080` | public liveness only |
| `/actuator/prometheus` | `backend:8080` | restricted: internal network / scraper allowlist or basic auth (separate LGTM stack scrapes it) |
| `/swagger-ui/`, `/v3/api-docs/` | blocked in staging | enable via env only in dev |
| `Host: minio-api...` / console host | `minio:9000` / `minio:9001` | host-based vhosts if public MinIO goes through gateway; preserves `MINIO_PUBLIC_URL` in stored image URLs |

- Keep `MINIO_PUBLIC_URL` hostnames unchanged (existing DB rows may store URLs
  pointing at `minio-api.nemesisnet.co.za`); route those hostnames through the
  same gateway/TLS front door instead of renaming.
- phpMyAdmin: remove from the staging compose (or keep under a non-default
  `tools` profile without a public port). Staging should expose only the
  gateway.
- Default gateway host port stays `8081` until the external reverse proxy/DNS
  cutover, then move to `80`/`443` at the edge.

### SSR + URL split

- Recommended: keep **one Vue codebase** in `apps/frontend` and add Vite SSR
  entrypoints (`src/entry-server.js`, `src/entry-client.js` + small Node
  server). Reuse existing components/styles; do not fork into a second
  framework.
- Public routes rendered by SSR with proper `<title>`, meta description,
  canonical, Open Graph/Twitter tags, JSON-LD, and data prefetched from
  `BACKEND_INTERNAL_URL`.
- Move the existing SPA to `/app` (`router` base `/app`, index base `/app/`,
  links/assets prefixed). Add 301 redirects for any externally known old paths
  and update `APP_FRONTEND_URL`, OAuth success redirect (`/app/oauth2/redirect`),
  and password-reset links. If URL changes are unwanted, alternative is a
  separate landing hostname (Host routing) — see Open decisions §8.
- SSR failure must fall back gracefully (gateway `error_page` or SSR server
  serving error page; never break API).

### SEO switch

- Default `SEO_ENABLED=false`: `robots.txt` disallows all crawling; app routes
  also send `X-Robots-Tag: noindex`; SSR still emits clean metadata so link
  previews/social unfurlers work and flipping SEO later is low-risk.
- When `SEO_ENABLED=true`: robots allows public routes only, disallows
  `/app/`, `/api/`, `/admin`; enable `/sitemap.xml` and canonical URLs from
  `PUBLIC_BASE_URL`; keep noindex on authenticated/admin pages.

### Same-origin auth/security improvements

- Gateway same-origin removes cross-origin API calls: frontend can call
  relative `/api/...`; runtime `/config.js` becomes optional dev helper only.
- Replace echo-Origin `SimpleCorsFilter` with a strict allowed-origin config
  (`APP_FRONTEND_URL`) or remove CORS in prod since everything is same-origin.
- Plan auth migration from `localStorage` tokens to HttpOnly/Secure/SameSite
  cookies (backend already supports refresh cookie settings), with CSRF
  protection for state-changing requests; centralise API/refresh handling in
  one axios module.

### Deliverables

- [ ] `apps/gateway/` (Dockerfile + `nginx.conf`/template, healthcheck,
      security headers, gzip, body-size limit matching upload max, proxy
      timeouts, forwarded headers, websocket-ready if needed).
- [ ] SSR server target for `apps/frontend` (Node 22 runtime image, `/healthz`,
      graceful shutdown, port `SSR_PORT`).
- [ ] Router base `/app` + redirects; OAuth and reset links updated.
- [ ] `robots.txt` handling + SEO env toggle + metadata layer.
- [ ] Staging compose: only gateway port published; mysql/minio/backend/
      frontend/ssr internal; phpMyAdmin removed or profile-only.
- [ ] Publish workflow: add gateway and SSR image builds if separate images.
- [ ] E2E checks for routing, SSR HTML, robots.txt, deep-link refresh.

### Acceptance

- Only one host port is reachable externally on staging; direct DB/MinIO/
  backend/phpMyAdmin ports are closed.
- `/` returns SSR HTML with server-rendered content/meta; app routes load at
  `/app/...` on hard refresh; `/api` and Google OAuth work end-to-end through
  the gateway; images/upload URLs still resolve via the existing MinIO host.
- `curl /robots.txt` returns `Disallow: /` when `SEO_ENABLED=false`;
  `X-Robots-Tag: noindex` present on `/app`; with `SEO_ENABLED=true` robots
  + sitemap switch over without code changes.
- Backend behind gateway sees correct client IP/proto.

---

## 3. Flyway database migrations

### Goal

Stop using Hibernate `ddl-auto=update` in deployed environments. Every schema
change from now on is a reviewed SQL migration; Hibernate only validates.

### Work

- [ ] Add `flyway-core` + `flyway-mysql` (Boot BOM versions) to
      `apps/backend/pom.xml`; add a Maven profile/CI step if useful.
- [ ] Capture the current staging schema as the source of truth:
      `mysqldump --no-data --routines --triggers` (backup first) and compare
      against JPA entities.
- [ ] Create `apps/backend/src/main/resources/db/migration/`:
  - `V1__baseline_schema.sql` — baseline tables/indexes/FKs matching current
    entities and the dump (utf8mb4, UTC-safe types).
  - `V2__seed_reference_data.sql` — roles (`USER`, `ADMIN`, `SUPERADMIN`) and
    other fixed reference rows needed by the app (idempotent).
  - Later changes: `V<next>__<description>.sql`, forward-only, never edit
    applied files.
- [ ] Existing staging DB strategy: `SPRING_FLYWAY_BASELINE_ON_MIGRATE=true`,
      `SPRING_FLYWAY_BASELINE_VERSION=1` so the existing schema is marked as
      baseline and only V2+ run. Fresh DBs run V1 → V2. Test **both** paths.
- [ ] Switch `SPRING_JPA_HIBERNATE_DDL_AUTO=validate` in staging compose,
      root compose, backend defaults and README; remove all `update` usage.
- [ ] Remove predictable default users from `DefaultDataInitializer` (it
      currently creates seeded `user@gmail.com` / `admin@gmail.com` /
      `superadmin@gmail.com`-style accounts with guessable passwords and debug
      stdout). Replace with:
  - roles/reference data in Flyway;
  - optional one-time bootstrap admin via `BOOTSTRAP_ADMIN_*` env (bcrypt,
    only if no such user exists) or a documented manual admin creation flow.
  - Audit/rotate/disable any default accounts already present on staging.
- [ ] Add migration tests: fresh container migrate + validate; existing-schema
      snapshot baseline; rollback plan = backup + forward fix.

### Acceptance

- Fresh empty MySQL 8 and a clone of the staging schema both reach the same
  Flyway history and pass Hibernate `validate` with the app booting.
- No deployed compose/profile contains `ddl-auto=update`.
- No known-password default accounts are created automatically.
- CI fails if a migration doesn't apply cleanly.

---

## 4. Tests and E2E

### Current state

21 backend test classes (~177 tests), Mockito unit tests + standalone MockMvc
controller tests; at least one test class (`DefaultDataInitializerTest`) looks
mostly commented out — audit dead tests. No Spring context/DB integration
tests, no Testcontainers, no frontend tests, no E2E, no coverage gate.

### Backend

- [ ] Keep fast unit tests; add **integration tests** with Testcontainers
      (`mysql:8.0`, pinned `pgsty/minio` for storage, Mailpit/GreenMail or
      mocked mail) and `@SpringBootTest` + `@ServiceConnection`.
- [ ] Committed `src/test/resources/application-test.properties` with dummy
      secrets only.
- [ ] Cover: Flyway migrate/validate; register → login → refresh → logout;
      expired/rotated refresh token; admin authorization (401/403 vs 200);
      booking/rental state transitions and availability conflicts; car CRUD +
      image upload limits/validation; password reset token flow; global error
      wrapper shape; MinIO storage put/get/delete against container.
- [ ] Add JaCoCo coverage gate (suggest ≥70% line overall, ≥85% on
      auth/booking/car service packages to start; ratchet later).
- [ ] Remove/repair commented-out tests and noisy `System.out` logging.

### Frontend

- [ ] Add Vitest + `@vue/test-utils` + jsdom + coverage-v8; script
      `npm run test:frontend`.
- [ ] Test `api.js` (base URL resolution, 401 → refresh → retry, logout on
      refresh failure), router guards/nav, auth forms, car list/booking logic,
      SSR render output (title/meta/robots behavior), critical admin smoke.

### E2E (Playwright)

- [ ] `tests/e2e` with Playwright (Node 22), run against an ephemeral compose
      stack (`deploy/e2e/docker-compose.yml`) using dummy e2e-only env and
      seeded test data; Mailpit for email links.
- [ ] Flows: landing SSR renders + metadata; robots disallows while SEO off;
      register/login/logout; browse + filter cars; book a car; user profile/
      bookings; admin login + car CRUD + upload; forgot/reset password;
      OAuth (stub/mock route, since real Google is external); deep-link reload
      at `/app/...`; single-port routing/health.
- [ ] CI: traces/screenshots/videos on failure; chromium first, add
      webkit/mobile after stability.
- [ ] Update root scripts (`verify` = backend + frontend unit/build; new
      `test:e2e`) and CI workflow with jobs: backend tests, frontend tests +
      build, E2E, `check:env`, secret scan (gitleaks), Dockerfile builds.
- [ ] Enable branch protection on `main` requiring these checks.

### Acceptance

- New CI checks pass on `main` and block PRs; E2E is stable across two
  consecutive runs; no test uses real credentials.

---

## 5. Constructor injection and code hygiene

### Facts

- 44 files use field `@Autowired` (26 controllers, 17 services, 1
  security/handler); 20 files use `@Value`; only 6 classes use
  `@RequiredArgsConstructor` while 48 use `@AllArgsConstructor` (mostly
  DTOs/entities — fine). 136 `private final` fields already exist.

### Work

- [ ] Standardise Spring beans on **constructor injection**:
  - Services/controllers/filters: `final` fields + `@RequiredArgsConstructor`
    (Lombok already a dependency) or explicit constructors where `@Value`
    params are needed.
  - Group config into `@ConfigurationProperties` classes/records:
    `JwtProperties`, `MinioProperties`, `MailProperties`, `AppProperties`,
    `SecurityCookieProperties`; removes scattered `@Value` strings.
  - Remove field `@Autowired` and field `@Value`; keep `@Bean` methods in
    config classes.
- [ ] Do it in reviewable slices (config/security/auth first, then
      controllers, then services) with full tests green after each; no
      functional changes mixed into the same commit.
- [ ] Watch for hidden circular dependencies previously masked by field
      injection; resolve via design, `@Lazy` only as last resort.
- [ ] Update unit tests to construct objects directly (`@InjectMocks`
      constructor path) rather than relying on reflection.
- [ ] Cleanup in the same hardening stream (separate commits):
  - delete dead legacy files/configs (`SpringSecurityConfig_old.java`,
    old compose/docs references to removed `minio/minio`, stale nginx file);
  - remove debug `System.out.println`/stack traces printing injected-bean
    hashes and `console.log` lines that log auth headers/tokens;
  - restrict/disable Swagger/actuator exposure in staging;
  - replace `SimpleCorsFilter` echo-everything-Origin with strict config.

### Acceptance

- No `@Autowired` on fields in `src/main/java`; `@Value` limited to
  config/`@ConfigurationProperties` classes.
- Full backend + frontend tests pass; no runtime behavior change in staging
  smoke; no secrets/tokens in logs.

---

## 6. Suggested delivery order (PR-sized)

| # | Milestone | Contents | Risk / rollback |
|---|---|---|---|
| 0 | **Done** — MinIO image fix | Pin `pgsty/minio` in active composes | Low; revert image line |
| 1 | Env contract + examples | Canonical vars, dummy `.env.example`s, `check:env`, tracked safe `application.properties`, docs | Low-medium; keep previous Portainer vars until cutover |
| 2a | Gateway (same paths) | New nginx gateway, single published port, proxy current SPA + API + OAuth, internalise mysql/minio/backend/phpMyAdmin | Medium; keep old port mapping in a paused copy, flip back via compose |
| 2b | Landing SSR + `/app` | Vite SSR entry/server for public pages, router base `/app`, redirects, robots/SEO toggle, metadata | Medium-high; URL change — redirects + E2E coverage |
| 3 | Flyway | Baseline V1 + seeds V2, baseline-on-migrate for existing DB, validate only, remove default users, bootstrap admin | High on DB — take dump first; dry-run on clone |
| 4 | Constructor injection + cleanup | `@ConfigurationProperties`, constructor injection, dead code/log cleanup, CORS/auth cookie hardening (if not already in 2a) | Low-medium; pure refactor + security fixes |
| 5 | Test pyramid + E2E + CI gates | Testcontainers ITs, frontend unit, Playwright E2E, coverage + security checks, branch protection | Low; additive |
| 6 | Release hardening | Rotate exposed creds (JWT, Google client secret, SMTP, default accounts), finalize docs/CHANGELOG, bump version, tag `v0.3.0` | Operational |

Cross-cutting: every PR updates tests relevant to its change; no secrets in
git; update Portainer env vars in 1 before deploying 1+.

---

## 7. Open decisions (with recommended defaults)

1. **SSR implementation:** → keep one Vue 3 codebase with Vite SSR entrypoints
   and a small Node server (no Nuxt rewrite) unless landing content needs a CMS.
2. **SPA path:** → mount SPA at `/app` and serve landing SSR at `/` (301 old
   paths). Alternative: separate hostname (e.g. `app.` vs apex) using Nginx
   Host routing on the same gateway.
3. **Gateway port:** → keep `STACK_HTTP_PORT=8081` for staging now (existing
   reverse proxy target), move to 80/443 at the edge when DNS/TLS is ready.
4. **Object storage:** → pinned `pgsty/minio` bridges staging now; migrate to
   Garage `dxflrs/garage:v2.6.0` next release via S3 mirror (see §0.2), keeping
   `minio-data` frozen as rollback. Confirm whether single-node Garage
   (`replication_factor = 1` + backups) is acceptable for staging or a
   multi-node cluster is planned. Keep `MINIO_PUBLIC_URL` hostnames stable.
5. **phpMyAdmin on staging:** → remove from staging (or `tools` profile, no
   public port). Admin DB access via SSH tunnel/exec.
6. **Auth cookie migration:** → move from `localStorage` tokens to HttpOnly
   cookies as part of gateway same-origin work; if deferred, track separately
   as security debt.
7. **DB app user:** → keep root for now; introduce dedicated MySQL app user
   with least privileges as a later migration/hardening step.
8. **SEO enable date:** → default `SEO_ENABLED=false` / `Disallow: /`; flip
   once public pages/sitemap are reviewed. SSR metadata stays ready meanwhile.
9. **E2E provider:** → Playwright (Chromium first; add WebKit/mobile later).

---

## 8. Guardrails / never commit

- Real `.env` files: root `.env`, `deploy/**/.env`, `**/.env.local`,
  `**/.env.*.local` — gitignored.
- `deploy/**/docker-compose.legacy.yml` and `deploy/**/*.secret.yml` — ignored
  (contains real staging secrets, local reference only; never `git add -f`).
- Backend secret files (`application-secrets.properties`,
  `application.properties` until migrated to a placeholder-only tracked copy).
- Any token/password/secret pasted into chat or docs: treat as compromised,
  rotate, never copy back into the repo.
- Rotate already-exposed staging credentials: JWT secret, Google OAuth client
  secret, Brevo SMTP key, and any default seeded admin/user accounts.
