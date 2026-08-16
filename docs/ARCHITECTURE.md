# Architecture Overview

## Monorepo layout

```
medical-agency-platform/
├── frontend/    Next.js 15 (App Router), React 19, TypeScript
├── backend/     NestJS, Prisma, PostgreSQL
├── shared/      TypeScript types shared by both apps
├── docs/        This documentation
└── docker-compose.yml + nginx/
```

Managed as npm workspaces — one `npm install` at the root installs all
three packages and links `shared` into both apps.

## Backend module structure

```
backend/src/
├── main.ts              bootstrap: CORS, Helmet, global pipes/filters
├── app.module.ts         root module
├── config/               typed env configuration
├── common/
│   ├── filters/          global exception filter
│   ├── interceptors/     logging interceptor
│   ├── guards/           auth/role guards (added with the Auth module)
│   └── decorators/       custom param decorators (added with the Auth module)
├── prisma/               PrismaService + PrismaModule (global)
└── <business modules>/   auth, users, medicines, inventory, suppliers,
                           orders, customers, reports — added incrementally,
                           each as its own Nest module (controller, service,
                           DTOs, and its own tests)
```

Each business module follows the same internal shape:

```
<module>/
├── <module>.module.ts
├── <module>.controller.ts
├── <module>.service.ts
├── dto/
│   ├── create-<module>.dto.ts
│   └── update-<module>.dto.ts
└── entities/ (if not covered by the Prisma-generated types)
```

## Frontend structure

```
frontend/src/
├── app/                  App Router routes
│   ├── (auth)/login/     auth layout + login page
│   └── dashboard/        dashboard layout + business module pages
├── components/
│   ├── ui/               shadcn/ui primitives
│   └── data-table/       generic reusable TanStack Table wrapper
├── providers/             React Query + theme providers, composed once
├── store/                 Zustand stores (UI-only for now)
├── services/               API client (Axios)
├── hooks/                  reusable hooks
├── types/                  frontend-only types
└── middleware.ts            route protection (wired up with Auth module)
```

## Data flow (once business modules exist)

`frontend` (React Query) → `services/*.ts` (Axios, typed with `@medical-agency/shared`)
→ `backend` NestJS controller → service → Prisma → PostgreSQL.

## Why these choices

- **NestJS modules per domain** — keeps medicines/inventory/orders/etc.
  independently testable and prevents the "one giant service" problem as
  the platform grows.
- **Prisma as the single source of DB truth** — migrations are version
  controlled, and the generated client keeps query types in sync with the
  schema automatically.
- **`shared/` package** — request/response contracts defined once, so a
  backend DTO change that isn't reflected in the frontend fails at
  TypeScript compile time instead of at runtime.
- **shadcn/ui over a component library dependency** — components are
  copied into the repo (`components/ui/`), so they're fully customizable
  and don't pull in an opaque third-party design system.
