# Project Setup Guide (Windows)

Complete steps to get `medical-agency-platform` running on a brand-new
Windows machine, with nothing pre-installed.

## 1. Install prerequisites

### 1.1 Node.js

1. Go to https://nodejs.org and download the **LTS** installer (Node 20.x).
2. Run the installer, accept defaults.
3. Verify in PowerShell:
   ```powershell
   node -v
   npm -v
   ```

### 1.2 Git

1. Download from https://git-scm.com/download/win and install with defaults.
2. Verify:
   ```powershell
   git --version
   ```

### 1.3 Docker Desktop

1. Download from https://www.docker.com/products/docker-desktop and install.
2. Docker Desktop requires WSL 2 — if prompted, let the installer enable it
   (or run `wsl --install` in an Administrator PowerShell first, then reboot).
3. Launch Docker Desktop and wait for it to say "Docker is running".
4. Verify:
   ```powershell
   docker --version
   docker compose version
   ```

### 1.4 (Optional) VS Code

Download from https://code.visualstudio.com — recommended for editing.

## 2. Get the project

If you received the project as a folder/zip, extract it and open a
PowerShell terminal inside `medical-agency-platform/`. If it's in Git:

```powershell
git clone <repository-url>
cd medical-agency-platform
```

## 3. Install dependencies

From the project root (this installs all three workspaces — frontend,
backend, shared — in one go via npm workspaces):

```powershell
npm install
```

## 4. Configure environment variables

```powershell
copy backend\.env.example backend\.env
copy frontend\.env.example frontend\.env.local
```

Open `backend\.env` and confirm `DATABASE_URL` matches the Postgres
credentials below (the defaults already match `docker-compose.yml`, so no
edits are required for local development).

## 5. Start PostgreSQL

```powershell
docker compose up -d postgres
```

Confirm it's healthy:

```powershell
docker compose ps
```

You should see `map_postgres` with status `healthy`.

## 6. Set up the database schema

```powershell
cd backend
npx prisma generate
npx prisma migrate dev --name init
cd ..
```

This creates the database tables from `backend/prisma/schema.prisma`.

## 7. Run the apps

### Option A — both apps together (recommended for development)

From the project root:

```powershell
npm run dev
```

This starts the backend on **http://localhost:4000** and the frontend on
**http://localhost:3000** at the same time.

### Option B — run each separately (two terminals)

Terminal 1:
```powershell
cd backend
npm run start:dev
```

Terminal 2:
```powershell
cd frontend
npm run dev
```

## 8. Verify it's working

- Frontend: open http://localhost:3000 — should redirect to the dashboard shell.
- Backend health check: open http://localhost:4000/api/health — should return
  `{"status":"ok", ..., "database":"connected"}`.
- Swagger docs (once the API module adds it): http://localhost:4000/api/docs.

## 9. (Optional) Run everything in Docker instead

If you'd rather not run Node locally at all:

```powershell
docker compose up -d --build
```

This builds and starts Postgres, backend, and frontend as containers.
Same URLs as above apply.

## Troubleshooting

| Problem | Fix |
|---|---|
| `docker compose` says daemon not running | Open Docker Desktop and wait for it to fully start before retrying |
| `npx prisma migrate dev` fails to connect | Confirm `docker compose ps` shows postgres as `healthy`, and that `backend\.env`'s `DATABASE_URL` port (5432) isn't already used by another Postgres install on your machine |
| Port 3000 or 4000 already in use | Stop whatever is using it, or change `PORT` in `backend\.env` / the `-p` flag in `frontend`'s dev script |
| `npm install` fails on native modules | Make sure you're on Node 20.x LTS, not an odd-numbered/experimental version |
