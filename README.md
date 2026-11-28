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
