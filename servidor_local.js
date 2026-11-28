/**
 * Servidor Local Ultraliviano para LavaFácil Cali
 * Cero Dependencias (Usa solo los módulos nativos de Node.js)
 * Permite usar el sistema en el PC y conectarse desde cualquier celular en el patio vía Wi-Fi.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { exec } = require('child_process');

const PORT = 3050;
const BASE_DIR = path.resolve(__dirname);
const MAX_BODY_BYTES = 1024 * 1024; // 1 MB límite anti-DoS

function isLoopbackRequest(req) {
  const addr = (req.socket && req.socket.remoteAddress) || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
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
      const isMasterAttempt = Boolean(req.headers.authorization) || Boolean(req.query.masterKey);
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
  const isBlocked =
    normalizedRel.startsWith('..') ||
    path.isAbsolute(normalizedRel) ||
    normalizedRel.split('/').some(seg => seg.startsWith('.')) ||
    normalizedRel.toLowerCase().startsWith('data/') ||
    normalizedRel.toLowerCase().startsWith('api/') ||
    normalizedRel.toLowerCase() === 'servidor_local.js';

  if (isBlocked) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Acceso denegado');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Archivo no encontrado');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('500 Error interno del servidor local');
      }
    } else {
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const localIP = getLocalIP();
  console.log('\n============================================================');
  console.log('            🚗 WASHQ - CONTROL DE AUTOLAVADO 🚗             ');
  console.log('        (100% Offline Soberano • Sin Servidores ni Hosting)   ');
  console.log('============================================================');
  console.log(`\n💻 1. PARA USAR EN ESTE COMPUTADOR:`);
  console.log(`   -> Abre en tu navegador: http://localhost:${PORT}`);
  console.log(`\n📱 2. PARA USAR EN TU CELULAR EN EL PATIO:`);
  console.log(`   -> Conecta el celular al mismo Wi-Fi del negocio y abre:`);
  console.log(`   -> http://${localIP}:${PORT}`);
  console.log(`   -> (En Chrome/Safari del celular, toca "Instalar aplicación"`);
  console.log(`      o "Añadir a la pantalla de inicio" para tenerla como App)\n`);
  console.log('Presiona Ctrl + C en esta ventana para detener el servidor.\n');

  // Abrir automáticamente el navegador en PC
  const openCmd = process.platform === 'win32' ? `start http://localhost:${PORT}` : `xdg-open http://localhost:${PORT}`;
  exec(openCmd);
});
