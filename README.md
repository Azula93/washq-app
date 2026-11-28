# 🚗 WashQ — Sistema de Control Operativo para Autolavados (PWA Local-First)

Software operativo para autolavados, servitecas y centros de detailing en Colombia. Diseñado para funcionar de forma **autónoma y offline-first**: los datos operativos (órdenes, caja, gastos y comisiones) viven en el dispositivo local (`localStorage`), sin mensualidades forzosas y con posesión total en manos del cliente final.

---

## 🌟 Características de la PWA (Progressive Web App)

1. **Instalable en cualquier dispositivo (vía HTTPS / Vercel):**
   - **PC / Windows:** Se instala como aplicación de escritorio nativa sin barra de direcciones.
   - **Android:** Instalación con 1 toque desde Chrome. Icono nativo en la pantalla de inicio.
   - **iOS / iPhone / iPad:** "Añadir a pantalla de inicio" desde Safari a pantalla completa.
2. **Funcionamiento Offline-First:**
   - Los datos operativos viven en el `localStorage` del navegador de cada terminal.
   - El Service Worker (`sw.js`) precarga la interfaz para operar sin conexión.
   - *(Nota: cada dispositivo mantiene su propio almacenamiento local independiente; no existe sincronización automática en tiempo real entre múltiples equipos).*
3. **Corte y Arqueo al Dueño por WhatsApp:**
   - El botón **"Enviar Reporte"** genera un mensaje estructurado con el recaudo del día por canales (Efectivo, Nequi, Daviplata, Bancolombia), comisiones por operario, gastos del turno y el **efectivo físico exacto que debe haber en el cajón**.
4. **Impresión Térmica POS Calibrada (58mm / 80mm):**
   - Compatible con impresoras térmicas USB y Bluetooth (habilitada en Plan Élite).
   - Formato compacto con placa, servicio, hora de entrega y datos del negocio.
5. **Respaldo y Restauración Soberana:**
   - Exportación e importación de la base de datos en 1 clic a archivo `.json`.
   - Exportación de reportes gerenciales y cuadre diario a Excel (`.xlsx` offline con SheetJS, con respaldo `.csv`).

---

## 🚀 Modos de Uso y Despliegue

### Modo 1: Producción en Vercel + Supabase (Recomendado)
1. Sube este repositorio a Vercel (usa `vercel.json` incluido).
2. Ejecuta [docs/supabase_licenses_schema.sql](docs/supabase_licenses_schema.sql) en el **SQL Editor** de Supabase para crear la tabla `washq_licenses`.
3. Configura en **Vercel → Settings → Environment Variables**:
   - `SUPABASE_URL`: URL de tu proyecto Supabase (`https://xxxx.supabase.co`).
   - `SUPABASE_SECRET_KEY`: clave secreta (`sb_secret_...`) de Supabase.
   - `MASTER_ADMIN_KEY`: contraseña privada para administrar clientes en `/master.html`.
4. Administra licencias, planes, PINs y sedes desde `/master.html` y comparte el dominio HTTPS con tus clientes para instalar la PWA.

### Modo 2: Local en PC (Servidor Node.js sin dependencias)
1. Haz doble clic en **`iniciar_pc.bat`** (ejecuta `servidor_local.js` en el puerto **`3050`**).
2. Se abrirá automáticamente en tu navegador en `http://localhost:3050`.
3. Para abrir en un celular en la misma red Wi-Fi, abre `http://<IP-LOCAL>:3050` *(en HTTP local el navegador opera como web estándar sin Service Worker; para instalación PWA offline en móviles usa el despliegue HTTPS en Vercel)*.

---

## 💼 Protocolo de Entrega "Combo Llave en Mano" ($590.000 COP)

1. **Hardware:** Impresora térmica portátil de 58mm (Bluetooth/USB) + 5 rollos de papel térmico.
2. **Software:** Registro del autolavado y su PIN en `/master.html` e instalación de la PWA en el terminal de caja.
3. **Configuración inicial:**
   - Nombre, dirección y teléfono del autolavado.
   - Número de WhatsApp privado del dueño para recibir cortes.
   - Catálogo de tarifas por tipo de vehículo (Motos, Carros, Camionetas, Taxis).
   - Lista de operarios, PIN personal y porcentajes de liquidación.
4. **Copia de Seguridad:** Descargar un respaldo `.json` desde **Ajustes → Copia de Seguridad Local**.

---

## Arquitectura del Repositorio (EGM Blueprint)

### Local Interface & Invariants
- **Servidor local (`servidor_local.js`)**: Servidor HTTP Node.js sin dependencias en `0.0.0.0:3050` `[servidor_local.js:server]`. Delega `/api/licenses*` a `./api/licenses` con `wrapResponse` y sirve estáticos desde `BASE_DIR` mapeando `/` a `/index.html`.
  - *Invariantes:* Cuerpo `POST` limitado a `1 MB` (`413`) `[servidor_local.js:MAX_BODY_BYTES]`; peticiones Master en `/api/licenses*` restringidas a loopback (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`) salvo `WASHQ_ENABLE_LAN_MASTER === 'true'` `[servidor_local.js:isLoopbackRequest]`; bloquea (`403`) Path Traversal (`..`), segmentos con punto (`.git`), `data/`, `api/` y `servidor_local.js` `[servidor_local.js:isBlocked]`.
  - *Efectos secundarios:* Abre puerto TCP `3050`, lanza el navegador del SO vía `exec` y lee archivos locales vía `fs.readFile` `[servidor_local.js:server.listen]` `[servidor_local.js:exec]`.
- **Service Worker (`sw.js`)**: Caché de producción `'washq-v5.3.7-kodiquett'` con precarga de 23 activos en `CORE_ASSETS` `[sw.js:CACHE_NAME]` `[sw.js:CORE_ASSETS]`.
  - *Invariantes:* Bypass total en `localhost`/`127.0.0.1`/`[::1]`/`file:` `[sw.js:isLocalhost]`; nunca intercepta peticiones no-`GET`, `/api/` ni `/master.html` `[sw.js:fetch]`; usa *Network-First* para documentos HTML y *Stale-While-Revalidate* para estáticos; purga cachés obsoletas y llama `clients.claim()` en `activate` `[sw.js:activate]`.
  - *Efectos secundarios:* Precarga con `Promise.allSettled` + `skipWaiting()` en `install` `[sw.js:install]`, y escribe respuestas HTTP `200` en Cache Storage `[sw.js:fetch]`.
- **Enrutamiento y caché Vercel (`vercel.json`)**: Reescribe `/((?!api/).*)` → `/index.html`, aplica `Cache-Control: public, max-age=31536000, immutable` en `/assets/(.*)`, `no-cache, no-store, must-revalidate` en HTML/JS/`/sw.js` y `Service-Worker-Allowed: /` en `/sw.js`.

### Subdirectories & System Boundaries
- `api`: [./api/README.md](./api/README.md) - API HTTP de licencias, planes, PINs y agrupación `orgId` (Supabase PostgREST sin dependencias + fallback atómico a `data/licenses.json`).
- `docs`: [./docs/README.md](./docs/README.md) - Esquema SQL de Supabase (`public.washq_licenses` con RLS) y especificación técnica del sistema (`./docs/designs/washq-system-spec.md`).
- `js`: [./js/README.md](./js/README.md) - Núcleo cliente de la PWA (`config.js`, `utils.js`, `state.js`, `app.js`), componentes (`./js/components/README.md`) y 6 vistas operativas (`./js/views/README.md`).
- `v2`: [./v2/README.md](./v2/README.md) - Sitio web comercial estático de Kodiquett (`./v2/js/README.md`).

### Global Invariants
- **Aislamiento multi-negocio (`orgId`):** Cada autolavado independiente opera aislado bajo su `orgId` y clave `washq_tenant_<tenantId>_db`; solo sucursales del mismo `orgId` se muestran en **Gestión de Sedes**.
- **Licenciamiento *fail-closed*:** Códigos no registrados reciben `plan: 'express'`; `status === 'inactive'` bloquea el acceso; en producción `MASTER_ADMIN_KEY` es obligatoria (`503` si falta).
- **Integridad contable:** `Resumen`, `Caja`, WhatsApp y Excel diario suman exclusivamente órdenes cobradas/entregadas (`isOrderCollected`) y gastos de la jornada actual (`isExpenseToday`); las liquidaciones de operarios persisten `commissionSettledAt`.
- **Seguridad UI:** Todas las vistas operativas escapan entradas de usuario vía `escapeHtml()` / `textContent` (`master.html` usa su helper local `esc()`) y no exponen PINs en la tabla ni en notificaciones (en `master.html` solo son editables dentro de los modales de Crear/Editar).

### Global Side Effects
- **Persistencia local (`localStorage`):** `washq_tenants_registry`, `washq_tenant_<id>_db`, `washq_active_session`, `washq_last_tenant_code` y `washq_license_info`.
- **Persistencia en nube (Supabase):** Lectura y escritura REST sobre `public.washq_licenses` vía `SUPABASE_URL` y `SUPABASE_SECRET_KEY` (con respaldo local `data/licenses.json` cuando corre offline).
- **Salidas externas del cliente:** Impresión térmica POS (`window.print()`), enlaces `https://wa.me/` y descargas locales `.xlsx` (SheetJS), `.csv` y `.json`.

### System Verification
- Run: `node --check servidor_local.js && node --check sw.js && node --check api/licenses.js && node --check js/config.js && node --check js/utils.js && node --check js/state.js && node --check js/app.js`

