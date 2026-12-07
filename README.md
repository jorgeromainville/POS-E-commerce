# POS & E-commerce API

API RESTful para un **Sistema Híbrido de Punto de Venta y Comercio Electrónico**, construida con NestJS, PostgreSQL, Prisma, Passport JWT, roles y Swagger.

> Documento de arquitectura completo: [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md)

## Stack

| Capa | Tecnología |
|---|---|
| Runtime | Node.js 22 |
| Framework | NestJS 11 |
| ORM | Prisma 6 + PostgreSQL 15+ |
| Auth | Passport JWT (access + refresh rotativo) |
| Validación | class-validator / class-transformer |
| Config | `@nestjs/config` + Joi tipado |
| Docs | Swagger en `/api` |
| Deploy | Render + Supabase |

## Inicio rápido (local)

```bash
npm install
cp .env.example .env          # Windows: copy .env.example .env
# Edita .env con tu DATABASE_URL / DIRECT_URL
npx prisma migrate dev --name init
npm run start:dev
```

- API: `http://localhost:3000`
- Swagger: `http://localhost:3000/api`
- Healthcheck: `http://localhost:3000/health`

### Variables de entorno

| Variable | Descripción |
|---|---|
| `DATABASE_URL` | Conexión de runtime. En Supabase usa el **Transaction Pooler** (6543) con `pgbouncer=true`. |
| `DIRECT_URL` | Conexión directa/Session Pooler (5432). Solo para migraciones. |
| `JWT_SECRET` | Secreto de access tokens (mín. 32 caracteres). |
| `JWT_REFRESH_SECRET` | Secreto distinto para refresh tokens (mín. 32 caracteres). |
| `JWT_EXPIRES_IN` | Segundos de vida del access token (default 900). |
| `JWT_REFRESH_EXPIRES_IN` | Segundos de vida del refresh token (default 604800 = 7 días). |
| `CORS_ORIGIN` | Orígenes permitidos, separados por coma. |

## Scripts

```bash
npm run start:dev        # desarrollo con watch
npm run build            # compila a dist/
npm run start:prod       # producción
npm run prisma:generate  # genera el cliente
npm run prisma:migrate   # crea/aplica migración en desarrollo
npm run prisma:deploy    # aplica migraciones en producción
npm run prisma:studio    # explorador de datos
npm test                 # tests unitarios
```

## Estructura

```text
prisma/
  schema.prisma                 # 12 tablas + enums
  migrations/                   # SQL versionado + constraints de negocio
src/
  main.ts                       # pipes/filtros/interceptores globales + Swagger
  app.module.ts
  app.controller.ts             # /health
  config/env.validation.ts      # EnvVars + Joi
  common/
    decorators/                 # @Roles, @CurrentUser
    guards/                     # JwtAuthGuard, RolesGuard
    interceptors/               # Logging, Transform
    dto/pagination-query.dto.ts
    interfaces/
    utils/
  prisma/                       # PrismaService + PrismaExceptionFilter
  auth/                         # register/login/refresh/logout/profile + JwtStrategy
  users/                        # CRUD admin + perfil propio
  categories/                   # catálogo de categorías
  products/                     # catálogo de productos
```

## Seguridad implementada (Ramas 1-2)

- Registro público siempre crea `CUSTOMER` (sin escalamiento de rol).
- Contraseñas con bcrypt (12 rondas); nunca se devuelve `passwordHash`.
- Access token corto + refresh token rotativo almacenado como hash SHA-256.
- `JwtStrategy` valida que el usuario siga activo en cada request.
- `RolesGuard` + `@Roles(...)` para autorización por rol.
- `ValidationPipe` global con `whitelist`, `transform` y `forbidNonWhitelisted`.
- `PrismaExceptionFilter` traduce P2002/P2025/P2003/P2014.
- Desactivación lógica de usuarios/productos/categorías.
- Protección del último administrador activo.

## Despliegue en Render + Supabase

1. Crea el proyecto en Supabase y copia las dos cadenas de conexión.
2. En Render crea un **Web Service** desde el repositorio.
3. Build command: `npm ci && npx prisma generate && npm run build`
4. Start command: `npx prisma migrate deploy && node dist/main`
5. Healthcheck path: `/health`
6. Configura las variables de entorno (marca `JWT_SECRET` y `JWT_REFRESH_SECRET` como secretos).

También puedes usar el blueprint [`render.yaml`](render.yaml).

## Estado por ramas

| Rama | Alcance | Estado |
|---|---|---|
| `feature/day-1-foundation` | Modelo de datos, NestJS base, Prisma, common/config | ✅ |
| `feature/day-2-auth-catalog` | Auth Passport, roles, usuarios, categorías, productos | ✅ |
| `feature/day-3-pos-inventory` | POS, ventas, inventario transaccional, caja | ⏳ |
| `feature/day-4-ecommerce-logistics` | Tienda online, checkout, logística | ⏳ |
| `feature/day-5-cash-docs-deploy` | Caja completa, seeders, Swagger final, deploy | ⏳ |

## Notas

- El stock **no** se edita desde el CRUD de productos: en la Rama 3 toda variación pasa por `InventoryModule` y `InventoryMovement`.
- La migración inicial incluye `CHECK` constraints (`stock >= 0`, totales no negativos), índice único parcial para una caja abierta por terminal y triggers de `updated_at`.
- Los importes usan `Decimal(12,2)`; no se usa `Float` en dinero.
