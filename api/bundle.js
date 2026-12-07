/**
 * WashQ / KodiQuett — Entrega Autenticada de Módulos por Plan (Gating Grueso)
 * GET /api/bundle?tier=pro|elite&v=<ver>
 * Verifica firma ECDSA P-256 (X-WashQ-License), rango del plan y dispositivo activo en Supabase.
 */

const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseFetch } = require('./_supabase');
const { PLAN_RANK, verifyLicenseTokenAsync } = require('./_crypto');

const LOCAL_DATA_FILE = path.join(process.cwd(), 'data', 'licenses.json');

function getAllowedCorsOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers.host;
  if (!origin) return '*';
  try {
    const o = new URL(origin);
    if (o.host === host || o.hostname === 'localhost' || o.hostname === '127.0.0.1' || o.hostname.endsWith('.kodiquett.com') || o.hostname === 'kodiquett.com') {
      return origin;
    }
  } catch (e) {}
  return '';
}

async function verifyActiveTenantAndDevice(payload, d1) {
  const code = String(payload.code || '').toUpperCase();
  const deviceId = String(payload.deviceId || '').trim();
  if (!deviceId) {
    return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Token sin identificador de dispositivo válido.' };
  }

  if (d1 && typeof d1.prepare === 'function') {
    const tenant = await d1.prepare('SELECT code, plan, status, seq FROM washq_licenses WHERE code = ? LIMIT 1').bind(code).first();
    if (!tenant || tenant.status !== 'active') {
      return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
    }
    const dev = await d1.prepare('SELECT device_id FROM washq_devices WHERE tenant_code = ? AND device_id = ? LIMIT 1').bind(code, deviceId).first();
    if (!dev) {
      return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este equipo fue liberado desde la Consola Master.' };
    }
    return { ok: true, currentPlan: tenant.plan || 'express' };
  }

  const cfg = getSupabaseConfig();

  if (cfg) {
    const rows = await supabaseFetch(
      cfg,
      cfg.licensesTable,
      `?code=eq.${encodeURIComponent(code)}&select=code,plan,status,seq&limit=1`
    );
    const tenant = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!tenant || tenant.status !== 'active') {
      return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
    }
    const devRows = await supabaseFetch(
      cfg,
      'washq_devices',
      `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=device_id&limit=1`
    );
    if (!Array.isArray(devRows) || devRows.length === 0) {
      return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este equipo fue liberado desde la Consola Master.' };
    }
    return { ok: true, currentPlan: tenant.plan || 'express' };
  }

  // Fallback local (desarrollo y pruebas automatizadas sin Supabase)
  try {
    if (fs.existsSync(LOCAL_DATA_FILE)) {
      const db = JSON.parse(fs.readFileSync(LOCAL_DATA_FILE, 'utf8'));
      const tenantsObj = db.tenants && !Array.isArray(db.tenants) ? db.tenants : {};
      const tenant = tenantsObj[code] || Object.values(tenantsObj).find(t => String(t.code).toUpperCase() === code);
      if (!tenant || tenant.status !== 'active') {
        return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
      }
      const devs = (db.devices || {})[code] || [];
      if (!devs.some(d => d.deviceId === deviceId)) {
        return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este equipo fue liberado desde la Consola Master.' };
      }
      return { ok: true, currentPlan: tenant.plan || 'express' };
    }
  } catch (e) {
    console.error('[Bundle API] Error leyendo registro local:', e);
    return { ok: false, status: 500, errorCode: 'STORE_ERROR', error: 'Error verificando estado de licencia.' };
  }

  return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede no encontrada en registro local.' };
}

function readBundleSource(tier, preloadedBundles) {
  if (preloadedBundles && typeof preloadedBundles === 'object') {
    if (tier === 'pro' && preloadedBundles.pro) return preloadedBundles.pro;
    if (tier === 'elite' && preloadedBundles.elite) return preloadedBundles.elite;
  }
  if (tier === 'pro') {
    const xlsxPath = path.join(process.cwd(), 'api', '_bundles', 'xlsx.full.min.js');
    const turboPath = path.join(process.cwd(), 'api', '_bundles', 'turbo-bundle.js');
    const xlsxCode = fs.readFileSync(xlsxPath, 'utf8');
    const turboCode = fs.readFileSync(turboPath, 'utf8');
    return `${xlsxCode}\n;\n${turboCode}`;
  }
  if (tier === 'elite') {
    const fullPath = path.join(process.cwd(), 'api', '_bundles', 'full-bundle.js');
    return fs.readFileSync(fullPath, 'utf8');
  }
  return null;
}

module.exports = async function handler(req, res) {
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-WashQ-License');
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Método no permitido.' });
  }

  const tier = String((req.query && req.query.tier) || '').trim().toLowerCase();
  if (tier !== 'pro' && tier !== 'elite') {
    return res.status(400).json({ ok: false, errorCode: 'INVALID_TIER', error: 'Parámetro tier debe ser pro o elite.' });
  }

  const token = String(req.headers['x-washq-license'] || '').trim();
  const verified = await verifyLicenseTokenAsync(token);
  if (!verified.valid) {
    return res.status(401).json({ ok: false, errorCode: 'INVALID_LICENSE', error: 'Token de licencia inválido o ausente.' });
  }

  const tokenPlan = verified.payload.plan;
  if ((PLAN_RANK[tokenPlan] || 0) < (PLAN_RANK[tier] || 99)) {
    return res.status(403).json({ ok: false, errorCode: 'PLAN_INSUFFICIENT', error: 'Tu plan actual no incluye este módulo.' });
  }

  try {
    const liveCheck = await verifyActiveTenantAndDevice(verified.payload, req._d1);
    if (!liveCheck.ok) {
      return res.status(liveCheck.status).json({
        ok: false,
        errorCode: liveCheck.errorCode,
        error: liveCheck.error
      });
    }
    if ((PLAN_RANK[liveCheck.currentPlan] || 0) < (PLAN_RANK[tier] || 99)) {
      return res.status(403).json({
        ok: false,
        errorCode: 'PLAN_INSUFFICIENT',
        error: 'El plan de esta sede fue actualizado y ya no incluye este módulo.'
      });
    }

    const jsSource = readBundleSource(tier, req._bundles);
    if (!jsSource) {
      return res.status(404).json({ ok: false, error: 'Módulo no encontrado.' });
    }

    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.status(200);
    if (typeof res.send === 'function') {
      return res.send(jsSource);
    }
    return res.end(jsSource);
  } catch (err) {
    console.error('[Bundle API] Error:', err);
    return res.status(500).json({ ok: false, error: 'Error interno entregando módulo.' });
  }
};
