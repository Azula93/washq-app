/**
 * WashQ / KodiQuett — Vista de Configuración del Negocio
 * Catálogo de servicios y tarifas, medios de pago, backup y especialización de sede.
 */

    function getVisibleServicesForSede() {
      const washType = typeof getSedeWashType === 'function' ? getSedeWashType() : 'mixto';
      return (appState.services || []).filter(s => {
        if (washType === 'solo_motos') return s.type === 'moto';
        if (washType === 'solo_carros') return s.type !== 'moto';
        return true;
      });
    }

    function renderServicesConfig() {
      const tbody = document.getElementById('servicesConfigTableBody');
      if (!tbody) return;
      tbody.innerHTML = '';

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxServices: 999, name: 'WashQ' };
      const maxSvc = plan.maxServices || 999;
      const visibleServices = getVisibleServicesForSede();

      const subEl = document.getElementById('servicesLimitSubtitle');
      if (subEl) {
        subEl.textContent = maxSvc < 900
          ? `${visibleServices.length} de ${maxSvc} servicios permitidos en ${plan.name}`
          : 'Precios en pesos colombianos, tiempos de lavado y comisiones (ilimitados)';
      }

      visibleServices.forEach(s => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td style="text-transform: capitalize;">${escapeHtml(s.type)}</td>
          <td><strong>${escapeHtml(s.name)}</strong></td>
          <td class="table-num">${formatCOP(s.price)}</td>
          <td>${escapeHtml(s.duration)} min</td>
          <td style="text-align: right;">
            <button type="button" class="btn-admin-icon btn-svc-edit" title="Editar servicio"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
            <button type="button" class="btn-admin-icon danger btn-svc-del" title="Eliminar servicio"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
          </td>
        `;
        tr.querySelector('.btn-svc-edit').addEventListener('click', () => openEditServiceModal(s.id));
        tr.querySelector('.btn-svc-del').addEventListener('click', () => deleteService(s.id));
        tbody.appendChild(tr);
      });
    }

    function openNewServiceModal() {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede gestionar servicios.', 'error');
        return;
      }
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxServices: 999, name: 'WashQ' };
      const maxSvc = plan.maxServices || 999;
      if (getVisibleServicesForSede().length >= maxSvc) {
        showToast(`Tu ${plan.name} permite máximo ${maxSvc} servicios. Elimina uno o actualiza tu plan.`, 'warning');
        return;
      }
      const typeSel = document.getElementById('serviceTypeSelect');
      const washType = typeof getSedeWashType === 'function' ? getSedeWashType() : 'mixto';
      if (typeSel) {
        Array.from(typeSel.options).forEach(opt => {
          if (washType === 'solo_motos') opt.disabled = opt.value !== 'moto';
          else if (washType === 'solo_carros') opt.disabled = opt.value === 'moto';
          else opt.disabled = false;
        });
        if (washType === 'solo_motos') typeSel.value = 'moto';
        else if (washType === 'solo_carros' && typeSel.value === 'moto') typeSel.value = 'carro';
      }
      document.getElementById('serviceEditId').value = '';
      document.getElementById('modalServiceTitle').textContent = 'Nueva Tarifa de Servicio';
      document.getElementById('serviceNameInput').value = '';
      document.getElementById('servicePriceInput').value = '';
      document.getElementById('serviceDurationInput').value = '30';
      document.getElementById('serviceCommissionVal').value = '40';
      document.getElementById('btnDeleteServiceInModal').style.display = 'none';
      openModal('modalService');
    }

    function openEditServiceModal(sId) {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede gestionar servicios.', 'error');
        return;
      }
      const service = appState.services.find(s => s.id === sId);
      if (!service) return;

      const typeSel = document.getElementById('serviceTypeSelect');
      const washType = typeof getSedeWashType === 'function' ? getSedeWashType() : 'mixto';
      if (typeSel) {
        Array.from(typeSel.options).forEach(opt => {
          if (washType === 'solo_motos') opt.disabled = opt.value !== 'moto';
          else if (washType === 'solo_carros') opt.disabled = opt.value === 'moto';
          else opt.disabled = false;
        });
      }

      document.getElementById('serviceEditId').value = service.id;
      document.getElementById('modalServiceTitle').textContent = 'Editar Tarifa de Servicio';
      document.getElementById('serviceTypeSelect').value = service.type;
      document.getElementById('serviceNameInput').value = service.name;
      document.getElementById('servicePriceInput').value = service.price;
      document.getElementById('serviceDurationInput').value = service.duration;
      document.getElementById('serviceCommissionType').value = service.commType;
      document.getElementById('serviceCommissionVal').value = service.commVal;
      document.getElementById('btnDeleteServiceInModal').style.display = 'block';
      openModal('modalService');
    }

    function saveServiceConfig() {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede gestionar servicios.', 'error');
        return;
      }
      const editId = document.getElementById('serviceEditId').value;
      const type = document.getElementById('serviceTypeSelect').value;
      const name = document.getElementById('serviceNameInput').value.trim();
      const price = Number(document.getElementById('servicePriceInput').value);
      const duration = Number(document.getElementById('serviceDurationInput').value);
      const commType = document.getElementById('serviceCommissionType').value;
      const commVal = Number(document.getElementById('serviceCommissionVal').value);

      if (!name || !Number.isFinite(price) || price <= 0) {
        showToast('Complete el nombre y un precio válido mayor a 0.', 'warning');
        return;
      }
      if (!Number.isFinite(duration) || duration <= 0) {
        showToast('La duración estimada debe ser mayor a 0 minutos.', 'warning');
        return;
      }
      if (!Number.isFinite(commVal) || commVal < 0 || (commType === 'porcentaje' && commVal > 100)) {
        showToast(commType === 'porcentaje' ? 'La comisión porcentual debe estar entre 0% y 100%.' : 'El valor de comisión debe ser igual o mayor a 0.', 'warning');
        return;
      }

      if (editId) {
        const service = appState.services.find(s => s.id === editId);
        if (service) {
          service.type = type;
          service.name = name;
          service.price = price;
          service.duration = duration;
          service.commType = commType;
          service.commVal = commVal;
        }
      } else {
        const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxServices: 999, name: 'WashQ' };
        const maxSvc = plan.maxServices || 999;
        if (getVisibleServicesForSede().length >= maxSvc) {
          showToast(`Tu ${plan.name} permite máximo ${maxSvc} servicios.`, 'warning');
          return;
        }
        appState.services.push({
          id: 's_' + Date.now(),
          type, name, price, duration, commType, commVal
        });
      }

      saveToStorage({ type: 'meta' });
      closeModal('modalService');
      renderAllViews();
    }

    async function deleteService(sId) {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede gestionar servicios.', 'error');
        return;
      }
      const service = appState.services.find(s => s.id === sId);
      if (!service) return;
      const confirmed = await showConfirmDialog({
        title: '¿Eliminar servicio?',
        message: '¿Estás seguro de retirar "' + service.name + '" del catálogo de servicios?',
        confirmText: 'Eliminar Servicio',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        appState.services = appState.services.filter(s => s.id !== sId);
        saveToStorage({ type: 'meta' });
        renderAllViews();
        showToast('Servicio eliminado.', 'info');
      }
    }

    function deleteServiceFromModal() {
      if (appState.currentRole !== 'admin') return;
      const sId = document.getElementById('serviceEditId').value;
      if (sId) {
        deleteService(sId);
        closeModal('modalService');
      }
    }

    // ================= MÉTODOS DE PAGO (CONTROL TOTAL) =================
    function renderPaymentMethodsConfig() {
      const tbody = document.getElementById('configPaymentMethodsTableBody');
      if (!tbody) return;
      tbody.innerHTML = '';

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxPaymentMethods: 999, name: 'WashQ' };
      const maxPm = plan.maxPaymentMethods || 999;
      const subEl = document.getElementById('paymentMethodsLimitSubtitle');
      if (subEl) {
        subEl.textContent = maxPm < 900
          ? `${(appState.paymentMethods || []).length} de ${maxPm} métodos permitidos en ${plan.name}`
          : 'Administra los canales de recaudo (ilimitados)';
      }

      appState.paymentMethods.forEach(pm => {
        const meta = typeof getPaymentMethodMeta === 'function' ? getPaymentMethodMeta(pm) : null;
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td>
            <div style="display: flex; align-items: center; gap: 8px;">
              ${meta ? `<span style="display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 6px; background: ${meta.bg}; flex-shrink: 0;">${meta.iconSvg}</span>` : ''}
              <strong>${escapeHtml(pm.name)}</strong>
            </div>
          </td>
          <td style="text-align: right;">
            <button type="button" class="btn-admin-icon btn-pm-edit" title="Editar método"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
            <button type="button" class="btn-admin-icon danger btn-pm-del" title="Eliminar método"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
          </td>
        `;
        tr.querySelector('.btn-pm-edit').addEventListener('click', () => promptEditPaymentMethod(pm.id));
        tr.querySelector('.btn-pm-del').addEventListener('click', () => deletePaymentMethod(pm.id));
        tbody.appendChild(tr);
      });
    }

    async function promptNewPaymentMethod() {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede modificar métodos de pago.', 'error');
        return;
      }
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxPaymentMethods: 999, name: 'WashQ' };
      const maxPm = plan.maxPaymentMethods || 999;
      if ((appState.paymentMethods || []).length >= maxPm) {
        showToast(`Tu ${plan.name} permite máximo ${maxPm} métodos de pago. Elimina uno o actualiza tu plan.`, 'warning');
        return;
      }
      const name = await showInputDialog({
        title: 'Nuevo Método de Pago',
        subtitle: 'Agrega un canal de recaudo habilitado en caja.',
        label: 'Nombre del método',
        placeholder: 'Ej: Tarjeta Débito, PSE, Bre-B...',
        confirmText: 'Añadir Método'
      });
      if (!name || !name.trim()) return;
      const lower = name.toLowerCase();
      const icon = lower.includes('efectivo') ? 'efectivo'
        : (lower.includes('nequi') ? 'nequi'
        : (lower.includes('davi') ? 'daviplata'
        : (lower.includes('bancolombia') ? 'bancolombia' : 'tarjeta')));

      appState.paymentMethods.push({
        id: 'pm_' + Date.now(),
        name: name.trim(),
        icon
      });
      saveToStorage({ type: 'meta' });
      renderAllViews();
      showToast('Método de pago añadido.', 'success');
    }

    async function promptEditPaymentMethod(pmId) {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede modificar métodos de pago.', 'error');
        return;
      }
      const pm = appState.paymentMethods.find(p => p.id === pmId);
      if (!pm) return;
      const newName = await showInputDialog({
        title: 'Editar Método de Pago',
        subtitle: 'Actualiza el nombre visible en caja y tickets.',
        label: 'Nombre del método',
        defaultValue: pm.name,
        confirmText: 'Guardar Cambios'
      });
      if (!newName || !newName.trim()) return;

      pm.name = newName.trim();
      saveToStorage({ type: 'meta' });
      renderAllViews();
      showToast('Método de pago actualizado.', 'success');
    }

    async function deletePaymentMethod(pmId) {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede modificar métodos de pago.', 'error');
        return;
      }
      const pm = appState.paymentMethods.find(p => p.id === pmId);
      if (!pm) return;
      if ((appState.paymentMethods || []).length <= 1) {
        showToast('Debe existir al menos un método de pago habilitado para cobrar órdenes.', 'warning');
        return;
      }
      const confirmed = await showConfirmDialog({
        title: '¿Eliminar método de pago?',
        message: '¿Deseas retirar "' + pm.name + '" de las opciones de cobro?',
        confirmText: 'Eliminar Método',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        appState.paymentMethods = appState.paymentMethods.filter(p => p.id !== pmId);
        saveToStorage({ type: 'meta' });
        renderAllViews();
        showToast('Método de pago retirado.', 'info');
      }
    }

    // ================= CONFIGURACIÓN DEL NEGOCIO =================
    function renderBusinessConfig() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : {
        allowBusinessNameEdit: true,
        allowInactivityLock: true,
        allowBackup: true
      };

      const bizNameGroup = document.getElementById('configBizNameGroup');
      const bizNameEl = document.getElementById('configBizName');
      const bizNameHint = document.getElementById('configBizNameHint');
      if (bizNameGroup) {
        bizNameGroup.style.display = plan.allowBusinessNameEdit === false ? 'none' : '';
      }
      if (bizNameEl) {
        bizNameEl.value = (appState.config.businessName || '').replace(/&bull;/g, '•');
        bizNameEl.disabled = plan.allowBusinessNameEdit === false;
      }
      if (bizNameHint) {
        bizNameHint.style.display = 'none';
      }

      const washTypeGroup = document.getElementById('configWashTypeGroup');
      if (washTypeGroup) washTypeGroup.style.display = 'none';
      const washTypeSel = document.getElementById('configWashType');
      if (washTypeSel) {
        washTypeSel.value = (activeTenant && activeTenant.washType) || appState.config.washType || 'mixto';
        washTypeSel.disabled = true; // Controlado exclusivamente desde Consola Master
      }
      document.getElementById('configBizAddress').value = appState.config.address;
      document.getElementById('configBizPhone').value = appState.config.phone;
      const ownerInput = document.getElementById('configBizOwnerPhone');
      if (ownerInput) ownerInput.value = appState.config.ownerPhone || '';
      document.getElementById('configBizFooter').value = appState.config.footerText;
      const printerWidthSel = document.getElementById('configPrinterWidth');
      if (printerWidthSel) {
        printerWidthSel.value = appState.config.printerWidth === '80' ? '80' : '58';
      }

      const lockGroup = document.getElementById('configLockTimeoutGroup');
      if (lockGroup) {
        lockGroup.style.display = plan.allowInactivityLock === true ? '' : 'none';
      }
      const lockSel = document.getElementById('configLockTimeout');
      if (lockSel) {
        const timeout = typeof appState.config.lockTimeoutMinutes === 'number' ? appState.config.lockTimeoutMinutes : 5;
        lockSel.value = String(timeout);
      }

      const cajeroPermGroup = document.getElementById('configCajeroOrderEditGroup');
      const cajeroPermSel = document.getElementById('configAllowCajeroOrderEdit');
      const cajeroPermHint = document.getElementById('configCajeroOrderEditHint');
      if (cajeroPermGroup) {
        cajeroPermGroup.style.display = plan.allowCajero === false ? 'none' : '';
      }
      if (cajeroPermSel) {
        const masterLocked = Boolean(activeTenant && activeTenant.allowCajeroOrderEdit === false);
        const effectiveVal = !masterLocked && (appState.config.allowCajeroOrderEdit !== false);
        cajeroPermSel.value = effectiveVal ? 'true' : 'false';
        cajeroPermSel.disabled = masterLocked;
        if (cajeroPermHint) {
          cajeroPermHint.textContent = masterLocked
            ? 'Revocado desde la Consola Master de Kodiquett. Solicita reactivación a soporte.'
            : 'Controla si el Cajero puede editar precios/comisiones o eliminar órdenes.';
        }
      }

      const backupSec = document.getElementById('configBackupSection');
      if (backupSec) {
        backupSec.style.display = plan.allowBackup === false ? 'none' : '';
      }
      if (window.WashQBackup && typeof window.WashQBackup.refreshUndoRestoreButton === 'function') {
        window.WashQBackup.refreshUndoRestoreButton();
      }

      renderAdminSedesList();
      renderLicenseInfo();
      renderStorageHealthStatus();
    }

    function renderStorageHealthStatus() {
      const engineEl = document.getElementById('lblStorageEngine');
      const persistEl = document.getElementById('lblStoragePersistence');
      if (!engineEl && !persistEl) return;

      const health = typeof washqStorageHealth !== 'undefined' ? washqStorageHealth : null;
      const idbOn = Boolean(health && health.idbAvailable);
      const activeOrdersCount = (appState.orders || []).filter(o => !o.deleted).length;

      if (engineEl) {
        engineEl.textContent = idbOn
          ? `IndexedDB (${activeOrdersCount} órdenes)`
          : `localStorage (${activeOrdersCount} órdenes)`;
      }
      if (persistEl) {
        if (health && health.persisted) {
          const usedMb = health.usageBytes ? (health.usageBytes / (1024 * 1024)).toFixed(1) : '0.0';
          persistEl.textContent = `Protegido (${usedMb} MB)`;
          persistEl.style.color = 'var(--status-success)';
        } else if (idbOn) {
          persistEl.textContent = 'Activo (Estándar)';
          persistEl.style.color = 'var(--text-title)';
        } else {
          persistEl.textContent = 'Modo Respaldo';
          persistEl.style.color = 'var(--status-warning)';
        }
      }
    }

    function saveBusinessConfig() {
      if (appState.currentRole !== 'admin') {
        showToast('Acceso restringido: solo el administrador puede modificar la configuración del negocio.', 'error');
        return;
      }
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : {
        allowBusinessNameEdit: true,
        allowInactivityLock: true
      };
      if (plan.allowBusinessNameEdit !== false) {
        appState.config.businessName = document.getElementById('configBizName').value.trim();
      }
      // washType se controla únicamente desde Consola Master
      appState.config.address = document.getElementById('configBizAddress').value.trim();
      appState.config.phone = document.getElementById('configBizPhone').value.trim();
      const ownerInput = document.getElementById('configBizOwnerPhone');
      if (ownerInput) appState.config.ownerPhone = ownerInput.value.trim();
      appState.config.footerText = document.getElementById('configBizFooter').value.trim();
      const printerWidthSel = document.getElementById('configPrinterWidth');
      if (printerWidthSel) {
        appState.config.printerWidth = printerWidthSel.value === '80' ? '80' : '58';
      }

      const lockSel = document.getElementById('configLockTimeout');
      if (lockSel && plan.allowInactivityLock === true) {
        appState.config.lockTimeoutMinutes = Number(lockSel.value);
      }
      const cajeroPermSel = document.getElementById('configAllowCajeroOrderEdit');
      if (cajeroPermSel && !(activeTenant && activeTenant.allowCajeroOrderEdit === false)) {
        appState.config.allowCajeroOrderEdit = cajeroPermSel.value === 'true';
      }

      saveToStorage({ type: 'meta' });
      renderAdminSedesList();
      if (window.WashQBundles && window.WashQBundles.pro && typeof window.WashQBundles.pro.renderOverview === 'function' && plan.allowOverview !== false) {
        window.WashQBundles.pro.renderOverview();
      }
      showToast('Configuración guardada exitosamente.', 'success');
    }

    function exportBackupJSON() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBackup: true };
      if (plan.allowBackup === false) {
        showToast('La copia de seguridad (Backup JSON) no está habilitada en tu plan actual.', 'warning');
        return;
      }
      if (window.WashQBackup && typeof window.WashQBackup.exportBackupJSON === 'function') {
        window.WashQBackup.exportBackupJSON();
        return;
      }
      showToast('Módulo de Backup no disponible.', 'error');
    }

    function shareBackupJSON() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBackup: true };
      if (plan.allowBackup === false) {
        showToast('La copia de seguridad (Backup JSON) no está habilitada en tu plan actual.', 'warning');
        return;
      }
      if (window.WashQBackup && typeof window.WashQBackup.shareBackupJSON === 'function') {
        return window.WashQBackup.shareBackupJSON();
      }
      showToast('Módulo de Backup no disponible.', 'error');
    }

    function importBackupJSON(event) {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBackup: true };
      if (plan.allowBackup === false) {
        showToast('La restauración de copias de seguridad no está habilitada en tu plan actual.', 'warning');
        if (event && event.target) event.target.value = '';
        return;
      }
      if (window.WashQBackup && typeof window.WashQBackup.importBackupJSON === 'function') {
        window.WashQBackup.importBackupJSON(event);
        return;
      }
      showToast('Módulo de Backup no disponible.', 'error');
      if (event && event.target) event.target.value = '';
    }

    function undoLastBackupRestore() {
      if (window.WashQBackup && typeof window.WashQBackup.undoLastBackupRestore === 'function') {
        return window.WashQBackup.undoLastBackupRestore();
      }
    }

    // ================= CORTE DE CAJA POR WHATSAPP AL DUEÑO =================