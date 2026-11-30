# Endurecimiento de Planes WashQ (Básico / Turbo / Full) y Control de Operarios desde Master

*   **Author:** Azula Dev
*   **Status:** Approved
*   **Date:** 2026-11-30

--------------------------------------------------------------------------------

## Overview

Este documento especifica las correcciones de seguridad, persistencia, sincronización offline-first, gobierno de operarios desde la Consola Master y operación en servidor local LAN para los tres planes comerciales de WashQ (**WashQ Básico / `express`**, **WashQ Turbo / `pro`** y **WashQ Full / `elite`**) sobre la base actual `v6.3.1`.

La arquitectura base —licencias firmadas con ECDSA P-256, base de datos local `IndexedDB` (`washq_db_v1`), entrega de módulos por plan (`/api/bundle`) y sincronización offline-first (`/api/sync`)— ya está desplegada en Vercel y Supabase, aún sin clientes activos en producción. Los endpoints operan en dos modos de persistencia: Supabase PostgREST en Vercel (producción) y archivos JSON locales (`data/licenses.json` y `data/sync_store.json`) cuando se ejecuta el servidor LAN `servidor_local.js`.

La adaptación responsive móvil avanzada (`css/main.css` y `master.html` para teléfonos compactos de `360px`–`430px`) se ejecutará como una segunda entrega independiente inmediatamente después de cerrar, probar y desplegar este endurecimiento funcional (`v6.4.0`), evitando acoplar parches críticos de seguridad y sincronización con una refactorización CSS transversal.

## The Problem

Una auditoría técnica de extremo a extremo detectó fallos concretos en cuatro frentes:

1. **Seguridad de sesión, roles y privacidad:**
   * Cambiar de rol en la interfaz (`setRole`) actualiza `localStorage`, pero no actualiza `IndexedDB` (`system.active_session`). Al recargar la página, un operario recupera acceso de Administrador sin ingresar PIN.
   * Las rutas internas (`switchView`) y las mutaciones en `settings.js` y `caja.js` no validan el rol activo (`admin` / `cajero` / `operario`).
   * Si un operario logueado es eliminado en otro equipo, el fallback `|| appState.washers[0]` en `comisiones.js` y `modals.js` muestra las ganancias privadas de un compañero.
2. **Sincronización, Dispositivo 2 y paginación en `/api/sync`:**
   * `syncClient.start()` solo arranca si `/api/licenses` responde `200` al iniciar sesión; si un equipo arranca sin conexión, nunca registra su listener `online`.
   * En un dispositivo nuevo (Turbo/Full), el Paso 1 (ingreso de código de sede) no descarga la lista real de operarios antes del Paso 2 (selección de perfil e ingreso de PIN), mostrando operarios demo por defecto (`DEFAULT_WASHERS`).
   * Abrir la sede demo (`CALI-01` / `cali-express`) en un segundo equipo siembra datos demo con `Date.now()` y los sube sobre la nube durante el bootstrap inicial.
   * El cursor único por `server_updated_at` en `/api/sync` puede omitir filas cuando `orders` se trunca en 500 registros o cuando varias filas de un batch upsert comparten exactamente el mismo `NOW()`. Además, `handlePushSupabase()` ejecuta hasta 2 llamadas PostgREST secuenciales por operación (N+1).
3. **Control de operarios en Plan Básico y Consola Master:**
   * Cada operario requiere su propio PIN individual de 4 dígitos, pero en Plan Básico el modelo comercial exige restringir la edición libre de operarios desde la app sin habilitar sincronización en nube de órdenes ni caja.
   * En `api/licenses.js` y `js/state.js` persiste un campo obsoleto `operario_pin` sin uso; `master.html` valida `cajeroPin` incluso en Plan Básico cuando el campo está oculto y no muestra un indicador visual cuando una sede está inactiva.
   * Renombrar el código de una sede (`newCode`) que ya tiene dispositivos activados o datos sincronizados invalida hashes de PIN, tokens firmados y cursores locales.
4. **Servidor LAN, caché y código residual:**
   * `servidor_local.js` no carga `.env` local; sin `LICENSE_SIGNING_PRIVATE_KEY`, el servidor genera una clave efímera en memoria que el navegador rechaza con `INVALID_SIGNATURE`.
   * Existen duplicación global de `resolvePaymentMethodName()`, fallback visual incompleto en `overview` cuando falta el bundle Turbo, reglas de encabezados mal ordenadas en `vercel.json`, recorte inicial de `DEFAULT_SERVICES` que deja a Plan Básico `mixto` sin SUV ni Taxi, código muerto de creación local de sedes (`#btnNuevaSede`, `#modalCreateTenant`, `openCreateTenantModal`, `saveNewTenant`) y un elemento muerto `#sidebarMeterPips`.

## Goals

*   Cerrar la escalación de privilegios en `setRole()`, aislar completamente el perfil de operario (sin fallback a compañeros) y aplicar guardas de rol en `switchView()`, `comisiones.js`, `settings.js` y `caja.js`.
*   Implementar el modelo de **Control en Master para Básico y autonomía en Turbo/Full**: en Plan Básico (`express`), Master administra hasta 3 operarios (`washers_config` en `washq_licenses`, almacenando solo `pinHash` e `id` inmutable con desactivación lógica) y la app los presenta en solo lectura (sin sincronización de órdenes ni caja); en Turbo (`pro`) y Full (`elite`), el Administrador de sede gestiona operarios en `comisiones.js` guardando `pinHash` sincronizado vía `/api/sync`.
*   Corregir el arranque offline de `syncClient`, la hidratación de operarios en Dispositivo 2 (`metaOnly: true`), la exclusión de semillas demo de `sync_queue`, la paginación determinista sin empates (`ts|id`) y el batch upsert sin N+1 en `api/sync.js`.
*   Habilitar carga de `.env` local y soporte de puerto efímero (`PORT=0`) en `servidor_local.js`, corregir el orden de encabezados en `vercel.json`, el manejo offline de subrecursos en `sw.js`, el catálogo inicial balanceado de Plan Básico `mixto` y las validaciones de `master.html`.
*   Ampliar `scripts/verify-plan-tiers.mjs` de 5 a **12 pruebas automatizadas** cubriendo cupos 2/3/5, downgrade en caliente, suspensión `inactive`, bloqueo `409` en `newCode`, paginación con empates de timestamp, `metaOnly`, paridad estática cliente-servidor y rutas protegidas en `servidor_local.js`.

## Non-Goals

*   Migrar datos históricos de clientes previos en producción (aún no hay clientes activos).
*   Habilitar sincronización en nube de órdenes, gastos o caja para **Plan Básico**.
*   Agregar reseteo remoto de operarios desde Master sobre `washq_sync_meta` para Turbo/Full en esta entrega (se difiere hasta existir demanda real en producción, evitando acoplamiento entre `api/licenses.js` y `washq_sync_meta`).
*   Ejecutar el rediseño responsive móvil completo de `css/main.css` y `master.html` en esta misma entrega (se ejecutará como pase dedicado posterior a `v6.4.0`).

## Open Questions

*   Ninguna. Todas las decisiones de contrato, seguridad y alcance quedaron cerradas tras las etapas de revisión.

## Critical User Journeys (CUJs)

### CUJ 1: Operarios controlados desde Master e ingreso en Plan Básico

*   **Given**: Una sede en Plan Básico (`express`, `mixto`) creada en `master.html` con PIN Admin y 3 operarios configurados con PIN individual (almacenados como `pinHash`).
*   **When**: El cliente activa el código de sede en Paso 1 en un dispositivo nuevo, inicia sesión como Administrador en Paso 2 y revisa la vista de Operarios y el modal de Nuevo Ingreso.
*   **Then**: La activación descarga los 3 operarios con `pinHash` sin habilitar `/api/sync`; los botones de crear, editar, pausar y eliminar operarios no aparecen ni responden; el catálogo inicial incluye 5 servicios balanceados (1 moto, 2 carros, 1 SUV, 1 taxi); y cada operario solo puede iniciar sesión o desbloquear pantalla con su propio PIN individual.

### CUJ 2: Cambio de rol sin escalación de privilegios al recargar

*   **Given**: Una sesión activa con "Recordar sesión en este equipo" iniciada como `admin`.
*   **When**: El usuario cambia de perfil a `operario` desde el selector superior y recarga el navegador inmediatamente.
*   **Then**: `setRole()` espera la escritura en `IndexedDB` (`system.active_session`) antes de liberar la vista; tras recargar, la app abre directamente en el perfil `operario` (jamás en `admin`) y bloquea el acceso a las vistas `caja`, `config` y `overview`.

### CUJ 3: Primer ingreso de operario en Dispositivo 2 y sincronización tras arranque offline (Turbo / Full)

*   **Given**: Una sede Turbo (`pro`) o Full (`elite`) con órdenes reales y operarios personalizados ya sincronizados en la nube desde el PC (Dispositivo 1).
*   **When**: Un operario abre un celular nuevo (Dispositivo 2) e ingresa el código en Paso 1; en paralelo, el PC arranca sin internet, registra una orden y luego recupera conexión.
*   **Then**: En Paso 1 el Dispositivo 2 ejecuta `pull` con `metaOnly: true` (sin guardar cursor) y muestra los operarios reales de la sede en Paso 2 (nunca `DEFAULT_WASHERS`); las semillas locales nunca entran a `sync_queue` ni sobrescriben la nube; y el PC sincroniza automáticamente al recuperar internet sin omitir registros en páginas > 500 filas.

### CUJ 4: Downgrade, suspensión y bloqueo de renombrado desde Consola Master

*   **Given**: Una sede Full (`elite`) ya activada en al menos un dispositivo en `master.html`.
*   **When**: El operador de KodiQuett intenta cambiar el código (`newCode`), luego cambia el plan a Básico (`express`) o cambia el estado a `inactive`.
*   **Then**: El cambio de `newCode` se rechaza con HTTP `409 CODE_LOCKED_AFTER_ACTIVATION` (preservando hashes, tokens y cursores); la sede inactiva muestra el badge `Inactivo` en la tabla; y el token previo recibe HTTP `403` en la siguiente petición a `/api/bundle` y `/api/sync`.

### CUJ 5: Operación en servidor LAN (`servidor_local.js`)

*   **Given**: Un equipo local con `LICENSE_SIGNING_PRIVATE_KEY` definida en `.env` ejecutando `servidor_local.js`.
*   **When**: Un usuario inicia sesión con su código de sede en `localhost` o LAN, o intenta descargar `/api/_bundles/turbo-bundle.js` o `/data/licenses.json`.
*   **Then**: El servidor carga `.env`, firma con la clave configurada y el navegador valida el token sin error `INVALID_SIGNATURE`; las peticiones directas a `/api/_bundles/*` responden `404` y a `/data/*` responden `403`.

## Technical Plan (Architecture)

El endurecimiento se apoya en cuatro contratos técnicos sobre la arquitectura existente sin dependencias externas:

### 1. Gobierno de Operarios y Hashing Unificado por Plan

```text
  PLAN BÁSICO (express) — Exclusivamente local         PLAN TURBO / FULL (pro / elite) — Sync activo
  ============================================         =============================================
  master.html -> POST /api/licenses                    App Admin -> IndexedDB -> POST /api/sync (push)
       |  (washers_config: máx 3, solo pinHash)                        |
       v                                                               v
  public.washq_licenses.washers_config                 public.washq_sync_meta.payload.washers (pinHash)
       |                                                               |
       | (solo en activateDevice)                                      +--> Otros equipos (pull /api/sync)
       v
  App Básica: washers en SOLO LECTURA
  (oculta y bloquea Crear/Editar/Pausar/Eliminar)
```

*   **Hashing único reutilizado:** tanto `api/_crypto.js` (`hashPin`) como `js/license.js` (`hashPinClient`) se reutilizan sin duplicar funciones criptográficas, calculando el hash de operario como `hashPin(code, `${washerId}:${pin}`)` (con `.trim()` y `String()` en ambos lados).
*   **Almacenamiento seguro sin texto plano:** `washq_licenses.washers_config` (solo Plan Básico) y `washq_sync_meta.payload.washers` (Turbo/Full) almacenan exclusivamente `pinHash`, nunca `pin` en texto plano. En `master.html`, al editar un operario Básico, si el campo PIN queda vacío se conserva el `pinHash` previo; si se ingresa un PIN nuevo de 4 dígitos, se recalcula `pinHash`. Cada operario tiene `id` inmutable y se desactiva lógicamente (`active: false`) para no romper referencias históricas de comisiones.
*   **Entrega protegida:** `washers` (con `pinHash`) se entrega únicamente en la respuesta de `POST /api/licenses` (`action: 'activateDevice'`), nunca en el endpoint público `GET /api/licenses?tenant=CODE`. Se deja de leer/escribir el campo obsoleto `operario_pin` (manteniendo la columna nullable en SQL para rollback seguro).
*   **Validación completa en cliente:** `validateWasherPin(tenantCode, washer, enteredPin)` se invoca en los tres puntos de acceso de operario: `submitAuthLogin()`, `submitUnlockPin()` y `confirmSwitchToOperario()` (con respaldo temporal a `washer.pin` solo si un registro local antiguo aún no tiene `pinHash`).

### 2. Integridad de Sesión, Guardas de Rol y Catálogo

*   **Persistencia asíncrona en `setRole()`:** `setRole()` pasa a ser `async`, espera (`await`) el commit de `persistActiveSession()` en `IndexedDB` (fuente única de verdad) cuando existe sesión activa, y deja de ejecutar `saveToStorage()` (`type: 'full'`).
*   **Aislamiento de operario y guardas de rol:** se elimina el fallback `|| appState.washers[0]` en `comisiones.js` y `modals.js`; si el operario logueado deja de existir, se cierra su sesión mostrando un aviso. `switchView()` redirige a `patio` ante vistas no autorizadas por rol; las mutaciones en `comisiones.js` (si `!allowWasherEdit` o `!admin`), `settings.js` (si `!admin`) y `caja.js` (si `operario`) retornan temprano con notificación toast. `applyRoleInterfaceRestrictions()` respeta `allowWasherEdit` al mostrar `#btnAddNewWasher`.
*   **Catálogo inicial balanceado:** se reordenan los primeros 5 ítems de `DEFAULT_SERVICES` en `js/config.js` (`s_m1`, `s_c1`, `s_c2`, `s_suv1`, `s_t1`) para que el recorte `.slice(0, maxServices)` de Plan Básico `mixto` incluya moto, carro, SUV y taxi sin condicionales adicionales. En `selectVehicleType()`, si no existen servicios para el tipo elegido, se limpia `selectedServiceId = null` y se muestra un estado vacío.

### 3. Sincronización Offline-First, Paginación Determinista y Batch Upsert

```text
  Paso 1 (submitTenantCode)
    |--> POST /api/licenses (activateDevice) -> signedToken + washers (si Básico)
    |--> Si allowCloudSync === true:
           POST /api/sync { action: 'pull', since: '', metaOnly: true }
           -> Hidrata meta/washers sobre createDefaultAppState(tenant) SIN guardar nextCursor

  Al iniciar sesión (executeLoginSuccess)
    |--> loadAuthorizedBundles() -> syncClient.start() SIEMPRE (aun arrancando offline)
    |--> Semillas iniciales (createDefaultAppState / seedInitialOrders) NO entran a sync_queue
    |--> Primer ciclo: drena push (solo mutaciones reales del usuario) -> pull paginado (ts|id)
```

*   **Cursor compuesto determinista (`ts|id`):** en `api/sync.js` (`handlePullSupabase` y `handlePullLocal`), las consultas sobre `washq_sync_orders` y `washq_sync_expenses` ordenan por `ORDER BY server_updated_at ASC, id ASC` y utilizan un cursor escalar compuesto `"{isoTimestamp}|{id}"` (compatible con `since: ''` inicial). Si `hasMore === true`, el filtro de la siguiente página aplica `(server_updated_at > ts) OR (server_updated_at = ts AND id > lastId)`, eliminando tanto la omisión de filas como los bucles infinitos ante empates de `NOW()` sin requerir cambios de esquema SQL.
*   **Batch Upsert sin N+1 (`handlePushSupabase`):** se agrupan las `ops` por `entityType` (`meta`, `order`, `expense`), se deduplican en memoria por `(entityType, id)` conservando el mayor `client_updated_at` (evitando error SQL `21000`), se consultan los `client_updated_at` existentes en lotes de máximo 50 IDs (evitando `414 URI Too Long`, y consultando `washq_sync_meta` directamente por `tenant_code=eq.<CODE>`), se resuelve LWW en memoria y se envía un único `POST` batch por tabla escalonando `server_updated_at = new Date(Date.now() + i).toISOString()`.
*   **Hidratación segura en Paso 1:** al escribir `washers` en `IndexedDB` durante `submitTenantCode()`, siempre se construye el registro `meta` sobre `createDefaultAppState(tenant)` (evitando `meta` parcial con campos `undefined`), y `loadFromStorage()` filtra claves `undefined` antes de fusionar con `freshBase`. Si `metaOnly: true` falla sin red en Dispositivo 2, el flujo continúa a Paso 2 con caché local.

### 4. Servidor LAN, Reglas de Master y Caché PWA

*   **`servidor_local.js`:** carga un archivo `.env` local si existe (respetando precedencia de `process.env`, ignorando comentarios `#` y comillas envolventes) e imprime un aviso en consola si falta `LICENSE_SIGNING_PRIVATE_KEY`. Soporta `process.env.PORT` (incluyendo `PORT=0` para pruebas), `WASHQ_NO_OPEN=1` para suprimir apertura automática del navegador y guarda `require.main === module` exportando `{ server }`.
*   **Reglas firmes en Master:** `editTenant` rechaza `newCode` con HTTP `409 CODE_LOCKED_AFTER_ACTIVATION` si la sede ya tiene dispositivos registrados o datos sincronizados; `createTenant` rechaza con HTTP `403 MAX_TENANTS_REACHED` si el `orgId` ya alcanzó `MAX_TENANTS_BY_PLAN[plan]`; `master.html` omite validar `cajeroPin` en `express` y muestra el badge `Inactivo` en la tabla.
*   **Caché y limpieza:** `vercel.json` separa el catch-all con negative lookahead `/((?!api/).*)` de `/api/(.*)` (`Cache-Control: private, no-store`); `sw.js` devuelve `Response.error()` ante subrecursos offline fallidos y preserva `washq-bundles-v1` también en `isLocalhost`; se eliminan `resolvePaymentMethodName()` duplicado, `#btnNuevaSede`, `#modalCreateTenant`, `#sidebarMeterPips` y funciones muertas.

## Alternatives Considered

### Alternativa A: Sincronizar operarios y órdenes de Plan Básico vía `/api/sync`

*   **Pros:** Unifica el modelo de datos entre los 3 planes sin agregar `washers_config` en `washq_licenses`.
*   **Cons:** Elimina la separación comercial entre Plan Básico (exclusivamente local) y Plan Turbo/Full (sincronización PC + celular) y aumenta el consumo de base de datos en el plan de entrada.
*   **Rechazada por el autor:** Plan Básico debe mantenerse exclusivamente local para datos operativos (órdenes, caja y gastos) y no habilitar `/api/sync`.

### Alternativa B: Mantener un PIN único compartido (`operario_pin`) en Master para todos los operarios

*   **Pros:** Permite cambiar una sola clave desde Master con mínima interfaz.
*   **Cons:** Rompe la privacidad entre operarios porque cualquier operario puede ingresar al perfil de un compañero y ver sus comisiones e historial.
*   **Rechazada por el autor:** cada operario debe tener su propio PIN personal de 4 dígitos.

### Alternativa C: Exponer `GET /api/licenses?action=devPublicKey` con par efímero en memoria para `servidor_local.js`

*   **Pros:** Evita configurar `.env` al correr el servidor local.
*   **Cons:** El par efímero invalida todos los tokens offline en `IndexedDB` cada vez que se reinicia el PC, y aceptar una clave pública por HTTP sobre redes privadas RFC 1918 debilita el pinning de firmas en el cliente.
*   **Rechazada por análisis:** cargar `.env` en `servidor_local.js` es más simple, persistente entre reinicios y no debilita la verificación en cliente.

### Alternativa D: Agregar reseteo remoto de PIN de operarios (`listTenantWashers` / `resetWasherPin`) en Master sobre `washq_sync_meta` para Turbo/Full

*   **Pros:** Permite al soporte de KodiQuett cambiar PINs de operarios en Turbo/Full sin intervención del Admin de sede.
*   **Cons:** Acopla `api/licenses.js` con las tablas de sincronización (`washq_sync_meta` y `data/sync_store.json`) y, al sobrescribir el documento completo `meta` vía LWW, arriesga revertir cambios offline recientes de servicios o tarifas.
*   **Rechazada por análisis (YAGNI):** sin clientes activos en producción y con edición nativa sincronizada por el Admin en Turbo/Full, se difiere hasta que exista demanda real.

### Alternativa E: Secuencia SQL `sync_seq` + triggers o RPCs en Postgres para paginación y LWW

*   **Pros:** Elimina empates de timestamp a nivel de motor de base de datos.
*   **Cons:** Añade columnas, secuencias, triggers y funciones SQL que deben replicarse también en `data/sync_store.json` local.
*   **Rechazada por análisis:** el cursor compuesto `ts|id` sobre columnas ya existentes (`server_updated_at`, `id`) más el escalonamiento `Date.now() + i` y deduplicación en memoria resuelven el problema sin cambios de esquema.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   Ninguna tabla nueva (`washers_config`) ni respuesta pública expone PINs de operarios en texto plano; todos se almacenan y comparan como `pinHash` (`SHA-256` con sal por sede y `washerId`).
    *   *Modelo de amenaza offline (PINs de 4 dígitos):* la verificación de PIN de 4 dígitos en cliente offline es un control de privacidad operativa entre perfiles dentro del negocio (evita accesos accidentales entre operarios o cajero), no una defensa criptográfica contra un atacante con acceso físico a DevTools/IndexedDB. Asimismo, el `signedToken` autoriza por sede/dispositivo en `/api/sync`, por lo que el aislamiento de vistas por rol dentro de un mismo equipo es un control de interfaz.
    *   `setRole()` espera la escritura en `IndexedDB` antes de continuar para cerrar la escalación de privilegios al recargar la página.
*   **Performance & Latency:**
    *   `handlePushSupabase()` reduce un lote de 200 operaciones deduplicadas a un máximo de 6–9 llamadas PostgREST (chunks de ≤50 IDs + 1 upsert batch por entidad), diseñado para mantenerse por debajo del límite de 10 s de Vercel Hobby (sujeto a validación con lote real de 200 ops). `ops` se limita a máximo 200 elementos por petición.
    *   `setRole()` deja de disparar escritura completa (`type: 'full'`) en `IndexedDB`.
*   **Rollout & Rollback:**
    *   *Rollout:* ejecutar la migración SQL aditiva (`ALTER TABLE public.washq_licenses ADD COLUMN IF NOT EXISTS washers_config jsonb not null default '[]'::jsonb;`), desplegar Vercel y publicar `CORE_CACHE = 'washq-core-v6.4.0'` preservando `washq-bundles-v1`.
    *   *Rollback:* la columna `operario_pin` se conserva nullable (sin `DROP COLUMN`) y `validateWasherPin()` mantiene respaldo temporal a `washer.pin` legacy, por lo que revertir el despliegue en Vercel (`git revert`) y subir `CORE_CACHE` restaura el comportamiento anterior sin pérdida de datos ni migración destructiva.

--------------------------------------------------------------------------------

## Detailed Implementation Plan

Plan unificado de archivos para el endurecimiento funcional (`v6.4.0`: **Bloque 1: P0**, **Bloque 2: P1 + Control Master Básico + Limpieza**, **Bloque 3: 12 Pruebas Automatizadas**). El pase de adaptación responsive móvil (`.auth-viewport` `100dvh`, `@media (max-width: 480px)`, `.card-top-bar`, `touch-action: manipulation`, `@media (hover: hover)` y `master.html` `<= 640px`) se ejecutará como **Entrega 2** separada tras validar `v6.4.0`.

### Target Files to Create/Modify

#### 1. `docs/supabase_licenses_schema.sql` (Modify)
*   **Type / Scope:** Esquema SQL Supabase.
*   **Proposed Changes:** Agregar `washers_config jsonb not null default '[]'::jsonb` a `public.washq_licenses` vía `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Conservar `operario_pin` nullable sin `DROP COLUMN` para rollback seguro.

#### 2. `api/_crypto.js` (Modify)
*   **Type / Scope:** Utilidad criptográfica Node 18+.
*   **Proposed Changes:** Asegurar normalización `.trim()` y `String(...)` en `hashPin(code, pin)` (reutilizada para operarios pasando `pin = "${washerId}:${rawPin}"` sin crear funciones duplicadas).

#### 3. `api/licenses.js` (Modify)
*   **Type / Scope:** Endpoint Serverless de Licencias y Master.
*   **Proposed Changes:**
    *   Soportar `washersConfig` (`washers_config`) en `rowToTenant`, `tenantToRow`, `createTenant` y `editTenant`: máximo 3 elementos en `express`, cada uno con `{ id, name, phone, active, pinHash }` (defaults `phone: ''`, `active: true`; `id` autogenerado `w_<idx>` si no se envía; validación HTTP `400 INVALID_WASHERS_CONFIG` si supera 3, falta `name` o un PIN nuevo no cumple `/^\d{4}$/`; en `editTenant`, si `pin` viene vacío para un `id` existente se preserva su `pinHash` previo).
    *   En `POST activateDevice`: incluir `washers: [{ id, name, phone, active, pinHash }]` para sedes `express` (jamás texto plano; nunca incluir `washers` en `GET /api/licenses?tenant=CODE`). Dejar de leer/devolver `operarioPin` / `operarioPinHash`.
    *   En `editTenant` cuando cambia `newCode`: verificar si existen dispositivos en `washq_devices` (o `store.devices[originalCode]`) o registros en `washq_sync_*`; si existen, rechazar con HTTP `409 { ok: false, errorCode: 'CODE_LOCKED_AFTER_ACTIVATION' }`; si la sede no tiene uso, permitir el renombrado.
    *   En `createTenant`: validar `orgId` contra `MAX_TENANTS_BY_PLAN[plan]` (importado de `api/_crypto.js`); si ya alcanzó el límite, rechazar con HTTP `403 { ok: false, errorCode: 'MAX_TENANTS_REACHED' }`.

#### 4. `api/sync.js` (Modify)
*   **Type / Scope:** Endpoint Serverless de Sincronización.
*   **Proposed Changes:**
    *   En `action: 'pull'`: soportar `metaOnly: true` (misma autenticación `X-WashQ-License` y plan `pro`/`elite`), respondiendo `{ ok: true, meta, orders: [], expenses: [], hasMore: false, nextCursor: '', serverTime }` sin consultar `orders` ni `expenses`.
    *   Implementar cursor compuesto determinista `ts|id` en `handlePullSupabase()` y `handlePullLocal()` con `ORDER BY server_updated_at ASC, id ASC` y filtro `or=(server_updated_at.gt.<ts>,and(server_updated_at.eq.<ts>,id.gt.<id>))` (consultando `limit + 1` para calcular `hasMore` y tomando el mínimo `ts|id` entre las tablas truncadas).
    *   Optimizar `handlePushSupabase()`: deduplicar `ops` en memoria por `(entityType, id)` conservando el mayor `client_updated_at`; consultar `washq_sync_meta` por `tenant_code=eq.<CODE>`, y `orders`/`expenses` en chunks de máximo 50 IDs (`id=in.(...)`); resolver LWW en memoria; ejecutar un único `POST` batch upsert por tabla escalonando `server_updated_at = new Date(Date.now() + i).toISOString()`.

#### 5. `servidor_local.js` (Modify)
*   **Type / Scope:** Servidor HTTP LAN sin dependencias.
*   **Proposed Changes:** Agregar parser mínimo de `.env` local al inicio (respetando precedencia de `process.env`, ignorando `#` y removiendo comillas envolventes); imprimir aviso en consola si falta `LICENSE_SIGNING_PRIVATE_KEY`; leer `PORT = Number(process.env.PORT ?? 3050)`; omitir apertura del navegador si `process.env.WASHQ_NO_OPEN === '1'` o `PORT === 0`; envolver `server.listen(...)` en `if (require.main === module)` exportando `{ server }`; actualizar cabecera a *"WashQ / KodiQuett"*.

#### 6. `vercel.json` (Modify)
*   **Type / Scope:** Configuración de despliegue y caché Vercel.
*   **Proposed Changes:** Cambiar la regla general `/(.*)` a negative lookahead `/((?!api/).*)` y declarar una regla explícita `/api/(.*)` con `Cache-Control: private, no-store`.

#### 7. `js/config.js` (Modify)
*   **Type / Scope:** Configuración de planes, catálogo y versión.
*   **Proposed Changes:** Agregar `allowWasherEdit: false` en `PLAN_TIERS.express` y `allowWasherEdit: true` en `PLAN_TIERS.pro` y `PLAN_TIERS.elite`. Reordenar los primeros 5 ítems de `DEFAULT_SERVICES` a `s_m1`, `s_c1`, `s_c2`, `s_suv1`, `s_t1`. Actualizar `WASHQ_APP_VERSION = 'v6.4.0'`, `WASHQ_BUILD_DATE = '30-Nov-2026'` y `WASHQ_CACHE_ID = 'washq-core-v6.4.0'`.

#### 8. `js/license.js` (Modify)
*   **Type / Scope:** Verificador ECDSA, hashing de PINs y cargador de bundles.
*   **Proposed Changes:** Normalizar entradas con `String(...).trim()` en `hashPinClient(code, pin)` y alinear fallback de versión con `WASHQ_APP_VERSION`.

#### 9. `js/components/modals.js` (Modify)
*   **Type / Scope:** Cambio de rol y restricciones de interfaz.
*   **Proposed Changes:**
    *   Convertir `setRole()` a `async`, esperar (`await`) `persistActiveSession(...)` cuando exista sesión en `IndexedDB` (fuente de verdad) y eliminar la llamada a `saveToStorage()`.
    *   Eliminar el fallback `appState.washers[0]` en `setRole()` (`modals.js:127`) y `confirmSwitchToOperario()` (`modals.js:79`).
    *   En `confirmSwitchToOperario()`: validar PIN mediante `await validateWasherPin(activeTenant.code, washer, enteredPin)`.
    *   En `applyRoleInterfaceRestrictions()` (`modals.js:255`): mostrar `#btnAddNewWasher` solo si `role === 'admin' && plan.allowWasherEdit !== false`.

#### 10. `js/state.js` (Modify)
*   **Type / Scope:** Estado global, autenticación y persistencia.
*   **Proposed Changes:**
    *   Agregar `validateWasherPin(tenantCode, washer, enteredPin)` reutilizando `hashPinClient(tenantCode, `${washer.id}:${enteredPin}`)` contra `washer.pinHash` (con fallback legacy a `washer.pin`).
    *   Actualizar `submitAuthLogin()` (`state.js:630,651-652`) y `submitUnlockPin()` (`state.js:845-846`) para usar `await validateWasherPin(...)` y eliminar `DEFAULT_WASHERS` en `submitAuthLogin()` para sedes no demo.
    *   En `submitTenantCode()`: para Plan Básico (`allowWasherEdit === false`), hidratar `washers` recibidos de `activateDevice` construyendo `meta` completo sobre `createDefaultAppState(tenant)` (nunca `meta` parcial); para Turbo/Full, llamar `POST /api/sync` con `{ action: 'pull', since: '', metaOnly: true }` sin guardar `nextCursor` (si falla offline, continuar a Paso 2 con caché local).
    *   En `loadFromStorage()`: omitir claves `undefined` al fusionar `parsed` sobre `freshBase`, y marcar escrituras de semillas iniciales (`seedInitialOrders`) con `{ type: 'full', skipSyncQueue: true }` (soportado en `js/storage-idb.js`) para que nunca entren a `sync_queue`.
    *   En `loadTenantWashersForPicker()`: en sedes no demo sin operarios locales ni remotos, mostrar el aviso *"Pide al Administrador iniciar sesión primero en este equipo"* sin inyectar `DEFAULT_WASHERS`.
    *   En `executeLoginSuccess()`: invocar `window.WashQBundles?.pro?.syncClient?.start()` inmediatamente tras `loadAuthorizedBundles()` y evitar doble `activateDevice` si acaba de ejecutarse en `submitTenantCode()`.
    *   En `checkSystemLicenseWithServer()`: sincronizar `washers` desde `activateDevice` en Plan Básico y eliminar referencias a `operarioPin` / `operarioPinHash`.
    *   Retirar `openCreateTenantModal()`, `saveNewTenant()`, `quickLoginLastTenant()` y `updateOperarioPinHint()` junto con sus 2 llamadas en `selectLoginRole()` (`state.js:586`) y `onAuthWasherSelectChange()` (`state.js:609`).

#### 11. `js/storage-idb.js` y `api/_bundles/turbo-bundle.js` (Modify)
*   **Type / Scope:** Cola de persistencia local y cliente de sincronización.
*   **Proposed Changes:**
    *   `js/storage-idb.js`: soportar `hint.skipSyncQueue === true` en `enqueueSave()` para que las semillas iniciales nunca entren a `sync_queue`.
    *   `api/_bundles/turbo-bundle.js`: en `syncClient.runSyncCycle()`, drenar `push` (solo mutaciones reales en `sync_queue`) y luego ejecutar `pull` paginado con cursor `ts|id` hasta `hasMore === false`, eliminando el `bootstrap push` basado en semillas demo; alinear fallback de versión con `WASHQ_APP_VERSION`.

#### 12. `js/app.js`, `js/views/historial.js`, `js/components/orders.js`, `js/views/comisiones.js`, `js/views/settings.js`, `js/views/caja.js` (Modify)
*   **Type / Scope:** Vistas operativas y guardas de rol.
*   **Proposed Changes:**
    *   `js/app.js`: en `switchView()`, redirigir a `patio` si `operario` intenta abrir `caja`/`config`/`overview` o `cajero` intenta abrir `config`; en `renderAllViews()`, invocar `switchView('patio')` si falta `renderOverview`; preservar `washq-bundles-v1` en limpieza `localhost`; registrar `./sw.js?v=6.4.0` y actualizar fallbacks de versión.
    *   `js/views/historial.js`: eliminar `resolvePaymentMethodName()` duplicado.
    *   `js/components/orders.js`: en `selectVehicleType()`, limpiar `appState.selectedServiceId = null` y mostrar estado vacío cuando `services.length === 0`.
    *   `js/views/comisiones.js`: quitar fallback `|| appState.washers[0]` (si no existe el operario, mostrar toast y llamar `logoutTenant()` sin confirmación); ocultar controles de edición/alta cuando `allowWasherEdit === false` y añadir guarda de bloqueo con toast en `openNewWasherModal`, `openEditWasherModal`, `saveWasher`, `deleteWasher` y `toggleWasherActive`; en `saveWasher()` (Turbo/Full), calcular `washer.pinHash = await hashPinClient(activeTenant.code, `${washer.id}:${pin}`)` y eliminar `washer.pin`.
    *   `js/views/settings.js`: exigir `appState.currentRole === 'admin'` (toast + `return`) en mutaciones de servicios, métodos de pago y configuración; aplicar filtro `washType` en `openEditServiceModal()`; retirar `resetDemoData()` sin uso.
    *   `js/views/caja.js`: exigir `appState.currentRole === 'admin' || appState.currentRole === 'cajero'` (toast + `return`) en `saveExpense()`, `deleteExpense()` y mutaciones de categorías.

#### 13. `master.html`, `index.html`, `sw.js` (Modify)
*   **Type / Scope:** Consola Master, Shell PWA y Service Worker.
*   **Proposed Changes:**
    *   `master.html`: agregar hasta 3 filas de operarios (`Nombre` + `PIN 4 dígitos` opcional al editar + toggle `Activo`) en Crear/Editar para Plan `express`; omitir validación de `cajeroPin` cuando `plan === 'express'`; mostrar badge `Inactivo` en la tabla cuando `status !== 'active'`.
    *   `index.html`: retirar `#btnNuevaSede`, `#modalCreateTenant` y `#sidebarMeterPips`; actualizar textos hardcoded (`v6.4.0`, `30-Nov-2026`, `washq-core-v6.4.0`, quitar *"Plan Élite"*); preservar `washq-bundles-v1` en limpieza `localhost`.
    *   `sw.js`: actualizar `CORE_CACHE = 'washq-core-v6.4.0'`; preservar `washq-bundles-v1` también en `isLocalhost` (`sw.js:22`); devolver `Response.error()` para subrecursos offline fallidos.

#### 14. `scripts/verify-plan-tiers.mjs` (Modify)
*   **Type / Scope:** Suite de pruebas automatizadas (`node --test`).
*   **Proposed Changes:** Añadir 7 pruebas (total 12):
    1. Cupos completos en `pro` (3) y `elite` (5) con `403 MAX_DEVICES_REACHED` en equipo 4 y 6.
    2. Downgrade en caliente (`elite -> express`) verificando `403 PLAN_INSUFFICIENT` con el token previo en `/api/bundle` y `/api/sync`.
    3. Suspensión (`status: 'inactive'`) verificando `403 TENANT_INACTIVE` en `activateDevice`, `/api/bundle` y `/api/sync`.
    4. Bloqueo de `newCode` (`409 CODE_LOCKED_AFTER_ACTIVATION`) cuando existen dispositivos activados, y éxito en sede sin uso + `403 MAX_TENANTS_REACHED` en `createTenant`.
    5. Paginación determinista `ts|id` en `/api/sync` con 505 órdenes compartiendo el mismo timestamp `T1` + 2 gastos en `T2 > T1` (`limit: 500`), comprobando que página 2 entrega exactamente las 5 órdenes restantes sin omisiones ni bucles, además de prueba de `metaOnly: true` y deduplicación en `push`.
    6. Paridad estática entre `js/config.js`, `js/license.js` y `api/_crypto.js` (`maxDevices`, `maxTenants`, `maxWashers`, `PUBLIC_KEY_JWK` vs `WASHQ_LICENSE_PUB_JWK`, 5 primeros ítems de `DEFAULT_SERVICES`), ausencia de `resolvePaymentMethodName` duplicado y verificación de `washers_config` con `pinHash` (sin `pin` en texto plano ni exposición en `GET` público).
    7. Verificación HTTP de `servidor_local.js` en puerto efímero (`PORT=0`, `WASHQ_NO_OPEN=1`) comprobando `404` en `/api/_bundles/turbo-bundle.js` y `403` en `/data/licenses.json` y `/servidor_local.js`.

### Verification Plan

*   **Static Analysis & Syntax Checks:** `node --check` en todos los `.js` de `api/`, `api/_bundles/`, `js/`, `servidor_local.js` y `sw.js`, más validación JSON de `vercel.json`.
*   **Automated Scripted Tests:** `node --test scripts/verify-plan-tiers.mjs` — **12/12 pruebas pasando**.
*   **Manual E2E Smoke Check:** validar en navegador CUJ 1 (Básico con 3 operarios desde Master en solo lectura + 5 servicios balanceados), CUJ 2 (cambio `admin -> operario` + recarga sin escalación) y CUJ 3 (Dispositivo 2 Turbo/Full cargando operarios reales en Paso 1).

--------------------------------------------------------------------------------

*Drafted with EGM*
