# WashQ Básico (`express`) — Preparación Comercial Offline sobre v6.5.0

*   **Author:** Azula Dev
*   **Status:** Approved
*   **Date:** 2026-12-07

--------------------------------------------------------------------------------

## Overview

Este documento define las modificaciones mínimas y controladas sobre **WashQ `v6.5.0`** para dejar el plan **WashQ Básico (`express`)** listo para venta comercial real. El producto final es una PWA instalable que opera 100% sin conexión a internet tras su activación inicial, en **una sola sede** y **un solo dispositivo autorizado (`maxDevices: 1`)**, operada exclusivamente por el **Administrador** del autolavado.

La base actual ya incluye licencias firmadas ECDSA P-256, almacenamiento local en IndexedDB, Service Worker con doble caché y aislamiento de bundles `pro`/`elite`. Esta entrega cierra únicamente las brechas pendientes del plan Básico (límite de 1 equipo, modo solo Administrador, operarios sin PIN gestionados desde Consola Master, Backup/Restauración JSON offline en el núcleo respetando topes comerciales, y eliminación total de la sede demo `CALI-01` y credenciales de prueba) sin alterar la arquitectura ni los permisos de **Turbo** y **Full**.

## The Problem

Hoy WashQ Básico (`v6.5.0`) no cumple las condiciones mínimas de entrega comercial por cinco fallos concretos en el código actual:

1. **Cupo de equipos desalineado:** Permite `2` dispositivos en lugar de `1` (y [api/licenses.js](file:///f:/CarWash/api/licenses.js#L723) prioriza `max_devices` guardado en BD sobre el tope del plan).
2. **Interfaz multi-rol heredada:** En Básico todavía se muestra el selector de perfiles, se permite iniciar sesión como Operario y permanece visible el botón *"Cambiar usuario"* en el header, pese a que el plan Básico es solo para el Administrador.
3. **Operarios con PIN obligatorio y desincronización al vaciar lista:** [master.html](file:///f:/CarWash/master.html) y [api/licenses.js](file:///f:/CarWash/api/licenses.js#L185-L199) exigen un PIN de 4 dígitos por cada operario de Básico aunque los operarios no inician sesión; además, si Master elimina todos los operarios (`[]`), la app conserva los anteriores en IndexedDB.
4. **Backup JSON bloqueado para Básico y con fallos en restauración:** `allowBackup` está en `false` para `express` y la lógica vive dentro de [api/_bundles/turbo-bundle.js](file:///f:/CarWash/api/_bundles/turbo-bundle.js#L578-L666) (inaccesible para Básico). Además, `importBackupJSON` llama a un método inexistente (`syncClient.scheduleSyncSoon`), no crea respaldo previo de seguridad y permite evadir los topes comerciales u operarios de Master editando el archivo JSON.
5. **Datos y credenciales demo activos en producción:** `CALI-01`, `DEFAULT_WASHERS`, `seedInitialOrders` y fallbacks silenciosos de PIN (`1234`, `0000`, `1111`) siguen presentes en [js/config.js](file:///f:/CarWash/js/config.js), [js/state.js](file:///f:/CarWash/js/state.js), [api/licenses.js](file:///f:/CarWash/api/licenses.js) y [data/licenses.json](file:///f:/CarWash/data/licenses.json).

## Goals

*   **Cupo estricto de 1 dispositivo (`maxDevices: 1`)** para Plan Básico en frontend, backend, Consola Master y BD (sin permitir que filas antiguas con `max_devices = 2` evadan el tope).
*   **Modo exclusivo Administrador en Plan Básico:** tras ingresar el código de sede, pasar directo al ingreso de PIN del Administrador (sin tarjetas de perfil, sin Cajero, sin login de Operario y sin botón interactivo de cambio de rol).
*   **Operarios sin PIN gestionados solo desde Master:** hasta 3 operarios con `nombre`, `celular` (opcional) y `activo` creados/editados únicamente en [master.html](file:///f:/CarWash/master.html), sincronizados incluso cuando la lista queda vacía (`[]`), y usados en la app solo para asignar órdenes y liquidar comisiones (`allowWasherEdit: false`).
*   **Backup y Restauración JSON en el núcleo offline (`allowBackup: true`):** ejecutable por el Administrador desde Ajustes sin internet, con validación de formato, confirmación explícita, respaldo previo automático en IndexedDB, opción de descargar y compartir (Web Share API con fallback a descarga), cero secretos/tokens en el archivo, preservación obligatoria de los operarios de Master en Básico y cumplimiento estricto de topes (`5` servicios, `2` métodos de pago, `5` categorías).
*   **Operación 100% local sin red en Básico:** cero llamadas a `/api/sync`, `/api/bundle` ni `listOrgTenants` cuando `allowCloudSync` y `allowMultiSede` son `false`.
*   **Limpieza total de `CALI-01` y credenciales de prueba:** eliminar `CALI-01`, `DEFAULT_WASHERS`, `seedInitialOrders` y fallbacks silenciosos de PIN (`1234`/`0000`/`1111`), purgando además `CALI-01` de navegadores que la tenían en caché.
*   **Cero regresiones en Turbo y Full:** mantener intactos sus permisos, roles, bundles, sincronización y pruebas automatizadas (actualizando la suite para no depender de `CALI-01` y añadiendo pruebas de regresión para Básico).

## Non-Goals

*   Migración de hosting o base de datos a **Cloudflare Pages + Functions + D1** bajo subdominio (queda para una fase posterior independiente).
*   Cambios en precios, permisos, roles o arquitectura de bundles de **Turbo** y **Full**.
*   Sincronización en la nube, servidor LAN multi-dispositivo, WebSockets, SQLite o Electron.
*   Nuevas librerías o dependencias externas.
*   Rediseño visual general fuera de los controles estrictamente afectados (login Básico, header, sección de Backup y filas de operarios en `master.html`).

## Critical User Journeys (CUJs)

### CUJ 1: Activación inicial y operación 100% offline en Plan Básico

*   **Given:** Una sede nueva de Plan Básico creada desde [master.html](file:///f:/CarWash/master.html) con 2 operarios (sin PIN), 0 dispositivos activados y una PWA recién instalada en el equipo del dueño.
*   **When:** El dueño ingresa su código de sede y su PIN de Administrador con internet; luego activa el modo avión, cierra la app y la vuelve a abrir.
*   **Then:** El equipo queda autorizado como único dispositivo (`1/1`), la app entra directo al panel de Administrador (sin selector de perfiles ni botón de cambiar usuario), muestra únicamente los 2 operarios de Master en solo lectura, permite crear órdenes, cambiar estados, cobrar, registrar gastos y calcular comisiones sin internet, y no emite ninguna petición a `/api/sync` ni `/api/bundle`. Si se intenta activar un segundo equipo con el mismo código, `/api/licenses` responde `403 MAX_DEVICES_REACHED`.

### CUJ 2: Backup y Restauración JSON segura respetando topes comerciales

*   **Given:** El Administrador de una sede Básico operando offline en su equipo con órdenes, gastos, servicios, métodos de pago y categorías guardadas en IndexedDB.
*   **When:** El Administrador pulsa **Descargar Copia JSON** (o **Compartir Copia**) desde Ajustes, y posteriormente restaura un archivo JSON (incluyendo el caso borde de un JSON editado manualmente con 10 servicios, 4 métodos de pago y 5 operarios falsos).
*   **Then:** Antes de reemplazar datos, la app valida el archivo, pide confirmación y guarda automáticamente un respaldo local de seguridad en IndexedDB (`pre_restore_backup_<tenantId>`). Tras restaurar, se recuperan órdenes y gastos, se recortan estrictamente servicios a máx. `5` (filtrados por `washType`), métodos de pago a máx. `2` y categorías a máx. `5`, se **ignoran los operarios del JSON** conservando intactos los operarios oficiales de Master, y se muestra un resumen claro de éxito (y de elementos recortados si los hubo).

### CUJ 3: Reinstalación del dispositivo y recuperación completa de datos

*   **Given:** El dueño borra los datos del navegador o cambia de celular tras haber exportado su copia JSON.
*   **When:** Kodiquett libera el equipo anterior en [master.html](file:///f:/CarWash/master.html) (`revokeDevice`), el dueño vuelve a activar el código de sede con su PIN Admin y luego importa su archivo JSON en Ajustes.
*   **Then:** El nuevo equipo ocupa el cupo `1/1` con licencia firmada válida, recibe los operarios oficiales desde Master y recupera toda su operación (órdenes, gastos, tarifas, caja y comisiones) desde el respaldo JSON.

### CUJ 4: Cero regresiones en Plan Turbo y Plan Full

*   **Given:** Una sede en Plan Turbo (`pro`) o Plan Full (`elite`) con roles Administrador, Cajero y Operario activos.
*   **When:** Los usuarios inician sesión con cualquiera de los 3 roles, cambian de rol desde el header, gestionan operarios con PIN propio, restauran un backup JSON y sincronizan entre dispositivos.
*   **Then:** Todas las capacidades de Turbo/Full siguen operando igual, y al restaurar un backup JSON en Turbo/Full se dispara `syncClient.triggerSoon()` correctamente para propagar los datos a los demás equipos.

## Technical Plan (Architecture)

### 1. Arquitectura de Capacidades y Flujo Offline (Plan Básico vs. Turbo/Full)

```mermaid
flowchart TD
  M["master.html (Consola Master)"] -->|"createTenant / editTenant (express: maxDevices=1, washers sin PIN)"| API["/api/licenses"]
  API -->|"Persiste licencia + washers_config"| DB["Supabase / Store Local"]

  PWA["WashQ PWA (Dispositivo único Básico)"] -->|"1ra activación con internet: activateDevice(code, deviceId, adminPin)"| API
  API -->|"Token ECDSA P-256 + adminPinHash + washers oficiales"| PWA
  PWA -->|"Guarda token + estado + backup previo"| IDB["IndexedDB (local)"]

  PWA -->|"Operación diaria sin internet"| SW["Service Worker (washq-core-v6.6.0)"]
  SW --> CORE["Núcleo Offline: config.js, state.js, backup.js, vistas"]
  CORE -->|"allowBackup: true"| BKP["js/backup.js (Exportar / Compartir / Restaurar saneado)"]
  BKP -->|"Respaldo previo + recorte por topes + preserva washers Master"| IDB

  CORE -.->|"PROHIBIDO en Básico (allowCloudSync: false)"| SYNC["/api/sync (Solo Turbo/Full)"]
  CORE -.->|"PROHIBIDO en Básico (403 PLAN_INSUFFICIENT)"| BDL["/api/bundle (Solo Turbo/Full)"]
```

### 2. Matriz de Capacidades en `PLAN_TIERS` y Límite de Dispositivos

En [js/config.js](file:///f:/CarWash/js/config.js) se gobiernan todas las restricciones por banderas de capacidad (nunca por comparaciones sueltas de nombre de plan):

| Capacidad | `express` (Básico) | `pro` (Turbo) | `elite` (Full) |
| --- | :---: | :---: | :---: |
| `maxTenants` | `1` | `3` | `999` |
| `maxDevices` | **`1`** *(antes 2)* | `3` | `5` |
| `maxWashers` | `3` | `5` | `999` |
| `maxServices` | `5` | `10` | `999` |
| `maxPaymentMethods` | `2` | `5` | `999` |
| `maxExpenseCategories` | `5` | `10` | `999` |
| `historyMaxDays` | `7` | `0` (ilimitado) | `0` (ilimitado) |
| `allowCajero` | `false` | `true` | `true` |
| `allowOperarioLogin` *(nueva)* | **`false`** | **`true`** | **`true`** |
| `allowRoleSwitch` *(nueva)* | **`false`** | **`true`** | **`true`** |
| `allowWasherEdit` | `false` | `true` | `true` |
| `allowBackup` | **`true`** *(antes false)* | `true` | `true` |
| `allowCloudSync` | `false` | `true` | `true` |

En [api/_crypto.js](file:///f:/CarWash/api/_crypto.js) se actualiza `MAX_DEVICES_BY_PLAN.express = 1` y el fallback de `getMaxDevicesForPlan()` a `1`. En [api/licenses.js](file:///f:/CarWash/api/licenses.js) el cupo efectivo al activar dispositivos se calcula como `Math.min(Number(tenant.maxDevices) || getMaxDevicesForPlan(plan), getMaxDevicesForPlan(plan))`, evitando que sedes Básicas creadas antes con `max_devices = 2` evadan el límite de `1`.

### 3. Modo "Solo Administrador" en Acceso y Navegación

1. **Pantalla de Acceso Paso 2 (`chooseTenantForLogin` en [js/state.js](file:///f:/CarWash/js/state.js)):**
   * Si `plan.allowRoleSwitch === false` (o `!plan.allowCajero && !plan.allowOperarioLogin`): ocultar `#authRolesGrid` y `#authOperarioPickerGroup`, seleccionar automáticamente `'admin'`, mostrar etiqueta *"Acceso Administrador"* y enfocar el teclado numérico de PIN.
2. **Validación en `submitAuthLogin`, `executeLoginSuccess` y `checkSystemLicenseWithServer`:**
   * Rechazar intentos de ingreso como `operario` si `plan.allowOperarioLogin === false`, y como `cajero` si `plan.allowCajero === false`.
   * Si una sesión restaurada o tras un downgrade a Básico tenía rol `operario` o `cajero`, forzar transición segura a `'admin'` (o cerrar sesión si no coincide con el plan).
3. **Header y Modal de Cambio de Rol ([js/components/modals.js](file:///f:/CarWash/js/components/modals.js)):**
   * En `applyRoleInterfaceRestrictions`: cuando `plan.allowRoleSwitch === false`, ocultar el botón interactivo de cambio de rol (o desactivar `onclick` dejándolo como insignia fija `"Administrador"`).
   * En `openRolePinModal()`: retornar inmediatamente si `plan.allowRoleSwitch === false`.

### 4. Operarios sin PIN en Plan Básico

* **Esquema en `washq_licenses.washers_config` para `express`:** arreglo de máximo 3 objetos `{ id, name, phone, active }` (sin `pin` ni `pinHash` obligatorio).
* **[api/licenses.js](file:///f:/CarWash/api/licenses.js):**
  * `normalizeWashersConfig(code, rawList, existingList)` valida máximo 3 filas con `name` obligatorio y conserva `pinHash` únicamente si ya existía (para no romper migraciones si la sede luego sube a Turbo/Full), pero **no exige ni solicita PIN** en Plan Básico.
  * `buildPublicTenantPayload(..., { includeWashers: true })` devuelve `out.washers` **siempre** que `plan === 'express'` (incluso cuando está vacío `[]`).
* **[js/state.js](file:///f:/CarWash/js/state.js):** tanto en `submitTenantCode` como en `checkSystemLicenseWithServer`, cuando `allowWasherEdit === false` y `Array.isArray(data.washers)`, reemplazar `appState.washers` incluso si el arreglo viene vacío (evitando operarios fantasma tras eliminarlos en Master).
* **[master.html](file:///f:/CarWash/master.html):** en las filas `.basic-washer-row` de los modales Crear y Editar, eliminar el input `.bw-pin` y dejar únicamente Nombre, Celular opcional y checkbox Activo.

### 5. Módulo Core de Backup y Restauración Offline (`js/backup.js`)

Se extrae la lógica de respaldo desde [api/_bundles/turbo-bundle.js](file:///f:/CarWash/api/_bundles/turbo-bundle.js) hacia un nuevo archivo del núcleo `js/backup.js`, cargado en [index.html](file:///f:/CarWash/index.html) y precargado en `CORE_ASSETS` de [sw.js](file:///f:/CarWash/sw.js) (subiendo la caché a `washq-core-v6.6.0`).

#### Contrato del archivo de respaldo JSON (`schemaVersion: 1`)
```json
{
  "schemaVersion": 1,
  "appVersion": "v6.6.0",
  "exportedAt": "2026-12-07T16:00:00.000Z",
  "tenantCode": "KODIQ-XXXXX",
  "config": { "businessName": "...", "address": "...", "phone": "...", "ownerPhone": "...", "footerText": "...", "lockTimeoutMinutes": 5, "printerWidth": "58" },
  "services": [],
  "washers": [],
  "paymentMethods": [],
  "expenseCategories": [],
  "orders": [],
  "expenses": [],
  "nextTicketNumber": 1
}
```
* **Exclusiones estrictas de seguridad:** nunca exportar `pin`, `pinHash`, `adminPin`, `cajeroPin`, `roles`, tokens ECDSA ni `deviceId`.

#### Flujo de Exportación y Compartir
* **Descargar JSON:** genera un `Blob` y descarga `Backup_WashQ_<CODIGO>_<YYYY-MM-DD>.json`.
* **Compartir copia (móviles PWA):** si `navigator.canShare && navigator.canShare({ files: [file] })`, invoca `navigator.share({ title, text, files: [file] })` permitiendo enviarlo directo a WhatsApp/Drive; si no está soportado, cae automáticamente a descarga directa.

#### Flujo de Restauración Segura (7 pasos)
1. **Validación previa:** comprobar extensión/JSON válido, límite de tamaño (máx. 10 MB) y presencia de arreglos `services` y `orders`.
2. **Confirmación explícita:** usar `showConfirmDialog` detallando que se guardará un respaldo automático previo antes de reemplazar los datos.
3. **Respaldo de seguridad previo:** guardar snapshot del estado actual en IndexedDB (`idbSetSystem('pre_restore_backup_' + tenantId, snapshot)`), habilitando el botón *"Deshacer última restauración"* en Ajustes.
4. **Sanitización de `config` e IDs:** descartar claves `__proto__`/`constructor`/`prototype`, mantener `washType` oficial de Master, preservar `businessName` oficial si `allowBusinessNameEdit === false` y conservar `printerWidth` local del equipo.
5. **Preservación de operarios en Básico:** si `plan.allowWasherEdit === false`, ignorar `parsed.washers` y conservar `appState.washers` entregados por Master. En Turbo/Full, sanitizar `parsed.washers` eliminando cualquier `pin` en texto plano y aplicando `maxWashers`.
6. **Cumplimiento estricto de topes comerciales:** filtrar `services` compatibles con `washType` y recortar a `plan.maxServices` (`5` en Básico), `paymentMethods` a `plan.maxPaymentMethods` (`2`), `expenseCategories` a `plan.maxExpenseCategories` (`5`), notificando en un toast si se omitieron elementos excedentes.
7. **Persistencia y sync condicional:** ejecutar `await saveToStorage({ type: 'full', skipSyncQueue: !plan.allowCloudSync })`. Solo si `plan.allowCloudSync === true`, llamar a `window.WashQBundles?.pro?.syncClient?.triggerSoon()` (corrigiendo el bug previo `scheduleSyncSoon`).

### 6. Eliminación de `CALI-01`, Fail-Closed en PINs y Limpieza de Red

* **[js/config.js](file:///f:/CarWash/js/config.js):** `DEFAULT_TENANTS = []`, eliminar `DEFAULT_WASHERS` y `DEFAULT_ROLES` con PINs quemados.
* **[js/state.js](file:///f:/CarWash/js/state.js):** eliminar `seedInitialOrders()` y las ramas `cali-express`; en `initTenantsRegistry()` purgar automáticamente `cali-express` y `CALI-01` (y limpiar su almacenamiento IDB/localStorage); condicionar `syncSiblingOrgTenants(code)` a `if (isMultiSedeEnabled())`.
* **[js/views/settings.js](file:///f:/CarWash/js/views/settings.js):** contar servicios visibles compatibles con `washType` al validar `maxServices` en `openNewServiceModal()` y `saveServiceConfig()`.
* **[api/licenses.js](file:///f:/CarWash/api/licenses.js) y [data/licenses.json](file:///f:/CarWash/data/licenses.json):** iniciar `loadLocalStore()` y `data/licenses.json` con `{ tenants: {}, devices: {} }`; en `createTenant` exigir `adminPin` explícito de 4 dígitos (`400 INVALID_PIN`) y en `activateDevice` fallar cerrado (`403`) si el registro no tiene `adminPin` válido (sin fallback silencioso a `'1234'`).

## Alternatives Considered

### Alternative A: Mantener `maxDevices: 2` en Plan Básico como margen de contingencia

*   **Pros:** El dueño podría tener la app instalada en un computador y un celular a la vez, o reinstalar sin contactar soporte.
*   **Cons:** Al no existir sincronización en Plan Básico, dos dispositivos activos con el mismo código generan dos contabilidades independientes y desincronizadas, contradiciendo el alcance comercial de 1 solo equipo físico.
*   **Reason for Rejection:** Rejected by author: el Plan Básico se comercializa para un único dispositivo físico; la recuperación ante cambio de equipo o borrado de datos se resuelve con Backup JSON y liberación de equipo (`revokeDevice`) desde Consola Master.

### Alternative B: Permitir gestión local de operarios o login de Operario con PIN en Plan Básico

*   **Pros:** El dueño podría agregar/editar sus 3 operarios sin contactar a Kodiquett, y cada operario podría consultar sus propias comisiones en el mismo dispositivo.
*   **Cons:** Reduce la diferenciación frente a Plan Turbo, expone pantalla multi-perfil innecesaria cuando el dispositivo lo opera exclusivamente el dueño, y aumenta la superficie de errores de PIN en un plan de entrada.
*   **Reason for Rejection:** Rejected by author: en Plan Básico solo ingresa el Administrador; los hasta 3 operarios son administrados exclusivamente desde Consola Master y funcionan únicamente como nombres para asignar órdenes y calcular comisiones.

### Alternative C: Mantener Backup JSON dentro de `turbo-bundle.js` o duplicarlo en `settings.js`

*   **Pros:** Evita crear un archivo nuevo (`js/backup.js`) y modificar `CORE_ASSETS` en `sw.js`.
*   **Cons:** Dar acceso de `turbo-bundle.js` a Básico rompe el aislamiento comercial de módulos `pro`/`elite`, y duplicar el código en `settings.js` genera dos implementaciones divergentes con riesgo de bugs distintos entre planes.
*   **Reason for Rejection:** Rejected by author: un único módulo core (`js/backup.js`) precargado en `sw.js` sirve a Básico, Turbo y Full de forma 100% offline, manteniendo intacto el bloqueo `403` de `/api/bundle` para Básico.

### Alternative D: Incluir la migración a Cloudflare Pages + Functions + D1 en esta misma entrega

*   **Pros:** Resolvería de inmediato la distribución comercial a \$0/mes sin depender de Vercel Hobby ni de un VPS.
*   **Cons:** Acopla cambios de lógica del producto (Plan Básico, Backup, limpieza de demo) con una migración completa de runtime HTTP y base de datos SQLite/D1, elevando el riesgo de regresiones simultáneas.
*   **Reason for Rejection:** Rejected by author: se prioriza dejar WashQ Básico 100% estable, seguro y probado primero; la migración a Cloudflare Pages + Functions + D1 bajo subdominio de `kodiquett.com` se ejecutará en una fase posterior separada.

--------------------------------------------------------------------------------

## Non-Functional Requirements

*   **Security & Privacy:**
    *   Ninguna clave privada, token ECDSA, `adminPin`, `cajeroPin`, `pinHash` ni `deviceId` se incluye en archivos de Backup JSON.
    *   Fail-closed en [api/licenses.js](file:///f:/CarWash/api/licenses.js): cero fallbacks silenciosos a PINs por defecto (`1234`, `0000`, `1111`) y eliminación total de `CALI-01` en frontend y almacén local.
    *   Protección contra prototype pollution (`__proto__`, `constructor`, `prototype`) y límite de tamaño (10 MB) al importar JSON.
*   **Offline & Storage Durability:**
    *   Tras activación inicial, 100% de las pantallas y acciones de Básico (incluyendo Exportar/Compartir/Restaurar Backup JSON) funcionan sin red gracias a IndexedDB y `washq-core-v6.6.0` en [sw.js](file:///f:/CarWash/sw.js).
    *   Respaldo previo automático en IndexedDB (`pre_restore_backup_<tenantId>`) antes de cada restauración para permitir deshacer si el archivo importado es incorrecto.
*   **Rollout & Rollback:**
    *   No hay migraciones destructivas en Supabase: las sedes Turbo y Full conservan intactas sus columnas, bundles y sincronización.
    *   Para sedes Básicas ya creadas en Supabase con `max_devices = 2`, se incluye `update public.washq_licenses set max_devices = 1 where plan = 'express';` además del acotamiento en tiempo de ejecución en [api/licenses.js](file:///f:/CarWash/api/licenses.js).

--------------------------------------------------------------------------------

### Future Improvements

*   **Fase 2 — Distribución comercial a \$0/mes en Cloudflare:** Migrar estáticos a **Cloudflare Pages** bajo subdominio (ej. `washq.kodiquett.com`), envolver `/api/licenses`, `/api/bundle` y `/api/sync` como **Cloudflare Pages Functions** (`nodejs_compat`) y migrar licencias a **Cloudflare D1** para operar todo en una sola cuenta sin pausas por inactividad ni costo de VPS.

## Detailed Implementation Plan

### Target Files to Create/Modify

#### 1. `js/backup.js` (Create)
*   **Type / Scope:** Módulo Core Offline (Navegador / PWA).
*   **Rationale:** Mover la exportación, compartición y restauración JSON fuera de `turbo-bundle.js` al núcleo offline para habilitar `allowBackup: true` en Plan Básico sin romper el aislamiento de bundles y manteniendo una única implementación para Básico, Turbo y Full.
*   **Changes:**
    *   Implementar `buildSanitizedBackupPayload()` con `schemaVersion: 1`, excluyendo `pin`, `pinHash`, `adminPin`, `cajeroPin`, `roles`, tokens y `deviceId`.
    *   Implementar `exportBackupJSON()` (descarga directa `Backup_WashQ_<CODIGO>_<YYYY-MM-DD>.json`) y `shareBackupJSON()` (Web Share API con `File` y fallback automático a descarga).
    *   Implementar `importBackupJSON(event)` con validación de tamaño (máx. 10 MB) y estructura (`services` y `orders`), confirmación vía `showConfirmDialog`, respaldo previo automático en IndexedDB (`pre_restore_backup_<tenantId>`), preservación de `washers` de Master cuando `allowWasherEdit === false`, preservación de `washType` oficial y `printerWidth` local, recorte estricto de `services` (filtrados por `washType`), `paymentMethods`, `expenseCategories` y `washers` (Turbo/Full) a los topes de `PLAN_TIERS`, guardado con `saveToStorage({ type: 'full', skipSyncQueue: !plan.allowCloudSync })` y disparo de `window.WashQBundles?.pro?.syncClient?.triggerSoon()` solo si `allowCloudSync === true`.
    *   Implementar `undoLastBackupRestore()` y `refreshUndoRestoreButton()` para revertir una restauración desde `pre_restore_backup_<tenantId>`.

#### 2. `js/config.js` (Modify)
*   **Type / Scope:** Configuración Core y Matriz de Planes.
*   **Rationale:** Alinear límites comerciales de Plan Básico, introducir banderas explícitas para modo Solo Admin y eliminar datos demo.
*   **Changes:**
    *   Subir `WASHQ_APP_VERSION = 'v6.6.0'`, `WASHQ_BUILD_DATE = '07-Dic-2026'`, `WASHQ_CACHE_ID = 'washq-core-v6.6.0'`.
    *   En `PLAN_TIERS.express`: fijar `maxDevices: 1`, `allowBackup: true`, `allowOperarioLogin: false`, `allowRoleSwitch: false` y actualizar `description` a `1 Sede, 1 Equipo, Hasta 3 Operarios y 5 Servicios`.
    *   En `PLAN_TIERS.pro` y `PLAN_TIERS.elite`: añadir `allowOperarioLogin: true`, `allowRoleSwitch: true` (sin alterar ningún otro permiso).
    *   Cambiar `DEFAULT_TENANTS = []`, eliminar `DEFAULT_WASHERS` y remover los PINs literales de `DEFAULT_ROLES`.

#### 3. `api/_crypto.js` (Modify)
*   **Type / Scope:** Utilidad Criptográfica y Topes de Servidor.
*   **Rationale:** Unificar la fuente de verdad de cupo de dispositivos en el backend.
*   **Changes:**
    *   Cambiar `MAX_DEVICES_BY_PLAN.express = 1` y actualizar el fallback de `getMaxDevicesForPlan(plan)` a `1`.

#### 4. `api/licenses.js` (Modify)
*   **Type / Scope:** Endpoint Serverless de Licencias y Consola Master.
*   **Rationale:** Enforzar `maxDevices: 1` en Básico (incluso sobre filas previas), permitir operarios sin PIN en Básico, devolver siempre `washers` en `express` (incluso `[]`), y eliminar `CALI-01` + fallbacks inseguros de PIN.
*   **Changes:**
    *   En `loadLocalStore()`: inicializar fallback vacío `{ tenants: {}, devices: {} }` sin `CALI-01`.
    *   En `normalizeWashersConfig()`: para Plan Básico, no exigir PIN ni fallar si falta; guardar `{ id, name, phone, active }` (conservando `pinHash` únicamente si existía previamente).
    *   En `buildPublicTenantPayload()`: devolver `out.washers` siempre que `includeWashers && plan === 'express'` (incluso si el arreglo está vacío `[]`).
    *   En `activateDevice`: calcular `maxDevices = Math.min(Number(tenant.maxDevices) || getMaxDevicesForPlan(plan), getMaxDevicesForPlan(plan))`; si el tenant carece de `adminPin` válido de 4 dígitos, rechazar con `403` (sin fallback a `'1234'`).
    *   En `createTenant`: exigir `adminPin` explícito de 4 dígitos (`400 INVALID_PIN`); en `express`, asignar `cajeroPin` seguro o vacío sin depender de `'0000'`.

#### 5. `docs/supabase_licenses_schema.sql` (Modify)
*   **Type / Scope:** Esquema SQL de Producción.
*   **Rationale:** Alinear la columna `max_devices` de Supabase con `1` para `express`.
*   **Changes:**
    *   Cambiar `max_devices integer not null default 1` y actualizar el `UPDATE` de normalización a `case plan when 'elite' then 5 when 'pro' then 3 else 1 end`.

#### 6. `data/licenses.json` (Modify)
*   **Type / Scope:** Almacén Local de Licencias (fallback/desarrollo).
*   **Rationale:** Eliminar la sede demo `CALI-01` y sus PINs de prueba del repositorio.
*   **Changes:**
    *   Reemplazar contenido por `{ "tenants": {}, "devices": {} }`.

#### 7. `js/state.js` (Modify)
*   **Type / Scope:** Gestión de Sesión, Acceso y Sincronización de Licencias.
*   **Rationale:** Implementar flujo directo Solo Admin en Básico, sincronizar listas vacías de operarios, purgar `CALI-01` de navegadores usados y suprimir llamadas de red multi-sede en Básico.
*   **Changes:**
    *   En `initTenantsRegistry()`: agregar `cali-express` y `CALI-01` a la lista de purga automática y limpiar su storage local.
    *   Eliminar `seedInitialOrders()` y las ramas condicionales de `cali-express`.
    *   En `chooseTenantForLogin()`: cuando `plan.allowRoleSwitch === false`, ocultar `#authRolesGrid` y `#authOperarioPickerGroup`, mostrar título/hint de *Acceso Administrador* y seleccionar `'admin'` directo al teclado PIN.
    *   En `submitAuthLogin()`, `executeLoginSuccess()` y `checkSystemLicenseWithServer()`: rechazar o degradar a `'admin'` cualquier rol (`cajero` u `operario`) deshabilitado por `PLAN_TIERS`.
    *   En `submitTenantCode()` y `checkSystemLicenseWithServer()`: cuando `allowWasherEdit === false` y `Array.isArray(data.washers)`, reemplazar `appState.washers` incluso si `data.washers.length === 0`.
    *   En `checkSystemLicenseWithServer()`: envolver `syncSiblingOrgTenants(code)` en `if (isMultiSedeEnabled())`.

#### 8. `js/components/modals.js` (Modify)
*   **Type / Scope:** Control de Roles y Modales.
*   **Rationale:** Bloquear el cambio de rol en Plan Básico y retirar fallbacks de PIN quemados.
*   **Changes:**
    *   En `applyRoleInterfaceRestrictions()`: si `plan.allowRoleSwitch === false`, ocultar el botón interactivo de cambio de usuario en el header (o renderizarlo como etiqueta estática `"Administrador"` sin `onclick`).
    *   En `openRolePinModal()` y `requestSwitchRole()`: retornar sin abrir si `plan.allowRoleSwitch === false` o si el rol destino está deshabilitado.
    *   Eliminar fallbacks `'1234'`, `'0000'` y `'1111'` en la validación de PIN local.

#### 9. `js/views/settings.js` (Modify)
*   **Type / Scope:** Vista de Configuración del Negocio.
*   **Rationale:** Conectar la UI de Ajustes al módulo core `js/backup.js` y corregir el conteo de servicios filtrados por `washType`.
*   **Changes:**
    *   Actualizar `exportBackupJSON()` e `importBackupJSON(event)` para invocar directamente las funciones del núcleo `window.WashQBackup` (manteniendo la guarda `plan.allowBackup === false`).
    *   En `renderBusinessConfig()`: llamar a `refreshUndoRestoreButton()` para mostrar el botón *"Deshacer última restauración"* solo si existe snapshot previo.
    *   En `openNewServiceModal()` y `saveServiceConfig()`: contar servicios visibles filtrados por `washType` al evaluar `maxServices`.

#### 10. `js/views/comisiones.js` (Modify)
*   **Type / Scope:** Vista de Operarios y Comisiones.
*   **Rationale:** Alinear el copy de Plan Básico (los operarios ya no tienen PIN).
*   **Changes:**
    *   Actualizar subtítulo de `allowWasherEdit === false` a *"En Plan Básico, la lista de operarios se administra desde la Consola Master de Kodiquett."*

#### 11. `api/_bundles/turbo-bundle.js` (Modify)
*   **Type / Scope:** Bundle Exclusivo Turbo/Full.
*   **Rationale:** Eliminar la copia duplicada (y el bug `scheduleSyncSoon`) de `exportBackupJSON` / `importBackupJSON` ahora que viven en `js/backup.js`.
*   **Changes:**
    *   Reemplazar las funciones internas de backup por wrappers delgados hacia `window.WashQBackup` (o eliminarlas de `WashQBundles.pro` manteniendo compatibilidad si algo las referencia).

#### 12. `index.html` (Modify)
*   **Type / Scope:** Shell HTML de la PWA.
*   **Rationale:** Cargar `js/backup.js`, exponer acciones de Compartir y Deshacer Restauración en Ajustes, retirar rastros de `CALI-01` y actualizar versión a `v6.6.0`.
*   **Changes:**
    *   Agregar `<script src="js/backup.js"></script>` antes de `js/views/settings.js`.
    *   En `#configBackupSection`: agregar botón **Compartir Copia** (`onclick="shareBackupJSON()"`) y botón **Deshacer Última Restauración** (`id="btnUndoBackupRestore"`, `style="display:none;"`, `onclick="undoLastBackupRestore()"`).
    *   Reemplazar placeholders/ejemplos `CALI-01` por `KODIQ-7F3K9` y actualizar badges de versión a `v6.6.0` / `07-Dic-2026` / `washq-core-v6.6.0`.

#### 13. `master.html` (Modify)
*   **Type / Scope:** Consola Master de Licencias.
*   **Rationale:** Reflejar `1 Equipo` en Plan Básico, quitar el campo PIN de los operarios Plan Básico y eliminar referencias visuales a `CALI-01`.
*   **Changes:**
    *   Actualizar textos de Plan Básico a `Básico (1 Sede / 1 Equipo / 3 Op.)` y `defaultMaxDev` para `express` a `1`.
    *   En `addMasterBasicWasherRow()` y `collectMasterBasicWashers()`: eliminar el input `.bw-pin`, ajustar el grid a 3 columnas (`Nombre`, `Celular (opc.)`, `Activo`) y enviar `{ id, name, phone, active }` sin exigir PIN.
    *   Actualizar copy descriptivo del bloque de operarios Básico (mencionar que no tienen PIN ni login en Plan Básico) y cambiar placeholders `CALI-01` por `KODIQ-7F3K9`.

#### 14. `sw.js` y `js/app.js` (Modify)
*   **Type / Scope:** Service Worker y Registro PWA.
*   **Rationale:** Garantizar que `js/backup.js` se precachee para operar 100% offline y forzar actualización limpia de caché en dispositivos existentes.
*   **Changes:**
    *   En [sw.js](file:///f:/CarWash/sw.js): añadir `'/js/backup.js'` a `CORE_ASSETS` y subir `CORE_CACHE = 'washq-core-v6.6.0'`.
    *   En [js/app.js](file:///f:/CarWash/js/app.js): actualizar `./sw.js?v=6.6.0` y fallbacks de versión a `v6.6.0` / `washq-core-v6.6.0`.

#### 15. `scripts/verify-plan-tiers.mjs` (Modify)
*   **Type / Scope:** Suite de Pruebas Automatizadas (Node native test runner).
*   **Rationale:** Validar todos los nuevos invariantes de Plan Básico y asegurar cero regresiones en Turbo y Full sin depender de `CALI-01`.
*   **Changes:**
    *   Reemplazar el uso de `CALI-01` en pruebas existentes por una sede temporal creada dentro del test.
    *   Actualizar la prueba de cuota de Plan Básico a `1` dispositivo (1º `200`, 2º `403 MAX_DEVICES_REACHED`, incluso si la fila previa tenía `max_devices = 2`).
    *   Añadir pruebas para: operarios de Plan Básico sin PIN y sincronización de lista vacía `[]`, rechazo `400` en `createTenant` sin `adminPin` válido, saneamiento y recorte de topes de `js/backup.js` (preservando operarios de Master y sin exportar secretos), y verificación de que `PLAN_TIERS.express` tiene `allowBackup: true`, `allowOperarioLogin: false`, `allowRoleSwitch: false`, `allowCloudSync: false` mientras `pro`/`elite` permanecen intactos.
