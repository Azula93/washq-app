/**
 * WashQ / KodiQuett — Módulo Core Offline de Copias de Seguridad y Restauración JSON
 * Disponible en Plan Básico (express), Turbo (pro) y Full (elite) sin conexión a internet.
 * Nunca exporta PINs, hashes de PIN, tokens firmados ni identificadores de dispositivo.
 */
(function (root) {
  const MAX_BACKUP_BYTES = 10 * 1024 * 1024; // 10 MB
  const CURRENT_SCHEMA_VERSION = 1;
  const SAFE_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;
  const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const ALLOWED_CONFIG_KEYS = [
    'businessName',
    'address',
    'phone',
    'ownerPhone',
    'footerText',
    'lockTimeoutMinutes',
    'allowCajeroOrderEdit'
  ];

  function sanitizeId(rawId, prefix, idx) {
    const clean = typeof rawId === 'string' ? rawId.trim() : '';
    if (clean && SAFE_ID_RE.test(clean) && !FORBIDDEN_KEYS.has(clean)) {
      return clean;
    }
    return `${prefix}_${Date.now()}_${idx}`;
  }

  function stripSensitiveFields(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    Object.keys(obj).forEach(k => {
      if (FORBIDDEN_KEYS.has(k)) return;
      if (/^(pin|pinHash|adminPin|adminPinHash|cajeroPin|cajeroPinHash|operarioPin|signedToken|token|deviceId|masterKey|roles)$/i.test(k)) {
        return;
      }
      out[k] = obj[k];
    });
    return out;
  }

  function sanitizeWasherForBackup(w, idx) {
    return {
      id: sanitizeId(w && w.id, 'w', idx),
      name: String((w && w.name) || '').trim(),
      phone: String((w && w.phone) || '').trim(),
      active: !w || w.active !== false
    };
  }

  function sanitizeObjectList(arr, prefix) {
    return (Array.isArray(arr) ? arr : [])
      .filter(item => item && typeof item === 'object' && !Array.isArray(item))
      .map((item, idx) => {
        const clean = stripSensitiveFields(item);
        clean.id = sanitizeId(item.id, prefix, idx);
        return clean;
      });
  }

  function filterServicesByWashType(services, washType) {
    const wt = ['mixto', 'solo_motos', 'solo_carros'].includes(washType) ? washType : 'mixto';
    if (wt === 'solo_motos') return services.filter(s => s.type === 'moto');
    if (wt === 'solo_carros') return services.filter(s => s.type !== 'moto');
    return services;
  }

  function buildSanitizedBackupPayload(stateOverride, tenantOverride, planOverride) {
    const state = stateOverride || (typeof appState !== 'undefined' ? appState : {});
    const tenant = tenantOverride !== undefined ? tenantOverride : (typeof activeTenant !== 'undefined' ? activeTenant : null);
    const plan = planOverride || (typeof getActivePlan === 'function' ? getActivePlan() : null);

    const safeConfig = {};
    const rawCfg = (state && state.config && typeof state.config === 'object') ? state.config : {};
    ALLOWED_CONFIG_KEYS.forEach(k => {
      if (Object.prototype.hasOwnProperty.call(rawCfg, k)) {
        safeConfig[k] = rawCfg[k];
      }
    });

    const safeWashers = (Array.isArray(state.washers) ? state.washers : [])
      .filter(w => w && typeof w === 'object' && String(w.name || '').trim())
      .map((w, idx) => sanitizeWasherForBackup(w, idx));

    const safeOrders = (Array.isArray(state.orders) ? state.orders : [])
      .filter(o => o && typeof o === 'object' && !o.deleted)
      .map((o, idx) => {
        const clean = stripSensitiveFields(o);
        clean.id = sanitizeId(o.id, 'ord', idx);
        return clean;
      });

    const safeExpenses = (Array.isArray(state.expenses) ? state.expenses : [])
      .filter(e => e && typeof e === 'object' && !e.deleted)
      .map((e, idx) => {
        const clean = stripSensitiveFields(e);
        clean.id = sanitizeId(e.id, 'exp', idx);
        return clean;
      });

    const safeServices = sanitizeObjectList(state.services, 's');
    const safePaymentMethods = sanitizeObjectList(state.paymentMethods, 'pm');
    const safeExpenseCategories = (Array.isArray(state.expenseCategories) ? state.expenseCategories : [])
      .map(c => String(c || '').trim())
      .filter(Boolean);

    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      appVersion: typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.6.0',
      exportedAt: new Date().toISOString(),
      tenantCode: tenant && tenant.code ? String(tenant.code).trim().toUpperCase() : '',
      plan: (plan && plan.id) || (tenant && tenant.plan) || 'express',
      config: safeConfig,
      services: safeServices,
      washers: safeWashers,
      paymentMethods: safePaymentMethods,
      expenseCategories: safeExpenseCategories,
      orders: safeOrders,
      expenses: safeExpenses,
      nextTicketNumber: Number(state.nextTicketNumber) || 1001
    };
  }

  function prepareSanitizedRestore(parsed, ctx = {}) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'El archivo no contiene un objeto JSON válido de WashQ.' };
    }
    if (!Array.isArray(parsed.services) || !Array.isArray(parsed.orders)) {
      return { ok: false, error: 'El archivo no tiene la estructura esperada de WashQ (faltan servicios u órdenes).' };
    }
    const rawVersion = parsed.schemaVersion === undefined || parsed.schemaVersion === null ? 1 : Number(parsed.schemaVersion);
    if (!Number.isFinite(rawVersion) || rawVersion < 1) {
      return { ok: false, error: 'Versión de esquema de respaldo inválida.' };
    }
    if (rawVersion > CURRENT_SCHEMA_VERSION) {
      return { ok: false, error: `Esta copia pertenece a un formato más reciente (v${rawVersion}). Actualiza WashQ antes de restaurarla.` };
    }

    const plan = ctx.plan || {
      id: 'express',
      maxServices: 5,
      maxPaymentMethods: 2,
      maxExpenseCategories: 5,
      maxWashers: 3,
      allowWasherEdit: false,
      allowBusinessNameEdit: false,
      allowCloudSync: false
    };

    const washType = ['mixto', 'solo_motos', 'solo_carros'].includes(ctx.washType) ? ctx.washType : 'mixto';
    const currentConfig = (ctx.currentConfig && typeof ctx.currentConfig === 'object') ? ctx.currentConfig : {};
    const existingWashers = Array.isArray(ctx.existingWashers) ? ctx.existingWashers : [];
    const currentTenantCode = String(ctx.tenantCode || '').trim().toUpperCase();
    const sourceTenantCode = String(parsed.tenantCode || '').trim().toUpperCase();
    const tenantMismatch = Boolean(currentTenantCode && sourceTenantCode && currentTenantCode !== sourceTenantCode);

    // 1. Configuración (preservar washType oficial, printerWidth local y businessName si está bloqueado)
    const incomingCfg = (parsed.config && typeof parsed.config === 'object' && !Array.isArray(parsed.config)) ? parsed.config : {};
    const mergedConfig = { ...currentConfig };
    ALLOWED_CONFIG_KEYS.forEach(k => {
      if (!Object.prototype.hasOwnProperty.call(incomingCfg, k)) return;
      if (k === 'businessName' && plan.allowBusinessNameEdit === false) return;
      mergedConfig[k] = incomingCfg[k];
    });
    mergedConfig.washType = washType;
    mergedConfig.printerWidth = currentConfig.printerWidth || '58';

    // 2. Servicios (filtrados por washType + tope del plan)
    const rawServices = sanitizeObjectList(parsed.services, 's');
    const eligibleServices = filterServicesByWashType(rawServices, washType);
    const maxServices = Number(plan.maxServices) > 0 ? Number(plan.maxServices) : eligibleServices.length;
    const services = eligibleServices.slice(0, maxServices);
    const trimmedServices = Math.max(0, rawServices.length - services.length);

    // 3. Métodos de pago (tope del plan; nunca permitir restaurar con 0 métodos de pago)
    const sanitizedIncomingPM = Array.isArray(parsed.paymentMethods)
      ? sanitizeObjectList(parsed.paymentMethods, 'pm')
      : [];
    const rawPaymentMethods = sanitizedIncomingPM.length > 0
      ? sanitizedIncomingPM
      : (Array.isArray(ctx.defaultPaymentMethods) ? ctx.defaultPaymentMethods : []);
    const maxPM = Number(plan.maxPaymentMethods) > 0 ? Number(plan.maxPaymentMethods) : rawPaymentMethods.length;
    const paymentMethods = rawPaymentMethods.slice(0, maxPM);
    const trimmedPaymentMethods = Math.max(0, rawPaymentMethods.length - paymentMethods.length);

    // 4. Categorías de gastos (tope del plan)
    const rawCategories = Array.isArray(parsed.expenseCategories)
      ? Array.from(new Set(parsed.expenseCategories.map(c => String(c || '').trim()).filter(Boolean)))
      : (Array.isArray(ctx.defaultExpenseCategories) ? ctx.defaultExpenseCategories : []);
    const maxCat = Number(plan.maxExpenseCategories) > 0 ? Number(plan.maxExpenseCategories) : rawCategories.length;
    const expenseCategories = rawCategories.slice(0, maxCat);
    const trimmedExpenseCategories = Math.max(0, rawCategories.length - expenseCategories.length);

    // 5. Operarios (en Plan Básico se preservan estrictamente los de Consola Master)
    let washers;
    let trimmedWashers = 0;
    if (plan.allowWasherEdit === false) {
      washers = existingWashers.map(w => ({ ...w }));
    } else {
      const rawWashers = (Array.isArray(parsed.washers) ? parsed.washers : [])
        .filter(w => w && typeof w === 'object' && String(w.name || '').trim())
        .map((w, idx) => sanitizeWasherForBackup(w, idx));
      const maxW = Number(plan.maxWashers) > 0 ? Number(plan.maxWashers) : rawWashers.length;
      washers = rawWashers.slice(0, maxW);
      trimmedWashers = Math.max(0, rawWashers.length - washers.length);
    }

    // 6. Órdenes y gastos (nunca se recortan por ventana de 7 días para preservar historial completo)
    const orders = sanitizeObjectList(parsed.orders, 'ord').filter(o => !o.deleted);
    const expenses = (Array.isArray(parsed.expenses) ? sanitizeObjectList(parsed.expenses, 'exp') : []).filter(e => !e.deleted);
    const nextTicketNumber = Number(parsed.nextTicketNumber) > 0
      ? Number(parsed.nextTicketNumber)
      : (Number(ctx.defaultNextTicketNumber) || 1001);

    return {
      ok: true,
      nextStatePatch: {
        config: mergedConfig,
        services,
        washers,
        paymentMethods,
        expenseCategories,
        orders,
        expenses,
        nextTicketNumber
      },
      summary: {
        ordersCount: orders.length,
        expensesCount: expenses.length,
        servicesCount: services.length,
        paymentMethodsCount: paymentMethods.length,
        expenseCategoriesCount: expenseCategories.length,
        washersCount: washers.length,
        trimmedServices,
        trimmedPaymentMethods,
        trimmedExpenseCategories,
        trimmedWashers,
        tenantMismatch,
        sourceTenantCode,
        currentTenantCode
      }
    };
  }

  function buildBackupFilename() {
    const code = (typeof activeTenant !== 'undefined' && activeTenant && activeTenant.code)
      ? String(activeTenant.code).trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '')
      : 'SEDE';
    const dateStr = new Date().toISOString().split('T')[0];
    return `Backup_WashQ_${code}_${dateStr}.json`;
  }

  function triggerJsonDownload(jsonStr, filename) {
    const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.setAttribute('href', url);
    a.setAttribute('download', filename);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBackupJSON() {
    const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
    if (plan && plan.allowBackup === false) {
      if (typeof showPlanUpgradeNotice === 'function') showPlanUpgradeNotice('Copias de Seguridad JSON');
      return;
    }
    const payload = buildSanitizedBackupPayload();
    const filename = buildBackupFilename();
    triggerJsonDownload(JSON.stringify(payload, null, 2), filename);
    if (typeof showToast === 'function') {
      showToast(`Copia de seguridad descargada (${filename}).`, 'success');
    }
  }

  async function shareBackupJSON() {
    const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
    if (plan && plan.allowBackup === false) {
      if (typeof showPlanUpgradeNotice === 'function') showPlanUpgradeNotice('Copias de Seguridad JSON');
      return;
    }
    const payload = buildSanitizedBackupPayload();
    const filename = buildBackupFilename();
    const jsonStr = JSON.stringify(payload, null, 2);

    try {
      if (typeof File !== 'undefined' && navigator && typeof navigator.share === 'function') {
        const file = new File([jsonStr], filename, { type: 'application/json' });
        if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'Copia de Seguridad WashQ',
            text: `Respaldo de datos WashQ (${filename})`,
            files: [file]
          });
          if (typeof showToast === 'function') {
            showToast('Copia de seguridad compartida correctamente.', 'success');
          }
          return;
        }
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return; // El usuario canceló la hoja nativa de compartir
      }
    }

    // Fallback automático a descarga directa
    triggerJsonDownload(jsonStr, filename);
    if (typeof showToast === 'function') {
      showToast(`Archivo descargado (${filename}). Puedes enviarlo por WhatsApp o guardarlo en Drive.`, 'success');
    }
  }

  function getUndoStorageKey() {
    const tenantId = (typeof activeTenant !== 'undefined' && activeTenant && activeTenant.id)
      ? activeTenant.id
      : (typeof appState !== 'undefined' && appState.tenantId ? appState.tenantId : 'default');
    return `pre_restore_backup_${tenantId}`;
  }

  async function savePreRestoreSnapshot() {
    if (typeof idbSetSystem !== 'function') return false;
    const snapshot = {
      savedAt: new Date().toISOString(),
      config: appState.config ? { ...appState.config } : {},
      services: Array.isArray(appState.services) ? [...appState.services] : [],
      washers: Array.isArray(appState.washers) ? [...appState.washers] : [],
      paymentMethods: Array.isArray(appState.paymentMethods) ? [...appState.paymentMethods] : [],
      expenseCategories: Array.isArray(appState.expenseCategories) ? [...appState.expenseCategories] : [],
      orders: Array.isArray(appState.orders) ? [...appState.orders] : [],
      expenses: Array.isArray(appState.expenses) ? [...appState.expenses] : [],
      nextTicketNumber: appState.nextTicketNumber
    };
    try {
      return await idbSetSystem(getUndoStorageKey(), snapshot);
    } catch (e) {
      return false;
    }
  }

  async function refreshUndoRestoreButton() {
    const btn = typeof document !== 'undefined' ? document.getElementById('btnUndoBackupRestore') : null;
    if (!btn) return;
    if (typeof idbGetSystem !== 'function') {
      btn.style.display = 'none';
      return;
    }
    try {
      const snap = await idbGetSystem(getUndoStorageKey());
      btn.style.display = snap ? 'inline-flex' : 'none';
    } catch (e) {
      btn.style.display = 'none';
    }
  }

  function mergeCloudTombstones(prevItems, nextItems) {
    const nextIds = new Set(nextItems.map(i => i.id));
    const now = Date.now();
    const tombstones = (Array.isArray(prevItems) ? prevItems : [])
      .filter(oldItem => oldItem && oldItem.id && !oldItem.deleted && !nextIds.has(oldItem.id))
      .map(oldItem => ({ ...oldItem, deleted: true, updatedAt: now }));
    return [...nextItems, ...tombstones];
  }

  function importBackupJSON(event) {
    const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
    if (plan && plan.allowBackup === false) {
      if (event && event.target) event.target.value = '';
      if (typeof showPlanUpgradeNotice === 'function') showPlanUpgradeNotice('Copias de Seguridad JSON');
      return;
    }

    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    if (!file) return;

    if (file.size > MAX_BACKUP_BYTES) {
      if (typeof showToast === 'function') {
        showToast('El archivo supera el límite máximo permitido (10 MB).', 'error');
      }
      if (event && event.target) event.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = async function (e) {
      try {
        const parsed = JSON.parse(e.target.result);
        const base = typeof createDefaultAppState === 'function' ? createDefaultAppState(activeTenant) : { ...appState };
        const officialWashType = (typeof activeTenant !== 'undefined' && activeTenant && activeTenant.washType)
          ? activeTenant.washType
          : (appState.config && appState.config.washType ? appState.config.washType : 'mixto');

        const prep = prepareSanitizedRestore(parsed, {
          plan,
          washType: officialWashType,
          currentConfig: {
            ...base.config,
            printerWidth: (appState.config && appState.config.printerWidth) ? appState.config.printerWidth : '58'
          },
          existingWashers: Array.isArray(appState.washers) ? appState.washers : [],
          tenantCode: activeTenant ? activeTenant.code : '',
          defaultPaymentMethods: base.paymentMethods,
          defaultExpenseCategories: base.expenseCategories,
          defaultNextTicketNumber: base.nextTicketNumber
        });

        if (!prep.ok) {
          if (typeof showToast === 'function') showToast(prep.error, 'error');
          return;
        }

        const s = prep.summary;
        const lines = [
          `Se restaurarán ${s.ordersCount} órdenes, ${s.expensesCount} gastos, ${s.servicesCount} servicios, ${s.paymentMethodsCount} métodos de pago y ${s.expenseCategoriesCount} categorías.`
        ];
        if (s.tenantMismatch) {
          lines.push(`AVISO: Esta copia proviene de otra sede (${s.sourceTenantCode}) distinta a la actual (${s.currentTenantCode}).`);
        }
        const trims = [];
        if (s.trimmedServices > 0) trims.push(`${s.trimmedServices} servicio(s)`);
        if (s.trimmedPaymentMethods > 0) trims.push(`${s.trimmedPaymentMethods} método(s) de pago`);
        if (s.trimmedExpenseCategories > 0) trims.push(`${s.trimmedExpenseCategories} categoría(s)`);
        if (s.trimmedWashers > 0) trims.push(`${s.trimmedWashers} operario(s)`);
        if (trims.length > 0) {
          lines.push(`Por los límites de tu plan actual se recortaron: ${trims.join(', ')}.`);
        }
        if (plan && plan.allowWasherEdit === false) {
          lines.push('Los operarios oficiales asignados por Consola Master se conservarán sin cambios.');
        }

        const confirmed = await showConfirmDialog({
          title: '¿Restaurar copia de seguridad?',
          message: lines.join('\n\n'),
          confirmText: 'Restaurar Datos',
          cancelText: 'Cancelar',
          type: s.tenantMismatch ? 'danger' : 'warning'
        });

        if (!confirmed) return;

        await savePreRestoreSnapshot();

        const currentTenantId = activeTenant ? activeTenant.id : appState.tenantId;
        const currentRole = appState.currentRole;
        const allowCloudSync = Boolean(plan && plan.allowCloudSync === true);

        const finalOrders = allowCloudSync
          ? mergeCloudTombstones(appState.orders, prep.nextStatePatch.orders)
          : prep.nextStatePatch.orders;
        const finalExpenses = allowCloudSync
          ? mergeCloudTombstones(appState.expenses, prep.nextStatePatch.expenses)
          : prep.nextStatePatch.expenses;

        const prevAppState = appState;
        appState = {
          ...base,
          ...prep.nextStatePatch,
          orders: finalOrders,
          expenses: finalExpenses,
          tenantId: currentTenantId,
          currentRole
        };

        const saveRes = await saveToStorage({ type: 'full', skipSyncQueue: !allowCloudSync });
        if (saveRes && saveRes.ok === false) {
          appState = prevAppState;
          if (typeof showToast === 'function') {
            showToast('No se pudo guardar la copia restaurada en el dispositivo. Libera espacio e intenta de nuevo.', 'error', 7000);
          }
          return;
        }
        if (typeof renderAllViews === 'function') renderAllViews();
        await refreshUndoRestoreButton();
        if (typeof showToast === 'function') {
          showToast('Copia de seguridad restaurada exitosamente.', 'success');
        }
      } catch (err) {
        if (typeof showToast === 'function') {
          showToast('Error leyendo el archivo JSON: formato corrupto o inválido.', 'error');
        }
      } finally {
        if (event && event.target) event.target.value = '';
      }
    };
    reader.onerror = function () {
      if (typeof showToast === 'function') {
        showToast('No se pudo leer el archivo seleccionado. Intenta descargarlo localmente primero.', 'error');
      }
      if (event && event.target) event.target.value = '';
    };
    reader.readAsText(file);
  }

  async function undoLastBackupRestore() {
    if (typeof idbGetSystem !== 'function') return;
    const snap = await idbGetSystem(getUndoStorageKey());
    if (!snap) {
      if (typeof showToast === 'function') {
        showToast('No hay una restauración reciente disponible para deshacer.', 'warning');
      }
      await refreshUndoRestoreButton();
      return;
    }

    const confirmed = await showConfirmDialog({
      title: '¿Deshacer última restauración?',
      message: 'Se volverá al estado exacto que tenía el autolavado justo antes de importar la última copia de seguridad.',
      confirmText: 'Deshacer Restauración',
      cancelText: 'Cancelar',
      type: 'warning'
    });
    if (!confirmed) return;

    const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
    const allowCloudSync = Boolean(plan && plan.allowCloudSync === true);
    const currentTenantId = activeTenant ? activeTenant.id : appState.tenantId;
    const currentRole = appState.currentRole;

    const prevAppState = appState;
    appState = {
      ...appState,
      config: snap.config || appState.config,
      services: Array.isArray(snap.services) ? snap.services : appState.services,
      washers: Array.isArray(snap.washers) ? snap.washers : appState.washers,
      paymentMethods: Array.isArray(snap.paymentMethods) ? snap.paymentMethods : appState.paymentMethods,
      expenseCategories: Array.isArray(snap.expenseCategories) ? snap.expenseCategories : appState.expenseCategories,
      orders: Array.isArray(snap.orders) ? snap.orders : appState.orders,
      expenses: Array.isArray(snap.expenses) ? snap.expenses : appState.expenses,
      nextTicketNumber: snap.nextTicketNumber || appState.nextTicketNumber,
      tenantId: currentTenantId,
      currentRole
    };

    const saveRes = await saveToStorage({ type: 'full', skipSyncQueue: !allowCloudSync });
    if (saveRes && saveRes.ok === false) {
      appState = prevAppState;
      if (typeof showToast === 'function') {
        showToast('No se pudo revertir la restauración por un error de almacenamiento.', 'error', 7000);
      }
      return;
    }
    if (typeof idbDeleteSystem === 'function') {
      await idbDeleteSystem(getUndoStorageKey());
    }
    if (typeof renderAllViews === 'function') renderAllViews();
    await refreshUndoRestoreButton();
    if (typeof showToast === 'function') {
      showToast('Se revirtió la última restauración correctamente.', 'success');
    }
  }

  const api = {
    MAX_BACKUP_BYTES,
    CURRENT_SCHEMA_VERSION,
    buildSanitizedBackupPayload,
    prepareSanitizedRestore,
    exportBackupJSON,
    shareBackupJSON,
    importBackupJSON,
    undoLastBackupRestore,
    refreshUndoRestoreButton
  };

  if (typeof root !== 'undefined' && root) {
    root.WashQBackup = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
