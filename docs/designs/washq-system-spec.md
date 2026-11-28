# Especificación Técnica del Sistema — WashQ (v5.3.6)

| Campo | Valor |
| :--- | :--- |
| **Estado** | Arquitectura vigente (*Post-Remediación EGM `R-01`–`R-12` + Integración Supabase*) |
| **Versión / Build** | `v5.3.6` (`washq-v5.3.6-kodiquett`) · Actualizado `27-Nov-2026` |
| **Propietario / Ecosistema** | Kodiquett |
| **Alcance** | Aplicación operativa PWA (`index.html`, `js/`, `css/`, `sw.js`), Consola Master (`master.html`), API de licencias con Supabase (`api/licenses.js`, `docs/supabase_licenses_schema.sql`), servidor local (`servidor_local.js`) y despliegue (`vercel.json`, `manifest.json`, scripts `.bat`). *(El subdirectorio `v2/` es el sitio comercial estático y queda fuera del núcleo operativo).* |

---

## 1. Planteamiento del Problema (Problem Statement)

Los autolavados, servitecas y centros de *detailing* pequeños y medianos en Colombia suelen operar con cuadernos físicos o hojas de cálculo manuales. Esto genera cuatro problemas críticos:

1. **Descuadre de caja y fuga de efectivo:** Dificultad para cruzar ingresos por canal (Efectivo, Nequi, Daviplata, Bancolombia), egresos del turno y comisiones devengadas por los lavadores.
2. **Conflictos en liquidación de operarios:** Falta de trazabilidad transparente sobre qué vehículos lavó cada operario, cuánto se ha liquidado y cuánto sigue pendiente.
3. **Baja conectividad y aversión a suscripciones SaaS:** Muchos patios tienen Wi-Fi inestable y los dueños rechazan pagar mensualidades recurrentes por software operativo en la nube.
4. **Necesidad de operación ágil en mostrador:** El ingreso de vehículos (placa, tipo, servicio, operario, ticket térmico POS de 58mm/80mm) debe ejecutarse en segundos sin fricción.

**WashQ** resuelve esto mediante una **PWA (Progressive Web App) Local-First** en JavaScript Vanilla sin dependencias de *build*, desplegable en **Vercel** o en un servidor Node.js local de cero dependencias, complementada con un plano de control de licencias persistido en **Supabase** y administrado desde `master.html`.

---

## 2. Objetivos y No-Objetivos (Goals & Non-Goals)

### 2.1 Objetivos (Goals)
- **Operación offline-first por terminal:** Permitir registrar vehículos, gestionar el patio Kanban, cobrar, imprimir tickets térmicos y cuadrar caja sin conexión a internet mediante `localStorage` y Service Worker (`sw.js`).
- **Control operativo completo en una sola interfaz:** Cubrir 6 vistas integradas (`overview`, `patio`, `caja`, `comisiones`, `historial`, `config`) con atajo rápido `F2`, auto-detección de placas colombianas (moto vs. carro), renderizado perezoso por vista activa y paginación en historial.
- **Control de acceso por perfiles en terminal compartido:** Separar vistas y acciones entre `Administrador`, `Cajero` y `Operario` mediante PIN de 4 dígitos por negocio/operario y bloqueo automático por inactividad (`startInactivityWatchdog()`).
- **Aislamiento estricto multi-negocio y soporte Multi-Sede:** Cada autolavado independiente opera aislado bajo su propio `orgId`, mientras que las sucursales de un mismo cliente en Plan Élite comparten `orgId` para administrarse desde **Gestión de Sedes**.
- **Portabilidad y soberanía de datos:** Exportación/importación limpia de estado de negocio en `.json`, reportes gerenciales y cuadre diario en Excel (`.xlsx` vía SheetJS local `assets/xlsx.full.min.js` con *fallback* `.csv`) y arqueo diario por enlace `wa.me` (WhatsApp).
- **Licenciamiento centralizado por niveles (`express`, `pro`, `elite`):** Controlar planes, estado (`active` | `inactive`), PINs y agrupación `orgId` desde `/api/licenses` (persistido en **Supabase** en producción, con *fallback* a `data/licenses.json` en modo local) y la Consola Master (`master.html`).

### 2.2 No-Objetivos (Non-Goals)
- **Sincronización operativa multi-dispositivo en tiempo real:** Las órdenes, caja y gastos viven en el `localStorage` de cada navegador; WashQ no sincroniza operación diaria entre PC y celulares en tiempo real.
- **Facturación electrónica DIAN:** Los tickets POS son comprobantes internos de turno/entrega, no facturas electrónicas fiscales.
- **Integración nativa con pasarelas de pago o bancos:** Los métodos de pago (Nequi, Daviplata, Bancolombia, Efectivo) se registran manualmente como etiqueta contable al momento del cobro.
- **Autenticación criptográfica empresarial en cliente:** El acceso por PIN está diseñado para segregación operativa en un mostrador compartido, no como frontera criptográfica contra un atacante con acceso físico a DevTools.

---

## 3. Arquitectura del Sistema y Mapa de Componentes (Proposed Architecture)

### 3.1 Topología General

```text
washq/
├── index.html                           # SPA principal (Auth + Shell + 6 vistas + modales + ticket POS)
├── master.html                          # Consola Master Kodiquett (toasts estilo WashQ, Auth Bearer, CRUD clientes)
├── manifest.json                        # Manifiesto PWA (standalone, iconos 192/512 y maskable)
├── sw.js                                # Service Worker (bypass localhost; Network-First HTML, Cache-First + SWR estáticos; excluye /api y /master.html)
├── vercel.json                          # Rewrites SPA + caché inmutable en /assets/* + no-cache en HTML/JS/SW
├── servidor_local.js                    # Servidor HTTP Node.js sin dependencias (puerto 3050, anti-Path Traversal, límite 1 MB, Master solo localhost)
├── iniciar_pc.bat                       # Arranque local en Windows (Node.js o fallback file://)
├── conectar_celular.bat                 # Túnel SSH HTTPS vía a.pinggy.io -> localhost:3050
├── api/
│   └── licenses.js                      # API GET/POST de licencias (Supabase PostgREST sin dependencias + fallback atómico local)
├── data/
│   └── licenses.json                    # Almacén JSON local (fallback offline cuando SUPABASE_URL no está definida)
├── docs/
│   ├── designs/washq-system-spec.md     # Esta especificación técnica
│   └── supabase_licenses_schema.sql     # DDL + RLS + semilla CALI-01 para tabla public.washq_licenses
├── css/
│   └── main.css                         # Hoja de estilos unificada (dashboard, Kanban, modales, print POS)
├── js/
│   ├── config.js                        # Constantes de versión, PLAN_TIERS, catálogo y plantillas por defecto
│   ├── utils.js                         # Formato COP, escapeHtml, toasts seguros, fechas, pagos canónicos, WhatsApp, CSV
│   ├── state.js                         # Licencias, aislamiento orgId, auth PIN, watchdog activo, fábrica limpia de estado y storage
│   ├── app.js                           # Event listeners (F2 con RBAC, Escape, placa), switchView, render perezoso, PWA/SW, timers
│   ├── views/
│   │   ├── overview.js                  # KPIs sobre órdenes cobradas (hoy/semana/mes), pagos, matriz semanal, treemap
│   │   ├── patio.js                     # Tablero Kanban 4 columnas, filtro operario (Toda la Zona / Mis Asignados), cronómetros
│   │   ├── caja.js                      # Cuadre diario real, CRUD gastos/categorías validado, Excel y WhatsApp diarios
│   │   ├── comisiones.js                # Modo privado operario vs. liquidación global con persistencia commissionSettledAt
│   │   ├── historial.js                 # Buscador, paginación (50/pág), RBAC en acciones y exportación Excel (2 hojas) / CSV
│   │   └── settings.js                  # CRUD tarifas validado, métodos de pago, config negocio, backup JSON limpio y seguro
│   └── components/
│       ├── orders.js                    # Alta rápida (F2, ticket monotónico, pagos dinámicos), edición validada y checkout
│       ├── pos-ticket.js                # Ticket térmico 58mm/80mm con escapeHtml y control allowThermalPrinter
│       └── modals.js                    # Cambio de rol contra PIN real de sede, sync de washq_active_session, restricciones UI
├── assets/
│   └── xlsx.full.min.js                 # SheetJS empaquetado localmente (cargado con defer) para exportación .xlsx offline
└── v2/                                  # Sitio web comercial estático (landing, legal, nosotros)
```

### 3.2 Carga de Módulos y Estrategia de Renderizado
- La aplicación opera sin *bundler* ni `node_modules`. Los scripts en `js/` se cargan secuencialmente mediante etiquetas `<script>` en `index.html` y `assets/xlsx.full.min.js` se carga con `defer` (`index.html:L1293`) para no bloquear el arranque inicial.
- Tras cada mutación de estado se invoca `saveToStorage()` y `renderAllViews()` (`js/app.js`), que actualiza los contadores ligeros del menú lateral y renderiza **únicamente la vista activa** en el DOM. Todas las interpolaciones de datos ingresados por usuario pasan por `escapeHtml()` o `textContent`.

### 3.3 Flujo de Datos, Integraciones y Contratos HTTP

```mermaid
flowchart LR
  subgraph Client["Navegador / PWA (index.html)"]
    UI["Vistas & Modales (render perezoso + escapeHtml)"]
    State["Estado & Storage (js/state.js)"]
    LS[("localStorage\n(por navegador y tenantId)")]
    SW["Service Worker (sw.js)"]
    UI --> State
    State <--> LS
    UI -.->|"Impresión POS / WhatsApp / Excel / Backup"| Out["POS 58/80mm · wa.me · .xlsx/.json"]
    UI <--> SW
  end

  subgraph Admin["Consola Propietaria (master.html)"]
    MasterUI["Master Console (Authorization: Bearer)"]
  end

  subgraph Server["Vercel Serverless o servidor_local.js (:3050)"]
    API["/api/licenses (api/licenses.js)"]
    SB[("Supabase Postgres\npublic.washq_licenses (RLS)")]
    File[("data/licenses.json\n(fallback local atómico)")]
    API <-->|"PostgREST + apikey sb_secret"| SB
    API -.->|"si no hay SUPABASE_URL"| File
  end

  State -->|"GET /api/licenses?tenant=CODE"| API
  MasterUI -->|"GET/POST Authorization: Bearer"| API
```

#### Contrato HTTP de `/api/licenses` (`api/licenses.js`)

| Método | Parámetros / Payload | Autenticación | Respuesta | Comportamiento |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `?tenant=<code>` | Pública | `200 { ok, found, code, name?, city?, plan, maxTenants, maxWashers, status, adminPin?, cajeroPin?, orgId?, verifiedAt?, note? }` | *Fail-closed*: si `!found`, devuelve `plan: 'express'`, `maxTenants: 1`, `maxWashers: 5`, `status: 'unregistered'`. |
| `GET` | *(sin `tenant`)* | `Authorization: Bearer <MASTER_ADMIN_KEY>` | `200 { ok, storageMode, tenants, stats, serverTime }`, `403`, `503` | Lista todas las sedes y métricas globales para `master.html`. |
| `POST` | `{ action: 'createTenant' \| 'updatePlan' \| 'editTenant' \| 'deleteTenant', code, ... }` | `Authorization: Bearer <MASTER_ADMIN_KEY>` | `200 { ok, tenant \| message }`, `400`, `403`, `404`, `503` *(y `405` otros métodos)* | CRUD de autolavados, planes, PINs (`adminPin`/`cajeroPin`) y agrupación (`orgId`). |

---

## 4. Modelo de Datos y Persistencia

### 4.1 Almacenamiento en Navegador (`localStorage`)

| Clave `localStorage` | Responsable | Contenido |
| :--- | :--- | :--- |
| `washq_tenants_registry` | `js/state.js` | Arreglo JSON de sedes conocidas en este equipo (`id`, `code`, `orgId`, `name`, `city`, `address`, `phone`, `ownerPhone`, `active`, `adminPin`, `cajeroPin`, `washType`). |
| `washq_tenant_<tenantId>_db` | `js/state.js` | Estado operativo completo (`appState`) aislado estrictamente por sede. *(La clave heredada `washq_cali_db` se lee solo en migración inicial y se elimina al guardar para no duplicar cuota).* |
| `washq_active_session` | `js/state.js` / `js/components/modals.js` | Sesión recordada (`tenantId`, `role`, `washerId`, `washerName`), sincronizada al cambiar de rol. |
| `washq_last_tenant_code` | `js/state.js` | Último código de sede usado para acceso rápido en pantalla de login. |
| `washq_license_info` | `js/state.js` | Caché local de la última respuesta de `/api/licenses?tenant=<code>` (`code`, `name`, `plan`, `status`, `verifiedAt`). |

### 4.2 Esquema de `appState` (Negocio Persistido vs. Estado Transitorio)

Cada sede se inicializa mediante la fábrica limpia `createDefaultAppState(tenant)` (`js/state.js`), garantizando aislamiento total entre negocios y evitando la mezcla de datos demo en sedes nuevas. `exportBackupJSON()` exporta exclusivamente las claves de negocio:

| Clave en `appState` | En Backup JSON | Tipo / Campos | Notas y Contratos |
| :--- | :---: | :--- | :--- |
| `config` | Sí | `{ businessName: string, address: string, phone: string, ownerPhone: string, footerText: string, lockTimeoutMinutes: number, washType: 'mixto' \| 'solo_motos' }` | Obligatorio. |
| `services[]` | Sí | `{ id: string, type: 'moto' \| 'carro' \| 'suv' \| 'taxi', name: string, price: number, duration: number, commType: 'porcentaje' \| 'fijo', commVal: number }[]` | Validado (`price > 0`, `duration > 0`, `commVal >= 0`, `<= 100` en `%`). |
| `washers[]` | Sí | `{ id: string, name: string, phone: string, pin: string, active: boolean }[]` | `pin` de 4 dígitos numéricos; limitado por `plan.maxWashers`. |
| `paymentMethods[]` | Sí | `{ id: string, name: string, icon: string }[]` | IDs canónicos: `pm_efectivo`, `pm_nequi`, `pm_daviplata`, `pm_transf` y personalizados `pm_<ts>`. |
| `expenseCategories[]` | Sí | `string[]` | 8 categorías por defecto en `js/config.js`. |
| `orders[]` | Sí | `{ id: string, ticketNumber: number, plate: string, vehicleType: string, serviceId: string, serviceName: string, price: number, washerId: string \| null, washerName: string \| null, commission: number, commissionSettledAt?: number, createdAt: number, completedAt?: number, estimatedDuration: number, estimatedDelivery: number, status: 'espera' \| 'lavando' \| 'listo' \| 'entregado', phone: string, notes: string, paymentMethod: string \| null }[]` | `ticketNumber` monotónico; `paymentMethod` normalizado a ID (`pm_*`). |
| `expenses[]` | Sí | `{ id: string, desc: string, category: string, amount: number, date: number }[]` | `amount > 0`; `date` timestamp ms (`Date.now()`). |
| `nextTicketNumber` | Sí | `number` | Contador monotónico de turnos (evita colisiones al borrar órdenes). |
| `tenantId`, `roles[]` | No | `string \| null`, `Role[]` | Metadatos de terminal; `importBackupJSON()` siempre preserva `activeTenant.id`. |
| `currentRole`, `pendingRoleSwitch`, `currentWasherId`, `currentWasherName`, `selectedVehicleType`, `selectedServiceId`, `patioFilter` | No | Efímeros de sesión/UI | Nunca se exportan ni sobreescriben al restaurar un respaldo. |

### 4.3 Tabla de Licencias en Supabase (`public.washq_licenses`)
Definida en [docs/supabase_licenses_schema.sql](file:///f:/CarWash/docs/supabase_licenses_schema.sql) con **Row Level Security (RLS)** activado (sin políticas públicas; acceso exclusivo desde `api/licenses.js` vía `SUPABASE_SECRET_KEY` / `service_role`):

| Columna | Tipo PostgreSQL | Restricción / Default |
| :--- | :--- | :--- |
| `code` | `text` | `primary key` (ej. `CALI-01`) |
| `name` | `text` | `not null` |
| `city` | `text` | `not null default 'Cali'` |
| `owner_phone` | `text` | `not null default ''` |
| `plan` | `text` | `check (plan in ('express', 'pro', 'elite'))` |
| `status` | `text` | `check (status in ('active', 'inactive'))` |
| `admin_pin` | `text` | `not null default '1234'` |
| `cajero_pin` | `text` | `not null default '0000'` |
| `org_id` | `text` | `not null default ''` *(igual a `code` si es negocio independiente, o código padre si es sucursal)* |
| `created_at` | `timestamptz` | `not null default now()` |
| `history` | `jsonb` | `not null default '[]'::jsonb` |

---

## 5. Flujos Operativos Principales

### 5.1 Acceso, Aislamiento Multi-Negocio y Control de Roles (RBAC)
1. **Ingreso por Sede (`submitTenantCode`):** El usuario ingresa el código de sede o accede vía `?codigo=` / `?code=`. La app consulta `/api/licenses?tenant=<code>` para aprovisionar automáticamente sedes nuevas creadas en `master.html`, sincronizar `adminPin`, `cajeroPin`, `orgId`, `plan` y rechazar sedes con `status === 'inactive'`. Si no hay red, permite ingresar si la sede ya existe localmente.
2. **Aislamiento de Sedes (`orgId`):** En **Ajustes → Gestión de Sedes**, `renderAdminSedesList()` filtra estrictamente `tenantsRegistry` por `(t.orgId || t.code) === currentOrgId`. Dos autolavados independientes nunca aparecen en el mismo panel aunque se abran en el mismo navegador.
3. **Control de Roles y Bloqueo por Inactividad:**
   - Al completar el login, `executeLoginSuccess()` inicia `startInactivityWatchdog()` (verificación cada 15s contra `config.lockTimeoutMinutes`).
   - Al cambiar de rol, `verifyRolePin()` valida contra los PINs reales de `activeTenant` y `setRole()` sincroniza `washq_active_session`. Cambiar de sede desde Ajustes exige re-autenticación por PIN.

#### Matriz de Permisos por Rol (RBAC Verificado)

| Vista / Acción | Administrador | Cajero | Operario |
| :--- | :---: | :---: | :---: |
| `overview` (Resumen) | Sí | Sí | Oculta |
| `patio` (Zona de Lavado) | Sí | Sí | Sí + Filtro *Toda la Zona* / *Mis Asignados* |
| `caja` (Ingresos y Gastos) | Sí | Sí | Oculta |
| `comisiones` (Operarios) | Global + CRUD + Liquidar | Global + Liquidar | Solo tarjeta privada (propias entregadas pendientes) |
| `historial` (Auditoría) | Sí + Editar/Borrar | Sí + Editar/Borrar | Solo lectura + Ticket |
| `config` (Ajustes / Sedes) | Sí | Oculta | Oculta |
| Nuevo Ingreso (`F2` / Botón) | Sí | Sí | Bloqueado (UI + teclado + función) |

### 5.2 Ciclo de Vida de una Orden de Lavado
1. **Ingreso (`F2` / `openNewOrderModal`):** Formatea placa `XXX-XXX`, auto-detecta moto vs. carro (o bloquea a `moto` en sedes `solo_motos`), puebla dinámicamente los métodos de pago configurados, asigna `ticketNumber` monotónico y abre el visor de ticket POS (`viewOrderTicket()`).
2. **Patio Kanban (`js/views/patio.js`):** Transiciones `espera` → `lavando` → `listo` → `entregado`, con alertas de demora cada 15s y aviso al cliente por WhatsApp (`wa.me`).
3. **Cobro y Entrega (`confirmCheckout` / `saveOrderEdits`):** Registra método de pago por ID canónico `pm_*`, cambia estado a `entregado` y fija `completedAt = Date.now()`.

### 5.3 Caja, Comisiones y Reportes
- **Resumen y Caja (`overview.js`, `caja.js`):** Calculan ingresos, comisiones, gastos y efectivo neto exclusivamente sobre **órdenes cobradas/entregadas** (`isOrderCollected(o)`) y gastos filtrados con `getExpenseTimestamp(e)` / `isExpenseToday(e)`, garantizando que los canales de recaudo sumen 100%.
- **Reportes Diarios (`sendCajaReportWhatsApp`, `exportCajaReportExcel`):** Filtran estrictamente la jornada de hoy (`isOrderToday && isOrderCollected`, `isExpenseToday`) y resuelven nombres legibles de medios de pago.
- **Liquidación de Comisiones (`comisiones.js`):** Muestra únicamente órdenes en estado `entregado` sin `commissionSettledAt`. Al confirmar el pago, marca `commissionSettledAt = Date.now()` en las órdenes liquidadas y persiste, evitando pagos duplicados.

### 5.4 Licenciamiento y Consola Master (`master.html`)
- `master.html` autentica contra `/api/licenses` mediante cabecera `Authorization: Bearer <MASTER_ADMIN_KEY>` (nunca en query string), usa notificaciones Toast estilo WashQ y no expone los PINs en la tabla ni en las alertas.
- Matriz de planes (`PLAN_TIERS` en `js/config.js` alineada con `api/licenses.js`):

| Plan | `allowMultiSede` | `maxTenants` | `maxWashers` | `allowThermalPrinter` |
| :--- | :---: | :---: | :---: | :---: |
| `express` | `false` | `1` | `5` | `false` |
| `pro` | `false` | `1` | `999` | `false` |
| `elite` | `true` | `999` | `999` | `true` |

---

## 6. Alternativas Consideradas (Alternatives Considered)

| Decisión de Diseño | Alternativa Evaluada | Razón Técnica / de Alcance del Rechazo |
| :--- | :--- | :--- |
| **Persistencia operativa en `localStorage` por navegador** | Base de datos en la nube (Supabase / Firebase) para órdenes y caja en tiempo real. | **Costo y conectividad:** Requiere conectividad estable en patio, gestión de sesiones multi-usuario y aumenta el costo operativo recurrente, chocando con el modelo comercial de pago único y operación offline inmediata. |
| **Persistencia operativa en `localStorage` por navegador** | Servidor LAN local compartido (`servidor_local.js` + SQLite). | **Complejidad de soporte en sitio:** Exige mantener un PC encendido como servidor estable, resolver firewall Windows y concurrencia de escritura en cada autolavado. |
| **Persistencia operativa en `localStorage` (JSON plano)** | `IndexedDB` (Dexie.js o API nativa). | **Simplicidad y portabilidad:** `localStorage` ofrece lectura/escritura síncrona y respaldo trivial en 1 JSON, suficiente para ~8,000–10,000 órdenes (~6–12 meses tras eliminar la escritura espejo) antes de requerir archivo/limpieza. |
| **JavaScript Vanilla sin *bundler*** | SPA con React/Vue + Vite + TypeScript. | **Cero paso de compilación:** Permite desplegar estáticamente en Vercel o ejecutar `node servidor_local.js` sin `node_modules` ni pipeline CI/CD. El riesgo de XSS se mitigó mediante `escapeHtml()` y `textContent`. |
| **Supabase vía PostgREST (`fetch` nativo) para licencias** | SDK `@supabase/supabase-js` o Vercel KV / Redis. | **Cero dependencias y SQL relacional:** Usar `fetch` nativo de Node 18+ contra `/rest/v1/washq_licenses` mantiene el repositorio libre de `node_modules`, ofrece RLS nativo, historial `jsonb` y consola visual (Table Editor) gratuita en Supabase. |

---

## 7. Riesgos, Remediaciones y Limitaciones Vigentes (Risks & Mitigations)

### 7.1 Estado de Remediación de Hallazgos de Auditoría (`R-01`–`R-12`)

| ID | Categoría | Severidad Original | Estado | Remediación Aplicada |
| :--- | :--- | :--- | :---: | :--- |
| **`R-01`** | Seguridad / Red | **Crítico** | **Mitigado** | `servidor_local.js`: validación anti-Path Traversal (`403`), bloqueo de dotfiles/`data/`/`api/`, límite `POST <= 1 MB` (`413`) y Master API restringida a `localhost`. |
| **`R-02`** | Seguridad / API | **Crítico** | **Mitigado** | `api/licenses.js` y `master.html`: `MASTER_ADMIN_KEY` obligatoria en producción (falla cerrado con `503`), autenticación por cabecera `Authorization: Bearer`, CORS restringido. |
| **`R-03`** | Licenciamiento | **Crítico** | **Mitigado** | Política *fail-closed* (`express`) para códigos no registrados, bloqueo efectivo cuando `status === 'inactive'` y aprovisionamiento automático Master → Cliente en `submitTenantCode()`. |
| **`R-04`** | Licenciamiento / Ops | **Crítico** | **Mitigado** | Persistencia real en **Supabase** (`public.washq_licenses` con RLS y soporte para claves `sb_secret_...`), escritura atómica (`.tmp` + `rename`) en modo local y corrección de `TypeError` en historial de `editTenant`. |
| **`R-05`** | Integridad Contable | **Crítico** | **Mitigado** | `js/utils.js::isExpenseToday()` y `getExpenseTimestamp()` soportan timestamps numéricos (`Date.now()`) y `YYYY-MM-DD`; los gastos del día se reflejan correctamente en Caja. |
| **`R-06`** | Seguridad / UI | **Crítico** | **Mitigado** | `startInactivityWatchdog()` conectado al login, eliminada la exposición de PINs en UI (`#roleOperarioHintText`, `#pinHintText`, `master.html`) y PIN exigido al cambiar de sede. |
| **`R-07`** | Seguridad / XSS | **Alto** | **Mitigado** | `escapeHtml()` aplicado en vistas, ticket POS y `master.html`; `showToast()` y `showMasterToast()` usan `textContent` y listeners DOM en lugar de `onclick` interpolado. |
| **`R-08`** | Seguridad / RBAC | **Alto** | **Mitigado** | IDs completados en `index.html` (incluyendo filtro de operario en Patio), `setRole()` sincroniza `washq_active_session`, `verifyRolePin()` usa PINs de `activeTenant`, `F2`/edición bloqueados para `operario`, CRUD de operarios solo para `admin` y límites `PLAN_TIERS` aplicados. |
| **`R-09`** | Integridad Contable | **Alto** | **Mitigado** | `Resumen`/`Caja` filtran órdenes cobradas, WhatsApp/Excel filtran jornada de hoy, `paymentMethod` normalizado a IDs `pm_*`, liquidación persiste `commissionSettledAt`, `completedAt` fijado en edición y validación de negativos/porcentajes. |
| **`R-10`** | PWA / Despliegue | **Alto** | **Mitigado** | Precarga resiliente (`Promise.allSettled`) y fallback corregido en `sw.js`, exclusión de `/master.html`, notificación no destructiva de actualización SW, caché inmutable en `/assets/*` (`vercel.json`) y `xlsx.full.min.js` con `defer`. |
| **`R-11`** | Persistencia / Escala | **Alto** | **Mitigado** | Aislamiento estricto por `orgId`, fábrica limpia `createDefaultAppState()`, backup JSON limpio sin sobreescribir `tenantId`, eliminación de escritura espejo `washq_cali_db`, alerta ante `QuotaExceededError`, render perezoso por vista y paginación en Historial (50/pág). |
| **`R-12`** | Consistencia / Docs | **Medio** | **Mitigado** | Contador monotónico `nextTicketNumber`, eliminación de `api/activate.js` heredado y actualización completa de `README.md`. |

### 7.2 Limitaciones Inherentes a Vigilar en Producción
- **Cuota de `localStorage` (~5 MB):** Aunque se eliminó la doble escritura y se agregó alerta de `QuotaExceededError`, sedes de muy alto volumen (>8,000 órdenes acumuladas) deben descargar respaldo `.json` y depurar historial periódicamente, o evaluar migración futura a `IndexedDB`.
- **Seguridad del lado cliente (PINs en `localStorage`):** Los PINs de terminal protegen contra errores o accesos casuales en mostrador compartido, pero un usuario técnico con acceso físico al navegador puede inspeccionar `localStorage` en DevTools.
- **Almacenamiento por dispositivo:** En modo local Wi-Fi o Vercel, cada dispositivo conserva su propio `localStorage`. Si en el futuro un cliente requiere sincronización en vivo entre caja y celulares del patio, será necesario extender Supabase con tablas operativas multi-tenant (`orders`, `expenses`, `washers`).
- **Contexto Seguro (HTTPS) para PWA móvil:** La instalación PWA offline en Android/iOS requiere origen HTTPS (despliegue en Vercel); el acceso por IP local HTTP (`http://<IP>:3050`) funciona únicamente como web estándar sin Service Worker.
