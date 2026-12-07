/**
 * WashQ / KodiQuett — Sincronización en Vivo Offline-First (Exclusivo Turbo y Full)
 * POST /api/sync (Header: X-WashQ-License)
 * - action: 'push' -> Upsert batch LWW (deduplicado por entidad/id, chunks <= 50, server_updated_at escalonado)
 * - action: 'pull' -> Delta paginado con cursor determinista compuesto "ts|id" (ORDER BY server_updated_at ASC, id ASC)
 *                     y modo metaOnly: true para hidratar operarios en Paso 1 sin guardar cursor.
 */

const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseFetch } = require('./_supabase');
const { PLAN_RANK, verifyLicenseTokenAsync } = require('./_crypto');

const LOCAL_LICENSES_FILE = path.join(process.cwd(), 'data', 'licenses.json');
const LOCAL_SYNC_FILE = path.join(process.cwd(), 'data', 'sync_store.json');
const MAX_FUTURE_SKEW_MS = 5 * 60 * 1000; // 5 min tolerancia reloj cliente (anti-envenenamiento LWW)
const SAFE_ENTITY_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function isSafeEntityId(id) {
  return typeof id === 'string' && SAFE_ENTITY_ID_RE.test(id) && !FORBIDDEN_KEYS.has(id);
}

function escapePostgrestQuotedValue(val) {
  return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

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
  const maxAllowedMs = Date.now() + MAX_FUTURE_SKEW_MS;
  let ms = NaN;
  if (typeof val === 'number' && Number.isFinite(val)) {
    ms = val;
  } else if (typeof val === 'string' && val.trim()) {
    ms = Date.parse(val);
  }
  if (!Number.isFinite(ms)) {
    return new Date().toISOString();
  }
  return new Date(Math.min(ms, maxAllowedMs)).toISOString();
}

function toEpochMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  const ms = Date.parse(val || '');
  return Number.isFinite(ms) ? ms : 0;
}

function parseCursor(since) {
  const raw = typeof since === 'string' ? since.trim() : '';
  if (!raw) return { ts: '', tsMs: -1, id: '', invalid: false };
  const sep = raw.indexOf('|');
  const rawTs = sep !== -1 ? raw.slice(0, sep).trim() : raw;
  const rawId = sep !== -1 ? raw.slice(sep + 1).trim() : '';

  const tsMs = Date.parse(rawTs);
  if (!Number.isFinite(tsMs)) {
    return { ts: '', tsMs: -1, id: '', invalid: true };
  }
  if (rawId && !isSafeEntityId(rawId)) {
    return { ts: '', tsMs: -1, id: '', invalid: true };
  }
  return { ts: new Date(tsMs).toISOString(), tsMs, id: rawId, invalid: false };
}

function formatCursor(ts, id) {
  if (!ts) return '';
  return id ? `${ts}|${id}` : ts;
}

function compareKeyset(aTs, aId, bTs, bId) {
  const diff = toEpochMs(aTs) - toEpochMs(bTs);
  if (diff !== 0) return diff;
  return String(aId || '').localeCompare(String(bId || ''));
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

async function verifySyncEligibility(payload, d1) {
  const code = String(payload.code || '').toUpperCase();
  const deviceId = String(payload.deviceId || '').trim();
  if (!deviceId) {
    return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Token sin identificador de dispositivo válido.' };
  }

  if (d1 && typeof d1.prepare === 'function') {
    const tenant = await d1.prepare('SELECT code, plan, status FROM washq_licenses WHERE code = ? LIMIT 1').bind(code).first();
    if (!tenant || tenant.status !== 'active') {
      return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede inactiva o no encontrada.' };
    }
    if ((PLAN_RANK[tenant.plan] || 0) < PLAN_RANK.pro) {
      return { ok: false, status: 403, errorCode: 'PLAN_INSUFFICIENT', error: 'La sincronización en vivo requiere Plan Turbo o Full.' };
    }
    const dev = await d1.prepare('SELECT device_id FROM washq_devices WHERE tenant_code = ? AND device_id = ? LIMIT 1').bind(code, deviceId).first();
    if (!dev) {
      return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este dispositivo fue liberado desde la Consola Master.' };
    }
    return { ok: true, d1, cfg: null };
  }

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
    const devRows = await supabaseFetch(
      cfg,
      'washq_devices',
      `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=device_id&limit=1`
    );
    if (!Array.isArray(devRows) || devRows.length === 0) {
      return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este dispositivo fue liberado desde la Consola Master.' };
    }
    return { ok: true, cfg };
  }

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
      const devs = (db.devices || {})[code] || [];
      if (!devs.some(d => d.deviceId === deviceId)) {
        return { ok: false, status: 403, errorCode: 'DEVICE_REVOKED', error: 'Este dispositivo fue liberado desde la Consola Master.' };
      }
      return { ok: true, cfg: null };
    }
  } catch (e) {
    console.error('[Sync API] Error leyendo registro local:', e);
    return { ok: false, status: 500, errorCode: 'STORE_ERROR', error: 'Error verificando estado de licencia.' };
  }

  return { ok: false, status: 403, errorCode: 'TENANT_INACTIVE', error: 'Sede no encontrada en registro local.' };
}

function deduplicatePushOps(ops, tenantCode) {
  const ackIds = [];
  let latestMeta = null;
  const orderMap = new Map();
  const expenseMap = new Map();

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (!op || !op.entityType) continue;
    if (op.opId !== undefined) ackIds.push(op.opId);

    const entityType = String(op.entityType);
    const entityId = String(op.entityId || tenantCode).trim();
    const incomingIso = toIsoTs(op.clientUpdatedAt);
    const incomingMs = toEpochMs(incomingIso);
    const isDeleted = Boolean(op.deleted);
    const payload = (op.payload && typeof op.payload === 'object') ? op.payload : {};

    const entry = { entityId, incomingIso, incomingMs, isDeleted, payload };
    if (entityType === 'meta') {
      if (!latestMeta || incomingMs >= latestMeta.incomingMs) latestMeta = entry;
    } else if (entityType === 'order') {
      if (!isSafeEntityId(entityId)) continue;
      const prev = orderMap.get(entityId);
      if (!prev || incomingMs >= prev.incomingMs) orderMap.set(entityId, entry);
    } else if (entityType === 'expense') {
      if (!isSafeEntityId(entityId)) continue;
      const prev = expenseMap.get(entityId);
      if (!prev || incomingMs >= prev.incomingMs) expenseMap.set(entityId, entry);
    }
  }

  return { ackIds, latestMeta, orders: Array.from(orderMap.values()), expenses: Array.from(expenseMap.values()) };
}

async function batchUpsertSupabaseEntity(cfg, table, tenantCode, entries, baseNowMs) {
  if (entries.length === 0) return;

  // Consultar client_updated_at existentes en chunks de máximo 50 IDs (evita HTTP 414)
  const existingMap = new Map();
  for (let i = 0; i < entries.length; i += 50) {
    const chunk = entries.slice(i, i + 50);
    const idList = chunk.map(e => `"${escapePostgrestQuotedValue(e.entityId)}"`).join(',');
    const rows = await supabaseFetch(
      cfg,
      table,
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}&id=in.(${encodeURIComponent(idList)})&select=id,client_updated_at`
    );
    (Array.isArray(rows) ? rows : []).forEach(r => {
      if (r && r.id) existingMap.set(String(r.id), toEpochMs(r.client_updated_at));
    });
  }

  const winners = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const existingMs = existingMap.has(e.entityId) ? existingMap.get(e.entityId) : -1;
    if (existingMs === -1 || e.incomingMs >= existingMs) {
      winners.push({
        tenant_code: tenantCode,
        id: e.entityId,
        payload: { ...e.payload, deleted: e.isDeleted },
        deleted: e.isDeleted,
        client_updated_at: e.incomingIso,
        server_updated_at: new Date(baseNowMs + winners.length).toISOString()
      });
    }
  }

  if (winners.length > 0) {
    await supabaseFetch(cfg, table, '?on_conflict=tenant_code,id', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
      body: winners
    });
  }
}

async function handlePushSupabase(cfg, tenantCode, ops) {
  const { ackIds, latestMeta, orders, expenses } = deduplicatePushOps(ops, tenantCode);
  const baseNow = Date.now();

  if (latestMeta) {
    const existingRows = await supabaseFetch(
      cfg,
      'washq_sync_meta',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}&select=client_updated_at&limit=1`
    );
    const existing = Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
    if (!existing || latestMeta.incomingMs >= toEpochMs(existing.client_updated_at)) {
      await supabaseFetch(cfg, 'washq_sync_meta', '?on_conflict=tenant_code', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: {
          tenant_code: tenantCode,
          payload: latestMeta.payload,
          client_updated_at: latestMeta.incomingIso,
          server_updated_at: new Date(baseNow).toISOString()
        }
      });
    }
  }

  await batchUpsertSupabaseEntity(cfg, 'washq_sync_orders', tenantCode, orders, baseNow + 1);
  await batchUpsertSupabaseEntity(cfg, 'washq_sync_expenses', tenantCode, expenses, baseNow + 1 + orders.length);

  return { ok: true, serverTime: new Date().toISOString(), ackIds };
}

function handlePushLocal(tenantCode, ops) {
  const store = loadLocalSyncStore();
  if (!store.orders[tenantCode]) store.orders[tenantCode] = {};
  if (!store.expenses[tenantCode]) store.expenses[tenantCode] = {};
  const { ackIds, latestMeta, orders, expenses } = deduplicatePushOps(ops, tenantCode);
  const baseNow = Date.now();
  let seq = 0;

  if (latestMeta) {
    const existing = store.meta[tenantCode];
    if (!existing || latestMeta.incomingMs >= toEpochMs(existing.client_updated_at)) {
      store.meta[tenantCode] = {
        tenant_code: tenantCode,
        payload: latestMeta.payload,
        client_updated_at: latestMeta.incomingIso,
        server_updated_at: new Date(baseNow + (seq++)).toISOString()
      };
    }
  }

  orders.forEach(e => {
    const existing = Object.prototype.hasOwnProperty.call(store.orders[tenantCode], e.entityId)
      ? store.orders[tenantCode][e.entityId]
      : null;
    if (!existing || e.incomingMs >= toEpochMs(existing.client_updated_at)) {
      store.orders[tenantCode][e.entityId] = {
        tenant_code: tenantCode,
        id: e.entityId,
        payload: { ...e.payload, deleted: e.isDeleted },
        deleted: e.isDeleted,
        client_updated_at: e.incomingIso,
        server_updated_at: new Date(baseNow + (seq++)).toISOString()
      };
    }
  });

  expenses.forEach(e => {
    const existing = Object.prototype.hasOwnProperty.call(store.expenses[tenantCode], e.entityId)
      ? store.expenses[tenantCode][e.entityId]
      : null;
    if (!existing || e.incomingMs >= toEpochMs(existing.client_updated_at)) {
      store.expenses[tenantCode][e.entityId] = {
        tenant_code: tenantCode,
        id: e.entityId,
        payload: { ...e.payload, deleted: e.isDeleted },
        deleted: e.isDeleted,
        client_updated_at: e.incomingIso,
        server_updated_at: new Date(baseNow + (seq++)).toISOString()
      };
    }
  });

  saveLocalSyncStore(store);
  return { ok: true, serverTime: new Date(baseNow + seq).toISOString(), ackIds };
}

function computeNextCursor(since, meta, orders, expenses, ordersTruncated, expensesTruncated, serverTime) {
  const truncatedBounds = [];
  if (ordersTruncated && orders.length > 0) {
    const last = orders[orders.length - 1];
    truncatedBounds.push({ ts: last.server_updated_at, id: last.id });
  }
  if (expensesTruncated && expenses.length > 0) {
    const last = expenses[expenses.length - 1];
    truncatedBounds.push({ ts: last.server_updated_at, id: last.id });
  }
  if (truncatedBounds.length > 0) {
    truncatedBounds.sort((a, b) => compareKeyset(a.ts, a.id, b.ts, b.id));
    return formatCursor(truncatedBounds[0].ts, truncatedBounds[0].id);
  }

  let maxTs = '';
  let maxId = '';
  const bump = (ts, id) => {
    if (!ts) return;
    if (!maxTs || compareKeyset(ts, id, maxTs, maxId) > 0) {
      maxTs = ts;
      maxId = id || '';
    }
  };
  if (meta) bump(meta.server_updated_at, '');
  orders.forEach(r => bump(r.server_updated_at, r.id));
  expenses.forEach(r => bump(r.server_updated_at, r.id));

  if (maxTs) return formatCursor(maxTs, maxId);
  return since || formatCursor(serverTime, '');
}

async function handlePullSupabase(cfg, tenantCode, since, limit, metaOnly) {
  const serverTime = new Date().toISOString();
  const cursor = parseCursor(since);

  if (metaOnly) {
    const metaRows = await supabaseFetch(
      cfg,
      'washq_sync_meta',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}&select=payload,client_updated_at,server_updated_at&limit=1`
    );
    const meta = Array.isArray(metaRows) && metaRows.length > 0 ? metaRows[0] : null;
    return { ok: true, meta, orders: [], expenses: [], hasMore: false, nextCursor: '', serverTime };
  }

  const metaFilter = cursor.ts ? `&server_updated_at=gt.${encodeURIComponent(cursor.ts)}` : '';
  const keysetFilter = cursor.ts
    ? (cursor.id
      ? `&or=(server_updated_at.gt.${encodeURIComponent(cursor.ts)},and(server_updated_at.eq.${encodeURIComponent(cursor.ts)},id.gt.${encodeURIComponent(cursor.id)}))`
      : `&server_updated_at=gt.${encodeURIComponent(cursor.ts)}`)
    : '';
  const fetchLimit = limit + 1;

  const [metaRows, orderRows, expenseRows] = await Promise.all([
    supabaseFetch(
      cfg,
      'washq_sync_meta',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${metaFilter}&select=payload,client_updated_at,server_updated_at&limit=1`
    ),
    supabaseFetch(
      cfg,
      'washq_sync_orders',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${keysetFilter}&select=id,payload,deleted,client_updated_at,server_updated_at&order=server_updated_at.asc,id.asc&limit=${fetchLimit}`
    ),
    supabaseFetch(
      cfg,
      'washq_sync_expenses',
      `?tenant_code=eq.${encodeURIComponent(tenantCode)}${keysetFilter}&select=id,payload,deleted,client_updated_at,server_updated_at&order=server_updated_at.asc,id.asc&limit=${fetchLimit}`
    )
  ]);

  const rawOrders = Array.isArray(orderRows) ? orderRows : [];
  const rawExpenses = Array.isArray(expenseRows) ? expenseRows : [];
  const ordersTruncated = rawOrders.length > limit;
  const expensesTruncated = rawExpenses.length > limit;
  const hasMore = ordersTruncated || expensesTruncated;
  const orders = rawOrders.slice(0, limit);
  const expenses = rawExpenses.slice(0, limit);
  const meta = Array.isArray(metaRows) && metaRows.length > 0 ? metaRows[0] : null;
  const nextCursor = computeNextCursor(since, meta, orders, expenses, ordersTruncated, expensesTruncated, serverTime);

  return { ok: true, meta, orders, expenses, hasMore, nextCursor, serverTime };
}

function parseD1Json(val, fallback) {
  if (val && typeof val === 'object') return val;
  if (typeof val === 'string' && val.trim()) {
    try { return JSON.parse(val); } catch (e) {}
  }
  return fallback;
}

async function batchUpsertD1Entity(d1, table, tenantCode, entries, baseNowMs) {
  if (entries.length === 0) return;

  const existingMap = new Map();
  for (let i = 0; i < entries.length; i += 50) {
    const chunk = entries.slice(i, i + 50);
    const placeholders = chunk.map(() => '?').join(',');
    const res = await d1.prepare(
      `SELECT id, client_updated_at FROM ${table} WHERE tenant_code = ? AND id IN (${placeholders})`
    ).bind(tenantCode, ...chunk.map(e => e.entityId)).all();
    const rows = (res && Array.isArray(res.results)) ? res.results : [];
    rows.forEach(r => {
      if (r && r.id) existingMap.set(String(r.id), toEpochMs(r.client_updated_at));
    });
  }

  const stmts = [];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const existingMs = existingMap.has(e.entityId) ? existingMap.get(e.entityId) : -1;
    if (existingMs === -1 || e.incomingMs >= existingMs) {
      const serverTs = new Date(baseNowMs + stmts.length).toISOString();
      const payloadStr = JSON.stringify({ ...e.payload, deleted: e.isDeleted });
      stmts.push(
        d1.prepare(
          `INSERT INTO ${table} (tenant_code, id, payload, deleted, client_updated_at, server_updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(tenant_code, id) DO UPDATE SET
             payload = excluded.payload,
             deleted = excluded.deleted,
             client_updated_at = excluded.client_updated_at,
             server_updated_at = excluded.server_updated_at`
        ).bind(tenantCode, e.entityId, payloadStr, e.isDeleted ? 1 : 0, e.incomingIso, serverTs)
      );
    }
  }

  if (stmts.length > 0) {
    if (typeof d1.batch === 'function') {
      await d1.batch(stmts);
    } else {
      for (const s of stmts) await s.run();
    }
  }
}

async function handlePushD1(d1, tenantCode, ops) {
  const { ackIds, latestMeta, orders, expenses } = deduplicatePushOps(ops, tenantCode);
  const baseNow = Date.now();

  if (latestMeta) {
    const existing = await d1.prepare(
      'SELECT client_updated_at FROM washq_sync_meta WHERE tenant_code = ? LIMIT 1'
    ).bind(tenantCode).first();
    if (!existing || latestMeta.incomingMs >= toEpochMs(existing.client_updated_at)) {
      const serverTs = new Date(baseNow).toISOString();
      await d1.prepare(
        `INSERT INTO washq_sync_meta (tenant_code, payload, client_updated_at, server_updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(tenant_code) DO UPDATE SET
           payload = excluded.payload,
           client_updated_at = excluded.client_updated_at,
           server_updated_at = excluded.server_updated_at`
      ).bind(tenantCode, JSON.stringify(latestMeta.payload || {}), latestMeta.incomingIso, serverTs).run();
    }
  }

  await batchUpsertD1Entity(d1, 'washq_sync_orders', tenantCode, orders, baseNow + 1);
  await batchUpsertD1Entity(d1, 'washq_sync_expenses', tenantCode, expenses, baseNow + 1 + orders.length);

  return { ok: true, serverTime: new Date().toISOString(), ackIds };
}

async function handlePullD1(d1, tenantCode, since, limit, metaOnly) {
  const serverTime = new Date().toISOString();
  const cursor = parseCursor(since);

  const normalizeMeta = (row) => row ? {
    payload: parseD1Json(row.payload, {}),
    client_updated_at: row.client_updated_at,
    server_updated_at: row.server_updated_at
  } : null;

  const normalizeEntity = (row) => ({
    id: row.id,
    payload: parseD1Json(row.payload, {}),
    deleted: Boolean(row.deleted),
    client_updated_at: row.client_updated_at,
    server_updated_at: row.server_updated_at
  });

  if (metaOnly) {
    const row = await d1.prepare(
      'SELECT payload, client_updated_at, server_updated_at FROM washq_sync_meta WHERE tenant_code = ? LIMIT 1'
    ).bind(tenantCode).first();
    return { ok: true, meta: normalizeMeta(row), orders: [], expenses: [], hasMore: false, nextCursor: '', serverTime };
  }

  const fetchLimit = limit + 1;
  const metaPromise = cursor.ts
    ? d1.prepare('SELECT payload, client_updated_at, server_updated_at FROM washq_sync_meta WHERE tenant_code = ? AND server_updated_at > ? LIMIT 1').bind(tenantCode, cursor.ts).first()
    : d1.prepare('SELECT payload, client_updated_at, server_updated_at FROM washq_sync_meta WHERE tenant_code = ? LIMIT 1').bind(tenantCode).first();

  const queryEntity = (table) => {
    if (!cursor.ts) {
      return d1.prepare(
        `SELECT id, payload, deleted, client_updated_at, server_updated_at FROM ${table} WHERE tenant_code = ? ORDER BY server_updated_at ASC, id ASC LIMIT ?`
      ).bind(tenantCode, fetchLimit).all();
    }
    if (cursor.id) {
      return d1.prepare(
        `SELECT id, payload, deleted, client_updated_at, server_updated_at FROM ${table} WHERE tenant_code = ? AND (server_updated_at > ? OR (server_updated_at = ? AND id > ?)) ORDER BY server_updated_at ASC, id ASC LIMIT ?`
      ).bind(tenantCode, cursor.ts, cursor.ts, cursor.id, fetchLimit).all();
    }
    return d1.prepare(
      `SELECT id, payload, deleted, client_updated_at, server_updated_at FROM ${table} WHERE tenant_code = ? AND server_updated_at > ? ORDER BY server_updated_at ASC, id ASC LIMIT ?`
    ).bind(tenantCode, cursor.ts, fetchLimit).all();
  };

  const [metaRow, orderRes, expenseRes] = await Promise.all([
    metaPromise,
    queryEntity('washq_sync_orders'),
    queryEntity('washq_sync_expenses')
  ]);

  const rawOrders = (orderRes && Array.isArray(orderRes.results)) ? orderRes.results.map(normalizeEntity) : [];
  const rawExpenses = (expenseRes && Array.isArray(expenseRes.results)) ? expenseRes.results.map(normalizeEntity) : [];
  const ordersTruncated = rawOrders.length > limit;
  const expensesTruncated = rawExpenses.length > limit;
  const hasMore = ordersTruncated || expensesTruncated;
  const orders = rawOrders.slice(0, limit);
  const expenses = rawExpenses.slice(0, limit);
  const meta = normalizeMeta(metaRow);
  const nextCursor = computeNextCursor(since, meta, orders, expenses, ordersTruncated, expensesTruncated, serverTime);

  return { ok: true, meta, orders, expenses, hasMore, nextCursor, serverTime };
}

function handlePullLocal(tenantCode, since, limit, metaOnly) {
  const store = loadLocalSyncStore();
  const serverTime = new Date().toISOString();
  const cursor = parseCursor(since);

  const metaRow = store.meta[tenantCode] || null;
  if (metaOnly) {
    return { ok: true, meta: metaRow, orders: [], expenses: [], hasMore: false, nextCursor: '', serverTime };
  }

  const meta = metaRow && (!cursor.ts || toEpochMs(metaRow.server_updated_at) > cursor.tsMs) ? metaRow : null;

  const passesKeyset = (r) => {
    if (!cursor.ts) return true;
    const rowMs = toEpochMs(r.server_updated_at);
    if (rowMs > cursor.tsMs) return true;
    if (cursor.id && rowMs === cursor.tsMs && String(r.id) > cursor.id) return true;
    return false;
  };

  const allOrders = Object.values(store.orders[tenantCode] || {})
    .filter(passesKeyset)
    .sort((a, b) => compareKeyset(a.server_updated_at, a.id, b.server_updated_at, b.id));

  const allExpenses = Object.values(store.expenses[tenantCode] || {})
    .filter(passesKeyset)
    .sort((a, b) => compareKeyset(a.server_updated_at, a.id, b.server_updated_at, b.id));

  const ordersTruncated = allOrders.length > limit;
  const expensesTruncated = allExpenses.length > limit;
  const hasMore = ordersTruncated || expensesTruncated;
  const orders = allOrders.slice(0, limit);
  const expenses = allExpenses.slice(0, limit);
  const nextCursor = computeNextCursor(since, meta, orders, expenses, ordersTruncated, expensesTruncated, serverTime);

  return { ok: true, meta, orders, expenses, hasMore, nextCursor, serverTime };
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
  const verified = await verifyLicenseTokenAsync(token);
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
    const check = await verifySyncEligibility(verified.payload, req._d1);
    if (!check.ok) {
      return res.status(check.status).json({
        ok: false,
        errorCode: check.errorCode,
        error: check.error
      });
    }

    const tenantCode = String(verified.payload.code || '').toUpperCase();

    if (action === 'push') {
      const maxBatch = check.d1 ? 40 : 200;
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, maxBatch) : [];
      const result = check.d1
        ? await handlePushD1(check.d1, tenantCode, ops)
        : (check.cfg
          ? await handlePushSupabase(check.cfg, tenantCode, ops)
          : handlePushLocal(tenantCode, ops));
      return res.status(200).json(result);
    }

    const since = typeof body.since === 'string' && body.since.trim() ? body.since.trim() : '';
    if (since && parseCursor(since).invalid) {
      return res.status(400).json({ ok: false, errorCode: 'INVALID_CURSOR', error: 'Cursor de sincronización inválido.' });
    }
    const limit = Math.min(500, Math.max(1, Number(body.limit) || 500));
    const metaOnly = Boolean(body.metaOnly);
    const result = check.d1
      ? await handlePullD1(check.d1, tenantCode, since, limit, metaOnly)
      : (check.cfg
        ? await handlePullSupabase(check.cfg, tenantCode, since, limit, metaOnly)
        : handlePullLocal(tenantCode, since, limit, metaOnly));
    return res.status(200).json(result);
  } catch (err) {
    console.error('[Sync API] Error:', err);
    return res.status(500).json({ ok: false, error: 'Error interno en sincronización.' });
  }
};
