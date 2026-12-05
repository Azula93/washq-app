/**
 * WashQ / KodiQuett — Gestión del Estado y Persistencia
 * Control de licencias, autenticación de sede, bloqueo por inactividad y persistencia local/nube.
 */

    function getActivePlan() {
      const currentCode = activeTenant
        ? String(activeTenant.code || '').toUpperCase()
        : '';

      if (
        typeof verifiedLicenseState !== 'undefined' &&
        verifiedLicenseState &&
        verifiedLicenseState.plan &&
        PLAN_TIERS[verifiedLicenseState.plan] &&
        (!currentCode || String(verifiedLicenseState.code || '').toUpperCase() === currentCode)
      ) {
        return PLAN_TIERS[verifiedLicenseState.plan];
      }

      // Fail-closed estricto: sin token ECDSA verificado en memoria, opera como Plan Básico
      return PLAN_TIERS['express'];
    }

    let lastActivatedTenantCodeAt = { code: '', ts: 0 };

    async function validateTenantRolePin(tenant, roleId, enteredPin) {
      if (!tenant) return false;
      const pin = String(enteredPin || '').trim();
      const targetHash = roleId === 'admin'
        ? tenant.adminPinHash
        : (roleId === 'cajero' ? tenant.cajeroPinHash : '');
      if (targetHash && typeof hashPinClient === 'function') {
        const computed = await hashPinClient(tenant.code, pin);
        return computed === targetHash;
      }
      if (roleId === 'admin' && tenant.adminPin) return pin === tenant.adminPin;
      if (roleId === 'cajero' && tenant.cajeroPin) return pin === tenant.cajeroPin;
      return false;
    }

    async function validateWasherPin(tenantCode, washer, enteredPin) {
      if (!washer) return false;
      const pin = String(enteredPin || '').trim();
      if (!pin) return false;
      if (washer.pinHash && typeof hashPinClient === 'function') {
        const computed = await hashPinClient(tenantCode, `${washer.id}:${pin}`);
        return computed === washer.pinHash;
      }
      if (washer.pin) return pin === String(washer.pin).trim();
      return false;
    }

    async function hydratePreLoginMeta(tenant, incomingMetaOrWashers) {
      if (!tenant || !tenant.id || !incomingMetaOrWashers) return;
      const tId = tenant.id;
      const freshBase = createDefaultAppState(tenant);
      let existingSnap = null;
      if (typeof loadTenantSnapshot === 'function') {
        existingSnap = await loadTenantSnapshot(tId);
      }
      const existingMeta = (existingSnap && existingSnap.found && existingSnap.meta) ? existingSnap.meta : null;

      let nextMeta;
      if (Array.isArray(incomingMetaOrWashers)) {
        nextMeta = {
          ...(existingMeta || {
            tenantId: tId,
            config: freshBase.config,
            services: freshBase.services,
            paymentMethods: freshBase.paymentMethods,
            expenseCategories: freshBase.expenseCategories,
            roles: freshBase.roles,
            nextTicketNumber: freshBase.nextTicketNumber
          }),
          tenantId: tId,
          washers: incomingMetaOrWashers,
          updatedAt: Date.now()
        };
      } else {
        const cleanRemote = {};
        Object.keys(incomingMetaOrWashers).forEach(k => {
          if (incomingMetaOrWashers[k] !== undefined) cleanRemote[k] = incomingMetaOrWashers[k];
        });
        nextMeta = {
          tenantId: tId,
          config: freshBase.config,
          services: freshBase.services,
          washers: freshBase.washers,
          paymentMethods: freshBase.paymentMethods,
          expenseCategories: freshBase.expenseCategories,
          roles: freshBase.roles,
          nextTicketNumber: freshBase.nextTicketNumber,
          ...(existingMeta || {}),
          ...cleanRemote,
          updatedAt: Date.now()
        };
      }

      if (typeof washqIdbAvailable !== 'undefined' && washqIdbAvailable && typeof washqIdb !== 'undefined' && washqIdb) {
        try {
          const tx = washqIdb.transaction(['meta'], 'readwrite');
          tx.objectStore('meta').put(nextMeta);
          await idbTxDone(tx);
          return;
        } catch (e) {}
      }
      try {
        const key = getTenantStorageKey(tId);
        const cur = JSON.parse(localStorage.getItem(key) || 'null') || freshBase;
        localStorage.setItem(key, JSON.stringify({ ...cur, ...nextMeta }));
      } catch (e) {}
    }

    async function syncSiblingOrgTenants(code) {
      const token = typeof getVerifiedLicenseToken === 'function' ? getVerifiedLicenseToken(code) : '';
      if (!token) return;
      try {
        const resp = await fetch('/api/licenses?action=listOrgTenants', {
          headers: { 'X-WashQ-License': token }
        });
        if (!resp.ok) return;
        const data = await resp.json();
        if (!data || !data.ok || !Array.isArray(data.tenants)) return;
        let updated = false;
        data.tenants.forEach(st => {
          let existing = tenantsRegistry.find(t => t.code.toUpperCase() === String(st.code).toUpperCase());
          if (existing) {
            existing.name = st.name || existing.name;
            existing.city = st.city || existing.city;
            existing.plan = st.plan || existing.plan;
            existing.washType = st.washType || existing.washType;
            existing.orgId = st.orgId || existing.orgId;
            updated = true;
          } else {
            tenantsRegistry.push({
              id: 't_' + String(st.code).toLowerCase().replace(/[^a-z0-9]+/g, '_'),
              code: st.code,
              orgId: st.orgId || st.code,
              name: st.name || ('Autolavado ' + st.code),
              city: st.city || 'Colombia',
              address: st.city || 'Colombia',
              phone: '',
              ownerPhone: '',
              active: true,
              washType: st.washType || 'mixto',
              plan: st.plan || 'express'
            });
            updated = true;
          }
        });
        if (updated) {
          persistTenantsRegistry();
          renderAdminSedesList();
        }
      } catch (e) {}
    }

    function getOrgTenants() {
      const currentOrgId = activeTenant ? (activeTenant.orgId || activeTenant.code) : '';
      if (!currentOrgId) return activeTenant ? [activeTenant] : [];
      return tenantsRegistry.filter(t => (t.orgId || t.code) === currentOrgId);
    }

    function isMultiSedeEnabled() {
      const plan = getActivePlan();
      return plan.allowMultiSede === true && (plan.maxTenants || 1) > 1;
    }

    function canAddMoreTenants() {
      const plan = getActivePlan();
      if (!isMultiSedeEnabled()) return false;
      const maxT = plan.maxTenants || 1;
      return getOrgTenants().length < maxT;
    }

    // Consulta al servidor central para activar/validar dispositivo y obtener token ECDSA firmado
    async function checkSystemLicenseWithServer(userTriggered = false) {
      const code = activeTenant ? activeTenant.code : '';
      if (!code) return;
      if (userTriggered) {
        showToast('Consultando estado con servidor Kodiquett...', 'info');
      }

      try {
        const deviceId = typeof getOrCreateDeviceId === 'function' ? getOrCreateDeviceId() : 'dev_legacy';
        const deviceLabel = typeof getDeviceLabel === 'function' ? getDeviceLabel() : 'Navegador';
        const existingToken = typeof getVerifiedLicenseToken === 'function' ? getVerifiedLicenseToken(code) : '';
        const reqHeaders = { 'Content-Type': 'application/json' };
        if (existingToken) reqHeaders['X-WashQ-License'] = existingToken;
        const resp = await fetch('/api/licenses', {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify({
            action: 'activateDevice',
            code,
            deviceId,
            deviceLabel
          })
        });
        const data = await resp.json().catch(() => null);

        if (!resp.ok) {
          if (data && (data.errorCode === 'TENANT_INACTIVE' || data.errorCode === 'MAX_DEVICES_REACHED' || data.errorCode === 'DEVICE_REVOKED' || data.errorCode === 'ADMIN_PIN_REQUIRED')) {
            clearActiveSession();
            localStorage.removeItem('washq_signed_license_' + String(code).toUpperCase());
            if (typeof idbDeleteSystem === 'function') idbDeleteSystem('signed_license_' + String(code).toUpperCase());
            if (typeof verifiedLicenseState !== 'undefined') verifiedLicenseState = null;
            activeTenant = null;
            appState.tenantId = null;
            showAuthScreen();
            showToast(data.error || 'Licencia no autorizada para este dispositivo.', 'error', 7000);
          } else if (userTriggered && data && data.error) {
            showToast(data.error, 'error', 5000);
          }
          return;
        }

        if (data && data.ok && data.signedToken) {
          const currentPlan = getActivePlan();
          const verified = typeof applyVerifiedLicenseToken === 'function'
            ? await applyVerifiedLicenseToken(data.signedToken, code)
            : { valid: false };

          if (!verified.valid) {
            if (userTriggered) showToast('Firma de licencia inválida. Contacta a Kodiquett.', 'error');
            return;
          }

          const planId = (verified.payload && PLAN_TIERS[verified.payload.plan]) ? verified.payload.plan : 'express';
          if (activeTenant && activeTenant.code.toUpperCase() === String(data.code || code).toUpperCase()) {
            let tenantChanged = false;
            if (activeTenant.plan !== planId) { activeTenant.plan = planId; tenantChanged = true; }
            if (data.adminPinHash) { activeTenant.adminPinHash = data.adminPinHash; delete activeTenant.adminPin; tenantChanged = true; }
            if (data.cajeroPinHash) { activeTenant.cajeroPinHash = data.cajeroPinHash; delete activeTenant.cajeroPin; tenantChanged = true; }
            if (data.orgId) { activeTenant.orgId = data.orgId; tenantChanged = true; }
            if (typeof data.allowCajeroOrderEdit === 'boolean' && activeTenant.allowCajeroOrderEdit !== data.allowCajeroOrderEdit) {
              activeTenant.allowCajeroOrderEdit = data.allowCajeroOrderEdit;
              tenantChanged = true;
            }
            if (PLAN_TIERS[planId] && PLAN_TIERS[planId].allowWasherEdit === false && Array.isArray(data.washers) && data.washers.length > 0) {
              appState.washers = data.washers;
              tenantChanged = true;
            }
            if (data.washType && ['mixto', 'solo_motos', 'solo_carros'].includes(data.washType) && activeTenant.washType !== data.washType) {
              activeTenant.washType = data.washType;
              appState.config.washType = data.washType;
              tenantChanged = true;
            }
            if (data.name && activeTenant.name !== data.name) {
              activeTenant.name = data.name;
              if (PLAN_TIERS[planId] && PLAN_TIERS[planId].allowBusinessNameEdit === false) {
                appState.config.businessName = data.name;
              }
              tenantChanged = true;
            }
            if (tenantChanged) {
              persistTenantsRegistry();
              saveToStorage({ type: 'meta' });
            }
          }

          renderAdminSedesList();
          renderLicenseInfo();
          enforcePlanCatalogLimits();

          if (typeof loadAuthorizedBundles === 'function') {
            const bundleRes = await loadAuthorizedBundles(planId, data.signedToken);
            if (bundleRes && bundleRes.reloaded) return;
          }

          if (typeof applyRoleInterfaceRestrictions === 'function' && activeTenant) {
            if (appState.currentRole === 'cajero' && PLAN_TIERS[planId].allowCajero === false) {
              setRole('admin');
            } else {
              applyRoleInterfaceRestrictions(appState.currentRole || 'admin');
            }
          }
          if (window.WashQBundles && window.WashQBundles.elite && typeof window.WashQBundles.elite.startInactivityWatchdog === 'function') {
            window.WashQBundles.elite.startInactivityWatchdog();
          }
          if (window.WashQBundles && window.WashQBundles.pro && window.WashQBundles.pro.syncClient) {
            window.WashQBundles.pro.syncClient.start();
          }

          syncSiblingOrgTenants(code);

          if (userTriggered) {
            showToast(`Licencia verificada: ${PLAN_TIERS[planId].name} Activo.`, 'success');
          } else if (currentPlan.id !== planId) {
            showToast(`Plan actualizado por Kodiquett a: ${PLAN_TIERS[planId].name}`, 'info');
          }
          return;
        }
      } catch (err) {
        if (userTriggered) {
          showToast(`Operando en modo local fuera de línea: ${getActivePlan().badge}`, 'info');
        }
      }
    }

    function renderLicenseInfo() {
      const plan = getActivePlan();
      const planDesc = document.getElementById('licensePlanDescription');
      const planBadge = document.getElementById('licensePlanBadge');
      const clientBadge = document.getElementById('licenseClientBadge');

      if (planBadge) {
        planBadge.textContent = plan.badge;
        if (plan.id === 'elite') {
          planBadge.style.background = '#ECFDF5';
          planBadge.style.color = '#059669';
          planBadge.style.borderColor = 'rgba(5,150,105,0.2)';
        } else if (plan.id === 'pro') {
          planBadge.style.background = '#EFF6FF';
          planBadge.style.color = '#2563EB';
          planBadge.style.borderColor = 'rgba(37,99,235,0.2)';
        } else {
          planBadge.style.background = '#F3F4F6';
          planBadge.style.color = '#4B5563';
          planBadge.style.borderColor = 'rgba(75,85,99,0.2)';
        }
      }

      if (planDesc) {
        planDesc.textContent = plan.description;
      }

      if (clientBadge) {
        const code = activeTenant ? activeTenant.code : (tenantsRegistry[0] ? tenantsRegistry[0].code : 'CALI-01');
        clientBadge.textContent = `Sede verificada: ${code}`;
      }
    }

    function getTenantStorageKey(tId) {
      return 'washq_tenant_' + (tId || 'cali-express') + '_db';
    }

    function persistTenantsRegistry() {
      try {
        localStorage.setItem('washq_tenants_registry', JSON.stringify(tenantsRegistry));
      } catch (e) {}
      if (typeof idbSetSystem === 'function') {
        idbSetSystem('tenants_registry', tenantsRegistry);
      }
    }

    async function persistActiveSession(sessionObj, lastCode) {
      try {
        localStorage.setItem('washq_active_session', JSON.stringify(sessionObj));
        if (lastCode) localStorage.setItem('washq_last_tenant_code', lastCode);
      } catch (e) {}
      if (typeof idbSetSystem === 'function') {
        await idbSetSystem('active_session', sessionObj);
        if (lastCode) await idbSetSystem('last_tenant_code', lastCode);
      }
    }

    function clearActiveSession() {
      try { localStorage.removeItem('washq_active_session'); } catch (e) {}
      if (typeof idbDeleteSystem === 'function') idbDeleteSystem('active_session');
    }

    async function initTenantsRegistry() {
      try {
        let loaded = null;
        if (typeof idbGetSystem === 'function') {
          const fromIdb = await idbGetSystem('tenants_registry');
          if (Array.isArray(fromIdb) && fromIdb.length > 0) loaded = fromIdb;
        }
        if (!loaded) {
          const saved = localStorage.getItem('washq_tenants_registry');
          if (saved) loaded = JSON.parse(saved);
        }
        if (Array.isArray(loaded) && loaded.length > 0) {
          tenantsRegistry = loaded;
          // Purga automática y silenciosa de sedes demo (Medellín y Bogotá)
          const cleaned = tenantsRegistry.filter(t => t.id !== 'medellin-detail' && t.id !== 'bogota-ecowash' && t.code !== 'MED-02' && t.code !== 'BOG-03');
          if (cleaned.length !== tenantsRegistry.length) {
            tenantsRegistry = cleaned.length > 0 ? cleaned : [...DEFAULT_TENANTS];
            persistTenantsRegistry();
          }
        } else {
          tenantsRegistry = [...DEFAULT_TENANTS];
          persistTenantsRegistry();
        }
      } catch (e) {
        tenantsRegistry = [...DEFAULT_TENANTS];
      }

      // La sincronización de licencia se ejecuta con la sede ya autenticada en executeLoginSuccess()
    }

    async function checkAuthRouteOrSession() {
      await initTenantsRegistry();

      const urlParams = new URLSearchParams(window.location.search);
      const urlCode = urlParams.get('codigo') || urlParams.get('code');
      if (urlCode) {
        const found = tenantsRegistry.find(t => t.code.toUpperCase() === urlCode.toUpperCase());
        if (found) {
          await chooseTenantForLogin(found.id);
          return;
        }
      }

      let sess = null;
      if (typeof idbGetSystem === 'function') {
        sess = await idbGetSystem('active_session');
      }
      if (!sess) {
        const savedSession = localStorage.getItem('washq_active_session');
        if (savedSession) {
          try { sess = JSON.parse(savedSession); } catch (e) {}
        }
      }
      if (sess && sess.tenantId) {
        const found = tenantsRegistry.find(t => t.id === sess.tenantId);
        if (found) {
          await executeLoginSuccess(found, sess.role || 'admin', sess.washerId, sess.washerName, true);
          return;
        }
      }

      showAuthScreen();
    }

    function resetTenantAdminPinPrompt() {
      const grp = document.getElementById('tenantAdminPinGroup');
      const pinInput = document.getElementById('tenantAdminPinInput');
      if (grp) grp.style.display = 'none';
      if (pinInput) pinInput.value = '';
    }

    function showAuthScreen() {
      const authScreen = document.getElementById('authScreen');
      const appShell = document.getElementById('appShell');
      if (authScreen) authScreen.style.display = 'flex';
      if (appShell) appShell.style.display = 'none';

      const step1 = document.getElementById('authStepTenant');
      const step2 = document.getElementById('authStepProfile');
      if (step1) step1.style.display = 'block';
      if (step2) step2.style.display = 'none';

      resetTenantAdminPinPrompt();

      const codeInput = document.getElementById('tenantCodeInput');
      if (codeInput) {
        codeInput.value = '';
        setTimeout(() => { if (codeInput && typeof codeInput.focus === 'function') codeInput.focus(); }, 150);
      }
      const errEl = document.getElementById('tenantCodeError');
      if (errEl) errEl.style.display = 'none';

      const lastCode = localStorage.getItem('washq_last_tenant_code');
      const lastBox = document.getElementById('authLastTenantBox');
      const lastBtn = document.getElementById('btnQuickLastTenant');
      if (lastCode && lastBox && lastBtn) {
        const lastTenant = tenantsRegistry.find(t => t.code.toUpperCase() === lastCode.toUpperCase());
        if (lastTenant) {
          lastBox.style.display = 'block';
          lastBtn.textContent = lastTenant.name + ' (' + lastTenant.code + ')';
          lastBtn.onclick = () => {
            if (codeInput) codeInput.value = lastTenant.code;
            submitTenantCode();
          };
        } else {
          lastBox.style.display = 'none';
        }
      } else if (lastBox) {
        lastBox.style.display = 'none';
      }
    }

    async function submitTenantCode() {
      const input = document.getElementById('tenantCodeInput');
      const code = input ? input.value.trim().toUpperCase() : '';
      const errEl = document.getElementById('tenantCodeError');

      if (!code) {
        if (errEl) {
          errEl.textContent = 'Por favor ingresa el código de tu autolavado (ej: CALI-01).';
          errEl.style.display = 'block';
        }
        return;
      }

      let tenant = tenantsRegistry.find(t => t.code.toUpperCase() === code || t.id.toUpperCase() === code);

      // Activar dispositivo en la API de licencias para obtener token ECDSA firmado y hashes de PIN
      try {
        const deviceId = typeof getOrCreateDeviceId === 'function' ? getOrCreateDeviceId() : 'dev_legacy';
        const deviceLabel = typeof getDeviceLabel === 'function' ? getDeviceLabel() : 'Navegador';
        const existingToken = typeof getVerifiedLicenseToken === 'function' ? getVerifiedLicenseToken(code) : '';
        const pinGrp = document.getElementById('tenantAdminPinGroup');
        const pinInput = document.getElementById('tenantAdminPinInput');
        const pinPromptWasVisible = Boolean(pinGrp && pinGrp.style.display !== 'none');
        const adminPin = (pinPromptWasVisible && pinInput) ? pinInput.value.trim() : '';

        const reqHeaders = { 'Content-Type': 'application/json' };
        if (existingToken) reqHeaders['X-WashQ-License'] = existingToken;
        const payloadBody = {
          action: 'activateDevice',
          code,
          deviceId,
          deviceLabel
        };
        if (adminPin) payloadBody.adminPin = adminPin;

        const resp = await fetch('/api/licenses', {
          method: 'POST',
          headers: reqHeaders,
          body: JSON.stringify(payloadBody)
        });
        const data = await resp.json().catch(() => null);

        if (!resp.ok && data) {
          if (data.errorCode === 'ADMIN_PIN_REQUIRED' || data.errorCode === 'INVALID_ADMIN_PIN' || data.errorCode === 'DEVICE_REVOKED') {
            if (data.errorCode === 'DEVICE_REVOKED') {
              localStorage.removeItem('washq_signed_license_' + code);
              if (typeof idbDeleteSystem === 'function') idbDeleteSystem('signed_license_' + code);
            }
            if (pinGrp) pinGrp.style.display = 'block';
            if (pinInput) {
              if (data.errorCode === 'INVALID_ADMIN_PIN') pinInput.value = '';
              setTimeout(() => { if (typeof pinInput.focus === 'function') pinInput.focus(); }, 60);
            }
            if (data.errorCode === 'ADMIN_PIN_REQUIRED' && !pinPromptWasVisible) {
              if (errEl) errEl.style.display = 'none';
              return;
            }
          }
          if (errEl) {
            errEl.textContent = (data.errorCode === 'ADMIN_PIN_REQUIRED')
              ? 'Ingresa el PIN de 4 dígitos del Administrador.'
              : (data.error || ('No se pudo activar la sede "' + code + '".'));
            errEl.style.display = 'block';
          }
          return;
        }

        if (resp.ok && data && data.ok && data.found && data.signedToken) {
          resetTenantAdminPinPrompt();
          const verified = typeof applyVerifiedLicenseToken === 'function'
            ? await applyVerifiedLicenseToken(data.signedToken, code)
            : { valid: false };

          if (!verified.valid) {
            if (errEl) {
              errEl.textContent = 'La firma criptográfica de la licencia no es válida. Contacta a Kodiquett.';
              errEl.style.display = 'block';
            }
            return;
          }

          const remoteWashType = ['mixto', 'solo_motos', 'solo_carros'].includes(data.washType) ? data.washType : 'mixto';
          const remotePlan = (verified.payload && PLAN_TIERS[verified.payload.plan]) ? verified.payload.plan : 'express';
          if (tenant) {
            tenant.name = data.name || tenant.name;
            tenant.city = data.city || tenant.city;
            if (data.adminPinHash) { tenant.adminPinHash = data.adminPinHash; delete tenant.adminPin; }
            if (data.cajeroPinHash) { tenant.cajeroPinHash = data.cajeroPinHash; delete tenant.cajeroPin; }
            tenant.orgId = data.orgId || tenant.orgId || tenant.code;
            tenant.washType = remoteWashType;
            tenant.plan = remotePlan;
            if (typeof data.allowCajeroOrderEdit === 'boolean') {
              tenant.allowCajeroOrderEdit = data.allowCajeroOrderEdit;
            }
          } else {
            tenant = {
              id: 't_' + code.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
              code: data.code || code,
              orgId: data.orgId || data.code || code,
              name: data.name || ('Autolavado ' + code),
              city: data.city || 'Colombia',
              address: data.city || 'Colombia',
              phone: '',
              ownerPhone: '',
              active: true,
              adminPinHash: data.adminPinHash || '',
              cajeroPinHash: data.cajeroPinHash || '',
              washType: remoteWashType,
              plan: remotePlan,
              allowCajeroOrderEdit: data.allowCajeroOrderEdit !== false
            };
            tenantsRegistry.push(tenant);
          }

          lastActivatedTenantCodeAt = { code: tenant.code.toUpperCase(), ts: Date.now() };
          persistTenantsRegistry();

          // Hidratar operarios antes de Paso 2: en Básico desde activateDevice; en Turbo/Full vía pull metaOnly
          if (PLAN_TIERS[remotePlan] && PLAN_TIERS[remotePlan].allowWasherEdit === false && Array.isArray(data.washers) && data.washers.length > 0) {
            await hydratePreLoginMeta(tenant, data.washers);
          } else if (PLAN_TIERS[remotePlan] && PLAN_TIERS[remotePlan].allowCloudSync === true) {
            try {
              const metaResp = await fetch('/api/sync', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-WashQ-License': data.signedToken
                },
                body: JSON.stringify({ action: 'pull', since: '', metaOnly: true })
              });
              if (metaResp.ok) {
                const metaData = await metaResp.json();
                if (metaData && metaData.ok && metaData.meta && metaData.meta.payload) {
                  await hydratePreLoginMeta(tenant, metaData.meta.payload);
                }
              }
            } catch (e) {}
          }

          if (errEl) errEl.style.display = 'none';
          if (adminPin) {
            const rememberEl = document.getElementById('rememberSessionCheck');
            const remember = rememberEl ? rememberEl.checked : true;
            await executeLoginSuccess(tenant, 'admin', null, null, remember);
            return;
          }
          await chooseTenantForLogin(tenant.id);
          return;
        }
      } catch (e) {}

      // Modo offline: si ya existía en este equipo con token firmado local, permite ingresar
      if (tenant) {
        if (!tenant.orgId) tenant.orgId = tenant.code;
        if (errEl) errEl.style.display = 'none';
        await chooseTenantForLogin(tenant.id);
        return;
      }

      if (errEl) {
        errEl.textContent = 'Código "' + code + '" no encontrado o inactivo. Verifica el código con Kodiquett.';
        errEl.style.display = 'block';
      }
    }

    async function chooseTenantForLogin(tenantId) {
      const tenant = tenantsRegistry.find(t => t.id === tenantId);
      if (!tenant) return;
      activeTenant = tenant;

      if (typeof hydrateVerifiedLicenseForCode === 'function') {
        await hydrateVerifiedLicenseForCode(tenant.code);
      }

      const nameEl = document.getElementById('authActiveTenantName');
      const locEl = document.getElementById('authActiveTenantLocation');
      if (nameEl) nameEl.textContent = tenant.name;
      if (locEl) locEl.textContent = tenant.city + ' • Código: ' + tenant.code;

      await loadTenantWashersForPicker(tenant.id);

      document.getElementById('authStepTenant').style.display = 'none';
      document.getElementById('authStepProfile').style.display = 'block';

      const plan = getActivePlan();
      const cajeroCard = document.getElementById('authRoleCard-cajero');
      const rolesGrid = document.getElementById('authRolesGrid');
      if (cajeroCard) {
        cajeroCard.style.display = plan.allowCajero === false ? 'none' : '';
      }
      if (rolesGrid) {
        rolesGrid.style.gridTemplateColumns = plan.allowCajero === false ? 'repeat(2, 1fr)' : '';
      }

      selectLoginRole('admin');
      clearPinKey();
      const errPin = document.getElementById('authPinError');
      if (errPin) errPin.style.display = 'none';
    }

    async function loadTenantWashersForPicker(tenantId) {
      const isDemoTenant = tenantId === 'cali-express';
      let tempWashers = isDemoTenant ? [...DEFAULT_WASHERS] : [];
      try {
        if (typeof readTenantWashers === 'function') {
          const idbWashers = await readTenantWashers(tenantId);
          if (Array.isArray(idbWashers) && idbWashers.length > 0) {
            tempWashers = idbWashers;
          }
        } else {
          const storageKey = getTenantStorageKey(tenantId);
          const saved = localStorage.getItem(storageKey) || (isDemoTenant ? localStorage.getItem('washq_cali_db') : null);
          if (saved) {
            const parsed = JSON.parse(saved);
            if (parsed.washers && parsed.washers.length > 0) {
              tempWashers = parsed.washers;
            }
          }
        }
      } catch (e) {}

      const select = document.getElementById('authWasherSelect');
      if (select) {
        select.innerHTML = '';
        const activeWashers = tempWashers.filter(w => w.active !== false);
        if (activeWashers.length === 0) {
          const opt = document.createElement('option');
          opt.value = '';
          opt.textContent = 'Pide al Administrador iniciar sesión primero en este equipo';
          select.appendChild(opt);
        } else {
          activeWashers.forEach(w => {
            const opt = document.createElement('option');
            opt.value = w.id;
            opt.textContent = w.name;
            select.appendChild(opt);
          });
        }
      }
    }

    function backToTenantStep() {
      document.getElementById('authStepTenant').style.display = 'block';
      document.getElementById('authStepProfile').style.display = 'none';
    }

    function selectLoginRole(roleId) {
      selectedAuthRole = roleId;
      document.querySelectorAll('.role-login-card').forEach(c => c.classList.remove('selected'));
      const activeCard = document.getElementById('authRoleCard-' + roleId);
      if (activeCard) activeCard.classList.add('selected');

      const pinContainer = document.getElementById('authPinContainer');
      const operarioGroup = document.getElementById('authOperarioPickerGroup');
      const pinLabel = document.querySelector('#authPinContainer .form-label span');

      if (roleId === 'operario' || roleId === 'lavador') {
        if (operarioGroup) operarioGroup.style.display = 'block';
        if (pinContainer) pinContainer.style.display = 'flex';
        if (pinLabel) pinLabel.textContent = 'Ingresa tu PIN personal de operario';
      } else {
        if (operarioGroup) operarioGroup.style.display = 'none';
        if (pinContainer) pinContainer.style.display = 'flex';
        if (pinLabel) pinLabel.textContent = 'Ingresa el PIN de seguridad de tu perfil';
      }

      clearPinKey();
      const errPin = document.getElementById('authPinError');
      if (errPin) errPin.style.display = 'none';
      setTimeout(() => {
        const pinIn = document.getElementById('authPinInput');
        if (pinIn && typeof pinIn.focus === 'function') pinIn.focus();
      }, 150);
    }

    function onAuthWasherSelectChange() {
      clearPinKey();
      const errPin = document.getElementById('authPinError');
      if (errPin) errPin.style.display = 'none';
      const pinIn = document.getElementById('authPinInput');
      if (pinIn && typeof pinIn.focus === 'function') pinIn.focus();
    }

    async function submitAuthLogin() {
      if (!activeTenant) return;
      const pinEl = document.getElementById('authPinInput');
      const enteredPin = pinEl ? pinEl.value.trim() : '';

      if (selectedAuthRole === 'operario' || selectedAuthRole === 'lavador') {
        const select = document.getElementById('authWasherSelect');
        const washerId = select ? select.value : null;

        const tenantId = activeTenant.id;
        const isDemoTenant = tenantId === 'cali-express';
        let washers = isDemoTenant ? [...DEFAULT_WASHERS] : [];
        try {
          if (typeof readTenantWashers === 'function') {
            const loadedWashers = await readTenantWashers(tenantId);
            if (Array.isArray(loadedWashers) && loadedWashers.length > 0) washers = loadedWashers;
          } else {
            const storageKey = getTenantStorageKey(tenantId);
            const saved = localStorage.getItem(storageKey) || (isDemoTenant ? localStorage.getItem('washq_cali_db') : null);
            if (saved) {
              const parsed = JSON.parse(saved);
              if (parsed.washers && parsed.washers.length > 0) washers = parsed.washers;
            }
          }
        } catch (e) {}

        const washer = washers.find(w => w.id === washerId && w.active !== false);
        if (!washer) {
          showToast('No hay un operario activo seleccionado. Pide al Administrador iniciar sesión primero.', 'warning');
          clearPinKey();
          return;
        }

        const isValidWasherPin = await validateWasherPin(activeTenant.code, washer, enteredPin);
        if (isValidWasherPin) {
          const rememberEl = document.getElementById('rememberSessionCheck');
          const remember = rememberEl ? rememberEl.checked : true;
          await executeLoginSuccess(activeTenant, 'operario', washer.id, washer.name, remember);
        } else {
          const err = document.getElementById('authPinError');
          if (err) {
            err.textContent = 'PIN incorrecto para ' + washer.name + '. Verifica tu clave de acceso.';
            err.style.display = 'block';
          }
          clearPinKey();
        }
        return;
      }

      if (selectedAuthRole === 'cajero') {
        const plan = getActivePlan();
        if (plan.allowCajero === false) {
          const err = document.getElementById('authPinError');
          if (err) {
            err.textContent = 'El perfil Cajero está disponible desde el Plan Turbo.';
            err.style.display = 'block';
          }
          clearPinKey();
          return;
        }
      }

      const validPin = await validateTenantRolePin(activeTenant, selectedAuthRole, enteredPin);
      if (validPin) {
        const rememberEl = document.getElementById('rememberSessionCheck');
        const remember = rememberEl ? rememberEl.checked : true;
        await executeLoginSuccess(activeTenant, selectedAuthRole, null, null, remember);
      } else {
        const err = document.getElementById('authPinError');
        if (err) {
          err.textContent = 'PIN incorrecto. Intenta nuevamente.';
          err.style.display = 'block';
        }
        clearPinKey();
      }
    }

    function pressPinKey(digit) {
      const input = document.getElementById('authPinInput');
      if (input && input.value.length < 4) {
        input.value += digit;
      }
      if (input && input.value.length === 4) {
        setTimeout(submitAuthLogin, 120);
      }
    }

    function deletePinKey() {
      const input = document.getElementById('authPinInput');
      if (input) input.value = input.value.slice(0, -1);
    }

    function clearPinKey() {
      const input = document.getElementById('authPinInput');
      if (input) input.value = '';
    }



    async function executeLoginSuccess(tenant, role, washerId, washerName, remember) {
      activeTenant = tenant;
      appState.tenantId = tenant.id;

      if (typeof hydrateVerifiedLicenseForCode === 'function') {
        await hydrateVerifiedLicenseForCode(tenant.code);
      }

      if (remember) {
        await persistActiveSession({
          tenantId: tenant.id,
          role: role,
          washerId: washerId,
          washerName: washerName
        }, tenant.code);
      }

      await loadFromStorage(tenant.id);

      // Cargar módulos autorizados por plan (Turbo / Full) antes de renderizar la vista inicial
      if (typeof loadAuthorizedBundles === 'function') {
        const activePlanId = getActivePlan().id;
        const activeToken = typeof getVerifiedLicenseToken === 'function' ? getVerifiedLicenseToken(tenant.code) : '';
        const bundleRes = await loadAuthorizedBundles(activePlanId, activeToken);
        if (bundleRes && bundleRes.reloaded) return;
      }

      const liveDateEl = document.getElementById('currentLiveDate');
      if (liveDateEl) liveDateEl.textContent = `${tenant.name} · ${tenant.code}`;

      const authScreen = document.getElementById('authScreen');
      const appShell = document.getElementById('appShell');
      if (authScreen) authScreen.style.display = 'none';
      if (appShell) appShell.style.display = 'flex';

      await setRole(role, washerId, washerName);
      lastUserActivityTime = Date.now();
      isScreenLocked = false;
      if (window.WashQBundles && window.WashQBundles.pro && window.WashQBundles.pro.syncClient && typeof window.WashQBundles.pro.syncClient.start === 'function') {
        window.WashQBundles.pro.syncClient.start();
      }
      if (window.WashQBundles && window.WashQBundles.elite && typeof window.WashQBundles.elite.startInactivityWatchdog === 'function') {
        window.WashQBundles.elite.startInactivityWatchdog();
      }
      if (typeof requestPersistentStorage === 'function') {
        requestPersistentStorage().then(() => {
          if (typeof renderStorageHealthStatus === 'function') renderStorageHealthStatus();
        });
      }
      const recentlyActivated = lastActivatedTenantCodeAt &&
        lastActivatedTenantCodeAt.code === String(tenant.code || '').toUpperCase() &&
        (Date.now() - lastActivatedTenantCodeAt.ts) < 15000;
      if (!recentlyActivated) {
        checkSystemLicenseWithServer(false);
      } else if (isMultiSedeEnabled()) {
        syncSiblingOrgTenants(tenant.code);
      }
    }

    function canCurrentRoleEditOrders() {
      const role = appState.currentRole;
      if (role === 'admin') return true;
      if (role === 'cajero') {
        const masterAllowed = activeTenant ? (activeTenant.allowCajeroOrderEdit !== false) : true;
        const adminAllowed = (appState.config && typeof appState.config.allowCajeroOrderEdit === 'boolean')
          ? appState.config.allowCajeroOrderEdit
          : true;
        return masterAllowed && adminAllowed;
      }
      return false;
    }

    

    // CONTROL DE INACTIVIDAD Y BLOQUEO AUTOMÁTICO DE PANTALLA (Watchdog en full-bundle.js)
    // ==========================================================================
    let lastUserActivityTime = Date.now();
    let isScreenLocked = false;
    let inactivityWatchdogInterval = null;

    function recordUserActivity() {
      if (!isScreenLocked) {
        lastUserActivityTime = Date.now();
      }
    }

    ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'].forEach(evt => {
      window.addEventListener(evt, recordUserActivity, { passive: true });
    });

    function triggerScreenLock() {
      if (isScreenLocked) return;
      isScreenLocked = true;

      const overlay = document.getElementById('lockScreenOverlay');
      const nameEl = document.getElementById('lockUserName');
      const tenantEl = document.getElementById('lockTenantName');
      const iconEl = document.getElementById('lockUserIcon');
      const pinIn = document.getElementById('lockPinInput');
      const errEl = document.getElementById('lockPinError');

      if (tenantEl && activeTenant) tenantEl.textContent = activeTenant.name;
      if (nameEl) {
        if (appState.currentRole === 'admin') {
          nameEl.textContent = 'Administrador';
          if (iconEl) iconEl.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" style="margin-right: 2px;"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>';
        } else if (appState.currentRole === 'cajero') {
          nameEl.textContent = 'Cajero';
          if (iconEl) iconEl.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" style="margin-right: 2px;"><rect x="2" y="4" width="20" height="16" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line></svg>';
        } else {
          nameEl.textContent = appState.currentWasherName || 'Operario';
          if (iconEl) iconEl.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" style="margin-right: 2px;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>';
        }
      }

      if (pinIn) pinIn.value = '';
      if (errEl) errEl.style.display = 'none';

      if (overlay) overlay.style.display = 'flex';
      setTimeout(() => { if (pinIn && typeof pinIn.focus === 'function') pinIn.focus(); }, 120);
    }

    function pressLockPinKey(num) {
      const pinIn = document.getElementById('lockPinInput');
      if (pinIn && pinIn.value.length < 4) {
        pinIn.value += num;
        if (pinIn.value.length === 4) submitUnlockPin();
      }
    }

    function clearLockPinKey() {
      const pinIn = document.getElementById('lockPinInput');
      if (pinIn) pinIn.value = '';
      const errEl = document.getElementById('lockPinError');
      if (errEl) errEl.style.display = 'none';
    }

    function backspaceLockPinKey() {
      const pinIn = document.getElementById('lockPinInput');
      if (pinIn) pinIn.value = pinIn.value.slice(0, -1);
    }

    async function submitUnlockPin() {
      const pinIn = document.getElementById('lockPinInput');
      const errEl = document.getElementById('lockPinError');
      const enteredPin = pinIn ? pinIn.value.trim() : '';

      let isValid = false;
      if (appState.currentRole === 'admin' || appState.currentRole === 'cajero') {
        isValid = await validateTenantRolePin(activeTenant, appState.currentRole, enteredPin);
      } else {
        const washer = (appState.washers || []).find(w => w.id === appState.currentWasherId);
        isValid = activeTenant ? await validateWasherPin(activeTenant.code, washer, enteredPin) : false;
      }

      if (isValid) {
        isScreenLocked = false;
        lastUserActivityTime = Date.now();
        const overlay = document.getElementById('lockScreenOverlay');
        if (overlay) overlay.style.display = 'none';
        showToast('Terminal desbloqueado.', 'success');
      } else {
        if (errEl) errEl.style.display = 'block';
        if (pinIn) pinIn.value = '';
      }
    }

    function unlockAndSwitchSession() {
      isScreenLocked = false;
      const overlay = document.getElementById('lockScreenOverlay');
      if (overlay) overlay.style.display = 'none';
      logoutTenant();
    }

    // Renderizado de sedes en la sección de administración (sedes adicionales solo se crean en Master)
    function renderAdminSedesList() {
      const sedesSection = document.getElementById('adminSedesSection');
      const container = document.getElementById('adminSedesList');
      const plan = getActivePlan();
      const multiAllowed = isMultiSedeEnabled();

      if (sedesSection) {
        sedesSection.style.display = multiAllowed ? '' : 'none';
      }
      if (!container || !multiAllowed) return;
      container.innerHTML = '';

      const visibleTenants = getOrgTenants();

      const subTitle = document.getElementById('sedesSectionSubtitle');
      if (subTitle) {
        if (!multiAllowed) {
          subTitle.textContent = 'Sede principal configurada (Plan Básico: 1 sede)';
        } else if ((plan.maxTenants || 999) < 900) {
          subTitle.textContent = `Sucursales vinculadas (${visibleTenants.length} de ${plan.maxTenants} en ${plan.name} · Nuevas sedes se activan con Kodiquett)`;
        } else {
          subTitle.textContent = 'Sucursales vinculadas ilimitadas · Nuevas sedes se activan con Kodiquett';
        }
      }

      visibleTenants.forEach(t => {
        const isCurrent = activeTenant && activeTenant.id === t.id;
        const item = document.createElement('div');
        item.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; background: var(--bg-surface-subtle); border-radius: var(--radius-md); border: 1px solid var(--border-subtle);';
        const typeBadge = t.washType === 'solo_motos'
          ? '<span style="font-size: 0.7rem; color: #D97706; background: #FEF3C7; padding: 2px 6px; border-radius: 4px; font-weight: 700;">Solo Motos</span>'
          : (t.washType === 'solo_carros'
            ? '<span style="font-size: 0.7rem; color: #059669; background: #ECFDF5; padding: 2px 6px; border-radius: 4px; font-weight: 700;">Solo Carros</span>'
            : '<span style="font-size: 0.7rem; color: #2563EB; background: #EFF6FF; padding: 2px 6px; border-radius: 4px; font-weight: 700;">Mixto</span>');

        item.innerHTML = `
          <div>
            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <strong style="font-size: 0.88rem; color: var(--text-title);">${escapeHtml(t.name)}</strong>
              <span style="font-family: var(--font-mono); font-size: 0.72rem; padding: 2px 6px; border-radius: 4px; background: var(--bg-canvas); border: 1px solid var(--border-subtle); font-weight: 700;">${escapeHtml(t.code)}</span>
              ${typeBadge}
              ${isCurrent ? '<span style="font-size: 0.7rem; color: #059669; font-weight: 700; background: #ECFDF5; padding: 2px 6px; border-radius: 4px;">Sede Actual</span>' : ''}
            </div>
            <p style="font-size: 0.75rem; color: var(--text-muted); margin-top: 3px;">${escapeHtml(t.address || t.city || 'Colombia')}</p>
          </div>
          <div style="display: flex; gap: 6px; align-items: center;">
            ${!isCurrent ? `
              <button type="button" class="btn-card-action btn-sede-switch" style="font-size: 0.75rem; padding: 4px 10px;">Cambiar a esta sede</button>
              <button type="button" class="btn-card-action btn-sede-del" style="font-size: 0.75rem; padding: 5px 8px; color: #DC2626; border-color: rgba(220,38,38,0.3); background: #FEF2F2;" title="Eliminar sede">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
              </button>
            ` : '<span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">En uso</span>'}
          </div>
        `;
        const switchBtn = item.querySelector('.btn-sede-switch');
        if (switchBtn) switchBtn.addEventListener('click', () => switchTenantDirect(t.id));
        const delSedeBtn = item.querySelector('.btn-sede-del');
        if (delSedeBtn) delSedeBtn.addEventListener('click', () => deleteTenant(t.id));
        container.appendChild(item);
      });
    }

    async function deleteTenant(tenantId) {
      if (appState.currentRole !== 'admin') {
        showToast('Solo el administrador puede eliminar sedes.', 'error');
        return;
      }
      const target = tenantsRegistry.find(t => t.id === tenantId);
      if (!target) return;
      const currentOrgId = activeTenant ? (activeTenant.orgId || activeTenant.code) : '';
      if (currentOrgId && (target.orgId || target.code) !== currentOrgId) {
        showToast('No tienes permisos sobre una sede de otro negocio.', 'error');
        return;
      }
      if (activeTenant && activeTenant.id === tenantId) {
        showToast('No puedes eliminar la sede que está actualmente en uso.', 'warning');
        return;
      }
      if (tenantsRegistry.length <= 1) {
        showToast('Debe existir al menos una sede principal registrada.', 'warning');
        return;
      }

      const confirmed = await showConfirmDialog({
        title: '¿Eliminar sede ' + target.name + '?',
        message: 'Se eliminará la sede ' + target.name + ' (' + target.code + ') de este equipo.',
        confirmText: 'Sí, Eliminar Sede',
        cancelText: 'Cancelar',
        type: 'danger'
      });

      if (!confirmed) return;

      tenantsRegistry = tenantsRegistry.filter(t => t.id !== tenantId);
      persistTenantsRegistry();
      if (typeof clearTenantStorage === 'function') {
        await clearTenantStorage(tenantId);
      } else {
        try { localStorage.removeItem(getTenantStorageKey(tenantId)); } catch (e) {}
      }

      showToast('Sede eliminada correctamente.', 'success');
      renderAdminSedesList();
      renderLicenseInfo();
    }

    function switchTenantDirect(targetTenantId) {
      if (appState.currentRole !== 'admin') {
        showToast('Solo el administrador puede cambiar de sede.', 'error');
        return;
      }
      const target = tenantsRegistry.find(t => t.id === targetTenantId);
      if (!target) return;
      const currentOrgId = activeTenant ? (activeTenant.orgId || activeTenant.code) : '';
      if (currentOrgId && (target.orgId || target.code) !== currentOrgId) {
        showToast('No puedes cambiar directamente a una sede de otro negocio independiente.', 'error');
        return;
      }
      if (window.WashQBundles && window.WashQBundles.pro && window.WashQBundles.pro.syncClient) {
        window.WashQBundles.pro.syncClient.stop();
      }
      clearActiveSession();
      const hasLocalToken = typeof getVerifiedLicenseToken === 'function' && Boolean(getVerifiedLicenseToken(target.code));
      const hasPinHash = Boolean(target.adminPinHash);
      if (!hasLocalToken || !hasPinHash) {
        showAuthScreen();
        const codeInput = document.getElementById('tenantCodeInput');
        if (codeInput) codeInput.value = target.code;
        showToast('Ingresa el PIN de Administrador para activar ' + target.name + ' en este equipo.', 'info');
        submitTenantCode();
        return;
      }
      const authScreen = document.getElementById('authScreen');
      const appShell = document.getElementById('appShell');
      if (authScreen) authScreen.style.display = 'flex';
      if (appShell) appShell.style.display = 'none';
      chooseTenantForLogin(target.id);
      showToast('Ingresa el PIN de acceso para la sede ' + target.name + '.', 'info');
    }

    // ==========================================================================

    async function logoutTenant() {
      const tenantName = activeTenant ? activeTenant.name : 'tu autolavado';
      const confirmed = await showConfirmDialog({
        title: '¿Cerrar sesión de esta sede?',
        message: 'Estás en ' + tenantName + '. Volverás a la pantalla de acceso y podrás reingresar con tu código y PIN.',
        confirmText: 'Cerrar Sesión',
        cancelText: 'Permanecer en el panel',
        type: 'danger'
      });

      if (!confirmed) return;

      if (inactivityWatchdogInterval) {
        clearInterval(inactivityWatchdogInterval);
        inactivityWatchdogInterval = null;
      }
      if (window.WashQBundles && window.WashQBundles.pro && window.WashQBundles.pro.syncClient) {
        window.WashQBundles.pro.syncClient.stop();
      }
      isScreenLocked = false;
      clearActiveSession();
      activeTenant = null;
      appState.tenantId = null;
      showAuthScreen();
      showToast('Has cerrado sesión correctamente.', 'info');
    }

    function createDefaultAppState(tenant) {
      const t = tenant || null;
      const plan = getActivePlan();
      const washType = (t && t.washType) ? t.washType : DEFAULT_CONFIG.washType;

      let initialServices = DEFAULT_SERVICES.map(s => ({ ...s }));
      if (washType === 'solo_motos') {
        initialServices = initialServices.filter(s => s.type === 'moto');
      } else if (washType === 'solo_carros') {
        initialServices = initialServices.filter(s => s.type !== 'moto');
      }
      if (plan.maxServices && initialServices.length > plan.maxServices) {
        initialServices = initialServices.slice(0, plan.maxServices);
      }

      let initialPayments = DEFAULT_PAYMENT_METHODS.map(pm => ({ ...pm }));
      if (plan.maxPaymentMethods && initialPayments.length > plan.maxPaymentMethods) {
        initialPayments = initialPayments.slice(0, plan.maxPaymentMethods);
      }

      let initialCategories = [...DEFAULT_EXPENSE_CATEGORIES];
      if (plan.maxExpenseCategories && initialCategories.length > plan.maxExpenseCategories) {
        initialCategories = initialCategories.slice(0, plan.maxExpenseCategories);
      }

      return {
        tenantId: t ? t.id : 'cali-express',
        config: {
          ...DEFAULT_CONFIG,
          businessName: t && t.name ? t.name : DEFAULT_CONFIG.businessName,
          address: t && (t.address || t.city) ? (t.address || t.city) : DEFAULT_CONFIG.address,
          phone: t && t.phone !== undefined ? t.phone : DEFAULT_CONFIG.phone,
          ownerPhone: t && t.ownerPhone !== undefined ? t.ownerPhone : DEFAULT_CONFIG.ownerPhone,
          washType: washType
        },
        services: initialServices,
        washers: (!t || t.id === 'cali-express' || String(t.code || '').toUpperCase() === 'CALI-01')
          ? DEFAULT_WASHERS.map(w => ({ ...w }))
          : [],
        paymentMethods: initialPayments,
        expenseCategories: initialCategories,
        roles: DEFAULT_ROLES.map(r => ({ ...r })),
        currentRole: 'admin',
        pendingRoleSwitch: null,
        currentWasherId: null,
        currentWasherName: null,
        orders: [],
        expenses: [],
        nextTicketNumber: 1,
        selectedVehicleType: washType === 'solo_motos' ? 'moto' : 'carro',
        selectedServiceId: null
      };
    }

    function enforcePlanCatalogLimits() {
      const plan = getActivePlan();
      const washType = (activeTenant && activeTenant.washType) || (appState.config && appState.config.washType) || 'mixto';
      let changed = false;

      // 1. Filtrar servicios incompatibles con el tipo de lavadero asignado desde Master
      if (Array.isArray(appState.services)) {
        const beforeLen = appState.services.length;
        if (washType === 'solo_motos') {
          const motoOnly = appState.services.filter(s => s.type === 'moto');
          if (motoOnly.length > 0 && motoOnly.length !== beforeLen) {
            appState.services = motoOnly;
            changed = true;
          }
        } else if (washType === 'solo_carros') {
          const carOnly = appState.services.filter(s => s.type !== 'moto');
          if (carOnly.length > 0 && carOnly.length !== beforeLen) {
            appState.services = carOnly;
            changed = true;
          }
        }
      }

      // 2. Si la sede heredó catálogos predeterminados más grandes que el tope de su plan, recortar
      const defaultSvcIds = new Set(DEFAULT_SERVICES.map(s => s.id));
      if (plan.maxServices && Array.isArray(appState.services) && appState.services.length > plan.maxServices) {
        const allDefault = appState.services.every(s => defaultSvcIds.has(s.id));
        if (allDefault) {
          appState.services = appState.services.slice(0, plan.maxServices);
          changed = true;
        }
      }

      const defaultPmIds = new Set(DEFAULT_PAYMENT_METHODS.map(p => p.id));
      if (plan.maxPaymentMethods && Array.isArray(appState.paymentMethods) && appState.paymentMethods.length > plan.maxPaymentMethods) {
        const allDefaultPm = appState.paymentMethods.every(p => defaultPmIds.has(p.id));
        if (allDefaultPm) {
          appState.paymentMethods = appState.paymentMethods.slice(0, plan.maxPaymentMethods);
          changed = true;
        }
      }

      const defaultCats = new Set(DEFAULT_EXPENSE_CATEGORIES);
      if (plan.maxExpenseCategories && Array.isArray(appState.expenseCategories) && appState.expenseCategories.length > plan.maxExpenseCategories) {
        const allDefaultCat = appState.expenseCategories.every(c => defaultCats.has(c));
        if (allDefaultCat) {
          appState.expenseCategories = appState.expenseCategories.slice(0, plan.maxExpenseCategories);
          changed = true;
        }
      }

      if (changed) {
        saveToStorage({ type: 'meta' });
      }
    }

    async function loadFromStorage(tenantId) {
      const tId = tenantId || (activeTenant ? activeTenant.id : (appState.tenantId || 'cali-express'));
      const tenantObj = tenantsRegistry.find(t => t.id === tId) || activeTenant;
      const freshBase = createDefaultAppState(tenantObj);
      try {
        let parsed = null;
        if (typeof loadTenantSnapshot === 'function') {
          const snap = await loadTenantSnapshot(tId);
          if (snap && snap.found && snap.meta) {
            parsed = {
              config: snap.meta.config || {},
              services: snap.meta.services,
              washers: snap.meta.washers,
              paymentMethods: snap.meta.paymentMethods,
              expenseCategories: snap.meta.expenseCategories,
              roles: snap.meta.roles,
              nextTicketNumber: snap.meta.nextTicketNumber,
              orders: snap.orders || [],
              expenses: snap.expenses || []
            };
          }
        }
        if (!parsed) {
          const storageKey = getTenantStorageKey(tId);
          let saved = localStorage.getItem(storageKey);
          if (!saved && tId === 'cali-express') {
            saved = localStorage.getItem('washq_cali_db');
          }
          if (saved) parsed = JSON.parse(saved);
        }

        if (parsed) {
          const cleanParsed = {};
          Object.keys(parsed).forEach(k => {
            if (parsed[k] !== undefined) cleanParsed[k] = parsed[k];
          });
          appState = {
            ...freshBase,
            ...cleanParsed,
            config: { ...freshBase.config, ...(cleanParsed.config || {}) },
            tenantId: tId
          };
          // El tipo de lavadero siempre lo gobierna la sede asignada desde Master
          if (tenantObj && tenantObj.washType) {
            appState.config.washType = tenantObj.washType;
          }
          // En Plan Básico el nombre comercial se sincroniza desde Master
          const activePlan = getActivePlan();
          if (tenantObj && tenantObj.name && activePlan.allowBusinessNameEdit === false) {
            appState.config.businessName = tenantObj.name;
          }
          if (!appState.expenseCategories || appState.expenseCategories.length === 0) {
            appState.expenseCategories = [...freshBase.expenseCategories];
          }
          enforcePlanCatalogLimits();
        } else {
          appState = freshBase;
          if (tId === 'cali-express') {
            seedInitialOrders();
          }
          // Semillas iniciales nunca entran a sync_queue
          saveToStorage({ type: 'full', skipSyncQueue: true });
        }
      } catch (e) {
        console.error('Error cargando storage:', e);
        appState = freshBase;
      }
    }

    function saveToStorage(dirtyHint = { type: 'full' }) {
      if (typeof enqueueSave === 'function') {
        return enqueueSave(dirtyHint);
      }
      try {
        const tId = appState.tenantId || (activeTenant ? activeTenant.id : 'cali-express');
        const storageKey = getTenantStorageKey(tId);
        const serialized = JSON.stringify(appState);
        localStorage.setItem(storageKey, serialized);
        if (tId === 'cali-express') {
          try { localStorage.removeItem('washq_cali_db'); } catch (e) {}
        }
      } catch (e) {
        console.error('Error guardando storage:', e);
        if (e && (e.name === 'QuotaExceededError' || e.code === 22)) {
          showToast('Almacenamiento lleno: descarga una Copia de Seguridad en Ajustes y depura el historial antiguo.', 'error', 7000);
        }
      }
    }

    function seedInitialOrders() {
      const now = Date.now();
      const oneDay = 24 * 3600 * 1000;

      appState.orders = [
        // Órdenes de HOY
        {
          id: 'ord_1',
          ticketNumber: 1,
          plate: 'ABC-123',
          vehicleType: 'carro',
          serviceId: 's_c2',
          serviceName: 'Lavado General (Interior + Exterior)',
          price: 26000,
          washerId: 'w_1',
          washerName: 'Carlos Murillo',
          commission: 10400,
          createdAt: now - (4 * 3600 * 1000),
          estimatedDuration: 40,
          estimatedDelivery: now - (3 * 3600 * 1000),
          status: 'entregado',
          phone: '3151234567',
          notes: 'Cuidado con retrovisor',
          paymentMethod: 'pm_efectivo'
        },
        {
          id: 'ord_2',
          ticketNumber: 2,
          plate: 'WXQ-45E',
          vehicleType: 'moto',
          serviceId: 's_m2',
          serviceName: 'Lavado Especial + Silicona',
          price: 18000,
          washerId: 'w_2',
          washerName: 'Andrés Valencia',
          commission: 7200,
          createdAt: now - (3 * 3600 * 1000),
          estimatedDuration: 30,
          estimatedDelivery: now - (2 * 3600 * 1000),
          status: 'entregado',
          phone: '',
          notes: '',
          paymentMethod: 'pm_nequi'
        },
        {
          id: 'ord_3',
          ticketNumber: 3,
          plate: 'KDY-890',
          vehicleType: 'suv',
          serviceId: 's_suv2',
          serviceName: 'Lavado Full + Motor SUV',
          price: 60000,
          washerId: 'w_3',
          washerName: 'Jhon Alexander Gómez',
          commission: 24000,
          createdAt: now - (45 * 60 * 1000),
          estimatedDuration: 75,
          estimatedDelivery: now + (30 * 60 * 1000),
          status: 'lavando',
          phone: '3187654321',
          notes: '',
          paymentMethod: null
        },
        {
          id: 'ord_4',
          ticketNumber: 4,
          plate: 'VAA-201',
          vehicleType: 'carro',
          serviceId: 's_c1',
          serviceName: 'Lavado Sencillo (Solo Por Fuera)',
          price: 18000,
          washerId: 'w_1',
          washerName: 'Carlos Murillo',
          commission: 7200,
          createdAt: now - (10 * 60 * 1000),
          estimatedDuration: 25,
          estimatedDelivery: now + (15 * 60 * 1000),
          status: 'espera',
          phone: '',
          notes: '',
          paymentMethod: null
        },
        // Órdenes de AYER (para cálculo real y auténtico de tendencia diaria)
        {
          id: 'ord_prev_1',
          ticketNumber: 101,
          plate: 'TXQ-901',
          vehicleType: 'carro',
          serviceId: 's_c2',
          serviceName: 'Lavado General',
          price: 26000,
          washerId: 'w_1',
          washerName: 'Carlos Murillo',
          commission: 10400,
          createdAt: now - oneDay - (2 * 3600 * 1000),
          status: 'entregado',
          paymentMethod: 'pm_efectivo'
        },
        {
          id: 'ord_prev_2',
          ticketNumber: 102,
          plate: 'NMH-442',
          vehicleType: 'suv',
          serviceId: 's_suv1',
          serviceName: 'Lavado General SUV',
          price: 35000,
          washerId: 'w_2',
          washerName: 'Andrés Valencia',
          commission: 14000,
          createdAt: now - oneDay - (4 * 3600 * 1000),
          status: 'entregado',
          paymentMethod: 'pm_daviplata'
        },
        {
          id: 'ord_prev_3',
          ticketNumber: 103,
          plate: 'PLK-112',
          vehicleType: 'moto',
          serviceId: 's_m1',
          serviceName: 'Lavado Sencillo Moto',
          price: 12000,
          washerId: 'w_3',
          washerName: 'Jhon Alexander Gómez',
          commission: 4800,
          createdAt: now - oneDay - (6 * 3600 * 1000),
          status: 'entregado',
          paymentMethod: 'pm_efectivo'
        },
        // Órdenes de días anteriores para cálculo semanal y mensual
        {
          id: 'ord_hist_1',
          ticketNumber: 90,
          plate: 'ZXC-800',
          vehicleType: 'carro',
          serviceId: 's_c3',
          serviceName: 'Lavado Full + Motor',
          price: 45000,
          washerId: 'w_1',
          washerName: 'Carlos Murillo',
          commission: 18000,
          createdAt: now - (3 * oneDay),
          status: 'entregado',
          paymentMethod: 'pm_transf'
        },
        {
          id: 'ord_hist_2',
          ticketNumber: 91,
          plate: 'RTY-320',
          vehicleType: 'suv',
          serviceId: 's_suv2',
          serviceName: 'Lavado Full SUV',
          price: 60000,
          washerId: 'w_3',
          washerName: 'Jhon Alexander Gómez',
          commission: 24000,
          createdAt: now - (5 * oneDay),
          status: 'entregado',
          paymentMethod: 'pm_efectivo'
        },
        {
          id: 'ord_hist_prevweek',
          ticketNumber: 80,
          plate: 'QWE-555',
          vehicleType: 'carro',
          serviceId: 's_c2',
          serviceName: 'Lavado General',
          price: 26000,
          washerId: 'w_2',
          washerName: 'Andrés Valencia',
          commission: 10400,
          createdAt: now - (10 * oneDay),
          status: 'entregado',
          paymentMethod: 'pm_nequi'
        }
      ];

      appState.expenses = [
        { id: 'exp_1', desc: 'Compra de cera y silicona', category: 'Insumos de Lavado', amount: 25000, date: now - (2 * 3600 * 1000) },
        { id: 'exp_2', desc: 'Almuerzo operarios en turno', category: 'Alimentación & Refrigerios', amount: 32000, date: now - (5 * 3600 * 1000) },
        { id: 'exp_prev_1', desc: 'Compra de trapos de microfibra', category: 'Insumos de Lavado', amount: 18000, date: now - oneDay - (3 * 3600 * 1000) }
      ];
    }