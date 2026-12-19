# Changelog

All notable changes to the OnTheGoRentals-OSS monorepo are documented here.
Format based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added

-   Monorepo consolidating `NemesisGuy/OnTheGoRentals` (backend → `apps/backend`)
    and `NemesisGuy/OnTheGoRentalsFrontend` (frontend → `apps/frontend`).
-   Root npm workspace (`package.json`) with delegated scripts:
    `dev:frontend`, `build:frontend`, `preview:frontend`, `build:backend`,
    `test:backend`, `verify`.
-   Unified root `docker-compose.yml` running the full stack: MySQL, MinIO,
    backend, frontend (Nginx) and an optional phpMyAdmin `tools` profile.
-   Multi-stage Dockerfiles for both apps (backend built from source with Maven;
    frontend installs, builds and serves via Nginx with runtime config injection).
-   GitHub Actions CI (backend Maven tests on JDK 21 + frontend workspace build on Node 22)
    and Dependabot for Maven (`/apps/backend`), npm (`/`) and GitHub Actions.
-   Root `.env.example`, `.editorconfig`, `.gitattributes`, and Apache-2.0 `LICENSE`.

### Changed

-   **Backend**
    -   Spring Boot `3.5.0` → `3.5.16` (stays on the 3.x line, Java 21).
    -   `springdoc-openapi-starter-webmvc-ui` `2.8.8` → `2.10.2`.
    -   `mysql-connector-j` `9.2.0` → `9.7.0`.
    -   `jjwt` (`api`, `impl`, `jackson`) `0.12.6` → `0.13.0` (0.13.0 makes
        `JacksonDeserializer`'s constructor public; all three artifacts bumped together).
    -   `google-api-client` `2.2.0` → `2.9.4`; `google-http-client-jackson2` `1.43.3` → `2.2.1`.
    -   `io.minio:minio` `8.5.17` → `9.0.4`, with explicit
        `com.squareup.okhttp3:okhttp-jvm:5.5.1` (required because OkHttp 5's plain
        `okhttp` Maven artifact is a Kotlin-multiplatform stub missing `okhttp3.HttpUrl`).
        `MinioStorageService` migrated to MinIO 9 API
        (`io.minio.http.Method` → `io.minio.Http.Method`, part size `long`).
-   **Frontend**
    -   `vue` `3.3.4` → `3.5.48`; `vue-router` `4.1.6` → `4.6.5`; `axios` `1.3.5` → `1.22.0`.
    -   `vite` `6.3.5` → `8.4.4`; `@vitejs/plugin-vue` `5.2.3` → `6.1.2`.
    -   `bootstrap` `5.3.0` → `5.3.9`; `bootstrap-vue-next` `0.9.26` → `1.5.0`;
        `chart.js` `4.3.0` → `4.6.3`; `vue-chartjs` `5.2.0` → `5.3.7`.
    -   `@fortawesome/fontawesome-free` `6.4.0` → `7.3.1`.
    -   `apps/frontend/package.json` is now ESM (`"type": "module"`) for Vite 8 config loading.
    -   Lockfile moved to repository root (`package-lock.json`) for npm workspaces.
    -   Added `public/config.js` placeholder for the runtime-injected config generated
        by `entrypoint.sh` in Docker.
-   **Removed (unused dependencies)**
    -   Frontend: `vuex` (store was entirely commented out and never imported),
        `jquery`, `dotenv` (unused; Vite loads env natively).
    -   Removed unused `BootstrapVueNext` import from `src/main.js`
        (never installed via `.use()`; export no longer exists in 1.x).
-   **CI / Dependabot**
    -   Minor and patch updates for Maven and npm are grouped into one PR per
        weekly run, preventing split PRs for related artifacts (e.g. the three
        `jjwt` modules).

### Fixed

-   Staging backend startup (`Could not resolve placeholder
    'app.security.refresh-cookie.name'`): the published image intentionally ships
    no `application.properties`, so `deploy/staging/docker-compose.yml` now
    supplies every required Spring property via env vars — refresh-cookie
    name/path, app URLs, mail sender, actuator exposure — and maps
    `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REDIRECT_URI` to the
    `SPRING_SECURITY_OAUTH2_CLIENT_REGISTRATION_GOOGLE_*` names that Spring
    OAuth2 and `@Value` placeholders actually read. Root compose fixed too
    (`JWT_REFRESH_TOKEN.EXPIRATION-MS` typo, missing app/mail vars, same OAuth
    mapping). Verified by booting the published image against throwaway MySQL +
    MinIO with dummy values (`Started BackendApplication`).
-   Replaced `minio/minio:latest` (official images removed from Docker Hub -
    now HTTP 404) with pinned `pgsty/minio:RELEASE.2026-08-04T00-00-00Z` in the
    staging and root compose files; same `/data` layout and `mc ready local`
    healthcheck, existing `minio-data` volume preserved.
-   Deflaked `RefreshTokenServiceImplTest.createRefreshToken_shouldUpdateExistingToken_whenUserExistsAndTokenExists`:
    backdates the existing token to half-life instead of relying on wall-clock
    elapsed time between setup and act (identical `Instant.now()` on coarse clocks).
-   Dockerfiles previously relied on pre-built jars / paths that did not work from
    the monorepo context; both now build from source.

### Documentation

-   Updated backend/frontend READMEs and developer guides for the monorepo layout,
    new versions, workspace commands, and actual state-management situation.
