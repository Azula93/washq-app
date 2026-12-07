/**
 * WashQ / KodiQuett — Control de Modales y Seguridad por PIN
 * Apertura/cierre de hojas modales, teclado numérico táctil y validación de roles.
 */

    function openRolePinModal() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowCajero: true, allowOperarioLogin: true, allowRoleSwitch: true };
      if (typeof canSwitchRolesForPlan === 'function' && !canSwitchRolesForPlan(plan)) {
        return;
      }

      const pinGroup = document.getElementById('pinInputGroup');
      const washerGroup = document.getElementById('washerSelectGroup');
      const pinErr = document.getElementById('pinErrorMsg');
      if (pinGroup) pinGroup.style.display = 'none';
      if (washerGroup) washerGroup.style.display = 'none';
      if (pinErr) pinErr.style.display = 'none';

      const cajeroBtn = document.getElementById('modalRoleBtnCajero');
      if (cajeroBtn) {
        cajeroBtn.style.display = plan.allowCajero === false ? 'none' : '';
      }
      const operarioBtn = document.getElementById('modalRoleBtnOperario');
      if (operarioBtn) {
        operarioBtn.style.display = plan.allowOperarioLogin === false ? 'none' : '';
      }

      openModal('modalRolePin');
    }

    function requestSwitchRole(roleId) {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowCajero: true, allowOperarioLogin: true, allowRoleSwitch: true };
      if (typeof canSwitchRolesForPlan === 'function' && !canSwitchRolesForPlan(plan)) {
        return;
      }
      if (typeof isRoleAllowedForPlan === 'function' && !isRoleAllowedForPlan(roleId, plan)) {
        if (typeof showToast === 'function') {
          showToast(roleId === 'cajero'
            ? 'El perfil Cajero está disponible desde el Plan Turbo.'
            : 'Este perfil no está habilitado en tu plan actual.', 'warning');
        }
        return;
      }
      appState.pendingRoleSwitch = roleId;
      const pinGroup = document.getElementById('pinInputGroup');
      const washerGroup = document.getElementById('washerSelectGroup');
      const pinErr = document.getElementById('pinErrorMsg');
      const operarioPinErr = document.getElementById('roleOperarioPinError');
      if (pinErr) pinErr.style.display = 'none';
      if (operarioPinErr) operarioPinErr.style.display = 'none';

      if (roleId === 'operario' || roleId === 'lavador') {
        if (pinGroup) pinGroup.style.display = 'none';
        if (washerGroup) {
          washerGroup.style.display = 'block';
          const select = document.getElementById('roleWasherSelect');
          select.innerHTML = '';
          appState.washers.filter(w => w.active !== false).forEach(w => {
            const opt = document.createElement('option');
            opt.value = w.id;
            opt.textContent = w.name;
            select.appendChild(opt);
          });
          onRoleWasherSelectChange();
        }
      } else {
        if (washerGroup) washerGroup.style.display = 'none';
        if (pinGroup) {
          pinGroup.style.display = 'block';
          const input = document.getElementById('rolePinInput');
          input.value = '';
          setTimeout(() => { if (input && typeof input.focus === 'function') input.focus(); }, 150);
        }
      }
    }

    function onRoleWasherSelectChange() {
      const pinIn = document.getElementById('roleOperarioPinInput');
      if (pinIn) pinIn.value = '';
      const err = document.getElementById('roleOperarioPinError');
      if (err) err.style.display = 'none';

      const hint = document.getElementById('roleOperarioHintText');
      if (hint) {
        hint.textContent = 'Ingresa tu PIN personal de 4 dígitos asignado.';
      }
      if (pinIn && typeof pinIn.focus === 'function') pinIn.focus();
    }

    async function confirmSwitchToOperario() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
      if (typeof isRoleAllowedForPlan === 'function' && !isRoleAllowedForPlan('operario', plan)) {
        closeModal('modalRolePin');
        return;
      }
      const select = document.getElementById('roleWasherSelect');
      const washerId = select ? select.value : null;
      const washer = (appState.washers || []).find(w => w.id === washerId);
      if (!washer) {
        if (typeof showToast === 'function') showToast('Por favor selecciona un operario válido.', 'warning');
        return;
      }

      const pinIn = document.getElementById('roleOperarioPinInput');
      const enteredPin = pinIn ? pinIn.value.trim() : '';
      const valid = (typeof validateWasherPin === 'function' && activeTenant)
        ? await validateWasherPin(activeTenant.code, washer, enteredPin)
        : false;

      if (valid) {
        closeModal('modalRolePin');
        await setRole('operario', washer.id, washer.name);
      } else {
        const err = document.getElementById('roleOperarioPinError');
        if (err) {
          err.textContent = 'PIN incorrecto para ' + washer.name + '.';
          err.style.display = 'block';
        }
        if (pinIn) pinIn.value = '';
      }
    }

    async function verifyRolePin() {
      const pin = document.getElementById('rolePinInput').value.trim();
      const roleId = appState.pendingRoleSwitch;
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;

      if (typeof isRoleAllowedForPlan === 'function' && !isRoleAllowedForPlan(roleId, plan)) {
        closeModal('modalRolePin');
        return;
      }

      let valid = false;
      if (typeof validateTenantRolePin === 'function' && activeTenant) {
        valid = await validateTenantRolePin(activeTenant, roleId, pin);
      }

      if (valid) {
        closeModal('modalRolePin');
        await setRole(roleId);
      } else {
        const err = document.getElementById('pinErrorMsg');
        if (err) err.style.display = 'block';
      }
    }

    async function setRole(roleId, washerId, washerName) {
      appState.currentRole = roleId;
      const isOperario = roleId === 'operario' || roleId === 'lavador';

      if (isOperario) {
        appState.currentWasherId = washerId || null;
        const wObj = (appState.washers || []).find(w => w.id === appState.currentWasherId);
        appState.currentWasherName = washerName || (wObj ? wObj.name : 'Operario');
      } else {
        appState.currentWasherId = null;
        appState.currentWasherName = null;
      }

      // Actualizar cabecera
      const iconEl = document.getElementById('headerRoleIcon');
      const nameEl = document.getElementById('headerRoleName');

      if (roleId === 'admin') {
        if (iconEl) iconEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>';
        if (nameEl) nameEl.textContent = 'Administrador';
      } else if (roleId === 'cajero') {
        if (iconEl) iconEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><line x1="2" y1="10" x2="22" y2="10"></line></svg>';
        if (nameEl) nameEl.textContent = 'Cajero';
      } else {
        if (iconEl) iconEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>';
        if (nameEl) nameEl.textContent = appState.currentWasherName || 'Operario';
      }

      if (activeTenant) {
        const hadIdbSession = typeof idbGetSystem === 'function' ? Boolean(await idbGetSystem('active_session')) : false;
        const hadLsSession = Boolean(localStorage.getItem('washq_active_session'));
        if ((hadIdbSession || hadLsSession) && typeof persistActiveSession === 'function') {
          await persistActiveSession({
            tenantId: activeTenant.id,
            role: roleId,
            washerId: appState.currentWasherId,
            washerName: appState.currentWasherName
          }, activeTenant.code);
        }
      }

      applyRoleInterfaceRestrictions(roleId);
      renderAllViews();
    }

    function applyRoleInterfaceRestrictions(roleId) {
      const isOperario = roleId === 'operario' || roleId === 'lavador';
      const isCajero = roleId === 'cajero';
      const isAdmin = roleId === 'admin';

      const navOverview = document.getElementById('nav-overview');
      const navCaja = document.getElementById('nav-caja');
      const navConfig = document.getElementById('nav-config');
      const navComisiones = document.getElementById('nav-comisiones');
      const navLabelComisiones = document.getElementById('navLabelComisiones');

      const mobOverview = document.getElementById('mob-nav-overview');
      const mobCaja = document.getElementById('mob-nav-caja');
      const mobConfig = document.getElementById('mob-nav-config');
      const mobLabelComisiones = document.getElementById('mobLabelComisiones');

      const runwayWidget = document.getElementById('sidebarRunwayWidget');
      const restrictedBanner = document.getElementById('patioRestrictedBanner');
      const btnHeaderQuickNew = document.getElementById('btnHeaderQuickNew');
      const btnAddNewWasher = document.getElementById('btnAddNewWasher');

      const activeEl = document.querySelector('.view-container.active');
      const currentViewId = activeEl ? activeEl.id.replace('view-', '') : 'overview';

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowOverview: true };
      const overviewAllowed = plan.allowOverview !== false;
      const roleSwitchAllowed = typeof canSwitchRolesForPlan === 'function' ? canSwitchRolesForPlan(plan) : true;
      const headerRoleBtn = document.getElementById('btnHeaderRoleSwitch');
      if (headerRoleBtn) {
        headerRoleBtn.disabled = !roleSwitchAllowed;
        headerRoleBtn.style.pointerEvents = roleSwitchAllowed ? '' : 'none';
        headerRoleBtn.style.cursor = roleSwitchAllowed ? '' : 'default';
        headerRoleBtn.title = roleSwitchAllowed ? 'Cambiar de perfil' : 'Sesión de Administrador (Plan Básico)';
        const chevron = headerRoleBtn.querySelector('.role-switch-chevron');
        if (chevron) chevron.style.display = roleSwitchAllowed ? '' : 'none';
      }

      if (isOperario) {
        if (navOverview) navOverview.style.display = 'none';
        if (navCaja) navCaja.style.display = 'none';
        if (navConfig) navConfig.style.display = 'none';

        if (mobOverview) mobOverview.style.display = 'none';
        if (mobCaja) mobCaja.style.display = 'none';
        if (mobConfig) mobConfig.style.display = 'none';

        if (runwayWidget) runwayWidget.style.display = 'none';
        if (restrictedBanner) restrictedBanner.style.display = 'flex';

        // EL OPERARIO NUNCA DEBE CREAR NUEVOS OPERARIOS
        if (btnAddNewWasher) btnAddNewWasher.style.display = 'none';
        if (btnHeaderQuickNew) btnHeaderQuickNew.style.display = 'none';

        if (navLabelComisiones) navLabelComisiones.textContent = 'Mis Ganancias';
        if (mobLabelComisiones) mobLabelComisiones.textContent = 'Mis Ganancias';

        const welcomeTxt = document.getElementById('patioWasherWelcomeText');
        if (welcomeTxt) {
          welcomeTxt.innerHTML = `Operario en Turno: <strong>${escapeHtml(appState.currentWasherName || 'Operario')}</strong>`;
        }

        if (currentViewId !== 'patio' && currentViewId !== 'comisiones' && currentViewId !== 'historial') {
          switchView('patio');
        } else {
          switchView(currentViewId);
        }
      } else if (isCajero) {
        if (navOverview) navOverview.style.display = overviewAllowed ? 'block' : 'none';
        if (navCaja) navCaja.style.display = 'block';
        if (navConfig) navConfig.style.display = 'none';

        if (mobOverview) mobOverview.style.display = overviewAllowed ? 'flex' : 'none';
        if (mobCaja) mobCaja.style.display = 'flex';
        if (mobConfig) mobConfig.style.display = 'none';

        if (runwayWidget) runwayWidget.style.display = 'block';
        if (restrictedBanner) restrictedBanner.style.display = 'none';

        if (btnAddNewWasher) btnAddNewWasher.style.display = 'none';
        if (btnHeaderQuickNew) btnHeaderQuickNew.style.display = 'inline-flex';

        if (navLabelComisiones) navLabelComisiones.textContent = 'Liquidación de Operarios';
        if (mobLabelComisiones) mobLabelComisiones.textContent = 'Operarios';

        if (currentViewId === 'config' || (!overviewAllowed && currentViewId === 'overview')) {
          switchView('patio');
        } else {
          switchView(currentViewId);
        }
      } else {
        // Admin
        if (navOverview) navOverview.style.display = overviewAllowed ? 'block' : 'none';
        if (navCaja) navCaja.style.display = 'block';
        if (navConfig) navConfig.style.display = 'block';

        if (mobOverview) mobOverview.style.display = overviewAllowed ? 'flex' : 'none';
        if (mobCaja) mobCaja.style.display = 'flex';
        if (mobConfig) mobConfig.style.display = 'flex';

        if (runwayWidget) runwayWidget.style.display = 'block';
        if (restrictedBanner) restrictedBanner.style.display = 'none';

        if (btnAddNewWasher) btnAddNewWasher.style.display = plan.allowWasherEdit === false ? 'none' : 'inline-flex';
        if (btnHeaderQuickNew) btnHeaderQuickNew.style.display = 'inline-flex';

        if (navLabelComisiones) navLabelComisiones.textContent = 'Liquidación de Operarios';
        if (mobLabelComisiones) mobLabelComisiones.textContent = 'Operarios';

        if (!overviewAllowed && currentViewId === 'overview') {
          switchView('patio');
        } else {
          switchView(currentViewId);
        }
      }
    }

    let inputDialogResolver = null;

    function showInputDialog({ title = 'Ingresar dato', subtitle = '', label = 'Nombre', placeholder = '', defaultValue = '', confirmText = 'Guardar' } = {}) {
      return new Promise((resolve) => {
        inputDialogResolver = resolve;
        const titleEl = document.getElementById('inputDialogTitle');
        const subEl = document.getElementById('inputDialogSubtitle');
        const lblEl = document.getElementById('inputDialogLabel');
        const fieldEl = document.getElementById('inputDialogField');
        const btnEl = document.getElementById('inputDialogConfirmBtn');

        if (titleEl) titleEl.textContent = title;
        if (subEl) {
          subEl.textContent = subtitle;
          subEl.style.display = subtitle ? 'block' : 'none';
        }
        if (lblEl) lblEl.textContent = label;
        if (fieldEl) {
          fieldEl.placeholder = placeholder;
          fieldEl.value = defaultValue || '';
        }
        if (btnEl) btnEl.textContent = confirmText;

        openModal('modalInputDialog');
        setTimeout(() => {
          if (fieldEl && typeof fieldEl.focus === 'function') {
            fieldEl.focus();
            fieldEl.select();
          }
        }, 80);
      });
    }

    function submitInputDialog() {
      const fieldEl = document.getElementById('inputDialogField');
      const val = fieldEl ? fieldEl.value.trim() : '';
      closeInputDialog(val);
    }

    function closeInputDialog(result) {
      closeModal('modalInputDialog');
      if (typeof inputDialogResolver === 'function') {
        const resolver = inputDialogResolver;
        inputDialogResolver = null;
        resolver(result);
      }
    }

    function openModal(modalId) {
      document.getElementById(modalId).classList.add('active');
    }

    function closeModal(modalId) {
      document.getElementById(modalId).classList.remove('active');
    }

    function closeAllModals() {
      document.querySelectorAll('.modal-overlay').forEach(m => m.classList.remove('active'));
      if (typeof inputDialogResolver === 'function') {
        const resolver = inputDialogResolver;
        inputDialogResolver = null;
        resolver(null);
      }
      if (typeof confirmDialogResolver === 'function') {
        const resolver = confirmDialogResolver;
        confirmDialogResolver = null;
        resolver(false);
      }
    }