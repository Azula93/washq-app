/**
 * WashQ / KodiQuett — Persistencia Local Durable en IndexedDB (washq_db_v1)
 * Almacenamiento multi-sede en tiendas separadas (system, meta, orders, expenses, sync_queue),
 * cola de escritura secuencial con protección beforeunload y migración idempotente desde localStorage.
 */

const WASHQ_IDB_NAME = 'washq_db_v1';
const WASHQ_IDB_VERSION = 1;
const WASHQ_LS_RETENTION_MS = 7 * 24 * 3600 * 1000; // 7 días de respaldo para rollback seguro

let washqIdb = null;
let washqIdbAvailable = false;
let washqWriteQueue = Promise.resolve();
let washqPendingWrites = 0;
let washqStorageHealth = {
  idbAvailable: false,
  persisted: false,
  usageBytes: 0,
  quotaBytes: 0,
  checkedAt: 0
};

// Advertencia ante cierre si existen escrituras pendientes en cola de IndexedDB
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (e) => {
    if (washqPendingWrites > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

function openWashqDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no soportado en este navegador.'));
      return;
    }
    const req = indexedDB.open(WASHQ_IDB_NAME, WASHQ_IDB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('system')) {
        db.createObjectStore('system', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'tenantId' });
      }
      if (!db.objectStoreNames.contains('orders')) {
        const ordersStore = db.createObjectStore('orders', { keyPath: ['tenantId', 'id'] });
        ordersStore.createIndex('by_tenant', 'tenantId', { unique: false });
        ordersStore.createIndex('by_tenant_date', ['tenantId', 'createdAt'], { unique: false });
        ordersStore.createIndex('by_tenant_status', ['tenantId', 'status'], { unique: false });
        ordersStore.createIndex('by_tenant_updated', ['tenantId', 'updatedAt'], { unique: false });
      }
      if (!db.objectStoreNames.contains('expenses')) {
        const expStore = db.createObjectStore('expenses', { keyPath: ['tenantId', 'id'] });
        expStore.createIndex('by_tenant', 'tenantId', { unique: false });
        expStore.createIndex('by_tenant_date', ['tenantId', 'date'], { unique: false });
      }
      if (!db.objectStoreNames.contains('sync_queue')) {
        const syncStore = db.createObjectStore('sync_queue', { keyPath: 'opId', autoIncrement: true });
        syncStore.createIndex('by_tenant', 'tenantId', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try { db.close(); } catch (e) {}
        if (washqIdb === db) washqIdb = null;
      };
      db.onclose = () => {
        if (washqIdb === db) washqIdb = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo abrir IndexedDB.'));
  });
}

function idbReqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTxDone(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Error en transacción IndexedDB.'));
    tx.onabort = () => reject(tx.error || new Error('Transacción IndexedDB abortada.'));
  });
}

async function ensureIdbOpen() {
  if (!washqIdbAvailable) return null;
  if (washqIdb) return washqIdb;
  try {
    washqIdb = await openWashqDatabase();
    return washqIdb;
  } catch (e) {
    return null;
  }
}

async function idbGetSystem(key) {
  const db = await ensureIdbOpen();
  if (!db) return null;
  try {
    const tx = db.transaction(['system'], 'readonly');
    const row = await idbReqToPromise(tx.objectStore('system').get(key));
    return row ? row.value : null;
  } catch (e) {
    return null;
  }
}

async function idbSetSystem(key, value) {
  const db = await ensureIdbOpen();
  if (!db) return false;
  try {
    const tx = db.transaction(['system'], 'readwrite');
    tx.objectStore('system').put({ key, value, updatedAt: Date.now() });
    await idbTxDone(tx);
    return true;
  } catch (e) {
    return false;
  }
}

async function idbDeleteSystem(key) {
  const db = await ensureIdbOpen();
  if (!db) return false;
  try {
    const tx = db.transaction(['system'], 'readwrite');
    tx.objectStore('system').delete(key);
    await idbTxDone(tx);
    return true;
  } catch (e) {
    return false;
  }
}

async function initStorage() {
  try {
    washqIdb = await openWashqDatabase();
    washqIdbAvailable = true;
    washqStorageHealth.idbAvailable = true;
  } catch (e) {
    console.warn('[WashQ IDB] IndexedDB no disponible, usando respaldo localStorage:', e);
    washqIdbAvailable = false;
    washqStorageHealth.idbAvailable = false;
    return false;
  }

  // 1. Migrar o restaurar device_id sin regenerarlo (conserva la activación del dispositivo)
  try {
    const lsDeviceId = localStorage.getItem('washq_device_id');
    const idbDeviceId = await idbGetSystem('device_id');
    if (lsDeviceId && lsDeviceId.length >= 6 && !idbDeviceId) {
      await idbSetSystem('device_id', lsDeviceId);
    } else if (idbDeviceId && idbDeviceId.length >= 6 && !lsDeviceId) {
      localStorage.setItem('washq_device_id', idbDeviceId);
    }
  } catch (e) {}

  // 2. Migrar llaves del sistema (tenants_registry, active_session, last_tenant_code, signed_license_*)
  try {
    const lsReg = localStorage.getItem('washq_tenants_registry');
    const idbReg = await idbGetSystem('tenants_registry');
    if (lsReg && !idbReg) {
      try {
        const parsed = JSON.parse(lsReg);
        if (Array.isArray(parsed)) await idbSetSystem('tenants_registry', parsed);
      } catch (e) {}
    } else if (Array.isArray(idbReg) && !lsReg) {
      localStorage.setItem('washq_tenants_registry', JSON.stringify(idbReg));
    }

    const lsSess = localStorage.getItem('washq_active_session');
    const idbSess = await idbGetSystem('active_session');
    if (lsSess && !idbSess) {
      try {
        await idbSetSystem('active_session', JSON.parse(lsSess));
      } catch (e) {}
    } else if (idbSess && !lsSess) {
      localStorage.setItem('washq_active_session', JSON.stringify(idbSess));
    }

    const lsLast = localStorage.getItem('washq_last_tenant_code');
    const idbLast = await idbGetSystem('last_tenant_code');
    if (lsLast && !idbLast) {
      await idbSetSystem('last_tenant_code', lsLast);
    } else if (idbLast && !lsLast) {
      localStorage.setItem('washq_last_tenant_code', idbLast);
    }

    // Copiar tokens de licencia firmados existentes en localStorage hacia IDB
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('washq_signed_license_')) {
        const sysKey = k.replace('washq_', '');
        const existing = await idbGetSystem(sysKey);
        if (!existing) {
          const val = localStorage.getItem(k);
          if (val) await idbSetSystem(sysKey, val);
        }
      }
    }
  } catch (e) {}

  // 3. Limpieza automática de respaldos antiguos en localStorage tras 7 días de migración exitosa
  try {
    const tx = washqIdb.transaction(['meta'], 'readonly');
    const allMeta = await idbReqToPromise(tx.objectStore('meta').getAll());
    const now = Date.now();
    (allMeta || []).forEach(m => {
      if (m && m.tenantId && m.localStorageMigratedAt && (now - m.localStorageMigratedAt) >= WASHQ_LS_RETENTION_MS) {
        try {
          localStorage.removeItem('washq_tenant_' + m.tenantId + '_db');
          if (m.tenantId === 'cali-express') {
            localStorage.removeItem('washq_cali_db');
          }
        } catch (e) {}
      }
    });
  } catch (e) {}

  return true;
}

function normalizeOrderRecord(tenantId, order) {
  const now = Date.now();
  const id = String(order.id || ('ord_' + now + '_' + Math.random().toString(36).slice(2, 7)));
  return {
    ...order,
    id,
    tenantId,
    createdAt: Number(order.createdAt) || now,
    updatedAt: Number(order.updatedAt) || Number(order.completedAt) || Number(order.createdAt) || now,
    deleted: Boolean(order.deleted)
  };
}

function normalizeExpenseRecord(tenantId, expense) {
  const now = Date.now();
  const id = String(expense.id || ('exp_' + now + '_' + Math.random().toString(36).slice(2, 7)));
  return {
    ...expense,
    id,
    tenantId,
    date: Number(expense.date) || now,
    updatedAt: Number(expense.updatedAt) || Number(expense.date) || now,
    deleted: Boolean(expense.deleted)
  };
}

function extractMetaFromState(tenantId, stateObj, existingMigratedAt = null) {
  const cleanWashers = Array.isArray(stateObj.washers)
    ? stateObj.washers.map(w => {
        if (!w || typeof w !== 'object') return w;
        const copy = { ...w };
        delete copy.pin;
        return copy;
      })
    : [];
  return {
    tenantId,
    config: stateObj.config || {},
    services: Array.isArray(stateObj.services) ? stateObj.services : [],
    washers: cleanWashers,
    paymentMethods: Array.isArray(stateObj.paymentMethods) ? stateObj.paymentMethods : [],
    expenseCategories: Array.isArray(stateObj.expenseCategories) ? stateObj.expenseCategories : [],
    nextTicketNumber: Number(stateObj.nextTicketNumber) || 1,
    updatedAt: Date.now(),
    localStorageMigratedAt: existingMigratedAt || null
  };
}

async function migrateFromLocalStorageIfNeeded(tenantId) {
  if (!washqIdbAvailable || !washqIdb || !tenantId) {
    return { migrated: false };
  }

  try {
    const readTx = washqIdb.transaction(['meta'], 'readonly');
    const existingMeta = await idbReqToPromise(readTx.objectStore('meta').get(tenantId));
    if (existingMeta) {
      return { migrated: false, alreadyInIdb: true };
    }
  } catch (e) {
    return { migrated: false };
  }

  let raw = null;
  try {
    raw = localStorage.getItem('washq_tenant_' + tenantId + '_db');
    if (!raw && tenantId === 'cali-express') {
      raw = localStorage.getItem('washq_cali_db');
    }
  } catch (e) {
    return { migrated: false };
  }

  if (!raw) return { migrated: false };

  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    console.warn('[WashQ IDB] JSON corrupto en localStorage para', tenantId, '— omitiendo migración.');
    return { migrated: false, corrupt: true };
  }

  if (!parsed || typeof parsed !== 'object') return { migrated: false };

  const migratedAt = Date.now();
  const metaRecord = extractMetaFromState(tenantId, parsed, migratedAt);
  const orders = Array.isArray(parsed.orders) ? parsed.orders : [];
  const expenses = Array.isArray(parsed.expenses) ? parsed.expenses : [];

  try {
    const tx = washqIdb.transaction(['meta', 'orders', 'expenses'], 'readwrite');
    tx.objectStore('meta').put(metaRecord);
    const ordersStore = tx.objectStore('orders');
    for (let i = 0; i < orders.length; i++) {
      if (orders[i] && typeof orders[i] === 'object') {
        ordersStore.put(normalizeOrderRecord(tenantId, orders[i]));
      }
    }
    const expStore = tx.objectStore('expenses');
    for (let i = 0; i < expenses.length; i++) {
      if (expenses[i] && typeof expenses[i] === 'object') {
        expStore.put(normalizeExpenseRecord(tenantId, expenses[i]));
      }
    }
    await idbTxDone(tx);
    console.log(`[WashQ IDB] Sede "${tenantId}" migrada: ${orders.length} órdenes, ${expenses.length} gastos.`);
    return { migrated: true, ordersCount: orders.length, expensesCount: expenses.length };
  } catch (e) {
    console.error('[WashQ IDB] Error migrando sede a IndexedDB:', e);
    return { migrated: false, error: e };
  }
}

async function readTenantWashers(tenantId) {
  if (!tenantId) return null;
  if (washqIdbAvailable && washqIdb) {
    await migrateFromLocalStorageIfNeeded(tenantId);
    try {
      const tx = washqIdb.transaction(['meta'], 'readonly');
      const meta = await idbReqToPromise(tx.objectStore('meta').get(tenantId));
      if (meta && Array.isArray(meta.washers) && meta.washers.length > 0) {
        return meta.washers;
      }
    } catch (e) {}
  }

  // Fallback a localStorage si IDB aún no tiene registro o no está disponible
  try {
    const saved = localStorage.getItem('washq_tenant_' + tenantId + '_db') ||
      (tenantId === 'cali-express' ? localStorage.getItem('washq_cali_db') : null);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && Array.isArray(parsed.washers) && parsed.washers.length > 0) {
        return parsed.washers;
      }
    }
  } catch (e) {}
  return null;
}

async function loadTenantSnapshot(tenantId) {
  if (!tenantId || !washqIdbAvailable) {
    return { found: false };
  }
  const db = await ensureIdbOpen();
  if (!db) return { found: false };

  await migrateFromLocalStorageIfNeeded(tenantId);

  try {
    const tx = db.transaction(['meta', 'orders', 'expenses'], 'readonly');
    const metaPromise = idbReqToPromise(tx.objectStore('meta').get(tenantId));
    const ordersPromise = idbReqToPromise(tx.objectStore('orders').index('by_tenant').getAll(IDBKeyRange.only(tenantId)));
    const expensesPromise = idbReqToPromise(tx.objectStore('expenses').index('by_tenant').getAll(IDBKeyRange.only(tenantId)));

    const [meta, orders, expenses] = await Promise.all([metaPromise, ordersPromise, expensesPromise]);
    if (!meta) return { found: false };

    const sortedOrders = (orders || []).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    const sortedExpenses = (expenses || []).sort((a, b) => (Number(b.date) || 0) - (Number(a.date) || 0));

    return {
      found: true,
      meta,
      orders: sortedOrders,
      expenses: sortedExpenses
    };
  } catch (e) {
    console.error('[WashQ IDB] Error leyendo snapshot:', e);
    return { found: false };
  }
}

function shouldEnqueueCloudSync() {
  try {
    const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
    return Boolean(plan && plan.allowCloudSync === true);
  } catch (e) {
    return false;
  }
}

function enqueueSave(dirtyHint = { type: 'full' }) {
  const hint = dirtyHint && typeof dirtyHint === 'object' ? dirtyHint : { type: 'full' };
  const tenantId = (typeof appState !== 'undefined' && appState.tenantId)
    ? appState.tenantId
    : (typeof activeTenant !== 'undefined' && activeTenant ? activeTenant.id : 'default');

  // Si IndexedDB no está disponible en este navegador, caer a localStorage.
  // Si washqIdb fue cerrado en segundo plano (onclose), mantener la cola IDB para reconectar abajo sin split-brain.
  if (!washqIdbAvailable) {
    try {
      const storageKey = 'washq_tenant_' + tenantId + '_db';
      localStorage.setItem(storageKey, JSON.stringify(appState));
      return Promise.resolve({ ok: true });
    } catch (e) {
      if (e && (e.name === 'QuotaExceededError' || e.code === 22) && typeof showToast === 'function') {
        showToast('Almacenamiento lleno: descarga una Copia de Seguridad en Ajustes.', 'error', 7000);
      }
      return Promise.resolve({ ok: false, error: e });
    }
  }

  // Capturar snapshot ligero en el instante del llamado para evitar carreras con mutaciones posteriores
  const now = Date.now();
  const syncEnabled = !hint.skipSyncQueue && shouldEnqueueCloudSync();
  const stateRef = typeof appState !== 'undefined' ? appState : {};

  let payloadSnapshot = null;
  if (hint.type === 'order' || hint.type === 'delete_order') {
    const found = (stateRef.orders || []).find(o => o.id === hint.id);
    payloadSnapshot = {
      order: found ? normalizeOrderRecord(tenantId, found) : null,
      meta: hint.updateMeta ? extractMetaFromState(tenantId, stateRef) : null
    };
  } else if (hint.type === 'orders_batch') {
    const idSet = new Set(Array.isArray(hint.ids) ? hint.ids : []);
    payloadSnapshot = {
      orders: (stateRef.orders || [])
        .filter(o => idSet.has(o.id))
        .map(o => normalizeOrderRecord(tenantId, o))
    };
  } else if (hint.type === 'expense' || hint.type === 'delete_expense') {
    const found = (stateRef.expenses || []).find(e => e.id === hint.id);
    payloadSnapshot = {
      expense: found ? normalizeExpenseRecord(tenantId, found) : null
    };
  } else if (hint.type === 'meta') {
    payloadSnapshot = {
      meta: extractMetaFromState(tenantId, stateRef)
    };
  } else {
    payloadSnapshot = {
      meta: extractMetaFromState(tenantId, stateRef),
      orders: (stateRef.orders || []).map(o => normalizeOrderRecord(tenantId, o)),
      expenses: (stateRef.expenses || []).map(e => normalizeExpenseRecord(tenantId, e))
    };
  }

  washqPendingWrites++;
  const writePromise = washqWriteQueue
    .then(async () => {
      if (!washqIdb && washqIdbAvailable) {
        washqIdb = await openWashqDatabase();
      }
      await performIdbWrite(tenantId, hint, payloadSnapshot, syncEnabled, now);
      if (syncEnabled && typeof window !== 'undefined' && window.WashQBundles && window.WashQBundles.pro && window.WashQBundles.pro.syncClient) {
        window.WashQBundles.pro.syncClient.triggerSoon();
      }
      return { ok: true };
    })
    .catch((err) => {
      console.error('[WashQ IDB] Error en escritura:', err);
      if (typeof showToast === 'function') {
        if (err && err.name === 'QuotaExceededError') {
          showToast('Espacio en disco insuficiente en este equipo.', 'error', 7000);
        } else {
          showToast('Error guardando datos localmente. Descarga una Copia de Seguridad en Ajustes.', 'error', 6000);
        }
      }
      return { ok: false, error: err };
    })
    .finally(() => {
      washqPendingWrites = Math.max(0, washqPendingWrites - 1);
    });

  washqWriteQueue = writePromise.then(() => undefined);
  return writePromise;
}

async function performIdbWrite(tenantId, hint, snap, syncEnabled, now) {
  if (!washqIdb) return;

  // Conservar localStorageMigratedAt si ya existía en meta
  let existingMigratedAt = null;
  if (snap.meta) {
    try {
      const rTx = washqIdb.transaction(['meta'], 'readonly');
      const curMeta = await idbReqToPromise(rTx.objectStore('meta').get(tenantId));
      if (curMeta && curMeta.localStorageMigratedAt) {
        existingMigratedAt = curMeta.localStorageMigratedAt;
      }
    } catch (e) {}
    snap.meta.localStorageMigratedAt = existingMigratedAt;
  }

  if (hint.type === 'order' || hint.type === 'delete_order') {
    if (!snap.order) return;
    const stores = snap.meta ? ['orders', 'meta', 'sync_queue'] : ['orders', 'sync_queue'];
    const tx = washqIdb.transaction(stores, 'readwrite');
    tx.objectStore('orders').put(snap.order);
    if (snap.meta) tx.objectStore('meta').put(snap.meta);
    if (syncEnabled) {
      tx.objectStore('sync_queue').add({
        tenantId,
        entityType: 'order',
        entityId: snap.order.id,
        payload: snap.order,
        deleted: Boolean(snap.order.deleted),
        clientUpdatedAt: snap.order.updatedAt || now
      });
      if (snap.meta) {
        tx.objectStore('sync_queue').add({
          tenantId,
          entityType: 'meta',
          entityId: tenantId,
          payload: snap.meta,
          deleted: false,
          clientUpdatedAt: snap.meta.updatedAt || now
        });
      }
    }
    await idbTxDone(tx);
    return;
  }

  if (hint.type === 'orders_batch') {
    const list = snap.orders || [];
    if (list.length === 0) return;
    const tx = washqIdb.transaction(['orders', 'sync_queue'], 'readwrite');
    const oStore = tx.objectStore('orders');
    const qStore = tx.objectStore('sync_queue');
    for (let i = 0; i < list.length; i++) {
      oStore.put(list[i]);
      if (syncEnabled) {
        qStore.add({
          tenantId,
          entityType: 'order',
          entityId: list[i].id,
          payload: list[i],
          deleted: Boolean(list[i].deleted),
          clientUpdatedAt: list[i].updatedAt || now
        });
      }
    }
    await idbTxDone(tx);
    return;
  }

  if (hint.type === 'expense' || hint.type === 'delete_expense') {
    if (!snap.expense) return;
    const tx = washqIdb.transaction(['expenses', 'sync_queue'], 'readwrite');
    tx.objectStore('expenses').put(snap.expense);
    if (syncEnabled) {
      tx.objectStore('sync_queue').add({
        tenantId,
        entityType: 'expense',
        entityId: snap.expense.id,
        payload: snap.expense,
        deleted: Boolean(snap.expense.deleted),
        clientUpdatedAt: snap.expense.updatedAt || now
      });
    }
    await idbTxDone(tx);
    return;
  }

  if (hint.type === 'meta') {
    if (!snap.meta) return;
    const tx = washqIdb.transaction(['meta', 'sync_queue'], 'readwrite');
    tx.objectStore('meta').put(snap.meta);
    if (syncEnabled) {
      tx.objectStore('sync_queue').add({
        tenantId,
        entityType: 'meta',
        entityId: tenantId,
        payload: snap.meta,
        deleted: false,
        clientUpdatedAt: snap.meta.updatedAt || now
      });
    }
    await idbTxDone(tx);
    return;
  }

  // Escritura completa ('full'): limpiar registros previos del tenant antes de reescribir
  const tx = washqIdb.transaction(['meta', 'orders', 'expenses', 'sync_queue'], 'readwrite');
  const ordersStore = tx.objectStore('orders');
  const expStore = tx.objectStore('expenses');
  const qStore = tx.objectStore('sync_queue');

  const clearStoreByTenant = (store) => new Promise((resolve) => {
    try {
      const idx = store.index('by_tenant');
      const req = idx.openCursor(IDBKeyRange.only(tenantId));
      req.onsuccess = (ev) => {
        const cursor = ev.target.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch (e) {
      resolve();
    }
  });

  await Promise.all([clearStoreByTenant(ordersStore), clearStoreByTenant(expStore)]);

  if (snap.meta) tx.objectStore('meta').put(snap.meta);

  const ordersList = snap.orders || [];
  for (let i = 0; i < ordersList.length; i++) {
    ordersStore.put(ordersList[i]);
    if (syncEnabled) {
      qStore.add({
        tenantId,
        entityType: 'order',
        entityId: ordersList[i].id,
        payload: ordersList[i],
        deleted: Boolean(ordersList[i].deleted),
        clientUpdatedAt: Number(ordersList[i].updatedAt) || now
      });
    }
  }
  const expList = snap.expenses || [];
  for (let i = 0; i < expList.length; i++) {
    expStore.put(expList[i]);
    if (syncEnabled) {
      qStore.add({
        tenantId,
        entityType: 'expense',
        entityId: expList[i].id,
        payload: expList[i],
        deleted: Boolean(expList[i].deleted),
        clientUpdatedAt: Number(expList[i].updatedAt) || now
      });
    }
  }
  if (syncEnabled && snap.meta) {
    qStore.add({
      tenantId,
      entityType: 'meta',
      entityId: tenantId,
      payload: snap.meta,
      deleted: false,
      clientUpdatedAt: snap.meta.updatedAt || now
    });
  }
  await idbTxDone(tx);
}

async function clearTenantStorage(tenantId) {
  if (!tenantId) return;
  try {
    localStorage.removeItem('washq_tenant_' + tenantId + '_db');
    if (tenantId === 'cali-express') {
      localStorage.removeItem('washq_cali_db');
    }
  } catch (e) {}

  if (!washqIdbAvailable || !washqIdb) return;

  try {
    const tx = washqIdb.transaction(['meta', 'orders', 'expenses', 'sync_queue'], 'readwrite');
    tx.objectStore('meta').delete(tenantId);

    const deleteByTenant = async (storeName) => {
      const store = tx.objectStore(storeName);
      const idx = store.index('by_tenant');
      const keys = await idbReqToPromise(idx.getAllKeys(IDBKeyRange.only(tenantId)));
      for (let i = 0; i < keys.length; i++) {
        store.delete(keys[i]);
      }
    };

    await deleteByTenant('orders');
    await deleteByTenant('expenses');
    await deleteByTenant('sync_queue');
    await idbTxDone(tx);
  } catch (e) {
    console.error('[WashQ IDB] Error limpiando sede:', e);
  }
}

async function getPendingSyncOps(tenantId) {
  if (!washqIdbAvailable || !washqIdb || !tenantId) return [];
  try {
    const tx = washqIdb.transaction(['sync_queue'], 'readonly');
    const ops = await idbReqToPromise(tx.objectStore('sync_queue').index('by_tenant').getAll(IDBKeyRange.only(tenantId)));
    return (ops || []).sort((a, b) => (a.opId || 0) - (b.opId || 0));
  } catch (e) {
    return [];
  }
}

async function ackSyncOps(opIds) {
  if (!washqIdbAvailable || !washqIdb || !Array.isArray(opIds) || opIds.length === 0) return;
  try {
    const tx = washqIdb.transaction(['sync_queue'], 'readwrite');
    const store = tx.objectStore('sync_queue');
    opIds.forEach(id => store.delete(id));
    await idbTxDone(tx);
  } catch (e) {}
}

async function applyPulledSyncBatch(tenantId, batch) {
  if (!washqIdbAvailable || !washqIdb || !tenantId || !batch) return { changed: false };
  const { meta, orders = [], expenses = [], pendingOrderIds, pendingExpenseIds, skipMeta } = batch;
  const pOrders = pendingOrderIds instanceof Set ? pendingOrderIds : new Set();
  const pExpenses = pendingExpenseIds instanceof Set ? pendingExpenseIds : new Set();
  let changed = false;

  const tx = washqIdb.transaction(['meta', 'orders', 'expenses'], 'readwrite');
  const metaStore = tx.objectStore('meta');
  const ordersStore = tx.objectStore('orders');
  const expensesStore = tx.objectStore('expenses');

  if (meta && meta.payload && !skipMeta) {
    const incomingMeta = {
      ...meta.payload,
      tenantId,
      updatedAt: Date.parse(meta.client_updated_at || '') || Date.now()
    };
    metaStore.put(incomingMeta);
    changed = true;
  }

  for (let i = 0; i < orders.length; i++) {
    const row = orders[i];
    if (!row || !row.id || pOrders.has(row.id)) continue;
    const rec = normalizeOrderRecord(tenantId, {
      ...(row.payload || {}),
      id: row.id,
      deleted: Boolean(row.deleted),
      updatedAt: Date.parse(row.client_updated_at || '') || Date.now()
    });
    ordersStore.put(rec);
    changed = true;
  }

  for (let i = 0; i < expenses.length; i++) {
    const row = expenses[i];
    if (!row || !row.id || pExpenses.has(row.id)) continue;
    const rec = normalizeExpenseRecord(tenantId, {
      ...(row.payload || {}),
      id: row.id,
      deleted: Boolean(row.deleted),
      updatedAt: Date.parse(row.client_updated_at || '') || Date.now()
    });
    expensesStore.put(rec);
    changed = true;
  }

  await idbTxDone(tx);
  return { changed };
}

async function requestPersistentStorage() {
  const result = {
    idbAvailable: washqIdbAvailable,
    persisted: false,
    usageBytes: 0,
    quotaBytes: 0,
    checkedAt: Date.now()
  };

  try {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (typeof navigator.storage.persisted === 'function') {
        result.persisted = await navigator.storage.persisted();
      }
      if (!result.persisted && typeof navigator.storage.persist === 'function') {
        result.persisted = await navigator.storage.persist();
      }
      if (typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        result.usageBytes = Number(est && est.usage) || 0;
        result.quotaBytes = Number(est && est.quota) || 0;
      }
    }
  } catch (e) {}

  washqStorageHealth = result;
  return result;
}
