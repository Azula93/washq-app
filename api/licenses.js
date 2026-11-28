/**
 * API Central de Licencias y Autolavados Kodiquett (Vercel + Supabase & Servidor Local)
 * Cero dependencias externas (usa fetch nativo de Node 18+ contra Supabase PostgREST).
 *
 * Variables de entorno en Vercel:
 * - SUPABASE_URL:                URL de tu proyecto (ej: https://xxxx.supabase.co)
 * - SUPABASE_SECRET_KEY:         Clave secreta / service_role de Supabase (solo servidor)
 * - MASTER_ADMIN_KEY:            Clave maestra secreta para entrar a master.html en producción
 * - LICENSE_SIGNING_PRIVATE_KEY: Clave privada PEM ECDSA P-256 para firmar tokens offline
 */

const fs = require('fs');
const path = require('path');
const { getSupabaseConfig, supabaseFetch } = require('./_supabase');
const {
  MAX_TENANTS_BY_PLAN,
  MAX_WASHERS_BY_PLAN,
  signLicensePayload,
  verifyLicenseToken,
  hashPin,
  getMaxDevicesForPlan
} = require('./_crypto');

const DATA_FILE = path.join(process.cwd(), 'data', 'licenses.json');
const MASTER_KEY_DEV_FALLBACK = 'kodi2026';

// ============================================================================
// CAPA DE ALMACENAMIENTO LOCAL (FALLBACK OFFLINE / PC / TESTS)
// ============================================================================
let memoryStore = null;
let lastLoadedMtimeMs = 0;

function loadLocalStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const stat = fs.statSync(DATA_FILE);
      if (memoryStore && stat.mtimeMs === lastLoadedMtimeMs) {
        return memoryStore;
      }
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      memoryStore = JSON.parse(raw);
      if (!memoryStore.devices) memoryStore.devices = {};
      lastLoadedMtimeMs = stat.mtimeMs;
      return memoryStore;
    }
  } catch (e) {
    console.warn('[Licenses API] Error leyendo data/licenses.json:', e.message);
    if (memoryStore) return memoryStore;
  }

  memoryStore = {
    tenants: {
      'CALI-01': {
        code: 'CALI-01',
        orgId: 'CALI-01',
        name: 'Autolavado Cali Express',
        city: 'Cali',
        ownerPhone: '315 555 1234',
        plan: 'elite',
        washType: 'mixto',
        status: 'active',
        adminPin: '1234',
        cajeroPin: '0000',
        seq: 1,
        maxDevices: 5,
        firstActivatedAt: null,
        createdAt: '2026-11-15T00:00:00.000Z',
        history: [
          {
            date: '2026-11-15T00:00:00.000Z',
            action: 'created',
            plan: 'elite',
            note: 'Cupo de Lanzamiento Fundador (Sistema Completo Desbloqueado)'
          }
        ]
      }
    },
    devices: {}
  };
  return memoryStore;
}

function saveLocalStore(data) {
  memoryStore = data;
  try {
    const dir = path.dirname(DATA_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpFile = DATA_FILE + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmpFile, DATA_FILE);
    lastLoadedMtimeMs = fs.statSync(DATA_FILE).mtimeMs;
  } catch (e) {
    console.warn('[Licenses API] Aviso: No se pudo persistir a disco:', e.message);
  }
}

// ============================================================================
// MAPEO DE FILAS SUPABASE
// ============================================================================
function rowToTenant(row) {
  if (!row) return null;
  const plan = ['express', 'pro', 'elite'].includes(row.plan) ? row.plan : 'express';
  const rawWashType = row.wash_type || 'mixto';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(rawWashType) ? rawWashType : 'mixto';
  return {
    code: row.code,
    name: row.name,
    city: row.city || 'Cali',
    ownerPhone: row.owner_phone || '',
    plan,
    status: row.status || 'active',
    adminPin: row.admin_pin || '1234',
    cajeroPin: row.cajero_pin || '0000',
    operarioPin: row.operario_pin || '1111',
    orgId: row.org_id || row.code,
    washType,
    seq: Number(row.seq) || 1,
    maxDevices: Number(row.max_devices) || getMaxDevicesForPlan(plan),
    firstActivatedAt: row.first_activated_at || null,
    createdAt: row.created_at || new Date().toISOString(),
    history: Array.isArray(row.history) ? row.history : []
  };
}

function tenantToRow(t) {
  const plan = ['express', 'pro', 'elite'].includes(t.plan) ? t.plan : 'express';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(t.washType) ? t.washType : 'mixto';
  return {
    code: t.code,
    name: t.name,
    city: t.city || 'Cali',
    owner_phone: t.ownerPhone || '',
    plan,
    status: t.status || 'active',
    admin_pin: t.adminPin || '1234',
    cajero_pin: t.cajeroPin || '0000',
    operario_pin: t.operarioPin || '1111',
    org_id: t.orgId || t.code,
    wash_type: washType,
    seq: Number(t.seq) || 1,
    max_devices: Number(t.maxDevices) || getMaxDevicesForPlan(plan),
    first_activated_at: t.firstActivatedAt || null,
    created_at: t.createdAt || new Date().toISOString(),
    history: Array.isArray(t.history) ? t.history : []
  };
}

function rowToDevice(row) {
  return {
    id: row.id,
    tenantCode: row.tenant_code,
    deviceId: row.device_id,
    deviceLabel: row.device_label || 'Dispositivo',
    activatedAt: row.activated_at,
    lastSeenAt: row.last_seen_at || row.activated_at
  };
}

// ============================================================================
// REPOSITORIO UNIFICADO (SUPABASE O ARCHIVO LOCAL)
// ============================================================================
function createRepository() {
  const sb = getSupabaseConfig();

  if (sb) {
    return {
      mode: 'supabase',

      async getTenant(code) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(code)}&select=*&limit=1`);
        return Array.isArray(rows) && rows.length > 0 ? rowToTenant(rows[0]) : null;
      },

      async getAllTenantsMap() {
        const rows = await supabaseFetch(sb, sb.licensesTable, '?select=*&order=created_at.desc');
        const map = {};
        (Array.isArray(rows) ? rows : []).forEach(r => {
          const t = rowToTenant(r);
          if (t && t.code) map[t.code] = t;
        });
        return map;
      },

      async getTenantsByOrgId(orgId) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?org_id=eq.${encodeURIComponent(orgId)}&status=eq.active&select=*`);
        return (Array.isArray(rows) ? rows : []).map(rowToTenant);
      },

      async insertTenant(tenant) {
        const rows = await supabaseFetch(sb, sb.licensesTable, '', {
          method: 'POST',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async updateTenant(originalCode, tenant) {
        const rows = await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(originalCode)}`, {
          method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: tenantToRow(tenant)
        });
        return Array.isArray(rows) && rows[0] ? rowToTenant(rows[0]) : tenant;
      },

      async deleteTenant(code) {
        await supabaseFetch(sb, sb.licensesTable, `?code=eq.${encodeURIComponent(code)}`, {
          method: 'DELETE'
        });
      },

      async listDevices(code) {
        try {
          const rows = await supabaseFetch(sb, 'washq_devices', `?tenant_code=eq.${encodeURIComponent(code)}&select=*&order=activated_at.asc`);
          return (Array.isArray(rows) ? rows : []).map(rowToDevice);
        } catch (e) {
          // Tolerancia si la tabla washq_devices aún no fue creada en Supabase
          if (e && (e.status === 404 || /washq_devices/i.test(e.message))) return [];
          throw e;
        }
      },

      async listAllDeviceCounts() {
        try {
          const rows = await supabaseFetch(sb, 'washq_devices', '?select=tenant_code');
          const counts = {};
          (Array.isArray(rows) ? rows : []).forEach(r => {
            if (r && r.tenant_code) {
              counts[r.tenant_code] = (counts[r.tenant_code] || 0) + 1;
            }
          });
          return counts;
        } catch (e) {
          if (e && (e.status === 404 || /washq_devices/i.test(e.message))) return {};
          throw e;
        }
      },

      async upsertDevice(code, deviceId, deviceLabel) {
        const now = new Date().toISOString();
        const existing = await supabaseFetch(
          sb,
          'washq_devices',
          `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}&select=*&limit=1`
        );
        if (Array.isArray(existing) && existing.length > 0) {
          await supabaseFetch(
            sb,
            'washq_devices',
            `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}`,
            {
              method: 'PATCH',
              body: { device_label: deviceLabel, last_seen_at: now }
            }
          );
          return { isNew: false };
        }
        await supabaseFetch(sb, 'washq_devices', '', {
          method: 'POST',
          body: {
            tenant_code: code,
            device_id: deviceId,
            device_label: deviceLabel,
            activated_at: now,
            last_seen_at: now
          }
        });
        return { isNew: true };
      },

      async revokeDevice(code, deviceId) {
        await supabaseFetch(
          sb,
          'washq_devices',
          `?tenant_code=eq.${encodeURIComponent(code)}&device_id=eq.${encodeURIComponent(deviceId)}`,
          { method: 'DELETE' }
        );
      }
    };
  }

  return {
    mode: 'local_file',

    async getTenant(code) {
      const store = loadLocalStore();
      return store.tenants[code] || null;
    },

    async getAllTenantsMap() {
      const store = loadLocalStore();
      return store.tenants || {};
    },

    async getTenantsByOrgId(orgId) {
      const store = loadLocalStore();
      return Object.values(store.tenants || {}).filter(
        t => (t.orgId || t.code) === orgId && (t.status || 'active') === 'active'
      );
    },

    async insertTenant(tenant) {
      const store = loadLocalStore();
      store.tenants[tenant.code] = tenant;
      saveLocalStore(store);
      return tenant;
    },

    async updateTenant(originalCode, tenant) {
      const store = loadLocalStore();
      if (tenant.code !== originalCode) {
        delete store.tenants[originalCode];
      }
      store.tenants[tenant.code] = tenant;
      saveLocalStore(store);
      return tenant;
    },

    async deleteTenant(code) {
      const store = loadLocalStore();
      delete store.tenants[code];
      if (store.devices) delete store.devices[code];
      saveLocalStore(store);
    },

    async listDevices(code) {
      const store = loadLocalStore();
      const list = (store.devices && store.devices[code]) ? store.devices[code] : [];
      return list;
    },

    async listAllDeviceCounts() {
      const store = loadLocalStore();
      const counts = {};
      Object.entries(store.devices || {}).forEach(([code, arr]) => {
        counts[code] = Array.isArray(arr) ? arr.length : 0;
      });
      return counts;
    },

    async upsertDevice(code, deviceId, deviceLabel) {
      const store = loadLocalStore();
      if (!store.devices) store.devices = {};
      if (!Array.isArray(store.devices[code])) store.devices[code] = [];
      const now = new Date().toISOString();
      const found = store.devices[code].find(d => d.deviceId === deviceId);
      if (found) {
        found.deviceLabel = deviceLabel;
        found.lastSeenAt = now;
        saveLocalStore(store);
        return { isNew: false };
      }
      store.devices[code].push({
        id: 'dev_' + Date.now(),
        tenantCode: code,
        deviceId,
        deviceLabel,
        activatedAt: now,
        lastSeenAt: now
      });
      saveLocalStore(store);
      return { isNew: true };
    },

    async revokeDevice(code, deviceId) {
      const store = loadLocalStore();
      if (store.devices && Array.isArray(store.devices[code])) {
        store.devices[code] = store.devices[code].filter(d => d.deviceId !== deviceId);
        saveLocalStore(store);
      }
    }
  };
}

// ============================================================================
// UTILIDADES DE AUTENTICACIÓN Y RESPUESTA PÚBLICA
// ============================================================================
function extractMasterKey(req, body) {
  const authHeader = (req.headers && (req.headers.authorization || req.headers.Authorization)) || '';
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (body && typeof body.masterKey === 'string') {
    return body.masterKey.trim();
  }
  return '';
}

function extractLicenseHeader(req) {
  return (req.headers && (req.headers['x-washq-license'] || req.headers['X-WashQ-License'])) || '';
}

function buildPublicTenantPayload(tenant, activeDevicesCount) {
  const plan = ['express', 'pro', 'elite'].includes(tenant.plan) ? tenant.plan : 'express';
  const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(tenant.washType) ? tenant.washType : 'mixto';
  const maxDevices = Number(tenant.maxDevices) || getMaxDevicesForPlan(plan);
  return {
    code: tenant.code,
    name: tenant.name,
    city: tenant.city,
    plan,
    maxTenants: MAX_TENANTS_BY_PLAN[plan] || 1,
    maxWashers: MAX_WASHERS_BY_PLAN[plan] || 3,
    maxDevices,
    activeDevicesCount: Number(activeDevicesCount) || 0,
    status: tenant.status || 'active',
    adminPinHash: hashPin(tenant.code, tenant.adminPin || '1234'),
    cajeroPinHash: hashPin(tenant.code, tenant.cajeroPin || '0000'),
    operarioPinHash: hashPin(tenant.code, tenant.operarioPin || '1111'),
    orgId: tenant.orgId || tenant.code,
    washType,
    seq: Number(tenant.seq) || 1
  };
}

module.exports = async (req, res) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || '';
  if (allowedOrigin) {
    res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-WashQ-License');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const repo = createRepository();
  const isProduction = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  const envMasterKey = (process.env.MASTER_ADMIN_KEY || process.env.master_admin_key || '').trim();
  const masterSecret = envMasterKey || (isProduction ? '' : MASTER_KEY_DEV_FALLBACK);

  try {
    // 1A. CONSULTA AUTENTICADA DE SEDES HERMANAS DEL MISMO orgId (GET ?action=listOrgTenants)
    if (req.method === 'GET' && req.query && req.query.action === 'listOrgTenants') {
      const token = extractLicenseHeader(req);
      const verified = verifyLicenseToken(token);
      if (!verified.valid) {
        return res.status(401).json({ ok: false, errorCode: verified.error, error: 'Token de licencia inválido' });
      }
      const orgId = verified.payload.orgId || verified.payload.code;
      const siblings = await repo.getTenantsByOrgId(orgId);
      return res.status(200).json({
        ok: true,
        orgId,
        tenants: siblings.map(t => ({
          code: t.code,
          name: t.name,
          city: t.city,
          plan: t.plan,
          washType: t.washType || 'mixto',
          orgId: t.orgId || t.code
        }))
      });
    }

    // 1B. CONSULTA PÚBLICA / CLIENTE: Consulta de estado por código de sede (sin PINs en texto plano)
    if (req.method === 'GET' && req.query && req.query.tenant) {
      const tenantCode = String(req.query.tenant).trim().toUpperCase();
      const tenant = await repo.getTenant(tenantCode);

      if (!tenant) {
        return res.status(200).json({
          ok: true,
          found: false,
          code: tenantCode,
          plan: 'express',
          maxTenants: 1,
          maxWashers: 3,
          maxDevices: 2,
          activeDevicesCount: 0,
          status: 'unregistered',
          note: 'Sede no registrada en base central de Kodiquett.'
        });
      }

      const devices = await repo.listDevices(tenant.code);
      return res.status(200).json({
        ok: true,
        found: true,
        ...buildPublicTenantPayload(tenant, devices.length),
        verifiedAt: new Date().toISOString()
      });
    }

    // 2. CONSULTA PRIVADA MASTER: Ver todos los autolavados, estadísticas y conteo de dispositivos
    if (req.method === 'GET') {
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      const providedKey = extractMasterKey(req, null);
      if (!providedKey || providedKey !== masterSecret) {
        return res.status(403).json({ ok: false, error: 'Clave maestra inválida' });
      }

      const [tenantsMap, deviceCounts] = await Promise.all([
        repo.getAllTenantsMap(),
        repo.listAllDeviceCounts()
      ]);

      const enrichedMap = {};
      Object.entries(tenantsMap).forEach(([code, t]) => {
        const plan = ['express', 'pro', 'elite'].includes(t.plan) ? t.plan : 'express';
        enrichedMap[code] = {
          ...t,
          maxDevices: Number(t.maxDevices) || getMaxDevicesForPlan(plan),
          deviceCount: deviceCounts[code] || 0
        };
      });

      const list = Object.values(enrichedMap);
      const stats = {
        total: list.length,
        elite: list.filter(t => t.plan === 'elite').length,
        pro: list.filter(t => t.plan === 'pro').length,
        express: list.filter(t => t.plan === 'express').length
      };

      return res.status(200).json({
        ok: true,
        storageMode: repo.mode,
        tenants: enrichedMap,
        stats,
        serverTime: new Date().toISOString()
      });
    }

    // 3. OPERACIONES POST (Primero acción pública activateDevice; luego acciones Master)
    if (req.method === 'POST') {
      let body = req.body || {};
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch (e) {}
      }

      const action = body.action;

      // 3A. ACCIÓN PÚBLICA: ACTIVAR DISPOSITIVO Y EMITIR TOKEN ECDSA P-256 FIRMADO
      if (action === 'activateDevice') {
        const code = String(body.code || '').trim().toUpperCase();
        const deviceId = String(body.deviceId || '').trim();
        const deviceLabel = String(body.deviceLabel || 'Dispositivo').trim().slice(0, 60);

        if (!code || !deviceId || deviceId.length < 6) {
          return res.status(400).json({
            ok: false,
            errorCode: 'INVALID_REQUEST',
            error: 'Código de sede y deviceId válidos son obligatorios.'
          });
        }

        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({
            ok: false,
            errorCode: 'TENANT_NOT_FOUND',
            error: `La sede "${code}" no existe en el registro de Kodiquett.`
          });
        }

        if ((tenant.status || 'active') !== 'active') {
          return res.status(403).json({
            ok: false,
            errorCode: 'TENANT_INACTIVE',
            error: `La sede "${code}" se encuentra suspendida o inactiva. Contacta a Kodiquett.`
          });
        }

        const plan = ['express', 'pro', 'elite'].includes(tenant.plan) ? tenant.plan : 'express';
        const maxDevices = Number(tenant.maxDevices) || getMaxDevicesForPlan(plan);
        const devices = await repo.listDevices(tenant.code);
        const alreadyRegistered = devices.some(d => d.deviceId === deviceId);

        if (!alreadyRegistered && devices.length >= maxDevices) {
          return res.status(403).json({
            ok: false,
            errorCode: 'MAX_DEVICES_REACHED',
            maxDevices,
            activeDevicesCount: devices.length,
            error: `Esta sede alcanzó el límite de ${maxDevices} dispositivos activados para su plan. Solicita liberar un equipo a Kodiquett.`
          });
        }

        await repo.upsertDevice(tenant.code, deviceId, deviceLabel);
        const activeCount = alreadyRegistered ? devices.length : devices.length + 1;

        if (!tenant.firstActivatedAt) {
          tenant.firstActivatedAt = new Date().toISOString();
          await repo.updateTenant(tenant.code, tenant);
        }

        const tokenPayload = {
          v: 1,
          code: tenant.code,
          orgId: tenant.orgId || tenant.code,
          plan,
          washType: ['mixto', 'solo_motos', 'solo_carros'].includes(tenant.washType) ? tenant.washType : 'mixto',
          name: tenant.name,
          deviceId,
          maxDevices,
          maxTenants: MAX_TENANTS_BY_PLAN[plan] || 1,
          seq: Number(tenant.seq) || 1,
          issuedAt: new Date().toISOString()
        };

        let signedToken = null;
        try {
          signedToken = signLicensePayload(tokenPayload);
        } catch (signErr) {
          return res.status(503).json({
            ok: false,
            errorCode: 'SIGNING_KEY_MISSING',
            error: signErr.message || 'Clave de firma de licencias no configurada en el servidor.'
          });
        }

        return res.status(200).json({
          ok: true,
          found: true,
          signedToken,
          ...buildPublicTenantPayload(tenant, activeCount),
          verifiedAt: new Date().toISOString()
        });
      }

      // 3B. ACCIONES PRIVADAS MASTER (requieren MASTER_ADMIN_KEY)
      if (!masterSecret) {
        return res.status(503).json({ ok: false, error: 'MASTER_ADMIN_KEY no configurada en el servidor.' });
      }
      const providedKey = extractMasterKey(req, body);
      if (!providedKey || providedKey !== masterSecret) {
        return res.status(403).json({ ok: false, error: 'Acceso no autorizado: clave maestra inválida' });
      }

      // A) CREAR NUEVO AUTOLAVADO
      if (action === 'createTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const name = String(body.name || '').trim();
        const city = String(body.city || 'Cali').trim();
        const ownerPhone = String(body.ownerPhone || '').trim();
        const plan = ['express', 'pro', 'elite'].includes(body.plan) ? body.plan : 'pro';
        const adminPin = /^\d{4}$/.test(String(body.adminPin || '').trim()) ? String(body.adminPin).trim() : '1234';
        const cajeroPin = /^\d{4}$/.test(String(body.cajeroPin || '').trim()) ? String(body.cajeroPin).trim() : '0000';
        const operarioPin = /^\d{4}$/.test(String(body.operarioPin || '').trim()) ? String(body.operarioPin).trim() : '1111';
        const orgId = String(body.orgId || '').trim().toUpperCase() || code;
        const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : 'mixto';

        if (!code || !name) {
          return res.status(400).json({ ok: false, error: 'Código de sede y nombre de autolavado son obligatorios' });
        }

        const existing = await repo.getTenant(code);
        if (existing) {
          return res.status(400).json({ ok: false, error: `Ya existe un autolavado con el código "${code}"` });
        }

        const now = new Date().toISOString();
        const newTenant = {
          code,
          name,
          city,
          ownerPhone,
          plan,
          status: 'active',
          adminPin,
          cajeroPin,
          operarioPin,
          orgId,
          washType,
          seq: 1,
          maxDevices: getMaxDevicesForPlan(plan),
          firstActivatedAt: null,
          createdAt: now,
          history: [
            {
              date: now,
              action: 'created',
              plan,
              note: body.note || 'Registro inicial por Kodiquett Master'
            }
          ]
        };

        const saved = await repo.insertTenant(newTenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // B) CAMBIAR PLAN DE UN AUTOLAVADO (BIDIRECCIONAL DESDE MASTER)
      if (action === 'updatePlan') {
        const code = String(body.code || '').trim().toUpperCase();
        const newPlan = body.newPlan;
        const note = body.note || 'Actualización de plan por Kodiquett';

        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe en el registro` });
        }

        if (!['express', 'pro', 'elite'].includes(newPlan)) {
          return res.status(400).json({ ok: false, error: 'Plan inválido. Debe ser express, pro o elite' });
        }

        const prevPlan = tenant.plan;
        tenant.plan = newPlan;
        tenant.maxDevices = getMaxDevicesForPlan(newPlan);
        tenant.seq = (Number(tenant.seq) || 1) + 1;
        if (!Array.isArray(tenant.history)) tenant.history = [];

        tenant.history.unshift({
          date: new Date().toISOString(),
          action: 'plan_change',
          from: prevPlan,
          to: newPlan,
          note
        });

        const saved = await repo.updateTenant(code, tenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // C) EDITAR DATOS DEL AUTOLAVADO
      if (action === 'editTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe en el registro` });
        }

        const newName = body.name ? String(body.name).trim() : tenant.name;
        const newCity = body.city ? String(body.city).trim() : tenant.city;
        const newPhone = body.ownerPhone !== undefined ? String(body.ownerPhone).trim() : tenant.ownerPhone;
        const newStatus = ['active', 'inactive'].includes(body.status) ? body.status : (tenant.status || 'active');
        const newPlan = body.plan && ['express', 'pro', 'elite'].includes(body.plan) ? body.plan : tenant.plan;
        const newCode = body.newCode ? String(body.newCode).trim().toUpperCase() : null;
        const newAdminPin = /^\d{4}$/.test(String(body.adminPin || '').trim()) ? String(body.adminPin).trim() : (tenant.adminPin || '1234');
        const newCajeroPin = /^\d{4}$/.test(String(body.cajeroPin || '').trim()) ? String(body.cajeroPin).trim() : (tenant.cajeroPin || '0000');
        const newOperarioPin = /^\d{4}$/.test(String(body.operarioPin || '').trim()) ? String(body.operarioPin).trim() : (tenant.operarioPin || '1111');
        const rawOrgId = body.orgId !== undefined ? String(body.orgId).trim().toUpperCase() : (tenant.orgId || code);
        const newWashType = ['mixto', 'solo_motos', 'solo_carros'].includes(body.washType) ? body.washType : (tenant.washType || 'mixto');

        if (newCode && newCode !== code) {
          const conflict = await repo.getTenant(newCode);
          if (conflict) {
            return res.status(400).json({ ok: false, error: `El código "${newCode}" ya está en uso por otro autolavado` });
          }
          tenant.code = newCode;
        }

        tenant.name = newName;
        tenant.city = newCity;
        tenant.ownerPhone = newPhone;
        tenant.status = newStatus;
        tenant.plan = newPlan;
        tenant.maxDevices = getMaxDevicesForPlan(newPlan);
        tenant.adminPin = newAdminPin;
        tenant.cajeroPin = newCajeroPin;
        tenant.operarioPin = newOperarioPin;
        tenant.orgId = rawOrgId || tenant.code;
        tenant.washType = newWashType;
        tenant.seq = (Number(tenant.seq) || 1) + 1;

        if (!Array.isArray(tenant.history)) tenant.history = [];
        tenant.history.unshift({
          date: new Date().toISOString(),
          action: 'edited',
          note: body.note || 'Datos corregidos en Consola Master'
        });

        const saved = await repo.updateTenant(code, tenant);
        return res.status(200).json({ ok: true, tenant: saved });
      }

      // D) LISTAR DISPOSITIVOS ACTIVADOS DE UNA SEDE
      if (action === 'listDevices') {
        const code = String(body.code || '').trim().toUpperCase();
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }
        const devices = await repo.listDevices(code);
        const maxDevices = Number(tenant.maxDevices) || getMaxDevicesForPlan(tenant.plan);
        return res.status(200).json({ ok: true, code, maxDevices, devices });
      }

      // E) LIBERAR / REVOCAR UN DISPOSITIVO
      if (action === 'revokeDevice') {
        const code = String(body.code || '').trim().toUpperCase();
        const deviceId = String(body.deviceId || '').trim();
        if (!code || !deviceId) {
          return res.status(400).json({ ok: false, error: 'Código de sede y deviceId son obligatorios.' });
        }
        const tenant = await repo.getTenant(code);
        if (!tenant) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }
        await repo.revokeDevice(code, deviceId);
        tenant.seq = (Number(tenant.seq) || 1) + 1;
        await repo.updateTenant(code, tenant);
        const remaining = await repo.listDevices(code);
        return res.status(200).json({ ok: true, code, devices: remaining });
      }

      // F) ELIMINAR AUTOLAVADO
      if (action === 'deleteTenant') {
        const code = String(body.code || '').trim().toUpperCase();
        const existing = await repo.getTenant(code);
        if (!existing) {
          return res.status(404).json({ ok: false, error: `El autolavado "${code}" no existe` });
        }

        await repo.deleteTenant(code);
        return res.status(200).json({ ok: true, message: `Autolavado ${code} eliminado con éxito` });
      }

      return res.status(400).json({ ok: false, error: 'Acción no reconocida' });
    }

    return res.status(405).json({ ok: false, error: 'Método no permitido' });
  } catch (err) {
    console.error('[Licenses API] Error:', err);
    return res.status(500).json({
      ok: false,
      error: `Error en base de datos (${repo.mode}): ${err.message || 'fallo interno'}`
    });
  }
};
