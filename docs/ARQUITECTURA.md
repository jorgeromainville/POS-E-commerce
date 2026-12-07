# Arquitectura — POS & E-commerce

Sistema híbrido de Punto de Venta (mostrador) y Comercio Electrónico (web), con un único inventario y una única fuente de verdad para precios, stock y caja.

> **Nota sobre el enlace entregado:** `https://github.io` es el dominio raíz de GitHub Pages, no la URL de un proyecto. No es posible analizar un sitio concreto con esa dirección. El diseño se basó en el enunciado, en la rúbrica descrita y en los patrones de `kevindandrew/nest-proyecto` (`src/main.ts`). Si el proyecto real está en `https://<usuario>.github.io/<repo>`, compártelo y ajusto el alcance.

---

## FASE 1 — Arquitectura y lógica de negocio

### 1. Reglas de negocio y seguridad

#### 1.1 Inventario y concurrencia (núcleo del sistema)

- **Fuente de verdad:** `products.stock` es el stock físico. `products.reserved_stock` es la porción comprometida con pedidos web aún no entregados.
- **Disponibilidad comercial:** `available = stock - reservedStock`. El catálogo web y el POS nunca deben vender por encima de `available`.
- **Venta POS:** descuenta stock físico en la misma transacción que crea la venta. Se usa un `UPDATE` condicional atómico:
  ```sql
  UPDATE products
  SET stock = stock - :qty
  WHERE id = :productId AND stock >= :qty;
  ```
  Si `rowsAffected !== 1`, se lanza `409 STOCK_INSUFFICIENT` y se hace `ROLLBACK`. Nunca se hace `leer stock -> restar en JS -> guardar`, porque permite sobreventa por concurrencia.
- **Pedido web:** al confirmar, **reserva** stock (`reserved_stock += qty`) dentro de una transacción y crea un `InventoryMovement` de tipo `RESERVATION`. Al entregar, convierte la reserva en salida física (`stock -= qty`, `reserved_stock -= qty`, movimiento `SALE`). Al cancelar/expirar, libera la reserva (`RELEASE`).
- **Bloqueo de compra con stock 0:** `available <= 0` ⇒ `409/422`. Se valida en el servicio y se refuerza con el `CHECK (stock >= 0)` de PostgreSQL. El carrito no se elimina: se informa qué ítems quedaron sin stock.
- **Kardex obligatorio:** toda variación de stock genera un `inventory_movements` con `stock_before`, `stock_after`, `quantity` firmado, usuario, venta (si aplica) y costo unitario. Sin movimiento no hay cambio de stock.
- **Ajustes manuales:** solo `ADMIN`, con motivo obligatorio y auditoría. Compras/entradas usan `PURCHASE`; devoluciones usan `RETURN`.
- **Precios y costos:** el cliente solo envía `productId` y `quantity`. El servidor lee `price`, `cost`, `taxRate` y `name/sku` desde la BD y guarda un **snapshot** en `sale_items` (si el precio cambia mañana, la venta histórica no se altera).

#### 1.2 Venta en mostrador (POS)

1. El cajero debe tener una `CashSession` en estado `OPEN` para su terminal.
2. Se valida cada ítem: producto activo, cantidad entera `> 0`, `available >= quantity`.
3. Se calculan importes **en el servidor**:
   - `lineTotal = unitPrice * quantity - itemDiscount`
   - `subtotal = Σ lineTotal`
   - `discountTotal = Σ itemDiscount + globalDiscount`
   - `total = subtotal - globalDiscount + shippingCost`
   - `taxTotal = Σ (lineTotal - lineTotal / (1 + taxRate / 100))` (el precio es final, IVA incluido)
4. Si el pago es `CASH`: `amountReceived >= total`; `changeGiven = amountReceived - total`. Se crea un `CashMovement` de tipo `SALE` por el efectivo neto.
5. Si el pago es `CARD`/`TRANSFER`: no entra al cajón físico; se registra `Payment` pero **no** `CashMovement`.
6. `Sale.status = COMPLETED` y `Payment.status = APPROVED` en la misma transacción.
7. Se genera folio legible `POS-YYYYMMDD-XXXX` de forma segura (secuencia/contador por transacción, no `count()+1` sin bloqueo).

#### 1.3 Compra en e-commerce y logística

Estados permitidos:

```
PENDING_PAYMENT -> PAID -> PREPARING -> SHIPPED -> DELIVERED
PENDING_PAYMENT | PAID | PREPARING -> CANCELLED
PAID | PREPARING | SHIPPED | DELIVERED -> REFUNDED (con devolución de stock)
```

- **Creación idempotente:** `Idempotency-Key` único en `sales`. Un reintento del navegador devuelve la misma orden, no duplica stock ni cobros.
- **Orden:** `channel = ONLINE`, `customerId` obligatorio (o invitado con email verificado, según alcance), `deliveryType = DELIVERY | PICKUP`.
- **Pago:** `Payment` separado de la orden; el webhook de la pasarela es la única autoridad para pasar a `PAID`. El webhook se valida por firma y es idempotente por `reference`.
- **Logística:** `PREPARING` (picking/packing) → `SHIPPED` (transportista + `trackingCode` + `shippedAt`) → `DELIVERED` (`deliveredAt`, se consume la reserva). Cancelaciones antes de `SHIPPED` liberan stock; después de `SHIPPED` requieren devolución.
- **Vencimiento:** órdenes `PENDING_PAYMENT` con `expiresAt` vencido se cancelan y liberan stock (job/cron en Rama 4).

#### 1.4 Costo de envío / delivery (exclusión explícita)

- `shippingCost` es un **concepto separado** del valor de la mercancía:
  - **No** forma parte de `subtotal`.
  - **No** forma parte de `taxTotal` (salvo que la ley local exija IVA sobre flete; se configura en `store_settings`).
  - **No** forma parte del COGS (`Σ unitCost * quantity`).
  - **No** se incluye en el margen bruto de productos.
- Solo aplica a `channel = ONLINE` y `deliveryType = DELIVERY`. En POS se fuerza `shippingCost = 0` y `deliveryType = PICKUP`; si llega un valor distinto, `400`.
- Se calcula **en el servidor** con reglas de `store_settings` (zonas, peso/tarifa, umbral de envío gratis). El cliente nunca envía el costo final.
- En caja, el flete **no** entra al arqueo. Si hay contraentrega (COD), el dinero del flete se registra como un `CashMovement`/`Payment` claramente identificado, no como venta de mercancía.

#### 1.5 Apertura, operación y cierre de caja

- **Apertura:** monto inicial `>= 0`, usuario `CASHIER`/`ADMIN`, terminal identificada. Solo puede existir **una sesión `OPEN` por terminal** (índice único parcial en PostgreSQL).
- **Operación:** cada venta en efectivo genera `CashMovement(SALE)`. Depósitos, retiros y gastos se registran con descripción y usuario. Devoluciones en efectivo generan `REFUND`.
- **Cierre:** solo el dueño del turno o un `ADMIN`; se recibe `countedCash`.
  ```
  expectedCash = openingAmount
               + ventas en efectivo
               - devoluciones en efectivo
               + depósitos
               - retiros
               - gastos
  difference = countedCash - expectedCash
  ```
  Se guardan `expectedCash`, `countedCash`, `difference`, `closingNotes`, `closedAt` y `status = CLOSED` en una sola transacción. Un cierre con diferencia distinta de 0 queda auditado, no se “cuadra” artificialmente.
- Ventas con tarjeta/transferencia **no** suman al efectivo esperado. El flete tampoco.
- No se puede abrir un turno nuevo si el anterior sigue `OPEN` en la misma terminal.

#### 1.6 Dinero, impuestos y auditoría

- Todo importe monetario usa `Decimal(12,2)`. Prohibido `Float`.
- Precios de venta **con IVA incluido**; `taxRate` es informativo para el desglose. El costo (`cost`) va **sin IVA**.
- Operaciones sensibles (venta, anulación, reembolso, ajuste de stock, cierre de caja, cambio de rol) escriben `audit_logs`.
- Fechas en UTC (`timestamptz`); la zona horaria de presentación se configura en el frontend/reportes.
- Borrado lógico (`isActive`) en usuarios, categorías y productos; las ventas **nunca** se borran.

#### 1.7 Matriz de control de acceso (RBAC)

| Recurso / Acción | Administrador (dueño) | Cajero | Cliente web | Público |
|---|---|---|---|---|
| Registro / login / refresh | — | — | ✅ | ✅ |
| Ver perfil propio | ✅ | ✅ | ✅ | ❌ |
| Gestionar usuarios y roles | ✅ | ❌ | ❌ | ❌ |
| Ver/crear/editar categorías | ✅ | Solo lectura | Solo lectura | Solo lectura |
| Ver/crear/editar/desactivar productos | ✅ | Solo lectura + stock bajo | Solo lectura | Solo lectura activos |
| Ajustar inventario / compras | ✅ | ❌ | ❌ | ❌ |
| Ver kardex | ✅ | ✅ | ❌ | ❌ |
| Crear venta POS | ✅ | ✅ | ❌ | ❌ |
| Anular / reembolsar venta | ✅ | ❌ (solicita autorización) | ❌ | ❌ |
| Abrir/cerrar caja propia | ✅ | ✅ | ❌ | ❌ |
| Ver caja de otros / consolidado | ✅ | ❌ | ❌ | ❌ |
| Registrar gasto/retiro de caja | ✅ | ✅ (con motivo) | ❌ | ❌ |
| Crear pedido web | ❌ | ❌ | ✅ | ✅ (invitado, según alcance) |
| Ver pedidos propios | — | — | ✅ | ❌ |
| Cambiar estado logístico | ✅ | ✅ (preparar/enviar) | ❌ | ❌ |
| Cancelar pedido propio (antes de SHIPPED) | ✅ | ✅ | ✅ | ❌ |
| Reportes y configuración | ✅ | ❌ | ❌ | ❌ |
| Healthcheck | — | — | — | ✅ |

Reglas adicionales:
- Un cajero **no** puede elevar roles, verse contraseñas ni modificar precios.
- Un cliente **no** puede consultar pedidos de otro (`ownership check` en el servicio, no solo en el guard).
- El último `ADMIN` activo no puede desactivarse ni degradarse.
- El rol se lee del token **y** se revalida contra la BD en cada request (`JwtStrategy`).

---

### 2. Diagrama Entidad-Relación (DER)

12 tablas normalizadas (mínimo solicitado: 9). Se muestran PK, FK, UK, tipos clave y cardinalidad.

```mermaid
erDiagram
    USERS ||--o{ REFRESH_TOKENS : "emite"
    USERS ||--o{ SALES : "compra como cliente"
    USERS ||--o{ SALES : "atiende como cajero"
    USERS ||--o{ CASH_SESSIONS : "abre"
    USERS ||--o{ CASH_MOVEMENTS : "registra"
    USERS ||--o{ INVENTORY_MOVEMENTS : "audita"
    USERS ||--o{ AUDIT_LOGS : "genera"

    CATEGORIES ||--o{ PRODUCTS : "clasifica"
    PRODUCTS ||--o{ SALE_ITEMS : "se vende en"
    PRODUCTS ||--o{ INVENTORY_MOVEMENTS : "afecta"

    SALES ||--|{ SALE_ITEMS : "contiene"
    SALES ||--o{ PAYMENTS : "cobra"
    SALES ||--o{ INVENTORY_MOVEMENTS : "origina"
    SALES ||--o{ CASH_MOVEMENTS : "genera"
    CASH_SESSIONS ||--o{ SALES : "agrupa"
    CASH_SESSIONS ||--o{ CASH_MOVEMENTS : "registra"

    USERS {
        string id PK
        string email UK
        string password_hash
        string full_name
        string phone
        enum role "ADMIN | CASHIER | CUSTOMER"
        boolean is_active
        datetime last_login_at
        datetime created_at
        datetime updated_at
    }

    REFRESH_TOKENS {
        string id PK
        string user_id FK
        string token_hash UK
        datetime expires_at
        datetime revoked_at
        string user_agent
        string ip
        datetime created_at
    }

    CATEGORIES {
        string id PK
        string name UK
        string slug UK
        string description
        boolean is_active
        datetime created_at
        datetime updated_at
    }

    PRODUCTS {
        string id PK
        string category_id FK
        string sku UK
        string barcode UK
        string name
        string slug UK
        decimal price "12,2 IVA incluido"
        decimal cost "12,2 sin IVA"
        decimal tax_rate "5,2"
        int stock
        int reserved_stock
        int min_stock
        string unit
        string image_url
        boolean is_active
        datetime created_at
        datetime updated_at
    }

    INVENTORY_MOVEMENTS {
        string id PK
        string product_id FK
        string user_id FK
        string sale_id FK
        enum type "PURCHASE | SALE | RETURN | ADJUSTMENT | RESERVATION | RELEASE"
        int quantity "firmado"
        int stock_before
        int stock_after
        decimal unit_cost "12,2"
        string reference
        string note
        datetime created_at
    }

    CASH_SESSIONS {
        string id PK
        string user_id FK
        string terminal_id
        enum status "OPEN | CLOSED"
        decimal opening_amount "12,2"
        decimal expected_cash "12,2"
        decimal counted_cash "12,2"
        decimal difference "12,2"
        datetime opened_at
        datetime closed_at
    }

    CASH_MOVEMENTS {
        string id PK
        string cash_session_id FK
        string user_id FK
        string sale_id FK
        enum type "SALE | DEPOSIT | WITHDRAWAL | EXPENSE | REFUND"
        decimal amount "12,2"
        string description
        datetime created_at
    }

    SALES {
        string id PK
        string code UK
        enum channel "POS | ONLINE"
        enum status "PENDING_PAYMENT | PAID | PREPARING | SHIPPED | DELIVERED | COMPLETED | CANCELLED | REFUNDED"
        string customer_id FK
        string cashier_id FK
        string cash_session_id FK
        decimal subtotal "12,2"
        decimal tax_total "12,2"
        decimal discount_total "12,2"
        decimal shipping_cost "12,2"
        decimal total "12,2"
        enum payment_method "CASH | CARD | TRANSFER | ONLINE"
        decimal amount_received "12,2"
        decimal change_given "12,2"
        enum delivery_type "PICKUP | DELIVERY"
        string delivery_address
        string tracking_code
        string idempotency_key UK
        datetime created_at
        datetime updated_at
    }

    SALE_ITEMS {
        string id PK
        string sale_id FK
        string product_id FK
        string product_name "snapshot"
        string sku "snapshot"
        int quantity
        decimal unit_price "12,2"
        decimal unit_cost "12,2"
        decimal tax_rate "5,2"
        decimal discount "12,2"
        decimal line_total "12,2"
    }

    PAYMENTS {
        string id PK
        string sale_id FK
        enum method "CASH | CARD | TRANSFER | ONLINE"
        enum status "PENDING | APPROVED | REJECTED | REFUNDED"
        decimal amount "12,2"
        string provider
        string reference UK
        datetime paid_at
        json raw_payload
    }

    AUDIT_LOGS {
        string id PK
        string user_id FK
        string action
        string entity
        string entity_id
        json metadata
        string ip
        datetime created_at
    }

    STORE_SETTINGS {
        string key PK
        json value
        string description
        datetime updated_at
    }
```

**Decisiones de diseño relevantes**

- `sales` unifica POS y web para reportes y stock, pero `channel`, `status` y los campos logísticos permiten ciclos de vida distintos.
- `sale_items` guarda snapshot de nombre, SKU, precio, costo e IVA: los reportes históricos son inmutables.
- `payments` está separado de `sales` para soportar pagos mixtos, reintentos y webhooks.
- `inventory_movements` es el kardex auditable; `products.stock` es la proyección rápida.
- `cash_sessions` y `cash_movements` son independientes de `sales`; una venta puede no pasar por caja (tarjeta/web).
- `idempotency_key` único evita duplicados por doble clic/reintento.
- `store_settings` centraliza envío, umbrales y datos de tienda sin hardcode.

---

### 3. Diagramas de flujo

#### 3.1 Venta POS + actualización transaccional de stock

```mermaid
flowchart TD
    A[Cajero autenticado] --> B{¿CashSession OPEN?}
    B -- No --> C[POST /cash-sessions/open]
    C --> B
    B -- Sí --> D[POST /pos/sales con items]
    D --> E[Servidor lee precio, costo, IVA y stock de la BD]
    E --> F[Calcular totales en el servidor]
    F --> G{¿Todos los ítems tienen available >= qty?}
    G -- No --> H[409 STOCK_INSUFFICIENT<br/>detalle por producto]
    H --> D
    G -- Sí --> I[BEGIN TRANSACTION]
    I --> J[Crear Sale + SaleItems con snapshot]
    J --> K[UPDATE products SET stock = stock - qty<br/>WHERE id = ? AND stock >= qty]
    K --> L{¿rowsAffected = 1 por ítem?}
    L -- No --> M[ROLLBACK]
    M --> H
    L -- Sí --> N[Insert InventoryMovement SALE]
    N --> O{¿Pago efectivo?}
    O -- Sí --> P[Insert Payment APPROVED<br/>+ CashMovement SALE<br/>+ validar vuelto]
    O -- No --> Q[Insert Payment APPROVED<br/>sin movimiento de caja]
    P --> R[COMMIT]
    Q --> R
    R --> S[Sale COMPLETED + recibo]
    S --> T[Stock y kardex consistentes]
```

#### 3.2 Compra e-commerce, stock y estados logísticos

```mermaid
flowchart TD
    A[Cliente arma carrito] --> B[POST /store/checkout/quote]
    B --> C[Servidor calcula flete por zona/peso/umbral]
    C --> D[POST /store/orders + Idempotency-Key]
    D --> E{¿Key ya existe?}
    E -- Sí --> F[Devolver la misma orden]
    E -- No --> G[BEGIN TRANSACTION]
    G --> H[Validar available = stock - reserved_stock]
    H --> I{¿Hay disponibilidad?}
    I -- No --> J[409 STOCK_INSUFFICIENT] --> K[ROLLBACK]
    I -- Sí --> L[Crear Sale ONLINE PENDING_PAYMENT]
    L --> M[reserved_stock += qty<br/>InventoryMovement RESERVATION]
    M --> N[Crear Payment PENDING]
    N --> O[COMMIT]
    O --> P[Pasarela de pago]
    P --> Q{¿Webhook firmado y aprobado?}
    Q -- No / expira --> R[CANCELLED<br/>reserved_stock -= qty<br/>InventoryMovement RELEASE]
    Q -- Sí --> S[Payment APPROVED<br/>Sale PAID]
    S --> T[PREPARING: picking/packing]
    T --> U[SHIPPED + trackingCode + shippedAt]
    U --> V[DELIVERED]
    V --> W[Consumir reserva:<br/>stock -= qty, reserved_stock -= qty<br/>InventoryMovement SALE]
    W --> X[Fin del pedido]
```

#### 3.3 Apertura, operación y cierre / conciliación de caja

```mermaid
flowchart TD
    A[Cajero inicia turno] --> B[POST /cash-sessions/open con openingAmount]
    B --> C{¿Existe sesión OPEN en la terminal?}
    C -- Sí --> D[409 CASH_SESSION_ALREADY_OPEN]
    C -- No --> E[Crear CashSession OPEN]
    E --> F[Operaciones del día]
    F --> G[Venta efectivo -> CashMovement SALE]
    F --> H[Depósito / retiro / gasto -> CashMovement]
    F --> I[Devolución efectivo -> CashMovement REFUND]
    G --> J[POST /cash-sessions/:id/close con countedCash]
    H --> J
    I --> J
    J --> K[expectedCash = opening<br/>+ ventas efectivo<br/>- devoluciones efectivo<br/>+ depósitos - retiros - gastos]
    K --> L[difference = countedCash - expectedCash]
    L --> M{¿difference = 0?}
    M -- Sí --> N[Guardar cierre CLOSED]
    M -- No --> O[Guardar diferencia + closingNotes] --> N
    N --> P[Reporte de arqueo inmutable]
```

---

### 4. Contrato de endpoints (API REST)

Convenciones:
- Sin prefijo global (igual que el repo base); Swagger vive en `/api`.
- Respuesta exitosa envuelta por `TransformInterceptor`:
  ```json
  {
    "success": true,
    "statusCode": 200,
    "timestamp": "2026-12-07T15:00:00.000Z",
    "path": "/products",
    "data": { }
  }
  ```
- Errores: `{ success: false, statusCode, message, error, timestamp, path }`.
- `AUTH` = cualquier usuario autenticado; `OWN` = solo el dueño del recurso.

#### Auth

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| POST | `/auth/register` | Público | Registro de cliente (siempre CUSTOMER) | `RegisterDto` |
| POST | `/auth/login` | Público | Login; access + refresh token | `LoginDto` |
| POST | `/auth/refresh` | Público (token) | Rotación de refresh token | `RefreshTokenDto` |
| POST | `/auth/logout` | AUTH | Revoca refresh token | `RefreshTokenDto` |
| GET | `/auth/profile` | AUTH | Perfil desde el token | — |

#### Users

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/users` | ADMIN | Lista paginada / filtros | `QueryUsersDto` |
| POST | `/users` | ADMIN | Crea usuario interno o cliente | `CreateUserDto` |
| GET | `/users/me` | AUTH | Perfil propio | — |
| PATCH | `/users/me` | AUTH | Edita nombre/teléfono propios | `UpdateProfileDto` |
| GET | `/users/:id` | ADMIN | Detalle | — |
| PATCH | `/users/:id` | ADMIN | Edita rol/estado/datos | `UpdateUserDto` |
| DELETE | `/users/:id` | ADMIN | Desactiva lógicamente | — |

#### Categories

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/categories` | Público | Categorías activas | `QueryCategoriesDto` |
| GET | `/categories/all` | ADMIN | Incluye inactivas | `QueryCategoriesDto` |
| GET | `/categories/:id` | Público | Detalle | — |
| POST | `/categories` | ADMIN | Crear | `CreateCategoryDto` |
| PATCH | `/categories/:id` | ADMIN | Actualizar | `UpdateCategoryDto` |
| DELETE | `/categories/:id` | ADMIN | Desactivar (sin productos activos) | — |

#### Products

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/products` | Público | Catálogo activo, filtros y paginación | `QueryProductsDto` |
| GET | `/products/admin` | ADMIN | Catálogo completo | `QueryProductsDto` |
| GET | `/products/low-stock` | ADMIN, CASHIER | Stock ≤ mínimo | — |
| GET | `/products/:id` | Público | Detalle activo | — |
| POST | `/products` | ADMIN | Crear + stock inicial + kardex | `CreateProductDto` |
| PATCH | `/products/:id` | ADMIN | Editar catálogo (no stock) | `UpdateProductDto` |
| DELETE | `/products/:id` | ADMIN | Desactivar | — |

#### Inventory (Rama 3)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/inventory/movements` | ADMIN, CASHIER | Kardex paginado | `QueryInventoryMovementsDto` |
| GET | `/inventory/products/:id/kardex` | ADMIN, CASHIER | Historial por producto | — |
| POST | `/inventory/adjustments` | ADMIN | Ajuste manual con motivo | `AdjustStockDto` |
| POST | `/inventory/purchases` | ADMIN | Entrada por compra | `CreatePurchaseDto` |

#### POS / Ventas (Rama 3)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| POST | `/pos/sales` | ADMIN, CASHIER | Venta de mostrador atómica | `CreatePosSaleDto` |
| GET | `/pos/sales` | ADMIN, CASHIER | Lista ventas | `QuerySalesDto` |
| GET | `/pos/sales/:id` | ADMIN, CASHIER | Detalle | — |
| GET | `/pos/sales/:id/receipt` | ADMIN, CASHIER | Recibo | — |
| POST | `/pos/sales/:id/refund` | ADMIN | Reembolso + devolución stock | `RefundSaleDto` |
| POST | `/pos/sales/:id/void` | ADMIN | Anulación | `VoidSaleDto` |

#### Cash / Caja (Ramas 3 y 5)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/cash-sessions/current` | ADMIN, CASHIER | Turno abierto propio | — |
| POST | `/cash-sessions/open` | ADMIN, CASHIER | Abrir turno | `OpenCashSessionDto` |
| POST | `/cash-sessions/:id/close` | ADMIN, CASHIER (OWN) | Cerrar y conciliar | `CloseCashSessionDto` |
| GET | `/cash-sessions` | ADMIN; CASHIER (OWN) | Historial | `QueryCashSessionsDto` |
| GET | `/cash-sessions/:id` | ADMIN, CASHIER (OWN) | Detalle | — |
| GET | `/cash-sessions/:id/summary` | ADMIN, CASHIER (OWN) | Arqueo calculado | — |
| POST | `/cash-sessions/:id/movements` | ADMIN, CASHIER (OWN) | Depósito/retiro/gasto | `CreateCashMovementDto` |

#### Store / E-commerce (Rama 4)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/store/categories` | Público | Categorías visibles | — |
| GET | `/store/products` | Público | Catálogo web | `QueryProductsDto` |
| POST | `/store/checkout/quote` | Público | Cotiza flete en servidor | `ShippingQuoteDto` |
| POST | `/store/orders` | Público/CUSTOMER | Crea pedido idempotente y reserva stock | `CreateOrderDto` |
| GET | `/store/orders` | CUSTOMER | Pedidos propios | `QueryOrdersDto` |
| GET | `/store/orders/:id` | CUSTOMER (OWN), ADMIN | Detalle | — |
| POST | `/store/orders/:id/cancel` | CUSTOMER (OWN), ADMIN | Cancela y libera stock | `CancelOrderDto` |
| GET | `/store/orders/:id/tracking` | CUSTOMER (OWN) | Estado logístico | — |

#### Admin de pedidos y webhooks (Rama 4)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/admin/orders` | ADMIN, CASHIER | Bandeja de pedidos | `QueryOrdersDto` |
| PATCH | `/admin/orders/:id/status` | ADMIN, CASHIER | Transición validada | `UpdateOrderStatusDto` |
| POST | `/admin/orders/:id/ship` | ADMIN, CASHIER | Marca SHIPPED + tracking | `ShipOrderDto` |
| POST | `/admin/orders/:id/deliver` | ADMIN, CASHIER | Marca DELIVERED y consume reserva | — |
| POST | `/admin/orders/:id/cancel` | ADMIN | Cancela y libera stock | `CancelOrderDto` |
| POST | `/webhooks/payments` | Público (firma) | Webhook idempotente de pasarela | `PaymentWebhookDto` |

#### Reports / Settings (Rama 5)

| Método | Ruta | Roles | Descripción | DTO principal |
|---|---|---|---|---|
| GET | `/reports/sales` | ADMIN | Ventas por rango/canal | `DateRangeDto` |
| GET | `/reports/inventory` | ADMIN | Valorización y rotación | — |
| GET | `/reports/cash` | ADMIN | Arqueos y diferencias | `DateRangeDto` |
| GET | `/reports/top-products` | ADMIN | Más vendidos | `DateRangeDto` |
| GET | `/settings/public` | Público | Datos de tienda y envío | — |
| GET | `/settings` | ADMIN | Configuración completa | — |
| PATCH | `/settings` | ADMIN | Actualiza claves | `UpdateSettingsDto` |
| GET | `/health` | Público | Healthcheck | — |

---

### 5. Reglas de transición de estados

| Estado actual | Acción | Siguiente | Quién | Efecto inventario |
|---|---|---|---|---|
| `PENDING_PAYMENT` | pago aprobado | `PAID` | Webhook | Mantiene reserva |
| `PENDING_PAYMENT` | expira / cancela | `CANCELLED` | Sistema / cliente | Libera reserva (`RELEASE`) |
| `PAID` | inicia preparación | `PREPARING` | Admin/Cajero | Mantiene reserva |
| `PAID`/`PREPARING` | cancela | `CANCELLED` | Admin/cliente | Libera reserva |
| `PREPARING` | despacha | `SHIPPED` | Admin/Cajero | Mantiene reserva |
| `SHIPPED` | entrega | `DELIVERED` | Admin/Cajero | Consume reserva (`SALE`) |
| `SHIPPED`/`DELIVERED` | devolución | `REFUNDED` | Admin | Reingresa stock (`RETURN`) |
| `COMPLETED` (POS) | reembolso | `REFUNDED` | Admin | Reingresa stock (`RETURN`) |

---

## FASE 2 — Estrategia de Git y plan en 5 ramas

### Modelo de ramas

```
main            ●────●────────────────────────● (tags v0.1.0 ... v1.0.0)
                 \                          /
develop           ●──●──●──●──●──●──●──●──●
                     \   \  \  \  \
 day-1 ──────────────●   \  \  \  \
 day-2 ──────────────────●  \  \  \
 day-3 ─────────────────────●  \  \
 day-4 ────────────────────────●  \
 day-5 ───────────────────────────●
```

- `main`: solo releases estables (protegida, PR obligatorio).
- `develop`: integración continua de las 5 ramas.
- `feature/day-N-*`: una por checkpoint; se subdivide en commits pequeños y, si hace falta, en sub-ramas `feat/day-N/<tema>`.
- Merge por **Pull Request** hacia `develop`; al cierre del proyecto, PR `develop -> main` + tag.
- Commits con **Conventional Commits** (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`).

### Rama 1 — Viernes: Fundación

`feature/day-1-foundation`

Subdivisiones sugeridas:
- `chore/bootstrap`: NestJS, tsconfig, scripts, `.env.example`.
- `feat/prisma-schema`: 12 tablas, enums, migración inicial, constraints.
- `feat/common`: `ConfigService<EnvVars,true>`, ValidationPipe, filtro Prisma, interceptores, Swagger.
- `docs/architecture`: DER, flujos, contrato de API.

**Criterio de aceptación:** `npm run build` pasa; `prisma validate` pasa; `/api` muestra Swagger; `/health` responde; migración aplicable.

### Rama 2 — Lunes: Identidad y catálogo

`feature/day-2-auth-catalog`

Subdivisiones:
- `feat/auth`: registro, login, refresh rotativo, logout, Passport JWT.
- `feat/roles`: `@Roles`, `RolesGuard`, `JwtAuthGuard`, `@CurrentUser`.
- `feat/users`: CRUD admin, perfil propio, protección del último admin.
- `feat/categories`: CRUD con slug único y borrado lógico.
- `feat/products`: CRUD, filtros, paginación, stock inicial con kardex.

**Criterio de aceptación:** registro público crea CUSTOMER; login devuelve tokens; un CUSTOMER recibe 403 en `/users`; un ADMIN gestiona catálogo; Swagger documenta todos los endpoints con Bearer.

### Rama 3 — Martes: POS e inventario

`feature/day-3-pos-inventory`

- `feat/inventory`: kardex, ajustes, compras.
- `feat/pos`: venta atómica, folio, pagos, recibo.
- `feat/cash`: apertura/cierre, movimientos, arqueo.
- `test/pos-concurrency`: prueba de sobreventa con requests concurrentes.

**Criterio:** dos ventas simultáneas del último ítem: una pasa, la otra recibe 409; stock nunca negativo; caja cuadra.

### Rama 4 — Miércoles: E-commerce y logística

`feature/day-4-ecommerce-logistics`

- `feat/store`: catálogo web, quote de envío, checkout idempotente.
- `feat/orders`: reserva de stock, estados, cancelación.
- `feat/logistics`: tracking, ship/deliver, webhook de pago.
- `test/order-states`: transiciones válidas e inválidas.

**Criterio:** pedido web reserva stock; cancelar libera; entregar descuenta; no se puede `SHIPPED -> PENDING_PAYMENT`.

### Rama 5 — Jueves: Caja, docs, seeders y deploy

`feature/day-5-cash-docs-deploy`

- `feat/reports`: ventas, inventario, caja, top productos.
- `feat/seed`: admin, cajero, cliente, categorías, productos, ventas demo.
- `docs/swagger`: ejemplos, códigos de error, colección Postman/Bruno.
- `chore/deploy`: `render.yaml`, variables, migración en Supabase, smoke test.

**Criterio:** URL pública en Render, Swagger accesible, migraciones aplicadas, seed reproducible, healthcheck verde.

### Comandos Git

```bash
git init -b main
git add .
git commit -m "chore: bootstrap inicial del proyecto"

git checkout -b develop

git checkout -b feature/day-1-foundation
# commits...
git checkout develop
git merge --no-ff feature/day-1-foundation

git checkout -b feature/day-2-auth-catalog
# commits...
git checkout develop
git merge --no-ff feature/day-2-auth-catalog

# Ramas 3-5
git checkout -b feature/day-3-pos-inventory develop
git checkout -b feature/day-4-ecommerce-logistics develop
git checkout -b feature/day-5-cash-docs-deploy develop
```

---

## FASE 3 — Entregables de hoy (Ramas 1 y 2)

### 3.1 Puesta en marcha

```bash
# 1. Dependencias
npm install

# 2. Variables de entorno
copy .env.example .env        # Windows
# cp .env.example .env        # macOS/Linux

# 3. Base de datos local (o Supabase)
npx prisma migrate dev --name init

# 4. Cliente Prisma
npx prisma generate

# 5. Servidor
npm run start:dev
```

Verificación:
- `http://localhost:3000/health`
- `http://localhost:3000/api` (Swagger)
- `npx prisma studio` para ver las 12 tablas.

### 3.2 Crear el primer administrador

El registro público siempre crea `CUSTOMER` por seguridad. Para el primer admin, usa Prisma Studio o SQL:

```sql
-- 1) Regístrate en POST /auth/register con admin@pos.com
-- 2) Promueve el usuario:
UPDATE users SET role = 'ADMIN' WHERE email = 'admin@pos.com';
```

Después inicia sesión de nuevo para obtener un token con `role: ADMIN`.

### 3.3 Smoke test de la Rama 2

```bash
# Registro (público -> CUSTOMER)
curl -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"cliente@demo.com\",\"password\":\"Cliente123\",\"fullName\":\"Cliente Demo\"}"

# Login
curl -X POST http://localhost:3000/auth/login \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"cliente@demo.com\",\"password\":\"Cliente123\"}"

# Perfil (reemplaza TOKEN)
curl http://localhost:3000/auth/profile \
  -H "Authorization: Bearer TOKEN"

# Un CUSTOMER debe recibir 403 aquí
curl http://localhost:3000/users \
  -H "Authorization: Bearer TOKEN"

# Catálogo público
curl "http://localhost:3000/products?page=1&limit=10&inStock=true"
```

PowerShell:

```powershell
$body = @{ email="cliente@demo.com"; password="Cliente123"; fullName="Cliente Demo" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri http://localhost:3000/auth/register -ContentType "application/json" -Body $body
```

### 3.4 Checklist de aceptación (hoy)

- [x] `ValidationPipe` global con `whitelist`, `transform`, `forbidNonWhitelisted`.
- [x] `PrismaExceptionFilter` global.
- [x] `LoggingInterceptor` + `TransformInterceptor` globales.
- [x] `ConfigService<EnvVars, true>` con validación Joi.
- [x] Swagger en `/api` con `.addBearerAuth()`.
- [x] 12 tablas con PK/FK/UK, enums, índices y constraints.
- [x] Registro público sin escalamiento de rol.
- [x] Login + refresh rotativo + logout.
- [x] Passport JWT + `RolesGuard` + `@Roles`.
- [x] CRUD de usuarios (ADMIN) + perfil propio.
- [x] CRUD de categorías con slug único.
- [x] CRUD de productos con filtros, paginación y kardex inicial.
- [x] Build y Swagger sin errores.
- [ ] Migración aplicada en Supabase (requiere credenciales).
- [ ] Seed de datos demo (Rama 5).

---

## Apéndice — Decisiones y mejoras respecto al repo base

| Tema | Repo base | Este proyecto | Motivo |
|---|---|---|---|
| Módulos | CommonJS/ESM según repo | CommonJS + Nest 11 estable | Menor fricción con Passport y Render; se conservan los patrones de `main.ts`. |
| Auth | `jsonwebtoken` manual | Passport JWT + refresh rotativo | Requisito explícito y mayor seguridad. |
| Filtro Prisma | Lanza excepciones dentro del filtro | Responde directamente | Evita doble manejo de errores. |
| Respuesta | `succes` / `StatusCode` | `success` / `statusCode` | Contrato consistente y tipado. |
| Stock | No aplica | `UPDATE` condicional + kardex + CHECK | Evita sobreventa y pérdida de trazabilidad. |
| Dinero | No aplica | `Decimal(12,2)` | Exactitud contable. |
