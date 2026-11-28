/**
 * WashQ / KodiQuett — Sincronización en Vivo Offline-First (Exclusivo Turbo y Full)
 * POST /api/sync (Header: X-WashQ-License)
 * - action: 'push' -> Upsert LWW basado en client_updated_at, sellando server_updated_at = NOW()
 * - action: 'pull' -> Delta paginado por server_updated_at > since (máx 500 filas por lote)
 */

const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseFetch } = require('./_supabase');
const { PLAN_RANK, verifyLicenseToken } = require('./_crypto');

const LOCAL_LICENSES_FILE = path.join(process.cwd(), 'data', 'licenses.json');
const LOCAL_SYNC_FILE = path.join(process.cwd(), 'data', 'sync_store.json');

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

function toIsoTs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return new Date(val).toISOString();
  if (typeof val === 'string' && val.trim()) {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
}

function toEpochMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const ms = Date.parse(val || '');
  return Number.isFinite(ms) ? ms : 0;
}

function loadLocalSyncStore() {
  try {
    if (fs.existsSync(LOCAL_SYNC_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(LOCAL_SYNC_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (e) {}
  return { meta: {}, orders: {}, expenses: {} };
}

function saveLocalSyncStore(store) {
  try {
    const dir = path.dirname(LOCAL_SYNC_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmp = LOCAL_SYNC_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, LOCAL_SYNC_FILE);
  } catch (e) {}
}

async function verifySyncEligibility(payload) {
  const code = String(payload.code || '').toUpperCase();
  const deviceId = String(payload.deviceId || '').trim();
  const cfg = getSupabaseConfig();

  if (cfg) {
    const rows = await supabaseFetch(
      cfg,
      cfg.licensesTable,
      `?code=eq.${encodeURIComponent(code)}&select=code,plan,status&limit=1`
    );
    const tenant = Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    if (!tenant || tenant.status !== 'active') {
      return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
    }
    if ((PLAN_RANK[tenant.plan] || 0) < PLAN_RANK.pro) {
      return { ok: false, status: 403, errorCode: 'PLAN_INSUFFICIENT', error: 'La sincronización en vivo requiere Plan Turbo o Full.' };
    }
    if (deviceId) {
      const devRows = await supabaseFetch(
        cfg,
        'washq_devices',
        `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=device_id&limit=1`
      );
      if (!Array.isArray(devRows) || devRows.length === 0) {
        return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este dispositivo fue liberado desde la Consola Master.' };
      }
    }
    return { ok: true, cfg };
  }

  // Fallback local
  try {
    if (fs.existsSync(LOCAL_LICENSES_FILE)) {
      const db = JSON.parse(fs.readFileSync(LOCAL_LICENSES_FILE, 'utf8'));
      const tenantsObj = db.tenants && !Array.isArray(db.tenants) ? db.tenants : {};
      const tenant = tenantsObj[code] || Object.values(tenantsObj).find(t => String(t.code).toUpperCase() === code);
      if (!tenant || tenant.status !== 'active') {
        return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
      }
      if ((PLAN_RANK[tenant.plan] || 0) < PLAN_RANK.pro) {
        return { ok: false, status: 403, errorCode: 'PLAN_INSUFFICIENT', error: 'La sincronización en vivo requiere Plan Turbo o Full.' };
      }
      if (deviceId) {
        const devs = (db.devices || {})[code] || [];
        if (!devs.some(d => d.deviceId === deviceId)) {
          return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este dispositivo fue liberado desde la Consola Master.' };
        }
      }
    }
  } catch (e) {}

  return { ok: true, cfg: null };
}

async function handlePushSupabase(cfg, tenantCode, ops) {
  const ackIds = [];
  const serverNowIso = new Date().toISOString();

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || !op.entityType) continue;
    const entityType = String(op.entityType);
    const entityId = String(op.entityId || tenantCode);
    const incomingIso = toIsoTs(op.clientUpdatedAt);
    const incomingMs = toEpochMs(incomingIso);
    const isDeleted = Boolean(op.deleted);
    const payload = (op.payload && typeof op.payload === 'object') ? op.payload : {};

    if (entityType === 'meta') {
      const existingRows = await supabaseFetch(
        cfg,
        'washq_sync_meta',
        `?tenant_code=eq.${encodeURIComponent(tenantCode)}&select=client_updated_at&limit=1`
      );
      const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
      if (!existing || incomingMs >= toEpochMs(existing.client_updated_at)) {
        await supabaseFetch(cfg, 'washq_sync_meta', '?on_conflict=tenant_code', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: {
            tenant_code: tenantCode,
            payload,
            client_updated_at: incomingIso,
            server_updated_at: new Date().toISOString()
          }
        });
      }
      if (op.opId !== undefined) ackIds.push(op.opId);
    } else if (entityType === 'order' || entityType === 'expense') {
      const table = entityType === 'order' ? 'washq_sync_orders' : 'washq_sync_expenses';
      const existingRows = await supabaseFetch(
        cfg,
        table,
        `?tenant_code=eq.${encodeURIComponent(tenantCode)}&id=eq.${encodeURIComponent(entityId)}&select=client_updated_at&limit=1`
      );
      const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
      if (!existing || incomingMs >= toEpochMs(existing.client_updated_at)) {
        await supabaseFetch(cfg, table, '?on_conflict=tenant_code,id', {
          method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: {
            tenant_code: tenantCode,
            id: entityId,
            payload: { ...payload, deleted: isDeleted },
            deleted: isDeleted,
            client_updated_at: incomingIso,
            server_updated_at: new Date().toISOString()
          }
        });
      }
      if (op.opId !== undefined) ackIds.push(op.opId);
    }
  }

  return { ok: true, serverTime: serverNowIso, ackIds };
}

function handlePushLocal(tenantCode, ops) {
  const store = loadLocalSyncStore();
  if (!store.orders[tenantCode]) store.orders[tenantCode] = {};
  if (!store.expenses[tenantCode]) store.expenses[tenantCode] = {};
  const ackIds = [];
  let lastServerIso = new Date().toISOString();

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || !op.entityType) continue;
    const entityType = String(op.entityType);
    const entityId = String(op.entityId || tenantCode);
    const incomingIso = toIsoTs(op.clientUpdatedAt);
    const incomingMs = toEpochMs(incomingIso);
    const isDeleted = Boolean(op.deleted);
    const payload = (op.payload && typeof op.payload === 'object') ? op.payload : {};
    const serverIso = new Date(Date.now() + i).toISOString();
    lastServerIso = serverIso;

    if (entityType === 'meta') {
      const existing = store.meta[tenantCode];
      if (!existing || incomingMs >= toEpochMs(existing.client_updated_at)) {
        store.meta[tenantCode] = {
          tenant_code: tenantCode,
          payload,
          client_updated_at: incomingIso,
          server_updated_at: serverIso
        };
      }
      if (op.opId !== undefined) ackIds.push(op.opId);
    } else if (entityType === 'order') {
      const existing = store.orders[tenantCode][entityId];
      if (!existing || incomingMs >= toEpochMs(existing.client_updated_at)) {
        store.orders[tenantCode][entityId] = {
          tenant_code: tenantCode,
          id: entityId,
          payload: { ...payload, deleted: isDeleted },
          deleted: isDeleted,
          client_updated_at: incomingIso,
          server_updated_at: serverIso
        };
      }
      if (op.opId !== undefined) ackIds.push(op.opId);
    } else if (entityType === 'expense') {
      const existing = store.expenses[tenantCode][entityId];
      if (!existing || incomingMs >= toEpochMs(existing.client_updated_at)) {
        store.expenses[tenantCode][entityId] = {
          tenant_code: tenantCode,
          id: entityId,
          payload: { ...payload, deleted: isDeleted },
          deleted: isDeleted,
          client_updated_at: incomingIso,
          server_updated_at: serverIso
        };
      }
      if (op.opId !== undefined) ackIds.push(op.opId);
    }
  }

  saveLocalSyncStore(store);
  return { ok: true, serverTime: lastServerIso, ackIds };
}

async function handlePullSupabase(cfg, tenantCode, since, limit) {
  const sinceFilter = since ? `&server_updated_at=gt.${encodeURIComponent(since)}` : '';
  const fetchLimit = limit + 1;

  const [metaRows, orderRows, expenseRows] = await Promise.all([
    supabaseFetch(
      cfg,
      'washq_sync_meta',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${sinceFilter}&select=payload,client_updated_at,server_updated_at&limit=1`
    ),
    supabaseFetch(
      cfg,
      'washq_sync_orders',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${sinceFilter}&select=id,payload,deleted,client_updated_at,server_updated_at&order=server_updated_at.asc&limit=${fetchLimit}`
    ),
    supabaseFetch(
      cfg,
      'washq_sync_expenses',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${sinceFilter}&select=id,payload,deleted,client_updated_at,server_updated_at&order=server_updated_at.asc&limit=${fetchLimit}`
    )
  ]);

  const rawOrders = Array.isArray(orderRows) ? orderRows : [];
  const rawExpenses = Array.isArray(expenseRows) ? expenseRows : [];
  const hasMore = rawOrders.length > limit || rawExpenses.length > limit;
  const orders = rawOrders.slice(0, limit);
  const expenses = rawExpenses.slice(0, limit);
  const meta = Array.isArray(metaRows) && metaRows.length > 0 ? metaRows[0] : null;

  let maxCursor = since || '';
  const bumpCursor = (ts) => {
    if (ts && (!maxCursor || toEpochMs(ts) > toEpochMs(maxCursor))) maxCursor = ts;
  };
  if (meta) bumpCursor(meta.server_updated_at);
  orders.forEach(r => bumpCursor(r.server_updated_at));
  expenses.forEach(r => bumpCursor(r.server_updated_at));

  const serverTime = new Date().toISOString();
  return {
    ok: true,
    meta,
    orders,
    expenses,
    hasMore,
    nextCursor: maxCursor || serverTime,
    serverTime
  };
}

function handlePullLocal(tenantCode, since, limit) {
  const store = loadLocalSyncStore();
  const sinceMs = since ? toEpochMs(since) : -1;

  const metaRow = store.meta[tenantCode] || null;
  const meta = metaRow && toEpochMs(metaRow.server_updated_at) > sinceMs ? metaRow : null;

  const allOrders = Object.values(store.orders[tenantCode] || {})
    .filter(r => toEpochMs(r.server_updated_at) > sinceMs)
    .sort((a, b) => toEpochMs(a.server_updated_at) - toEpochMs(b.server_updated_at));

  const allExpenses = Object.values(store.expenses[tenantCode] || {})
    .filter(r => toEpochMs(r.server_updated_at) > sinceMs)
    .sort((a, b) => toEpochMs(a.server_updated_at) - toEpochMs(b.server_updated_at));

  const hasMore = allOrders.length > limit || allExpenses.length > limit;
  const orders = allOrders.slice(0, limit);
  const expenses = allExpenses.slice(0, limit);

  let maxCursor = since || '';
  const bumpCursor = (ts) => {
    if (ts && (!maxCursor || toEpochMs(ts) > toEpochMs(maxCursor))) maxCursor = ts;
  };
  if (meta) bumpCursor(meta.server_updated_at);
  orders.forEach(r => bumpCursor(r.server_updated_at));
  expenses.forEach(r => bumpCursor(r.server_updated_at));

  const serverTime = new Date().toISOString();
  return {
    ok: true,
    meta,
    orders,
    expenses,
    hasMore,
    nextCursor: maxCursor || serverTime,
    serverTime
  };
}

module.exports = async function handler(req, res) {
  const allowedOrigin = getAllowedCorsOrigin(req);
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-WashQ-License');
  res.setHeader('Cache-Control', 'private, no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, error: 'Método no permitido.' });
  }

  const token = String(req.headers['x-washq-license'] || '').trim();
  const verified = verifyLicenseToken(token);
  if (!verified.valid) {
    return res.status(401).json({ ok: false, errorCode: 'INVALID_LICENSE', error: 'Token de licencia inválido o ausente.' });
  }

  if ((PLAN_RANK[verified.payload.plan] || 0) < PLAN_RANK.pro) {
    return res.status(403).json({ ok: false, errorCode: 'PLAN_INSUFFICIENT', error: 'La sincronización en vivo requiere Plan Turbo o Full.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (e) { body = {}; }
  }
  body = body || {};

  const action = String(body.action || '').trim().toLowerCase();
  if (action !== 'push' && action !== 'pull') {
    return res.status(400).json({ ok: false, errorCode: 'INVALID_ACTION', error: 'Acción debe ser push o pull.' });
  }

  try {
    const check = await verifySyncEligibility(verified.payload);
    if (!check.ok) {
      return res.status(check.status).json({
        ok: false,
        errorCode: check.errorCode,
        error: check.error
      });
    }

    const tenantCode = String(verified.payload.code || '').toUpperCase();

    if (action === 'push') {
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 200) : [];
      const result = check.cfg
        ? await handlePushSupabase(check.cfg, tenantCode, ops)
        : handlePushLocal(tenantCode, ops);
      return res.status(200).json(result);
    }

    const since = typeof body.since === 'string' && body.since.trim() ? body.since.trim() : '';
    const limit = Math.min(500, Math.max(1, Number(body.limit) || 500));
    const result = check.cfg
      ? await handlePullSupabase(check.cfg, tenantCode, since, limit)
      : handlePullLocal(tenantCode, since, limit);
    return res.status(200).json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message || 'Error en sincronización.' });
  }
};
