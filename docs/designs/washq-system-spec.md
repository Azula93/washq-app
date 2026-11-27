# Especificación Técnica del Sistema — WashQ (v5.3.6)

| Campo | Valor |
| :--- | :--- |
| **Estado** | Línea base documentada del sistema actual (*As-Is*) — revisada en Rondas 1–3 EGM (Ronda 3 limpia) |
| **Versión / Build** | `v5.3.6` (`washq-v5.3.6-kodiquett`) · Build `18-Nov-2026` |
| **Propietario / Ecosistema** | Kodiquett |
| **Alcance** | Aplicación operativa PWA (`index.html`, `js/`, `css/`, `sw.js`), Consola Master (`master.html`), API de licencias (`api/`), servidor local (`servidor_local.js`) y despliegue (`vercel.json`, `manifest.json`, scripts `.bat`). *(El subdirectorio `v2/` es el sitio comercial estático y queda fuera del núcleo operativo).* |

---

## 1. Planteamiento del Problema (Problem Statement)

Los autolavados, servitecas y centros de *detailing* pequeños y medianos en Colombia suelen operar con cuadernos físicos o hojas de cálculo manuales. Esto genera cuatro problemas críticos:

1. **Descuadre de caja y fuga de efectivo:** Dificultad para cruzar ingresos por canal (Efectivo, Nequi, Daviplata, Bancolombia), egresos del turno y comisiones devengadas por los lavadores.
2. **Conflictos en liquidación de operarios:** Falta de trazabilidad transparente sobre qué vehículos lavó cada operario y qué comisión le corresponde.
3. **Baja conectividad y aversión a suscripciones SaaS:** Muchos patios tienen Wi-Fi inestable y los dueños rechazan pagar mensualidades recurrentes por software en la nube.
4. **Necesidad de operación ágil en mostrador:** El ingreso de vehículos (placa, tipo, servicio, operario, ticket térmico POS de 58mm/80mm) debe ejecutarse en segundos sin fricción.

**WashQ** resuelve esto mediante una **PWA (Progressive Web App) Local-First** en JavaScript Vanilla sin dependencias de *build*, desplegable tanto en Vercel como en un servidor Node.js local de cero dependencias, complementada con un sistema ligero de licenciamiento por código de sede administrado por Kodiquett.

---

## 2. Objetivos y No-Objetivos (Goals & Non-Goals)

### 2.1 Objetivos (Goals)
- **Operación 100% offline-first:** Permitir registrar vehículos, gestionar el patio Kanban, cobrar, imprimir tickets térmicos y cuadrar caja sin conexión a internet mediante `localStorage` y Service Worker (`sw.js`).
- **Control operativo completo en una sola interfaz:** Cubrir 6 vistas integradas (`overview`, `patio`, `caja`, `comisiones`, `historial`, `config`) con atajo rápido `F2` y auto-detección de placas colombianas (moto vs. carro).
- **Control de acceso por perfiles en terminal compartido:** Separar vistas y acciones entre `Administrador`, `Cajero` y `Operario` mediante PIN de 4 dígitos y bloqueo automático por inactividad.
- **Portabilidad y soberanía de datos:** Exportación/importación completa de estado en `.json`, reportes gerenciales en Excel (`.xlsx` vía SheetJS local `assets/xlsx.full.min.js` con *fallback* `.csv`) y resumen diario por enlace `wa.me` (WhatsApp).
- **Licenciamiento por niveles (`express`, `pro`, `elite`):** Controlar capacidades (Multi-Sede, límite de operarios, impresora POS) mediante la API activa `/api/licenses` y la consola administrativa `master.html`. *(Nota: `/api/activate` existe como endpoint heredado inactivo no consumido por el frontend actual).*

### 2.2 No-Objetivos (Non-Goals)
- **Sincronización multi-dispositivo en tiempo real:** Los datos operativos viven en el `localStorage` de cada navegador; WashQ no sincroniza órdenes ni caja entre PC y celulares en tiempo real.
- **Facturación electrónica DIAN:** Los tickets POS son comprobantes internos de turno/entrega, no facturas electrónicas fiscales.
- **Integración nativa con pasarelas de pago o bancos:** Los métodos de pago (Nequi, Daviplata, Bancolombia, Efectivo) se registran manualmente como etiqueta contable al momento del cobro.
- **Autenticación criptográfica empresarial:** El acceso por PIN está diseñado para segregación operativa en un mostrador compartido, no como frontera de seguridad criptográfica contra atacantes con acceso a DevTools.

---

## 3. Arquitectura del Sistema y Mapa de Componentes (Proposed Architecture)

### 3.1 Topología General

```text
washq/
├── index.html                  # SPA principal (Auth + Shell + 6 vistas + modales + ticket imprimible)
├── master.html                 # Consola administrativa Kodiquett para gestionar licencias/sedes
├── manifest.json               # Manifiesto PWA (standalone, iconos 192/512 y maskable)
├── sw.js                       # Service Worker (bypass en localhost; Network-First HTML, Cache-First + SWR estáticos)
├── vercel.json                 # Rewrites SPA + cabeceras Cache-Control en Vercel
├── servidor_local.js           # Servidor HTTP Node.js sin dependencias (puerto 3050, estáticos + /api/*)
├── iniciar_pc.bat              # Arranque local en Windows (Node.js o fallback file://)
├── conectar_celular.bat        # Túnel SSH HTTPS vía a.pinggy.io -> localhost:3050
├── api/
│   ├── licenses.js             # API GET/POST activa de consulta y CRUD de licencias/sedes (Vercel & local)
│   └── activate.js             # API heredada inactiva de activación por código estático (base64)
├── data/
│   └── licenses.json           # Almacén JSON en disco de licencias (semilla CALI-01)
├── css/
│   └── main.css                # Hoja de estilos unificada (dashboard, Kanban, modales, print POS)
├── js/
│   ├── config.js               # Constantes de versión, PLAN_TIERS, catálogo y estado por defecto
│   ├── utils.js                # Formato COP, toasts, modal confirm, filtros de fecha, WhatsApp, CSV
│   ├── state.js                # Licencias, multi-sede, auth PIN, watchdog (desconectado), storage
│   ├── app.js                  # Event listeners (F2, Escape, placa), switchView, PWA/SW, timers
│   ├── views/
│   │   ├── overview.js         # KPIs por período (hoy/semana/mes), pagos, matriz semanal, treemap
│   │   ├── patio.js            # Tablero Kanban 4 columnas, cronómetros de demora y acciones por estado
│   │   ├── caja.js             # Cuadre diario, CRUD gastos/categorías, Excel y reporte WhatsApp
│   │   ├── comisiones.js       # Modo privado operario vs. liquidación global de operarios
│   │   ├── historial.js        # Buscador de órdenes y exportación Excel (2 hojas) / CSV
│   │   └── settings.js         # CRUD servicios/tarifas, métodos de pago, config negocio, backup JSON
│   └── components/
│       ├── orders.js           # Alta rápida (F2), edición/eliminación de órdenes y checkout
│       ├── pos-ticket.js       # Renderizado de ticket térmico 58mm/80mm
│       └── modals.js           # Cambio de rol con PIN, restricciones de UI por rol, control modales
├── assets/
│   └── xlsx.full.min.js        # SheetJS empaquetado localmente para exportación .xlsx offline
└── v2/                         # Sitio web comercial estático (landing, legal, nosotros)
```

### 3.2 Carga de Módulos y Ámbito Global
- La aplicación no utiliza *bundler* ni ES Modules (`import`/`export`). Todos los scripts en `js/` y `assets/xlsx.full.min.js` se cargan secuencialmente de forma síncrona mediante etiquetas `<script>` en `index.html:L1282-L1297`, compartiendo funciones y variables en el ámbito global (`window`), principalmente `appState`, `tenantsRegistry` y `activeTenant`.
- El renderizado se basa en manipulación directa del DOM (`innerHTML` / `createElement`). Cada mutación de estado invoca `saveToStorage()` seguido de `renderAllViews()`, que re-renderiza simultáneamente las 6 vistas y paneles de configuración (`js/app.js:L112-L122`).

### 3.3 Flujo de Datos, Integraciones y Contratos HTTP

```mermaid
flowchart LR
  subgraph Client["Navegador / PWA (index.html)"]
    UI["Vistas & Modales (js/views/*, js/components/*)"]
    State["Estado & Storage (js/state.js)"]
    LS[("localStorage\n(por navegador)")]
    SW["Service Worker (sw.js)"]
    UI --> State
    State <--> LS
    UI -.->|"Impresión / WhatsApp / Excel"| Out["POS 58/80mm · wa.me · .xlsx/.json"]
    UI <--> SW
  end

  subgraph Admin["Consola Propietaria (master.html)"]
    MasterUI["Master Console"]
  end

  subgraph Server["Vercel Serverless o servidor_local.js (:3050)"]
    API["/api/licenses (api/licenses.js)"]
    Mem[("memoryStore")]
    File[("data/licenses.json")]
    API <--> Mem
    API -.->|"read-only en Vercel"| File
  end

  State -->|"GET /api/licenses?tenant=CODE"| API
  MasterUI -->|"GET/POST masterKey + action"| API
```

#### Contrato HTTP de Endpoints (`api/`)

| Endpoint | Método | Parámetros / Payload | Autenticación | Respuesta Esperada | Estado Actual |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `/api/licenses` | `GET` | `?tenant=<code>` | Pública | `200 { ok, found, code, name?, city?, plan, maxTenants, maxWashers, status?, verifiedAt?, note? }` | Activo (fail-open a `elite` si `!found`). |
| `/api/licenses` | `GET` | `?masterKey=<key>` | `masterKey` en query | `200 { ok, tenants, stats, serverTime }` o `403` | Activo (usado por `master.html`). |
| `/api/licenses` | `POST` | `{ masterKey, action: 'createTenant' \| 'updatePlan' \| 'editTenant' \| 'deleteTenant', code, ... }` | `masterKey` en body | `200 { ok, tenant \| message }`, `400`, `403`, `404` *(y `405` para otros métodos)* | Activo (efímero en Vercel). |
| `/api/activate` | `GET`/`POST` | `code` (query o body) | Ninguna | `200 { ok, code, plan, client, maxTenants, maxWashers, signature, activatedAt }`, `400` o `404` | Heredado inactivo (no usado por frontend). |

---

## 4. Modelo de Datos y Persistencia

### 4.1 Almacenamiento en Navegador (`localStorage`)

| Clave `localStorage` | Responsable | Contenido |
| :--- | :--- | :--- |
| `washq_tenants_registry` | `js/state.js` | Arreglo JSON de sedes registradas localmente (`id`, `code`, `name`, `city`, `address`, `phone`, `ownerPhone`, `active`, `adminPin`, `cajeroPin`, `washType`). |
| `washq_tenant_<tenantId>_db` | `js/state.js` | Estado operativo completo (`appState`) por sede *(aislamiento comprometido al cambiar/crear sede por `loadFromStorage()`, ver `R-11`)*. |
| `washq_cali_db` | `js/state.js` | Clave heredada de compatibilidad para `cali-express` (se escribe en espejo junto a `washq_tenant_cali-express_db`, duplicando el consumo de cuota). |
| `washq_active_session` | `js/state.js` | Sesión recordada (`tenantId`, `role`, `washerId`, `washerName`). |
| `washq_last_tenant_code` | `js/state.js` | Último código de sede usado para acceso rápido en pantalla de login. |
| `washq_license_info` | `js/state.js` | Caché local de la última respuesta de `/api/licenses?tenant=<code>` (`code`, `name`, `plan`, `verifiedAt`). |

### 4.2 Esquema de `appState` (Persistencia vs. Estado Transitorio)

Actualmente `saveToStorage()` (`js/state.js:L781-L792`) serializa todo `appState` junto, mezclando entidades de negocio persistibles con estado efímero de sesión/UI (lo cual también se exporta en `exportBackupJSON()`):

| Clave en `appState` | Clasificación | Tipo / Campos | Notas y Contratos |
| :--- | :--- | :--- | :--- |
| `config` | Negocio (persistido) | `{ businessName: string, address: string, phone: string, ownerPhone: string, footerText: string, lockTimeoutMinutes: number, washType: 'mixto' \| 'solo_motos' }` | Obligatorio. `businessName` puede contener `&bull;`. |
| `services[]` | Negocio (persistido) | `{ id: string, type: 'moto' \| 'carro' \| 'suv' \| 'taxi', name: string, price: number, duration: number, commType: 'porcentaje' \| 'fijo', commVal: number }[]` | Catálogo editable desde `Ajustes`. |
| `washers[]` | Negocio (persistido) | `{ id: string, name: string, phone: string, pin: string, active: boolean }[]` | `pin` de 4 dígitos numéricos (`'1111'` por defecto). |
| `paymentMethods[]` | Negocio (persistido) | `{ id: string, name: string, icon: string }[]` | IDs por defecto: `pm_efectivo`, `pm_nequi`, `pm_daviplata`, `pm_transf`. |
| `expenseCategories[]` | Negocio (persistido) | `string[]` | 8 categorías por defecto en `js/config.js:L103-L112`. |
| `roles[]` | Negocio (persistido) | `{ id: 'admin' \| 'cajero' \| 'operario', name: string, icon: string, pin: string }[]` | PINs base (`1234`, `0000`, `''`); desincronizados de `activeTenant` al cambiar rol. |
| `orders[]` | Negocio (persistido) | `{ id: string, ticketNumber: number, plate: string, vehicleType: string, serviceId: string, serviceName: string, price: number, washerId: string \| null, washerName: string \| null, commission: number, createdAt: number, completedAt?: number, estimatedDuration: number, estimatedDelivery: number, status: 'espera' \| 'lavando' \| 'listo' \| 'entregado', phone: string, notes: string, paymentMethod: string \| null }[]` | `paymentMethod` presenta formato dual: semillas guardan nombre (`'Efectivo'`), checkout guarda ID (`'pm_efectivo'`). |
| `expenses[]` | Negocio (persistido) | `{ id: string, desc: string, category: string, amount: number, date: number }[]` | `date` se guarda como timestamp ms (`Date.now()`), sin `createdAt`. |
| `tenantId` | Sesión (persistido) | `string \| null` | Identificador de sede activa; sobreescribible al importar backup (`R-11`). |
| `currentRole` | Sesión / UI (efímero) | `'admin' \| 'cajero' \| 'operario'` | Rol activo en memoria. |
| `pendingRoleSwitch` | UI (efímero) | `string \| null` | Rol seleccionado temporalmente en `modalRolePin`. |
| `currentWasherId` / `currentWasherName` | Sesión / UI (efímero) | `string \| null` | Operario autenticado en modo `operario`. |
| `selectedVehicleType` / `selectedServiceId` | UI (efímero) | `string \| null` | Selección temporal dentro de `modalNewOrder`. |
| `patioFilter` | UI (efímero) | `'mine' \| 'all' \| undefined` | Modo de filtro en `patio.js` (sin botones en `index.html`). |

### 4.3 Almacenamiento en Servidor de Licencias (`api/licenses.js`)
- Lee y escribe en `data/licenses.json` con caché en memoria (`memoryStore`).
- Cada registro en `tenants[code]` guarda: `code`, `name`, `city`, `ownerPhone`, `plan` (`express` | `pro` | `elite`), `status` (`active` | `inactive`), `createdAt`, `history[]`.
- En Vercel Serverless (sistema de archivos *read-only*), `fs.writeFileSync` falla silenciosamente y solo actualiza `memoryStore` efímero. En modo local Node.js, `loadStore()` nunca recarga `data/licenses.json` tras la primera lectura y `saveStore()` escribe de forma no atómica.

---

## 5. Flujos Operativos Principales

### 5.1 Acceso, Multi-Sede y Control de Roles (RBAC)
1. **Ingreso por Sede (`authStepTenant`):** El usuario digita el código de sede (ej. `CALI-01`) o accede vía `?codigo=CALI-01` / `?code=CALI-01` (`js/state.js:L129`). `initTenantsRegistry()` (`js/state.js:L108-L112`) purga automáticamente sedes demo heredadas (`MED-02`, `BOG-03`). La búsqueda se realiza **únicamente** contra `tenantsRegistry` local.
2. **Selección de Perfil y PIN (`authStepProfile`):** Valida PIN contra `activeTenant.adminPin`, `activeTenant.cajeroPin` o `washer.pin`.
3. **Bloqueo por Inactividad (implementado pero desconectado):** `startInactivityWatchdog()` (`js/state.js:L474`) implementa un `setInterval` cada 15s contra `config.lockTimeoutMinutes` para abrir `lockScreenOverlay`, **pero actualmente nunca se invoca** en el ciclo de arranque (`R-06`).

#### Matriz de Permisos por Rol (RBAC Diseñado vs. Real)

| Vista / Acción | Administrador | Cajero | Operario | Brecha Detectada en Código |
| :--- | :---: | :---: | :---: | :--- |
| `overview` (Resumen) | Sí | Sí | Oculta | — |
| `patio` (Zona de Lavado) | Sí | Sí | Sí | Filtro `Mis Asignados`/`Toda la Zona` sin botones en `index.html` (`R-08`). |
| `caja` (Ingresos y Gastos) | Sí | Sí | Oculta | — |
| `comisiones` (Operarios) | Global + CRUD | Global + Pago | Solo propias entregadas | `cajero` no está bloqueado en funciones CRUD de `comisiones.js` (`R-08`). |
| `historial` (Auditoría) | Sí + Editar/Borrar | Sí + Editar/Borrar | Visible | Botones editar/eliminar orden quedan visibles para `operario` (`R-08`). |
| `config` (Ajustes / Sedes) | Sí | Oculta | Oculta | — |
| Nuevo Ingreso (`F2` / Botón) | Sí | Sí | Diseñado: No | `F2` activo y botón sin `id="btnHeaderQuickNew"` visible para `operario` (`R-08`). |

### 5.2 Ciclo de Vida de una Orden de Lavado
1. **Ingreso (`F2` / `openNewOrderModal`):**
   - Formatea la placa a `XXX-XXX`. Si la sede es `mixto`, detecta automáticamente moto (`/[0-9]+[A-Z]$/` con longitud ≥ 5) o carro (`/^[A-Z]{3}[0-9]{3}$/`). Si es `solo_motos`, bloquea el selector a `moto`.
   - Permite registrar cobro anticipado mediante `orderPaymentMethodInput` (`index.html:L868-L875`), aunque sus `<option>` están hardcodeados en HTML (ignoran métodos personalizados de Ajustes) y la orden igual ingresa en estado `espera` (pudiendo sobrescribirse el método al hacer checkout).
   - Calcula comisión (`porcentaje` o `fijo`), crea la orden en `espera`, guarda en `localStorage` y abre `viewOrderTicket()`.
2. **Patio Kanban (`js/views/patio.js`):**
   - Estados: `espera` → `lavando` → `listo` → `entregado`.
   - Cada 15 segundos se actualizan los cronómetros; si `elapsedMin > estimatedDuration`, marca la tarjeta como `(Demorado)`.
   - En estado `listo`, cajero/admin pueden notificar al cliente por WhatsApp (`wa.me`) o cobrar (`openCheckoutModal`).
3. **Cobro y Entrega (`confirmCheckout`):**
   - Selecciona método de pago (por ID `pm_*`), cambia estado a `entregado`, fija `completedAt = Date.now()` y persiste.

### 5.3 Caja, Comisiones y Reportes
- **Resumen (`js/views/overview.js`):** Calcula ingresos, comisiones, gastos y neto para `hoy`, `semana` (7 días móviles) o `mes` (30 días móviles) con variación porcentual vs. período anterior, más matriz semanal Domingo–Sábado *(suma también órdenes no cobradas/en proceso, ver `R-09`)*.
- **Caja (`js/views/caja.js`):** Filtra ingresos y gastos de hoy mediante `isOrderToday()` e `isExpenseToday()` *(gastos rotos por `R-05`; ingresos incluyen órdenes no cobradas por `R-09`)*, desglosa canales de recaudo, gestiona gastos/categorías, exporta Excel (3 hojas vía `assets/xlsx.full.min.js` cargado síncronamente) y genera el reporte diario por WhatsApp (`sendCajaReportWhatsApp()`).
- **Comisiones (`js/views/comisiones.js`):** En modo `admin`/`cajero` lista todos los operarios y acumula comisiones de todas las órdenes sin filtrar estado ni fecha; en modo `operario` muestra solo la tarjeta privada con órdenes `entregado` del operario autenticado.

### 5.4 Licenciamiento y Consola Master
- Al iniciar `initTenantsRegistry()`, la app consulta `GET /api/licenses?tenant=<code>` y cachea el plan en `washq_license_info`. Si la sede no existe en el servidor o no hay red, el sistema **cae en modo *fail-open* a `elite`** y **nunca valida `data.status === 'inactive'`** (`R-03`).
- `master.html` autentica con `masterKey` contra `/api/licenses` para listar estadísticas y ejecutar `createTenant`, `updatePlan`, `editTenant` y `deleteTenant`.

#### Matriz de Planes (`PLAN_TIERS` en `js/config.js:L33-L64`)

| Plan | `allowMultiSede` | `maxTenants` | `maxWashers` | `allowThermalPrinter` | Cumplimiento Actual en Código |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `express` | `false` | `1` | `5` | `false` | Solo `allowMultiSede` se evalúa en UI; `maxWashers` y `allowThermalPrinter` no se aplican (`R-08`). |
| `pro` | `false` | `1` | `999` | `false` | Solo `allowMultiSede` se evalúa; `allowThermalPrinter` no se aplica (`R-08`). |
| `elite` | `true` | `999` *(cliente)* / `99` *(API)* | `999` | `true` | Plan por defecto en *fail-open* (`R-03`); divergencia `999` (`js/config.js:L59`) vs. `99` (`api/licenses.js:L89,L95`). |

---

## 6. Alternativas Consideradas (Alternatives Considered)

| Decisión de Diseño | Alternativa Evaluada | Razón Técnica / de Alcance del Rechazo |
| :--- | :--- | :--- |
| **Persistencia en `localStorage` por navegador** | Base de datos en la nube (Firebase / Supabase / PostgreSQL) con sincronización en tiempo real. | **Costo y conectividad:** Requiere hosting continuo, gestión de credenciales, esquema multi-tenant en servidor y conectividad estable. Contradice el modelo comercial de "pago único sin mensualidades" y operación offline inmediata. |
| **Persistencia en `localStorage` por navegador** | **Servidor LAN local compartido (`servidor_local.js` + SQLite/JSON)** como fuente única de verdad para el PC de caja y los celulares del patio. | **Complejidad de red y despliegue:** Exige mantener el PC encendido como servidor estable, resolver concurrencia de escritura, *polling*/WebSockets y soporte de firewall Windows en cada autolavado. Se rechazó en la v5 para priorizar instalación instantánea en Vercel/navegador, aunque deja una brecha funcional para operación multi-dispositivo en patio (`R-12`). |
| **Persistencia en `localStorage` (JSON plano)** | `IndexedDB` (vía Dexie.js o API nativa). | **Complejidad de desarrollo:** `localStorage` ofrece lectura/escritura síncrona trivial y respaldo en 1 JSON, sacrificando cuota (>5 MB) y consultas indexadas. *(El `README.md` menciona `IndexedDB`, pero la implementación actual solo usa `localStorage`).* |
| **JavaScript Vanilla con scripts globales** | Framework SPA con *bundler* (React/Vue + Vite + TypeScript). | **Cero paso de compilación:** Permite servir la carpeta directamente con `node servidor_local.js` o subirla estática a Vercel sin pipeline CI/CD ni `node_modules`. A cambio, se pierde tipado estático, encapsulación y escape automático contra XSS. |
| **Licencias en `data/licenses.json` + caché en memoria** | Base de datos KV/SQL administrada (Upstash Redis / Vercel KV / Turso). | **Simplicidad inicial:** Evita aprovisionar infraestructura externa en la fase piloto. Sin embargo, en Vercel (sistema de archivos *read-only* y funciones efímeras) las mutaciones hechas desde `master.html` se pierden en cada *cold start* (`R-04`). |
| **PIN en cliente y `masterKey` compartida** | Autenticación basada en sesiones/JWT emitidas por servidor con *hashing* (bcrypt/Argon2). | **Restricción offline:** Un terminal sin internet no puede validar credenciales contra un servidor remoto. El enfoque actual prioriza UX táctil rápida en mostrador sobre seguridad criptográfica. |

---

## 7. Riesgos, Limitaciones y Mitigaciones (Risks & Mitigations)

### 7.1 Matriz Resumen de Riesgos

| ID | Categoría | Severidad | Resumen del Riesgo / Defecto |
| :--- | :--- | :--- | :--- |
| **`R-01`** | Seguridad / Red | **Crítico** | Path Traversal, DoS por cuerpo POST sin límite y exposición de Master API en `servidor_local.js`. |
| **`R-02`** | Seguridad / API | **Crítico** | Secreto `masterKey` débil por defecto (`kodi2026`), envío por query string y CORS abierto (`*`). |
| **`R-03`** | Licenciamiento | **Crítico** | Ciclo de vida roto: *fail-open* a `elite`, `status: 'inactive'` ignorado y desconexión Master → Cliente. |
| **`R-04`** | Licenciamiento / Ops | **Crítico** | Pérdida de licencias en Vercel, escritura no atómica en local y colapso `TypeError` en `master.html` tras `editTenant`. |
| **`R-05`** | Integridad Contable | **Crítico** | `isExpenseToday()` siempre retorna `false` para gastos guardados con timestamp numérico (`Caja` siempre en `$ 0`). |
| **`R-06`** | Seguridad / UI | **Crítico** | Watchdog de inactividad desconectado (código muerto), fuga de PIN de operarios en texto plano y escalada en cambio de sede. |
| **`R-07`** | Seguridad / XSS | **Alto** | XSS almacenado vía `innerHTML` sin sanitización en vistas, modales y `showToast()`. |
| **`R-08`** | Seguridad / RBAC | **Alto** | IDs huérfanos en `index.html`, `setRole()` sin persistir sesión, `cajero` con CRUD operarios y límites de plan inactivos. |
| **`R-09`** | Integridad Contable | **Alto** | Órdenes no cobradas sumadas en `Resumen`/`Caja`, reportes históricos, formato dual `paymentMethod`, liquidación sin persistencia y negativos sin validar. |
| **`R-10`** | PWA / Despliegue | **Alto** | Recarga forzada en SW, `cache.addAll` frágil, bug de Promise en `sw.js`, falta de HTTPS (*Secure Context*) en LAN, `Cache-Control: no-store` y SheetJS síncrono. |
| **`R-11`** | Persistencia / Escala | **Alto** | Contaminación *cross-tenant* en `loadFromStorage()` e `importBackupJSON()`, cuota `localStorage` (~4k–5k órdenes en `cali-express`) y cuello `O(N)` en `renderAllViews()`. |
| **`R-12`** | Consistencia / Docs | **Medio** | Colisión de `ticketNumber`, desincronización de `README.md` (puerto `3000` vs `3050`, `IndexedDB`, Wi-Fi aislado) y `/api/activate` inactivo. |

### 7.2 Detalle Técnico y Mitigaciones

- **`R-01` [Crítico] — Exposición de archivos, DoS y Master API en `servidor_local.js`:**
  - *Evidencia:* `servidor_local.js:L103` usa `path.join(BASE_DIR, reqPath)` sin validar salida de directorio (Path Traversal); `servidor_local.js:L66-L67,L86-L87` acumula `bodyData += chunk` sin límite de tamaño ni *timeout* (DoS); `servidor_local.js:L59-L77,L127` escucha en `0.0.0.0:3050` con CORS `*` exponiendo `/api/licenses` con escritura a disco en Wi-Fi y vía túnel Pinggy (`conectar_celular.bat`).
  - *Mitigación:* Resolver rutas con `path.resolve(BASE_DIR, '.' + reqPath)` y rechazar con `403` todo acceso fuera de `BASE_DIR`, archivos ocultos (`.git`) y `data/licenses.json`; imponer límite de cuerpo (`<= 1 MB`) y *timeout*; deshabilitar mutaciones de Master cuando corre en modo cliente local.

- **`R-02` [Crítico] — Credencial `masterKey` débil y expuesta en URL:**
  - *Evidencia:* `api/licenses.js:L12` fija `MASTER_KEY_DEFAULT = 'kodi2026'`; `master.html:L562,L586` envía `masterKey` en la query string `GET /api/licenses?masterKey=...` (expuesto en logs/historial) y la guarda en `sessionStorage`; `api/licenses.js:L66` usa `Access-Control-Allow-Origin: *`.
  - *Mitigación:* Exigir `MASTER_ADMIN_KEY` obligatoria por entorno (fallar cerrado si falta), autenticar vía cabecera `Authorization: Bearer` en `POST`, añadir *rate limiting* y restringir CORS al dominio oficial.

- **`R-03` [Crítico] — Ciclo de vida de licencias roto (*fail-open*, sin revocación ni *onboarding*):**
  - *Evidencia:* `api/licenses.js:L82-L93` devuelve `plan: 'elite'` para códigos inexistentes y `js/state.js:L17` cae por defecto a `PLAN_TIERS['elite']`; `js/state.js:L35-L44` ignora `data.status === 'inactive'`; `js/state.js:L214` (`submitTenantCode()`) solo busca en `tenantsRegistry` local, impidiendo que sedes creadas en `master.html` puedan iniciar sesión en `index.html`.
  - *Mitigación:* Implementar política *fail-closed* (o período de gracia con token firmado HMAC/Ed25519 para operación offline), bloquear o pasar a solo lectura si `data.status === 'inactive'` y hacer que `submitTenantCode()` consulte `/api/licenses?tenant=<code>` para aprovisionar nuevas sedes automáticamente.

- **`R-04` [Crítico] — Pérdida de licencias y colapso `TypeError` en Consola Master:**
  - *Evidencia:* En Vercel, `api/licenses.js:L59` falla al escribir en `data/licenses.json` (*read-only*) perdiendo cambios en cada *cold start*. En modo local Node.js, `api/licenses.js:L18` (`loadStore()`) no recarga cambios externos y `api/licenses.js:L59` (`saveStore()`) no es atómico (riesgo de truncar JSON). Además, `api/licenses.js:L241-L245` (`editTenant`) guarda historial sin campo `to`, lo que provoca `TypeError` en `master.html:L619` (`h.to.toUpperCase()`) rompiendo toda la tabla tras editar cualquier cliente.
  - *Mitigación:* Migrar `api/licenses.js` a almacenamiento persistente (Upstash Redis / Vercel KV / Supabase / Turso) con escritura atómica (archivo temporal + `rename`) en modo local, y corregir `master.html:L619` para manejar `h.action === 'edited'` y validar `h.to`.

- **`R-05` [Crítico] — `isExpenseToday()` siempre retorna `false` para gastos de la app:**
  - *Evidencia:* `js/utils.js:L165-L179` (`isExpenseToday()`) solo reconoce `e.date` si es `string` con guiones (`YYYY-MM-DD`) o `e.createdAt`. Sin embargo, `js/views/caja.js:L131-L137` (`saveExpense()`) y `js/state.js:L970-L974` (`seedInitialOrders()`) guardan `date: Date.now()` (timestamp numérico) sin `createdAt`. Resultado: `renderCaja()` siempre muestra `$ 0` en gastos del día y tabla vacía.
  - *Mitigación:* Aceptar `typeof e.date === 'number'` en `isExpenseToday()` convirtiendo con `new Date(e.date)` y unificar el formato de fecha de egresos con `js/views/overview.js:L48`.

- **`R-06` [Crítico] — Watchdog desconectado, fuga de PIN en UI y escalada en cambio de sede:**
  - *Evidencia:* `js/state.js:L474` (`startInactivityWatchdog()`) nunca se invoca en `js/app.js` ni en `executeLoginSuccess()` (bloqueo automático inoperante). `js/components/modals.js:L61` escribe el PIN real del operario en texto plano en `#roleOperarioHintText` (`index.html:L1179`, visible en producción). `js/state.js:L673` (`switchTenantDirect()`) cambia de sede forzando rol `'admin'` sin pedir PIN.
  - *Mitigación:* Invocar `startInactivityWatchdog()` al iniciar sesión, eliminar la exposición de PINs en `#roleOperarioHintText` (y el código residual `#pinHintText`) y exigir validación de PIN al cambiar de sede.

- **`R-07` [Alto] — XSS almacenado vía `innerHTML` sin sanitización:**
  - *Evidencia:* `patio.js`, `caja.js`, `historial.js`, `comisiones.js`, `settings.js`, `pos-ticket.js`, `state.js`, `master.html` y `js/utils.js:L122` (`showToast()`, al que redirige `window.alert`) interpolan datos de usuario (`plate`, `serviceName`, `desc`, `cat`, `name`, `businessName`, `message`) en `innerHTML` y en `onclick="...('${cat}')"`.
  - *Mitigación:* Implementar `escapeHtml()` obligatorio o migrar a `textContent` + delegación de eventos (`data-id`).

- **`R-08` [Alto] — Brechas de RBAC, IDs huérfanos en DOM y límites de plan no aplicados:**
  - *Evidencia:*
    - `js/components/modals.js:L93-L99` (`verifyRolePin()`) valida contra `appState.roles` (`1234`/`0000`) en vez de `activeTenant.adminPin`/`cajeroPin`.
    - `js/components/modals.js:L109-L140` (`setRole()`) no actualiza `localStorage.washq_active_session` (recargar restaura el rol `admin` previo sin PIN).
    - `index.html` omite los IDs `btnFilterMyCars`, `btnFilterAllCars`, `patioRestrictedBanner`, `patioWasherWelcomeText`, `btnHeaderQuickNew` (`index.html:L268`), `sidebarRunwayWidget` (`index.html:L232`) y `navLabelComisiones` (`index.html:L199`).
    - `operario` conserva atajo `F2` (`js/app.js:L8`) y botones editar/eliminar en `js/views/historial.js:L27-L28`; `cajero` no está bloqueado en CRUD de operarios (`js/views/comisiones.js:L165-L281`); `js/state.js:L756` (`saveNewTenant()`) llama `chooseTenantForLogin()` sin mostrar `authScreen`; `maxWashers` y `allowThermalPrinter` de `PLAN_TIERS` nunca se verifican.
  - *Mitigación:* Unificar fuente de verdad de PINs en `activeTenant`, actualizar `washq_active_session` en `setRole()`, agregar los IDs faltantes en `index.html`, validar rol en cada acción mutadora y hacer cumplir `PLAN_TIERS` en `saveWasher()` y `viewOrderTicket()`.

- **`R-09` [Alto] — Desfases contables, órdenes no cobradas, formato dual de pago y liquidación sin persistencia:**
  - *Evidencia:*
    - `js/views/overview.js:L33-L45` (`calculateTrendMetrics()`, invocada por `renderOverview()`) y `js/views/caja.js:L8-L14` (`renderCaja()`) suman `price` y `commission` de todas las órdenes del período sin filtrar `status === 'entregado'` ni `paymentMethod != null`, inflando ingresos y neto con autos en `espera`/`lavando`; además, `js/views/caja.js:L24` usa ese total general como denominador mientras `js/views/caja.js:L28-L35` excluye órdenes sin `paymentMethod`, haciendo que los porcentajes de canales de recaudo no sumen 100%.
    - `js/views/caja.js:L376-L432` (`sendCajaReportWhatsApp()`) y `js/views/caja.js:L275-L357` (`exportCajaReportExcel()`) suman todo el historial de `appState.orders`/`expenses` en vez del día actual.
    - `paymentMethod` mezcla nombres (`'Efectivo'` en `js/state.js:L817`) e IDs (`'pm_efectivo'` en `js/components/orders.js:L277`), rompiendo el filtro estricto `o.paymentMethod === pm.id` en `js/views/caja.js:L392` y mostrando IDs crudos en `js/views/historial.js:L24`.
    - `js/views/comisiones.js:L283-L302` (`settleWasherCommission()`) solo muestra un toast sin marcar órdenes como pagadas ni registrar egreso; además, modo `admin`/`cajero` (`js/views/comisiones.js:L118`) suma órdenes en cualquier estado (a diferencia de modo `operario` `js/views/comisiones.js:L33` que filtra `entregado`).
    - `js/components/orders.js:L87` (`saveOrderEdits()`) no asigna `completedAt` al cambiar estado a `'entregado'`, y `js/views/settings.js:L52` (`saveServiceConfig()`) / `js/views/caja.js:L112` (`saveExpense()`) aceptan montos negativos o comisiones `> 100%`.
  - *Mitigación:* Separar explícitamente **facturación proyectada en patio** vs. **recaudo efectivo cobrado/entregado** en `renderOverview()` y `renderCaja()`; normalizar `paymentMethod` a IDs (`pm_*`) usando `resolvePaymentMethodName()` en UI; definir contrato único de jornada/turno (`status === 'entregado'` + fecha); persistir `commissionSettledAt` al liquidar; fijar `completedAt` en edición y validar rangos numéricos `>= 0` (`<= 100` en porcentajes).

- **`R-10` [Alto] — Modos de fallo en PWA, Service Worker, *Secure Context* y caché HTTP:**
  - *Evidencia:* `js/app.js:L191-L194,L205-L209` ejecuta `window.location.reload()` automático al actualizar el SW (perdiendo formularios en curso); `sw.js:L63` usa `cache.addAll(CORE_ASSETS)` atómico que aborta toda la precarga si falla un archivo; `sw.js:L124` hace `caches.match('/') || caches.match('/index.html')` (la `Promise` siempre es *truthy*); `sw.js:L97` redirige `/master.html` a `/index.html` en modo offline; acceder por IP LAN en HTTP plano (`http://<IP>:3050`, promovido en `servidor_local.js:L135-L139`) **no es un *Secure Context***, bloqueando el registro de `sw.js` y la instalación PWA offline en celulares del patio (mientras `conectar_celular.bat` vía Pinggy provee HTTPS pero requiere internet); `vercel.json:L8-L11` aplica `Cache-Control: no-cache, no-store, must-revalidate` globalmente; `assets/xlsx.full.min.js` se carga síncronamente bloqueando el arranque (`index.html:L1282`).
  - *Mitigación:* Mostrar banner de actualización controlada en lugar de `reload()` forzado, precargar activos de forma resiliente, corregir `caches.match('/').then(r => r || caches.match('/index.html'))`, documentar que la instalación PWA offline en móviles requiere origen HTTPS (Vercel o certificado local confiable), ajustar `Cache-Control` para activos versionados y cargar `xlsx.full.min.js` con `defer` o bajo demanda.

- **`R-11` [Alto] — Contaminación *cross-tenant*, cuota de `localStorage` y rendimiento `O(N)`:**
  - *Evidencia:*
    - `js/state.js:L759-L779` (`loadFromStorage()`) contamina sedes durante la creación o cambio normal de sucursal: si `!saved`, llama a `seedInitialOrders()` y `saveToStorage()` sin reiniciar `config`, `services`, `washers`, `paymentMethods`, `expenseCategories` ni `roles`, heredando la configuración de la sede previa e inyectando órdenes demo; e incluso cuando `saved` existe, `appState = { ...appState, ...JSON.parse(saved), tenantId: tId }` fusiona sobre el estado en memoria de la sede anterior.
    - `js/views/settings.js:L250-L260` (`importBackupJSON()`) hace `appState = { ...appState, ...parsed }` sin validar esquema ni preservar `activeTenant.id` (riesgo de sobrescribir otra sede).
    - A ~500 B por orden, el límite de ~5 MB de `localStorage` soporta ~8,000–10,000 órdenes, pero la escritura duplicada de `cali-express` (`washq_tenant_cali-express_db` + `washq_cali_db`, `js/state.js:L785-L788`) lo reduce a ~4,000–5,000 órdenes (~3–6 meses a 30–50 autos/día) sin alerta visible ante `QuotaExceededError`.
    - `js/app.js:L112-L122` (`renderAllViews()`) reconstruye las 9 secciones (incluyendo toda la tabla `historial` sin paginación) en cada mutación.
  - *Mitigación:* Construir `appState` desde una fábrica limpia `createDefaultAppState(tenant)` al cargar/inicializar cada sede (sin sembrado demo automático en sedes nuevas), validar esquema y forzar `tenantId = activeTenant.id` en `importBackupJSON()`, separar estado transitorio del backup, alertar ante `QuotaExceededError`, eliminar el espejo `washq_cali_db` tras migrar, paginar `historial.js` y renderizar perezosamente solo la vista activa.

- **`R-12` [Medio] — Colisión de `ticketNumber`, desincronización documental y endpoint heredado:**
  - *Evidencia:* `js/components/orders.js:L220` asigna `ticketNumber: appState.orders.length + 1` (colisiona tras eliminar órdenes). `README.md` documenta puerto `3000` y `IndexedDB`, mientras `servidor_local.js:L13` usa `3050` y la app solo usa `localStorage`; además presenta el modo Wi-Fi como compartido para celulares en patio cuando cada dispositivo tiene `localStorage` aislado. `api/activate.js` usa códigos estáticos y firma base64 sin clave secreta pero no se consume.
  - *Mitigación:* Mantener un contador monotónico `appState.nextTicketNumber`, actualizar `README.md` con la arquitectura real (puerto `3050`, almacenamiento por dispositivo) y eliminar o integrar formalmente `api/activate.js`.
