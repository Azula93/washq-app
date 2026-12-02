/**
 * Servidor Local Ultraliviano para WashQ / KodiQuett
 * Cero Dependencias (Usa solo los módulos nativos de Node.js)
 * Permite usar el sistema en el PC y conectarse desde cualquier celular en el patio vía Wi-Fi.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');

// Cargador mínimo de .env local (respeta precedencia de process.env existente)
(function loadLocalEnv() {
  try {
    const envPath = path.resolve(__dirname, '.env');
    if (!fs.existsSync(envPath)) return;
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch (e) {}
})();

const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3050;
const BASE_DIR = path.resolve(__dirname);
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB límite anti-DoS

function isLoopbackRequest(req) {
  const addr = (req.socket && req.socket.remoteAddress) || '';
  const isLoopbackAddr = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  if (!isLoopbackAddr) return false;

  // Rechazar tráfico reenviado por túneles SSH/proxies inversos (ej. conectar_celular.bat / Pinggy)
  const headers = req.headers || {};
  if (
    headers['x-forwarded-for'] ||
    headers['x-forwarded-host'] ||
    headers['x-forwarded-proto'] ||
    headers['forwarded'] ||
    headers['x-real-ip'] ||
    headers['via']
  ) {
    return false;
  }

  const rawHost = String(headers.host || '').trim().toLowerCase();
  if (!rawHost) return false;
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(rawHost);
}

function readJsonBody(req, res, onDone) {
  let bodyData = '';
  let size = 0;
  let aborted = false;

  req.on('data', chunk => {
    if (aborted) return;
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      aborted = true;
      res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Payload demasiado grande (máx 1 MB).' }));
      req.destroy();
      return;
    }
    bodyData += chunk;
  });

  req.on('end', () => {
    if (aborted) return;
    try { req.body = bodyData ? JSON.parse(bodyData) : {}; } catch (e) { req.body = bodyData; }
    onDone();
  });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

function getLocalIP() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    if (/virtual|vethernet|vmware|vbox|host-only/i.test(name)) continue;
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (!iface.address.startsWith('192.168.56.')) {
          return iface.address;
        }
      }
    }
  }
  return 'localhost';
}

function wrapResponse(res) {
  res.status = function (code) {
    this.statusCode = code;
    return this;
  };
  res.json = function (data) {
    this.writeHead(this.statusCode || 200, {
      'Content-Type': 'application/json; charset=utf-8'
    });
    this.end(JSON.stringify(data));
  };
  res.send = function (body) {
    this.writeHead(this.statusCode || 200);
    this.end(body);
  };
}

const server = http.createServer((req, res) => {
  let reqPath = (req.url || '/').split('?')[0];
  try {
    reqPath = decodeURIComponent(reqPath);
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('400 Solicitud inválida');
    return;
  }

  // Enrutamiento API para Sincronización en Vivo (Idéntico a Vercel)
  if (reqPath === '/api/sync' || reqPath.startsWith('/api/sync?')) {
    const syncHandler = require('./api/sync');
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    wrapResponse(res);
    if (req.method === 'POST') {
      readJsonBody(req, res, () => syncHandler(req, res));
    } else {
      syncHandler(req, res);
    }
    return;
  }

  // Enrutamiento API para Bundles por Plan (Idéntico a Vercel)
  if (reqPath === '/api/bundle' || reqPath.startsWith('/api/bundle?')) {
    const bundleHandler = require('./api/bundle');
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    wrapResponse(res);
    bundleHandler(req, res);
    return;
  }

  // Bloquear lectura estática de api/_bundles/ con 404
  if (reqPath.toLowerCase().startsWith('/api/_bundles')) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 Archivo no encontrado');
    return;
  }

  // Enrutamiento API para Licencias (Idéntico a Vercel)
  if (reqPath.startsWith('/api/licenses')) {
    const licensesHandler = require('./api/licenses');
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    req.query = Object.fromEntries(parsedUrl.searchParams.entries());
    wrapResponse(res);

    if (req.method === 'POST') {
      readJsonBody(req, res, () => {
        const isPublicActivate = req.body && req.body.action === 'activateDevice';
        const isMasterAttempt = !isPublicActivate || Boolean(req.headers.authorization) || Boolean(req.query.masterKey);
        if (isMasterAttempt && !isLoopbackRequest(req) && process.env.WASHQ_ENABLE_LAN_MASTER !== 'true') {
          res.status(403).json({ ok: false, error: 'Consola Master restringida a localhost en servidor local.' });
          return;
        }
        licensesHandler(req, res);
      });
      return;
    } else {
      const isPublicGet = req.method === 'OPTIONS' || Boolean(req.query.tenant) || req.query.action === 'listOrgTenants';
      const isMasterAttempt = !isPublicGet || Boolean(req.headers.authorization) || Boolean(req.query.masterKey);
      if (isMasterAttempt && !isLoopbackRequest(req) && process.env.WASHQ_ENABLE_LAN_MASTER !== 'true') {
        res.status(403).json({ ok: false, error: 'Consola Master restringida a localhost en servidor local.' });
        return;
      }
      licensesHandler(req, res);
      return;
    }
  }

  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  // Protección contra Path Traversal y acceso a archivos sensibles/ocultos
  const relativePath = reqPath.replace(/^[/\\]+/, '');
  const filePath = path.resolve(BASE_DIR, relativePath);
  const normalizedRel = path.relative(BASE_DIR, filePath).replace(/\\/g, '/');
  const lowerRel = normalizedRel.toLowerCase();
  const isMasterPage = lowerRel === 'master.html' || lowerRel === 'master';
  const isBlocked =
    normalizedRel.startsWith('..') ||
    path.isAbsolute(normalizedRel) ||
    normalizedRel.split('/').some(seg => seg.startsWith('.')) ||
    lowerRel.startsWith('data/') ||
    lowerRel.startsWith('api/') ||
    lowerRel.startsWith('docs/') ||
    lowerRel.startsWith('scripts/') ||
    lowerRel === 'servidor_local.js' ||
    /\.(md|bat|sql)$/i.test(lowerRel) ||
    (isMasterPage && !isLoopbackRequest(req) && process.env.WASHQ_ENABLE_LAN_MASTER !== 'true');

  if (isBlocked) {
    res.writeHead(403, {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Content-Type-Options': 'nosniff'
    });
    res.end('403 Acceso denegado');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
        res.end('404 Archivo no encontrado');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain', 'X-Content-Type-Options': 'nosniff' });
        res.end('500 Error interno del servidor local');
      }
    } else {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin'
      });
      res.end(content);
    }
  });
});

if (require.main === module) {
  server.listen(PORT, '0.0.0.0', () => {
    const boundPort = (server.address() && server.address().port) || PORT;
    const localIP = getLocalIP();
    console.log('\n============================================================');
    console.log('            🚗 WASHQ - CONTROL DE AUTOLAVADO 🚗             ');
    console.log('        (100% Offline Soberano • Sin Servidores ni Hosting)   ');
    console.log('============================================================');
    if (!process.env.LICENSE_SIGNING_PRIVATE_KEY && !process.env.license_signing_private_key) {
      console.warn('\n⚠️  AVISO: Falta LICENSE_SIGNING_PRIVATE_KEY en .env.');
      console.warn('   Las firmas locales no coincidirán con la clave pública del navegador hasta configurarla en .env.\n');
    }
    console.log(`\n💻 1. PARA USAR EN ESTE COMPUTADOR:`);
    console.log(`   -> Abre en tu navegador: http://localhost:${boundPort}`);
    console.log(`\n📱 2. PARA USAR EN TU CELULAR EN EL PATIO:`);
    console.log(`   -> Conecta el celular al mismo Wi-Fi del negocio y abre:`);
    console.log(`   -> http://${localIP}:${boundPort}\n`);
    console.log('Presiona Ctrl + C en esta ventana para detener el servidor.\n');

    if (process.env.WASHQ_NO_OPEN !== '1' && PORT !== 0) {
      const openCmd = process.platform === 'win32' ? `start http://localhost:${boundPort}` : `xdg-open http://localhost:${boundPort}`;
      exec(openCmd);
    }
  });
}

module.exports = { server };
