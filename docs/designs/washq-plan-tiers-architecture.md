# Licenciamiento Vitalicio Blindado, Entrega Modular, IndexedDB y Sincronización en Vivo (WashQ)

*   **Author:** Azula Dev
*   **Status:** Proposed
*   **Date:** 2026-11-28

--------------------------------------------------------------------------------

## Overview

WashQ es una aplicación web progresiva (PWA) para la operación diaria de autolavados en Colombia. Su modelo comercial se basa en tres planes de pago único vitalicio (**WashQ Básico**, **WashQ Turbo** y **WashQ Full**, mapeados internamente a los identificadores `express`, `pro` y `elite`) gestionados desde la consola central `master.html`.

Este documento define el diseño técnico para convertir esa estructura comercial en garantías reales de software:
1.  **Licenciamiento blindado offline:** tokens firmados criptográficamente (ECDSA P-256) y cupo de dispositivos por plan (**2 / 3 / 5**).
2.  **Separación de módulos por plan (gating grueso):** los clientes de Plan Básico no descargan los módulos exclusivos de Turbo y Full (`overview.js`, `xlsx.full.min.js`, respaldo JSON, rendimiento de zonas y bloqueo por inactividad).
3.  **Persistencia local duradera:** migración de `localStorage` (~5 MB) a `IndexedDB` estructurado con `navigator.storage.persist()` para operar años sin perder registros.
4.  **Sincronización en vivo (solo Turbo y Full):** sincronización offline-first contra Supabase para que el administrador vea en su celular los mismos vehículos, comisiones y caja registrados en el computador de recepción.

## The Problem

Actualmente, aunque los tres planes existen en la interfaz y en `PLAN_TIERS` (`js/config.js`), la arquitectura presenta cinco vulnerabilidades y limitaciones operativas que impiden venderlos de forma sostenible:

1.  **Licencias manipulables desde el navegador:** el plan activo se lee de `localStorage.getItem('washq_license_info')` sin firma criptográfica, existe un bypass fijo (`CALI-01 -> elite`) en `js/state.js` y todos los scripts de Turbo y Full se descargan en el navegador de cualquier cliente Básico. Un usuario con conocimientos de DevTools puede alterar el plan o habilitar funciones sin pagar.
2.  **Sin control de clonación de licencias ni sedes locales huérfanas:** un mismo código de sede puede activarse en un número ilimitado de equipos, y el botón local `+ Nueva Sede` crea sucursales en `localStorage` que no existen en `api/licenses.js` ni en Supabase. Además, `GET /api/licenses?tenant=CODE` expone los PINs (`adminPin`, `cajeroPin`) en texto plano en una consulta pública.
3.  **Techo de almacenamiento en `localStorage` (~5 MB):** un autolavado con 30 servicios diarios genera ~10.000 órdenes al año (~3 a 4 MB en JSON). Guardar todo el estado en un único bloque dentro de `localStorage` satura la cuota en 1 a 2 años y provoca pérdida silenciosa de operaciones o degradación de rendimiento en equipos de gama baja.
4.  **Falta de vista en vivo desde el celular del dueño en Turbo y Full:** la propuesta de valor de Turbo y Full es controlar el dinero y el personal sin estar presente todo el día en el lavadero. Al guardar datos únicamente en el navegador local del computador de recepción, el dueño no puede abrir WashQ en su celular y ver la operación en vivo.
5.  **Desajustes pendientes en Plan Básico:** en la vista de Caja del Plan Básico falta restaurar la cuarta tarjeta superior (*Efectivo Neto en Caja*) y reducir el texto del reporte por WhatsApp para que contenga únicamente los 4 totales visibles en pantalla (sin desglose de canales de recaudo ni de operarios).

## Goals

*   **G1 — Cumplimiento estricto de la matriz de planes vitalicios:**
    *   **Básico (`express`):** roles Admin y Operario (sin Cajero), máx. 5 operarios, máx. **2 dispositivos**, 100% local sin sincronización entre equipos, tickets POS incluidos, patio completo sin celular ni observaciones del cliente, sin Resumen, Caja con las 4 tarjetas (*Total Ingresos*, *Comisiones*, *Gastos Registrados*, *Efectivo Neto en Caja*) + *Gastos del Día* + reporte WhatsApp reducido exclusivamente a esos 4 totales (sin *Canales de Recaudo* ni Excel), historial visual limitado a 7 días sin exportar (conservando órdenes antiguas en almacenamiento para upgrades futuros), máx. 5 servicios, máx. 2 métodos de pago, máx. 5 categorías de gasto editables, nombre y tipo de lavadero fijados desde `master.html`, dirección/teléfono/WhatsApp editables por el cliente, sin Backup JSON, sin bloqueo por inactividad, 1 sede.
    *   **Turbo (`pro`):** roles Admin, Cajero y Operario, máx. 8 operarios, máx. **3 dispositivos**, **sincronización en vivo PC + celular** vía Supabase (offline-first), Resumen completo excepto *Rendimiento de Zonas de Lavado*, Caja completa + WhatsApp completo + Excel, historial completo + Excel, máx. 10 servicios, máx. 5 métodos de pago, máx. 10 categorías editables, nombre inicializado en Master y editable por el cliente, tipo de lavadero fijado solo en Master, Backup JSON incluido, sin bloqueo por inactividad, hasta 3 sedes creadas únicamente desde `master.html`.
    *   **Full (`elite`):** todo lo de Turbo + máx. **5 dispositivos** por sede, sedes/operarios/servicios/métodos/categorías ilimitados (sedes creadas desde `master.html`), *Rendimiento de Zonas de Lavado*, bloqueo automático por inactividad e impresora térmica física.
*   **G2 — Licencias a prueba de manipulación local:** emitir tokens firmados con ECDSA P-256 en `api/licenses.js`, verificados offline con Web Crypto API, eliminando el bypass `CALI-01` y la exposición de PINs en texto plano.
*   **G3 — Control centralizado en `master.html`:** permitir desde Master upgrades, downgrades, creación de sedes adicionales (Turbo/Full) y liberación de dispositivos activados (cupo 2 / 3 / 5).
*   **G4 — Gating grueso de código por plan:** entregar `overview.js`, `xlsx.full.min.js` y utilidades puras de Turbo/Full solo a licencias autorizadas desde `/api/bundle`, cacheados en un bucket independiente del Service Worker.
*   **G5 — Persistencia local duradera sin pérdida:** migrar a `IndexedDB` estructurado (`meta`, `orders`, `expenses`, `system`) con `navigator.storage.persist()` y migración automática desde `localStorage`.
*   **G6 — Operación offline-first con vista en vivo (Turbo y Full):** la recepción guarda primero en `IndexedDB` (funciona sin internet) y sincroniza hacia Supabase vía `/api/sync`; el celular del dueño refleja el estado actualizado desde cualquier red móvil o Wi-Fi.

## Non-Goals

*   Sincronización en la nube para **Plan Básico** (permanece 100% local con costo \$0 de servidor).
*   Gating fino fragmentando archivos compartidos (`caja.js`, `settings.js`, `orders.js`) en múltiples copias por plan.
*   Creación autónoma de sedes adicionales desde el cliente sin pasar por `master.html`.
*   Aplicaciones nativas compiladas (APK / Electron) o DRM a nivel de binario.
*   Almacenamiento de fotos o archivos binarios pesados en Supabase (solo registros livianos de órdenes, gastos y configuración).

## Open Questions

*   **OQ1 — Política de resolución de conflictos en sincronización en vivo (Turbo/Full):** el Plan Técnico fija *Last-Write-Wins* basado en `updated_at` con marca de tiempo normalizada del servidor; si en pruebas con clientes se requiere modo solo-lectura en el celular del dueño, se agregará como flag posterior.
*   **OQ2 — Cadencia de sincronización en el celular del dueño:** el Plan Técnico fija sondeo delta cada 20 segundos cuando la pestaña está visible (`document.visibilityState === 'visible'`) para mantener arquitectura cero dependencias y credenciales únicamente en servidor.

## Critical User Journeys (CUJs)

### CUJ 1: Activación inicial y bloqueo real de Plan Básico en un dispositivo
*   **Given:** una sede nueva creada en `master.html` con plan `express` (Básico), tipo `solo_motos` y cupo de 2 dispositivos.
*   **When:** el administrador ingresa el código de sede en su equipo con internet y luego se desconecta de la red; un usuario técnico intenta editar `localStorage` o `IndexedDB` cambiando el plan a `elite`.
*   **Then:** en la activación se registra el dispositivo (1/2), se guarda el token firmado ECDSA y el Service Worker solo cachea el núcleo Básico (sin `overview.js` ni `xlsx.full.min.js`). Si alguien altera el plan localmente, la verificación criptográfica falla y la app permanece en modo fail-closed (`express`).

### CUJ 2: Operación diaria en Plan Básico con Caja de 4 tarjetas y WhatsApp reducido
*   **Given:** un administrador autenticado en Plan Básico (`solo_motos`) operando 100% offline.
*   **When:** registra lavados en Zona de Lavado (sin campos de celular ni observaciones), agrega un gasto en Ingresos y Gastos y presiona **Enviar Reporte** por WhatsApp.
*   **Then:** la vista de Caja muestra las 4 tarjetas (*Total Ingresos*, *Comisiones de Operarios*, *Gastos Registrados*, *Efectivo Neto en Caja*) y *Gastos del Día* (sin *Canales de Recaudo* ni botón Excel), y el mensaje de WhatsApp incluye únicamente esos 4 totales.

### CUJ 3: Upgrade de Básico a Turbo conservando historial acumulado
*   **Given:** una sede Básico que operó 3 meses locales en `IndexedDB` (viendo solo los últimos 7 días en Historial).
*   **When:** el cliente paga el upgrade a Turbo, el operador de Kodiquett cambia el plan en `master.html` y el cliente presiona **Verificar Estado con Kodiquett**.
*   **Then:** el cliente recibe el nuevo token firmado (`pro`), descarga y cachea en segundo plano los módulos de Turbo (`overview.js`, `xlsx.full.min.js`, Backup JSON y sincronización), desbloquea Cajero, Resumen, Excel y Backup, y visualiza inmediatamente los 3 meses completos de historial que estaban guardados en `IndexedDB`.

### CUJ 4: Monitoreo en vivo desde el celular del dueño (Turbo y Full)
*   **Given:** una sede Turbo (cupo 3 dispositivos) activada en el PC de recepción (dispositivo 1) y en el celular del dueño (dispositivo 2).
*   **When:** el cajero registra 3 vehículos y cobra 2 en el PC de recepción (incluso tras una caída temporal de internet que luego se restablece) mientras el dueño está fuera del local en red 4G.
*   **Then:** el PC guarda cada cambio al instante en `IndexedDB` y lo envía a `/api/sync`; el celular del dueño recibe los cambios automáticamente y muestra los mismos vehículos en patio, comisiones y caja en vivo.

### CUJ 5: Control de cupo de dispositivos y liberación desde Master
*   **Given:** una sede Básico con sus 2 dispositivos ya activados (PC + celular).
*   **When:** alguien intenta activar el mismo código en un tercer equipo.
*   **Then:** `/api/licenses` rechaza la activación indicando que se alcanzó el límite de 2 dispositivos del Plan Básico. Si el cliente cambió de celular, el operador de Kodiquett libera el dispositivo anterior en `master.html` y el equipo nuevo activa de inmediato.

--------------------------------------------------------------------------------

## Technical Plan (Architecture)

La arquitectura mantiene el principio **cero dependencias externas** (vanilla JS en cliente + Node 18+ nativo en Vercel Serverless + Supabase PostgREST) y se divide en cuatro subsistemas desacoplados que se despliegan en fases independientes.

```text
+-----------------------------------------------------------------------------+
|                     DISPOSITIVO DEL CLIENTE (PWA)                           |
|                                                                             |
|  [Núcleo Estático - sw.js bucket: washq-core-v6]                            |
|   index.html, config.js, license.js (Web Crypto ECDSA), storage-idb.js,     |
|   state.js, patio.js, caja.js, historial.js, comisiones.js, settings.js     |
|                                                                             |
|  [Módulos por Plan - sw.js bucket: washq-bundles-v1 (Solo Turbo/Full)]      |
|   /api/bundle?tier=pro   -> overview.js + xlsx.full.min.js + backup/sync    |
|   /api/bundle?tier=elite -> bay-performance + inactivity-lock               |
|                                                                             |
|  [Almacenamiento Local Durable - IndexedDB: washq_db_v1]                    |
|   stores: meta | orders | expenses | system (token firmado + deviceId)      |
+---------------------+-------------------------------+-----------------------+
                      |                               |
          (Activación / Upgrade)         (Solo Turbo/Full, offline-first)
                      v                               v
+-----------------------------------------------------------------------------+
|                    VERCEL SERVERLESS (Node 18+ nativo)                      |
|  - /api/licenses : Firma ECDSA P-256, cupo de dispositivos (2/3/5),         |
|                    validación de PIN en servidor, gestión Master.           |
|  - /api/bundle   : Verifica firma del token y entrega JS de Turbo/Full.     |
|  - /api/sync     : Verifica firma (plan >= pro), recibe cola offline y      |
|                    devuelve deltas desde lastSyncAt.                        |
+-------------------------------------+---------------------------------------+
                                      | (Supabase Secret Key - solo servidor)
                                      v
+-----------------------------------------------------------------------------+
|                         SUPABASE (PostgreSQL)                               |
|  - washq_licenses      (sedes, plan, wash_type, org_id, pin hashes, seq)    |
|  - washq_devices       (device_id, tenant_code, label, activated_at)        |
|  - washq_sync_meta     (tenant_code, config/services/washers/pm/cats)       |
|  - washq_sync_orders   (id, tenant_code, payload jsonb, updated_at, del)    |
|  - washq_sync_expenses (id, tenant_code, payload jsonb, updated_at, del)    |
+-----------------------------------------------------------------------------+
```

### 1. Licenciamiento Firmado Offline (ECDSA P-256 + Cupo de Dispositivos)

*   **Par de claves asimétricas y formato de firma:**
    *   Se genera una pareja ECDSA P-256 (`prime256v1`). La clave privada en PEM se guarda únicamente en `LICENSE_SIGNING_PRIVATE_KEY` en Vercel (normalizando `\\n` a `\n`). La clave pública se incrusta en `js/license.js` como objeto **JWK** (`{ kty: 'EC', crv: 'P-256', x, y }`).
*   **Formato del token firmado (`signedToken`):**
    *   `payloadB64 = base64url(JSON.stringify(payload))` y token final `${payloadB64}.${signatureB64}`.
    *   En Node (`api/_crypto.js`): firma y verificación con `dsaEncoding: 'ieee-p1363'` (64 bytes crudos `r || s`) sobre los bytes UTF-8 de `payloadB64`.
    *   En navegador (`js/license.js`): `crypto.subtle.importKey('jwk', PUB_JWK, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])` y `crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, publicKey, sigBytes64, new TextEncoder().encode(payloadB64))`.
    *   Campos del `payload`:
        ```json
        {
          "v": 1,
          "code": "AUTOS-CALI",
          "orgId": "AUTOS-CALI",
          "plan": "express",
          "washType": "solo_motos",
          "name": "Autos Cali",
          "deviceId": "dev_9f8a2c...",
          "maxDevices": 2,
          "maxTenants": 1,
          "seq": 4,
          "issuedAt": "2026-11-28T18:00:00.000Z"
        }
        ```
    *   Sin fecha de vencimiento (licencia vitalicia). Cada modificación desde `master.html` incrementa `seq` en `washq_licenses`.
    *   En cliente, `getActivePlan()` solo acepta el plan de un token verificado criptográficamente en memoria durante el arranque cuyo `deviceId` coincida con el `deviceId` local. Si falta firma o falla la verificación, cae a **fail-closed** (`express` sin acceso a bundles ni sync). Se elimina el bypass `CALI-01 -> elite`.
*   **Control de cupo de dispositivos (`washq_devices`):**
    *   En Fase 1 el `deviceId` (`crypto.randomUUID()`) se persiste en `localStorage` (`washq_device_id`); en Fase 2 se migra ese mismo UUID a la *object store* `system` de `IndexedDB` sin regenerarlo.
    *   Al activar una sede (`POST /api/licenses` con `action: 'activateDevice'`), el servidor verifica si `deviceId` ya existe para ese `tenant_code` o si hay cupo (**Básico: 2**, **Turbo: 3**, **Full: 5**). Si excede el tope responde HTTP `403` (`errorCode: 'MAX_DEVICES_REACHED'`); si hay cupo, inserta en `washq_devices` y devuelve `{ ok: true, signedToken, tenant }`.
    *   Desde `master.html`, cada sede muestra sus dispositivos activos (`2/2`, `2/3`, `3/5`) y un modal con acción **Liberar dispositivo** (`action: 'revokeDevice'`), que elimina la fila e incrementa `seq`.
*   **Protección de PINs:**
    *   `GET /api/licenses?tenant=CODE` deja de retornar `adminPin` y `cajeroPin` en texto plano. Calcula al vuelo `SHA-256("${code.trim().toUpperCase()}:washq:${pin}")` en hex minúscula y devuelve únicamente `adminPinHash` y `cajeroPinHash`. El cliente valida PINs de forma asíncrona (`await hashPinClient(code, enteredPin)`).
*   **Control de sedes adicionales:**
    *   Se retira `#btnNuevaSede` y `#modalCreateTenant`. Toda sede nueva de Turbo (máx. 3 por `orgId`) o Full se crea exclusivamente desde `master.html` bajo el mismo `orgId`, y el cliente lista sedes hermanas vía `GET /api/licenses?action=listOrgTenants` autenticado con `X-WashQ-License`.

### 2. Gating Grueso de Módulos JS (`/api/bundle` + Doble Caché en `sw.js`)

*   **Ubicación segura de bundles en Vercel:**
    *   Los módulos exclusivos de Turbo y Full se ubican en `api/_bundles/` (Vercel no expone rutas con prefijo `_` dentro de `api/` como estáticos ni endpoints) y se incluyen en el paquete de la función mediante `"functions": { "api/bundle.js": { "includeFiles": "api/_bundles/**" } }` en `vercel.json`:
        *   `api/_bundles/xlsx.full.min.js` (movido desde `assets/xlsx.full.min.js`).
        *   `api/_bundles/turbo-bundle.js`: `overview.js` (sin rendimiento de zonas), exportadores Excel, Backup JSON, formato WhatsApp completo y cliente de sincronización (`sync-client`).
        *   `api/_bundles/full-bundle.js`: `renderBayPerformanceCard` y watchdog de bloqueo automático por inactividad.
    *   Se eliminan `js/views/overview.js` y `assets/xlsx.full.min.js` de rutas públicas y de `CORE_ASSETS` en `sw.js`.
*   **Entrega autenticada (`GET /api/bundle?tier=pro|elite&v=6.0.0`) y cargador cliente:**
    *   `/api/bundle` verifica `X-WashQ-License`, firma ECDSA, `PLAN_RANK[token.plan] >= PLAN_RANK[tier]` y dispositivo activo en `washq_devices`. Para `tier=pro` concatena `xlsx.full.min.js + "\n;\n" + turbo-bundle.js`. Responde `Cache-Control: private, no-store` o `403`.
    *   En cliente, `loadAuthorizedBundles(plan, token)` hace `fetch` con `X-WashQ-License`, guarda/lee el JS en `caches.open('washq-bundles-v1')` bajo clave `/__washq_bundle/<tier>` (invalidando si cambia `WASHQ_APP_VERSION`), ejecuta vía `Blob` URL con guarda idempotente `window.__washqBundlesLoaded` y registra funciones bajo `window.WashQBundles = { pro: {...}, elite: {...} }`. Al detectar downgrade o `403 DEVICE_REVOKED`, borra `washq-bundles-v1` y ejecuta `location.reload()`.
*   **Doble bucket en `sw.js`:**
    *   `CORE_CACHE = 'washq-core-v6'` (núcleo Básico) y `BUNDLES_CACHE = 'washq-bundles-v1'` (módulos Turbo/Full). Al activar nueva versión de `sw.js`, limpia únicamente `washq-core-*` preservando `washq-bundles-v1`.

### 3. Persistencia Local Durable (`IndexedDB: washq_db_v1`)

*   **Esquema en `js/storage-idb.js`:**
    *   `system` (`keyPath: 'key'`): `device_id`, `tenants_registry`, `active_session`, `signed_license_<CODE>`, `sync_cursor_<CODE>`.
    *   `meta` (`keyPath: 'tenantId'`): `config`, `services`, `washers`, `paymentMethods`, `expenseCategories`, `roles`, `nextTicketNumber`, `updatedAt`, `localStorageMigratedAt`.
    *   `orders` (`keyPath: ['tenantId', 'id']`): índices `by_tenant_date ([tenantId, createdAt])`, `by_tenant_status ([tenantId, status])`, `by_tenant_updated ([tenantId, updatedAt])`.
    *   `expenses` (`keyPath: ['tenantId', 'id']`): índice `by_tenant_date ([tenantId, date])`.
    *   `sync_queue` (`keyPath: 'opId'`, autoIncrement): `{ tenantId, entityType, entityId, payload, deleted, clientUpdatedAt }`, con índice `by_tenant`.
*   **Puente asíncrono y migración sin pérdida:**
    *   La cadena de arranque/login (`DOMContentLoaded` → `initStorage()` → `checkAuthRouteOrSession` → `chooseTenantForLogin` → `loadTenantWashersForPicker` → `submitAuthLogin` → `executeLoginSuccess` → `loadFromStorage`) pasa a `async/await`.
    *   `saveToStorage(dirtyHint = { type: 'full' })` acepta `{ type: 'order'|'delete_order'|'expense'|'delete_expense'|'meta'|'full', id? }`, encola escrituras granulares en una cola secuencial y registra aviso `beforeunload` si hay pendientes.
    *   `migrateFromLocalStorageIfNeeded(tenantId)` importa atómicamente con `try/catch` ante JSON corrupto, inyecta `tenantId` y `updatedAt` faltantes, guarda `localStorageMigratedAt` y elimina la copia antigua de `localStorage` en `initStorage()` tras pasar 7 días.
    *   Al iniciar sesión invoca `navigator.storage.persist()` y muestra estado en **Ajustes**. En Plan Básico las órdenes >7 días permanecen en `IndexedDB` (solo filtro visual).

### 4. Sincronización en Vivo Offline-First (Solo Turbo y Full — `/api/sync`)

*   **Nuevas tablas en Supabase (`docs/supabase_licenses_schema.sql`):**
    *   `washq_devices (id uuid pk, tenant_code text fk references washq_licenses(code) on delete cascade, device_id text, device_label text, activated_at timestamptz, unique(tenant_code, device_id))`
    *   `washq_sync_meta (tenant_code text pk, payload jsonb, client_updated_at timestamptz, server_updated_at timestamptz default now())`
    *   `washq_sync_orders (tenant_code text, id text, payload jsonb, deleted boolean default false, client_updated_at timestamptz, server_updated_at timestamptz default now(), primary key(tenant_code, id))` + índice `(tenant_code, server_updated_at)`
    *   `washq_sync_expenses (tenant_code text, id text, payload jsonb, deleted boolean default false, client_updated_at timestamptz, server_updated_at timestamptz default now(), primary key(tenant_code, id))` + índice `(tenant_code, server_updated_at)`
*   **Protocolo (`POST /api/sync`):**
    *   Autenticado con `X-WashQ-License`. Exige `plan` en `['pro', 'elite']` y dispositivo activo en `washq_devices`.
    *   **Push (`action: 'push'`):** recibe `ops: [{ opId, entityType, entityId, payload, deleted, clientUpdatedAt }]`. Aplica *upsert* LWW solo si `incoming.client_updated_at >= existing.client_updated_at`, asignando siempre `server_updated_at = NOW()` en PostgreSQL. Devuelve `{ ok: true, serverTime, ackIds }`.
    *   **Pull (`action: 'pull'`):** recibe `{ since, limit: 500 }`. Consulta `WHERE tenant_code = ? AND server_updated_at > since ORDER BY server_updated_at ASC LIMIT 500` y devuelve `{ ok: true, meta, orders, expenses, hasMore, nextCursor, serverTime }`.
    *   **Orden estricto en cliente:** siempre drena `push` (cola `sync_queue` del `tenantId` activo) **antes** de ejecutar `pull`, e ignora en `pull` cualquier `entityId` aún pendiente en `sync_queue`. Polling cada 20 s solo si `document.visibilityState === 'visible'`, más trigger en evento `online` con backoff exponencial.

### 5. Ajustes puntuales en Plan Básico (`caja.js`)

*   `#cajaStatNetCard` (*Efectivo Neto en Caja*) permanece visible en Plan Básico (4 tarjetas en la fila superior), mientras `#cajaChannelsPanel` y `#btnCajaExportExcel` siguen ocultos.
*   En `sendCajaReportWhatsApp()`, el núcleo mantiene el reporte reducido a los 4 totales (*Total Facturado*, *Comisiones de Operarios*, *Gastos del Día* y *Efectivo Neto en Caja*); en Turbo/Full delega a `window.WashQBundles.pro.formatFullCajaWhatsApp()`.

--------------------------------------------------------------------------------

## Alternatives Considered

### Alternative A: Mantener `localStorage` sin firma criptográfica (estado actual)
*   **Pros:** cero trabajo adicional en backend y despliegue estático simple.
*   **Cons:** cualquier usuario con DevTools puede editar `washq_license_info` para pasar de Básico a Full; además `localStorage` tiene techo cercano a 5 MB y se llena en 1 a 2 años de operación diaria.
*   **Reason for Rejection:** Rejected by author: no protege la diferenciación comercial entre planes ni garantiza persistencia local a varios años para licencias vitalicias.

### Alternative B: Gating fino dividiendo todos los archivos compartidos (`caja.js`, `settings.js`, `orders.js`) por plan
*   **Pros:** oculta incluso pequeños fragmentos condicionales de interfaz dentro de vistas compartidas.
*   **Cons:** multiplica archivos y rutas de código por tres en un proyecto vanilla JS sin *bundler*, introduce alta fragilidad en actualizaciones de `sw.js` y aumenta el riesgo de regresiones cada vez que se corrige un bug operativo.
*   **Reason for Rejection:** Rejected by author: el costo de mantenimiento y el riesgo de romper la operación offline superan ampliamente la ganancia marginal frente al gating grueso + token firmado ECDSA.

### Alternative C: Sincronización solo por Wi-Fi local (`servidor_local.js`)
*   **Pros:** costo mensual \$0 en la nube y latencia mínima dentro del local.
*   **Cons:** solo funciona si el celular del dueño está conectado al mismo Wi-Fi del lavadero; deja de funcionar en cuanto el administrador sale del negocio y usa datos móviles (4G/5G).
*   **Reason for Rejection:** Rejected by author: incumple la promesa comercial de Turbo y Full de permitir que el dueño supervise el lavadero en vivo sin estar físicamente presente.

### Alternative D: Usar Supabase Realtime (WebSockets) directo desde el navegador
*   **Pros:** actualización sub-segundo en el celular del dueño sin polling HTTP.
*   **Cons:** obliga a incluir `@supabase/supabase-js` (rompiendo la arquitectura cero dependencias), exponer la `anon key` en el navegador y mantener políticas RLS complejas por JWT personalizado en Supabase.
*   **Reason for Rejection:** Rejected by author: el polling delta cada 20 segundos vía `/api/sync` mantiene todas las credenciales en Vercel Serverless, usa `fetch` nativo sin dependencias y cubre con holgura el ritmo operativo de un autolavado.

### Alternative E: Guardar todo `appState` como un único registro JSON en `IndexedDB`
*   **Pros:** migración trivial en pocas líneas reemplazando `localStorage.setItem`.
*   **Cons:** clonar y serializar decenas de miles de órdenes en cada cambio de estado de bahía degrada el rendimiento en celulares y tablets Android de gama baja, e impide sincronizar deltas por orden hacia `/api/sync`.
*   **Reason for Rejection:** Rejected by author: las tiendas separadas (`meta`, `orders`, `expenses`, `system`, `sync_queue`) permiten escrituras rápidas y sincronización incremental limpia.

### Alternative F: Permitir al cliente crear sedes adicionales desde su app sin pasar por `master.html`
*   **Pros:** el cliente abre sucursales 2 y 3 sin esperar al soporte de Kodiquett.
*   **Cons:** las sucursales creadas localmente no existen en Supabase, se degradan al reingresar en otro equipo y abren la puerta a que un cliente preste una sede extra a otro lavadero.
*   **Reason for Rejection:** Rejected by author: toda sede adicional en Turbo (máx. 3) o Full se crea y audita exclusivamente desde `master.html`.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   `LICENSE_SIGNING_PRIVATE_KEY` y `SUPABASE_SECRET_KEY` viven únicamente en variables de entorno de Vercel; nunca se incluyen en archivos servidos al navegador.
    *   `vercel.json` bloquea acceso directo a `server-bundles/*`; los módulos de Turbo y Full solo se entregan a través de `/api/bundle` tras validar firma ECDSA P-256 y plan.
    *   `GET /api/licenses?tenant=CODE` deja de exponer PINs en texto plano (solo hashes SHA-256 con sal).
    *   Todas las rutas de `/api/sync` y `/api/bundle` validan tanto la firma criptográfica del token como el estado activo de la sede y del `deviceId` en Supabase.
*   **Performance & Storage Footprint:**
    *   Un autolavado promedio (~30 vehículos/día) genera ~3 a 4 MB/año de datos JSON estructurados. `IndexedDB` soporta cientos de MB o varios GB locales; en Supabase, 500 MB (plan gratuito) cubren decenas de sedes Turbo/Full y 8 GB (Supabase Pro, \$25 USD/mes) cubren cientos de sedes.
    *   La cola de escritura de `IndexedDB` actualiza solo el registro modificado (`putOrder` / `putExpense`), evitando reescribir el historial completo en cada toque.
    *   El polling de `/api/sync` se ejecuta solo cuando `document.visibilityState === 'visible'` y solo transfiere deltas desde `lastSyncAt`, evitando tráfico innecesario en pestañas en segundo plano.
*   **Rollout & Rollback:**
    *   Despliegue incremental en 4 fases independientes; cada fase deja la app funcional en producción sin cortar clientes activos.
    *   Migración `localStorage -> IndexedDB` idempotente y no destructiva: mantiene la copia de `localStorage` durante 7 días tras migrar para permitir rollback sin pérdida de órdenes.
    *   Las licencias existentes en Supabase se actualizan con una migración SQL aditiva (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` y `CREATE TABLE IF NOT EXISTS`) compatible con sedes ya creadas.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

La implementación se organiza en un plan unificado de archivos agrupados por capa arquitectónica y etiquetados por fase de despliegue (Fase 1: Licencias firmadas con ECDSA + Caja Básico; Fase 2: `IndexedDB`; Fase 3: Gating de bundles en servidor; Fase 4: Sincronización en vivo Turbo/Full).

### Target Files to Create/Modify

#### 1. `docs/supabase_licenses_schema.sql` (Modify)
*   **Type / Scope:** Esquema PostgreSQL / Supabase (Fases 1 y 4).
*   **Proposed Changes:** Agregar a `public.washq_licenses` las columnas `seq integer not null default 1`, `max_devices integer not null default 2` y `first_activated_at timestamptz` vía `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, seguido de backfill `UPDATE public.washq_licenses SET max_devices = CASE plan WHEN 'elite' THEN 5 WHEN 'pro' THEN 3 ELSE 2 END;`. Crear `public.washq_devices` con `FOREIGN KEY (tenant_code) REFERENCES public.washq_licenses(code) ON DELETE CASCADE`, y crear `public.washq_sync_meta`, `public.washq_sync_orders` y `public.washq_sync_expenses` con `client_updated_at`, `server_updated_at`, índices `(tenant_code, server_updated_at)`, RLS habilitado y permisos exclusivos para `service_role`.

#### 2. `api/_supabase.js` (Create)
*   **Type / Scope:** Helper compartido PostgREST Node 18+ (Fases 1, 3 y 4).
*   **Proposed Changes:** Extraer `getSupabaseConfig()` y `supabaseFetch(cfg, tableName, queryPath, options)` parametrizado por tabla (`washq_licenses`, `washq_devices`, `washq_sync_*`) soportando `sb_secret_` y `service_role` para reutilizar en `api/licenses.js`, `api/bundle.js` y `api/sync.js`.

#### 3. `api/_crypto.js` (Create)
*   **Type / Scope:** Utilidad criptográfica de servidor Node 18+ (Fases 1, 3 y 4).
*   **Proposed Changes:** Implementar `signLicensePayload(payload)` y `verifyLicenseToken(token)` con ECDSA P-256 usando explícitamente `{ key, dsaEncoding: 'ieee-p1363' }` sobre bytes UTF-8 de `base64url(JSON.stringify(payload))`, normalizando `process.env.LICENSE_SIGNING_PRIVATE_KEY.replace(/\\n/g, '\n')`. Implementar `hashPin(code, pin)` como `SHA-256("${code.trim().toUpperCase()}:washq:${pin}")` en hex minúscula, y constantes `PLAN_RANK = { express: 1, pro: 2, elite: 3 }` y `MAX_DEVICES_BY_PLAN = { express: 2, pro: 3, elite: 5 }`.

#### 4. `api/licenses.js` (Modify)
*   **Type / Scope:** Endpoint Serverless de Licencias y Master (Fase 1).
*   **Proposed Changes:**
    *   Incluir `X-WashQ-License` en `Access-Control-Allow-Headers` y usar `api/_supabase.js`.
    *   En `GET /api/licenses?tenant=CODE`: eliminar `adminPin` y `cajeroPin` en texto plano; devolver `adminPinHash`, `cajeroPinHash`, `plan`, `washType`, `orgId`, `seq`, `maxDevices` y `activeDevicesCount`.
    *   En `GET /api/licenses?action=listOrgTenants` (autenticado con `X-WashQ-License`): verificar firma ECDSA y devolver las sedes activas del mismo `orgId`.
    *   En `GET /api/licenses` (Master): incluir `deviceCount` y `maxDevices` por sede en la respuesta inicial para evitar N+1 en `master.html`.
    *   En `POST /api/licenses`: parsear `body` antes del guard `masterSecret` para despachar primero la acción pública `action: 'activateDevice'` (`code`, `deviceId`, `deviceLabel`). Validar estado activo (`403 TENANT_INACTIVE`), cupo (`403 MAX_DEVICES_REACHED`), registrar dispositivo, fijar `first_activated_at` y devolver `{ ok: true, signedToken, tenant }`.
    *   En `POST` Master (`createTenant`, `editTenant`, `updatePlan`, `listDevices`, `revokeDevice`): incrementar `seq`, permitir cambios bidireccionales entre `express`, `pro` y `elite`, y en `revokeDevice` eliminar de `washq_devices` e incrementar `seq`.

#### 5. `api/bundle.js` (Create)
*   **Type / Scope:** Endpoint Serverless de Gating Grueso (Fase 3).
*   **Proposed Changes:** Recibir `GET /api/bundle?tier=pro|elite&v=<ver>` con header `X-WashQ-License`. Verificar firma ECDSA, `PLAN_RANK[token.plan] >= PLAN_RANK[tier]` (`403 PLAN_INSUFFICIENT`) y dispositivo activo en `washq_devices` (`403 DEVICE_REVOKED`). Leer archivos con rutas literales desde `path.join(process.cwd(), 'api', '_bundles', ...)`: para `tier=pro` concatenar `xlsx.full.min.js + "\n;\n" + turbo-bundle.js`; para `tier=elite` servir `full-bundle.js`. Responder `Content-Type: application/javascript; charset=utf-8` y `Cache-Control: private, no-store`.

#### 6. `api/sync.js` (Create)
*   **Type / Scope:** Endpoint Serverless de Sincronización en Vivo (Fase 4).
*   **Proposed Changes:** Recibir `POST /api/sync` con `X-WashQ-License`. Verificar firma ECDSA, exigir `plan` en `['pro', 'elite']` (`403 PLAN_INSUFFICIENT`) y dispositivo activo (`403 DEVICE_REVOKED`).
    *   `action: 'push'`: recibe `ops: [{ opId, entityType, entityId, payload, deleted, clientUpdatedAt }]`; ejecuta *upsert* LWW solo si `incoming.client_updated_at >= existing.client_updated_at`, asignando `server_updated_at = NOW()`, y responde `{ ok: true, serverTime, ackIds }`.
    *   `action: 'pull'`: recibe `{ since, limit: 500 }`; consulta `server_updated_at > since` ordenado ascendente con paginación y responde `{ ok: true, meta, orders, expenses, hasMore, nextCursor, serverTime }`.

#### 7. `vercel.json` y `servidor_local.js` (Modify)
*   **Type / Scope:** Configuración Vercel y servidor LAN local (Fases 1, 3 y 4).
*   **Proposed Changes:**
    *   En `vercel.json`: declarar `"functions": { "api/bundle.js": { "includeFiles": "api/_bundles/**" } }` y `Cache-Control: no-store` en `/api/bundle` y `/api/sync`.
    *   En `servidor_local.js`: enrutar `/api/bundle` y `/api/sync`, permitir `POST /api/licenses` con `action === 'activateDevice'` desde LAN, y bloquear lectura estática de `api/_bundles/` con HTTP `404`.

#### 8. `api/_bundles/xlsx.full.min.js`, `api/_bundles/turbo-bundle.js` y `api/_bundles/full-bundle.js` (Create / Move)
*   **Type / Scope:** Paquetes JS exclusivos Turbo y Full (Fases 3 y 4).
*   **Proposed Changes:**
    *   Mover `assets/xlsx.full.min.js` → `api/_bundles/xlsx.full.min.js` y eliminar `assets/xlsx.full.min.js` y `js/views/overview.js` de rutas públicas.
    *   `api/_bundles/turbo-bundle.js`: registrar en `window.WashQBundles.pro` las funciones `renderOverview` (con guard `typeof window.WashQBundles?.elite?.renderBayPerformance === 'function'`), `exportHistoryExcel`, `exportCajaReportExcel`, `exportBackupJSON`, `importBackupJSON`, `formatFullCajaWhatsApp` y `syncClient` (drenar `push` antes de `pull`, ignorar `entityId` pendientes en `sync_queue`, polling cada 20 s si la pestaña está visible y trigger en `online` con backoff).
    *   `api/_bundles/full-bundle.js`: registrar en `window.WashQBundles.elite` las funciones `renderBayPerformance` y `startInactivityWatchdog`.

#### 9. `js/license.js` (Create)
*   **Type / Scope:** Verificador criptográfico offline y cargador de bundles (Fases 1 y 3).
*   **Proposed Changes:** Incrustar clave pública ECDSA P-256 en formato **JWK**. Exponer `verifySignedLicense(token)` (Web Crypto IEEE P1363), `hashPinClient(code, pin)`, `getOrCreateDeviceId()` (persiste en `localStorage` en Fase 1 y migra el mismo UUID a `IndexedDB` en Fase 2), `getDeviceLabel()` (SO + navegador desde `navigator.userAgent`, máx. 60 caracteres), `verifiedLicenseState` para lectura síncrona fail-closed en `getActivePlan()`, y `loadAuthorizedBundles(plan, token)` (descarga con `X-WashQ-License`, guarda en `washq-bundles-v1`, ejecuta vía `Blob` URL con guarda idempotente `window.__washqBundlesLoaded`, y purga + `location.reload()` ante downgrade o `403 DEVICE_REVOKED`).

#### 10. `js/storage-idb.js` (Create)
*   **Type / Scope:** Capa de persistencia local `IndexedDB` (Fase 2).
*   **Proposed Changes:** Abrir `washq_db_v1` con *object stores* `system`, `meta`, `orders` (`keyPath: ['tenantId', 'id']`), `expenses` (`keyPath: ['tenantId', 'id']`) y `sync_queue` (índice `by_tenant`). Exponer `initStorage()`, `loadTenantSnapshot(tenantId)`, `readTenantWashers(tenantId)`, `enqueueSave(dirtyHint = { type: 'full' })` (cola secuencial + aviso `beforeunload`), `migrateFromLocalStorageIfNeeded(tenantId)` (con `try/catch` ante JSON corrupto, inyección de `tenantId`/`updatedAt` y limpieza tras 7 días usando `localStorageMigratedAt`), `clearTenantStorage(tenantId)` y `requestPersistentStorage()`.

#### 11. `js/config.js` (Modify)
*   **Type / Scope:** Configuración de planes y versión (Fases 1–4).
*   **Proposed Changes:** Añadir `maxDevices` (`2 / 3 / 5`), `allowCloudSync` (`false / true / true`) y `whatsappReducedMode` (`true / false / false`) en `PLAN_TIERS`. Actualizar `WASHQ_APP_VERSION` a `'v6.0.0'` y `WASHQ_CACHE_ID` a `'washq-core-v6'`.

#### 12. `js/state.js` y `js/components/modals.js` (Modify)
*   **Type / Scope:** Estado global, autenticación y roles (Fases 1–4).
*   **Proposed Changes:**
    *   En `state.js`: leer `getActivePlan()` solo desde `verifiedLicenseState` (eliminar bypass `CALI-01 -> elite`). Convertir a `async/await` la cadena `checkAuthRouteOrSession`, `chooseTenantForLogin`, `loadTenantWashersForPicker`, `submitAuthLogin`, `submitUnlockPin`, `executeLoginSuccess` y `loadFromStorage`. Validar PINs con `await hashPinClient(...)`, llamar `activateDevice` + `loadAuthorizedBundles()`, proteger `startInactivityWatchdog()` con `typeof`, retirar `#btnNuevaSede` / `openCreateTenantModal` / `saveNewTenant`, y listar sedes hermanas vía `listOrgTenants`. Conectar `saveToStorage(dirtyHint)` con `storage-idb.js` y `sync_queue`.
    *   En `modals.js`: convertir `verifyRolePin()` a `async` para validar Admin/Cajero contra `adminPinHash`/`cajeroPinHash` sin fallback en texto plano `'1234'`/`'0000'` en sedes remotas.

#### 13. `js/app.js` (Modify)
*   **Type / Scope:** Inicializador y enrutador principal (Fases 1–3).
*   **Proposed Changes:** Hacer `DOMContentLoaded` `async` para ejecutar `await initStorage()` antes de `await checkAuthRouteOrSession()`. Proteger `renderOverview()` en `renderAllViews()` con `typeof window.WashQBundles?.pro?.renderOverview === 'function'` (fallback a `renderKanban()`). Actualizar registro del SW a `./sw.js?v=6.0.0` y ajustar `forcePwaCacheRefresh()` para preservar `washq-bundles-v1` (o re-descargar bundles tras limpiar).

#### 14. `js/components/orders.js`, `js/views/patio.js` y `js/views/comisiones.js` (Modify)
*   **Type / Scope:** Mutaciones operativas y sincronización (Fases 2 y 4).
*   **Proposed Changes:** Sellar `updatedAt = Date.now()` en cada creación/edición de órdenes y liquidaciones; en `deleteOrderById()` aplicar borrado lógico (`deleted: true, updatedAt: Date.now()`) y filtrar `!o.deleted` en los renderizados; pasar `dirtyHint` específico (`{ type: 'order', id }` / `{ type: 'delete_order', id }` / `{ type: 'meta' }`) a `saveToStorage(dirtyHint)`.

#### 15. `js/views/caja.js`, `js/views/historial.js` y `js/views/settings.js` (Modify)
*   **Type / Scope:** Vistas de Caja, Historial y Ajustes (Fases 1–4).
*   **Proposed Changes:**
    *   `caja.js`: mantener visible `#cajaStatNetCard` en Plan Básico (4 tarjetas) con `#cajaChannelsPanel` y `#btnCajaExportExcel` ocultos; dejar el WhatsApp reducido (4 totales) en el núcleo y delegar el WhatsApp completo y `exportCajaReportExcel()` a `window.WashQBundles.pro`; usar soft-delete `deleted: true` + `updatedAt` + `dirtyHint` en gastos.
    *   `historial.js`: filtrar `!o.deleted`, mantener filtro visual de 7 días en Básico sin borrar de `IndexedDB` y delegar `exportHistoryExcel()` a `window.WashQBundles.pro`.
    *   `settings.js`: mostrar indicador de almacenamiento persistente (`IndexedDB` + `storage.persist()`), limpiar también `IndexedDB` en `resetDemoData()`, y delegar `exportBackupJSON`/`importBackupJSON` a `window.WashQBundles.pro`.

#### 16. `index.html` y `sw.js` (Modify)
*   **Type / Scope:** Shell PWA y Service Worker (Fases 1–3).
*   **Proposed Changes:**
    *   `index.html`: cargar scripts en orden exacto `js/config.js` → `js/license.js` → `js/storage-idb.js` → `js/state.js`; remover `<script src="assets/xlsx.full.min.js">` y `<script src="js/views/overview.js">`; retirar `#btnNuevaSede` y `#modalCreateTenant`.
    *   `sw.js`: definir `CORE_CACHE = 'washq-core-v6'` y `BUNDLES_CACHE = 'washq-bundles-v1'`, actualizar `CORE_ASSETS` (agregar `js/license.js` y `js/storage-idb.js`; quitar `/js/views/overview.js` y `/assets/xlsx.full.min.js`), y limpiar únicamente `washq-core-*` en `activate`.

#### 17. `master.html` (Modify)
*   **Type / Scope:** Consola Master Kodiquett (Fases 1 y 4).
*   **Proposed Changes:** Mostrar por sede el contador `deviceCount / maxDevices`, agregar un modal de gestión con acción **Liberar dispositivo** (`revokeDevice`), mantener cambios bidireccionales entre `express`, `pro` y `elite`, y mostrar texto de ayuda indicando que las sedes adicionales de Turbo (máx. 3 por `orgId`) y Full se registran en Master bajo el mismo `orgId`.

#### 18. `v2/wash.html`, `v2/index.html` y documentación `README.md` (Modify)
*   **Type / Scope:** Landings comerciales y documentación (Fase 4).
*   **Proposed Changes:** Actualizar las tarjetas de **WashQ Turbo** y **WashQ Full** para incluir la sincronización en vivo (PC + celular) y el cupo de dispositivos (`2 / 3 / 5`). Actualizar `README.md`, `api/README.md` y `js/README.md` con `/api/bundle`, `/api/sync`, `js/license.js` y `js/storage-idb.js`.

#### 19. `scripts/verify-plan-tiers.mjs` (Create)
*   **Type / Scope:** Suite de verificación ejecutable con `node --test` (Fases 1–4).
*   **Proposed Changes:** Automatizar pruebas con mocks de Supabase `fetch`: interoperabilidad Node `crypto.sign` → `globalThis.crypto.subtle.verify` (IEEE P1363), alteración de payload fail-closed, cupo de dispositivos (2/3/5) + `revokeDevice`, autorización `403/200` en `/api/bundle` y `/api/sync`, y LWW + borrado lógico en `/api/sync`.

### Verification Plan

*   **Static Analysis & Syntax Checks:**
    *   Ejecutar `node --check` sobre todos los `.js` en `api/`, `api/_bundles/`, `js/` y `sw.js`.
    *   Verificar contra preview/local que `GET /api/_bundles/turbo-bundle.js`, `GET /api/_bundles/full-bundle.js` y `GET /assets/xlsx.full.min.js` respondan HTTP `404`.
*   **Automated Scripted Tests (`node --test scripts/verify-plan-tiers.mjs`):**
    *   Firma Node ECDSA P-256 verificada con Web Crypto `crypto.subtle.verify`; alteración de 1 carácter en `plan` o `deviceId` falla verificación y cae a `express`.
    *   Cupo de dispositivos: 2 activaciones OK en Básico, 3ra retorna `403 MAX_DEVICES_REACHED`; tras `revokeDevice`, la 3ra retorna `200`.
    *   Autorización de `/api/bundle` y `/api/sync`: Básico recibe `403`, Turbo recibe `200` en `pro`/`sync` y `403` en `elite`, Full recibe `200` en todo.
    *   Sincronización LWW + `server_updated_at`: edición offline tardía no pierde visibilidad en `pull` y borrado lógico `deleted: true` se propaga entre equipos.
*   **Manual E2E / Offline Verification:**
    *   **CUJ 1 & 2 (Plan Básico offline):** activar sede de prueba (`AUTOS-CALI` o sede Básica), desconectar red, confirmar que `overview` y `xlsx` no existen en DevTools, alterar `IndexedDB` a `elite` y confirmar fail-closed; verificar Caja con 4 tarjetas + WhatsApp de 4 totales.
    *   **CUJ 3 (Migración `localStorage` → `IndexedDB` + Upgrade + Downgrade):** migrar sede existente sin pérdida de órdenes, subir a Turbo en `master.html` verificando recuperación de órdenes >7 días y carga de Resumen/Excel, y probar downgrade Turbo → Básico verificando purga de `washq-bundles-v1` y recarga limpia.
    *   **CUJ 4 (Vista en vivo Turbo/Full):** abrir la misma sede Turbo en 2 navegadores, crear y cobrar una orden offline en PC, reconectar y confirmar su aparición en el segundo dispositivo en ≤20 segundos.

--------------------------------------------------------------------------------

*Drafted with EGM*
