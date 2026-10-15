# Medical Agency Platform

Enterprise medical distribution platform for Shree Mayur Medical — B2B + B2C
pharmacy catalog, inventory, and order management.

## Structure

```
medical-agency-platform/
├── frontend/     Next.js 15 + TypeScript + Tailwind + shadcn/ui
├── backend/      NestJS + Prisma + PostgreSQL
├── shared/       Shared TypeScript types/contracts used by both apps
└── docker-compose.yml
```

This is a **structure-only scaffold**. No business modules (medicines,
inventory, orders, etc.) are implemented yet — this stops at a runnable
skeleton: auth-free health check endpoints, empty Prisma schema ready for
migrations, and a landing page confirming the frontend can reach the
backend. Business modules land in the next phase.

## Prerequisites

- Node.js >= 20
- Docker + Docker Compose (for Postgres, or the full stack)

## Quick start (local, without Docker)

```bash
npm install

cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local

# start Postgres only
docker compose up -d postgres

# in backend/: generate Prisma client + run migrations
npm run prisma:generate
npm run prisma:migrate

# run both apps
npm run dev
```

- Frontend: http://localhost:3000
- Backend:  http://localhost:4000/api/health

## Quick start (fully dockerized)

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env.local
docker compose up -d --build
```

## Workspaces

This is an npm workspaces monorepo (`frontend`, `backend`, `shared`). Run
any workspace's scripts from the root with `npm run <script> --workspace=<name>`,
or use the convenience root scripts (`npm run dev`, `npm run build`, etc.)
listed in the root `package.json`.

## Shared package

`shared/` holds TypeScript types and contracts (e.g. API response shapes)
consumed by both `frontend` and `backend` so they never drift out of sync.
It's referenced via the `@medical-agency/shared` workspace package name.
