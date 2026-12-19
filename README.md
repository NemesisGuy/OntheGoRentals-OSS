# OnTheGoRentals-OSS

Full-stack car rental application — **Spring Boot backend** + **Vue frontend** — in a single monorepo.

> This repository consolidates the former split repositories
> [`NemesisGuy/OnTheGoRentals`](https://github.com/NemesisGuy/OnTheGoRentals) (backend) and
> [`NemesisGuy/OnTheGoRentalsFrontend`](https://github.com/NemesisGuy/OnTheGoRentalsFrontend) (frontend),
> which remain available as archives/reference.

## Repository layout

```
OntheGoRentals/
├── apps/
│   ├── backend/     # Java 21 / Spring Boot API (Maven), src/, Dockerfile, docker/, docs/
│   └── frontend/    # Vue 3 / Vite SPA (npm workspace), src/, nginx.conf, entrypoint.sh, env/, docs/
├── .github/         # CI (backend tests + frontend build) and Dependabot
├── docker-compose.yml   # Full stack: frontend + backend + MySQL + MinIO (+ phpMyAdmin profile)
├── package.json     # npm workspaces root (frontend only; delegate scripts for both apps)
└── .env.example     # Copy to .env for `docker compose up`
```

## Quick start

### Full stack (Docker)

```bash
cp .env.example .env   # then edit the secrets in .env
docker compose up --build
```

- Frontend: http://localhost:8081
- Backend: http://localhost:8087 (Swagger UI at `/swagger-ui.html` once running)
- MySQL: `localhost:3307` · MinIO console: http://localhost:9003
- Optional phpMyAdmin: `docker compose --profile tools up` → http://localhost:8085

### Local development

Prerequisites: JDK 21, Maven 3.9+, Node.js 22+, Docker (for MySQL/MinIO).

```bash
# 1. Infrastructure only (database + object storage)
docker compose up -d mysql minio

# 2. Backend secrets: create apps/backend/src/main/resources/application-secrets.properties
#    (see apps/backend/README.md for a template) — never commit this file.

# 3. Run the backend (IDE: run za.ac.cput... BackendApplication, or:)
mvn -f apps/backend/pom.xml spring-boot:run

# 4. Frontend (from repo root — npm workspaces)
npm install
npm run dev:frontend   # http://localhost:5173
```

### Common commands

| Command                    | What it does                                         |
|----------------------------|------------------------------------------------------|
| `npm run dev:frontend`     | Start Vite dev server                                |
| `npm run build:frontend`   | Production-build the frontend                        |
| `npm run test:backend`     | Run backend test suite (`mvn test`)                  |
| `npm run build:backend`    | Package backend jar (`-DskipTests`)                  |
| `npm run verify`           | Frontend build + backend tests                       |

## Documentation

- Backend details, API and local-secrets template: [`apps/backend/README.md`](apps/backend/README.md)
- Backend architecture & project docs: [`apps/backend/docs/`](apps/backend/docs/)
- Frontend overview: [`apps/frontend/README.md`](apps/frontend/README.md)
- Frontend docs: [`apps/frontend/docs/`](apps/frontend/docs/)

## Security notes

Real secrets are **never** committed. The following are gitignored and exist
only on a developer's machine: `application.properties`,
`application-secrets.properties`, `docker/.env`, `.env` (root),
`env/.env.local`, `env/.env.development.local`. Commit only
`*.example` templates.

## License

Apache License 2.0 — see [`LICENSE`](LICENSE).
