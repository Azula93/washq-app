/**
 * WashQ / KodiQuett — Cloudflare Workers Entrypoint (Static Assets + API sobre D1)
 * Enruta /api/licenses, /api/bundle y /api/sync hacia los handlers compartidos
 * inyectando Cloudflare D1 (env.DB) y los bundles pre-empaquetados en memoria.
 */

import licensesHandler from '../api/licenses.js';
import bundleHandler from '../api/bundle.js';
import syncHandler from '../api/sync.js';

import xlsxBundleText from '../api/_bundles/xlsx.full.min.js';
import turboBundleText from '../api/_bundles/turbo-bundle.js';
import fullBundleText from '../api/_bundles/full-bundle.js';

const PRELOADED_BUNDLES = {
  pro: `${xlsxBundleText}\n;\n${turboBundleText}`,
  elite: fullBundleText
};

function syncProcessEnv(env) {
  if (typeof process === 'undefined' || !process.env) return;
  process.env.NODE_ENV = 'production';
  if (env.MASTER_ADMIN_KEY) process.env.MASTER_ADMIN_KEY = String(env.MASTER_ADMIN_KEY);
  if (env.LICENSE_SIGNING_PRIVATE_KEY) process.env.LICENSE_SIGNING_PRIVATE_KEY = String(env.LICENSE_SIGNING_PRIVATE_KEY);
  if (env.ALLOWED_ORIGIN) process.env.ALLOWED_ORIGIN = String(env.ALLOWED_ORIGIN);
}

async function runNodeHandler(handler, request, env) {
  syncProcessEnv(env);
  const url = new URL(request.url);

  const headersObj = {};
  request.headers.forEach((value, key) => {
    headersObj[key.toLowerCase()] = value;
  });
  // En Cloudflare, cf-connecting-ip es autoritativo: sobrescribir siempre x-forwarded-for para impedir spoofing
  if (headersObj['cf-connecting-ip']) {
    headersObj['x-forwarded-for'] = headersObj['cf-connecting-ip'];
  }
  if (!headersObj.host) {
    headersObj.host = url.host;
  }

  const query = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });

  const MAX_BODY_BYTES = 1024 * 1024; // 1 MB
  let body = undefined;
  if (request.method !== 'GET' && request.method !== 'HEAD' && request.method !== 'OPTIONS') {
    const contentLen = Number(headersObj['content-length'] || 0);
    if (contentLen > MAX_BODY_BYTES) {
      return new Response(JSON.stringify({ ok: false, errorCode: 'PAYLOAD_TOO_LARGE', error: 'Cuerpo de solicitud excede el límite permitido (1 MB).' }), {
        status: 413,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }
      });
    }
    const rawText = await request.text();
    if (rawText.length > MAX_BODY_BYTES) {
      return new Response(JSON.stringify({ ok: false, errorCode: 'PAYLOAD_TOO_LARGE', error: 'Cuerpo de solicitud excede el límite permitido (1 MB).' }), {
        status: 413,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store' }
      });
    }
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch (e) {
        body = rawText;
      }
    } else {
      body = {};
    }
  }

  const req = {
    method: request.method,
    url: url.pathname + url.search,
    headers: headersObj,
    query,
    body,
    socket: { remoteAddress: headersObj['cf-connecting-ip'] || 'cloudflare' },
    _d1: env.DB || null,
    _isCloudflareWorker: true,
    _signingKey: env.LICENSE_SIGNING_PRIVATE_KEY ? String(env.LICENSE_SIGNING_PRIVATE_KEY) : '',
    _bundles: PRELOADED_BUNDLES
  };

  let statusCode = 200;
  const respHeaders = new Headers({
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  let responseBody = '';
  let ended = false;

  const res = {
    setHeader(name, value) {
      if (value !== undefined && value !== null) {
        respHeaders.set(String(name), String(value));
      }
    },
    getHeader(name) {
      return respHeaders.get(String(name));
    },
    status(code) {
      statusCode = Number(code) || 200;
      return this;
    },
    json(data) {
      respHeaders.set('Content-Type', 'application/json; charset=utf-8');
      responseBody = JSON.stringify(data);
      ended = true;
      return this;
    },
    send(data) {
      if (typeof data === 'object' && data !== null && !(data instanceof Uint8Array)) {
        return this.json(data);
      }
      responseBody = data === undefined || data === null ? '' : data;
      ended = true;
      return this;
    },
    end(data) {
      if (data !== undefined && data !== null) {
        responseBody = data;
      }
      ended = true;
      return this;
    }
  };

  await handler(req, res);
  if (!ended && responseBody === '') {
    responseBody = '';
  }

  return new Response(responseBody, {
    status: statusCode,
    headers: respHeaders
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    if (pathname === '/api/licenses') {
      return runNodeHandler(licensesHandler, request, env);
    }
    if (pathname === '/api/bundle') {
      return runNodeHandler(bundleHandler, request, env);
    }
    if (pathname === '/api/sync') {
      return runNodeHandler(syncHandler, request, env);
    }
    if (pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ ok: false, error: 'Endpoint no encontrado.' }), {
        status: 404,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'private, no-store'
        }
      });
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not Found', { status: 404 });
  }
};
