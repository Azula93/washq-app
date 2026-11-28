/**
 * WashQ / KodiQuett — Vista de Configuración del Negocio
 * Catálogo de servicios y tarifas, medios de pago, backup y especialización de sede.
 */

    function renderServicesConfig() {
      const tbody = document.getElementById('servicesConfigTableBody');
      if (!tbody) return;
      tbody.innerHTML = '';

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxServices: 999, name: 'WashQ' };
      const maxSvc = plan.maxServices || 999;
      const washType = typeof getSedeWashType === 'function' ? getSedeWashType() : 'mixto';
      const visibleServices = (appState.services || []).filter(s => {
        if (washType === 'solo_motos') return s.type === 'moto';
        if (washType === 'solo_carros') return s.type !== 'moto';
        return true;
      });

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
            <button class="btn-admin-icon" title="Editar servicio" onclick="openEditServiceModal('${escapeHtml(s.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
            <button class="btn-admin-icon danger" title="Eliminar servicio" onclick="deleteService('${escapeHtml(s.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    function openNewServiceModal() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxServices: 999, name: 'WashQ' };
      const maxSvc = plan.maxServices || 999;
      if ((appState.services || []).length >= maxSvc) {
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
      const service = appState.services.find(s => s.id === sId);
      if (!service) return;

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
      const editId = document.getElementById('serviceEditId').value;
      const type = document.getElementById('serviceTypeSelect').value;
      const name = document.getElementById('serviceNameInput').value.trim();
      const price = Number(document.getElementById('servicePriceInput').value);
      const duration = Number(document.getElementById('serviceDurationInput').value);
      const commType = document.getElementById('serviceCommissionType').value;
      const commVal = Number(document.getElementById('serviceCommissionVal').value);

      if (!name || !Number.isFinite(price) || price <= 0) {
        alert('Complete el nombre y un precio válido mayor a 0.');
        return;
      }
      if (!Number.isFinite(duration) || duration <= 0) {
        alert('La duración estimada debe ser mayor a 0 minutos.');
        return;
      }
      if (!Number.isFinite(commVal) || commVal < 0 || (commType === 'porcentaje' && commVal > 100)) {
        alert(commType === 'porcentaje' ? 'La comisión porcentual debe estar entre 0% y 100%.' : 'El valor de comisión debe ser igual o mayor a 0.');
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
        if ((appState.services || []).length >= maxSvc) {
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
            <button class="btn-admin-icon" title="Editar método" onclick="promptEditPaymentMethod('${escapeHtml(pm.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
            <button class="btn-admin-icon danger" title="Eliminar método" onclick="deletePaymentMethod('${escapeHtml(pm.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
          </td>
        `;
        tbody.appendChild(tr);
      });
    }

    async function promptNewPaymentMethod() {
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
      const pm = appState.paymentMethods.find(p => p.id === pmId);
      if (!pm) return;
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

      const lockGroup = document.getElementById('configLockTimeoutGroup');
      if (lockGroup) {
        lockGroup.style.display = plan.allowInactivityLock === true ? '' : 'none';
      }
      const lockSel = document.getElementById('configLockTimeout');
      if (lockSel) {
        const timeout = typeof appState.config.lockTimeoutMinutes === 'number' ? appState.config.lockTimeoutMinutes : 5;
        lockSel.value = String(timeout);
      }

      const backupSec = document.getElementById('configBackupSection');
      if (backupSec) {
        backupSec.style.display = plan.allowBackup === false ? 'none' : '';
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

      const lockSel = document.getElementById('configLockTimeout');
      if (lockSel && plan.allowInactivityLock === true) {
        appState.config.lockTimeoutMinutes = Number(lockSel.value);
      }

      saveToStorage({ type: 'meta' });
      renderAdminSedesList();
      if (typeof renderOverview === 'function' && plan.allowOverview !== false) renderOverview();
      showToast('Configuración guardada exitosamente.', 'success');
    }

    function exportBackupJSON() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBackup: true };
      if (plan.allowBackup === false) {
        showToast('La copia de seguridad (Backup JSON) está disponible desde el Plan Turbo.', 'warning');
        return;
      }
      const backupPayload = {
        appVersion: typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.1.0',
        exportedAt: new Date().toISOString(),
        config: appState.config,
        services: appState.services,
        washers: appState.washers,
        paymentMethods: appState.paymentMethods,
        expenseCategories: appState.expenseCategories,
        orders: (appState.orders || []).filter(o => !o.deleted),
        expenses: (appState.expenses || []).filter(e => !e.deleted),
        nextTicketNumber: appState.nextTicketNumber
      };
      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', url);
      downloadAnchor.setAttribute('download', `Backup_WashQ_${new Date().toISOString().split('T')[0]}.json`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    function importBackupJSON(event) {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBackup: true };
      if (plan.allowBackup === false) {
        showToast('La restauración de copias de seguridad está disponible desde el Plan Turbo.', 'warning');
        if (event && event.target) event.target.value = '';
        return;
      }
      const file = event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async function(e) {
        try {
          const parsed = JSON.parse(e.target.result);
          if (parsed && Array.isArray(parsed.services) && Array.isArray(parsed.orders)) {
            const confirmed = await showConfirmDialog({
              title: '¿Restaurar copia de seguridad?',
              message: 'Se reemplazarán los datos actuales del autolavado con la información del archivo seleccionado.',
              confirmText: 'Restaurar Datos',
              cancelText: 'Cancelar',
              type: 'warning'
            });
            if (confirmed) {
              const currentTenantId = activeTenant ? activeTenant.id : appState.tenantId;
              const currentRole = appState.currentRole;
              const base = typeof createDefaultAppState === 'function' ? createDefaultAppState(activeTenant) : { ...appState };
              appState = {
                ...base,
                config: { ...base.config, ...(parsed.config && typeof parsed.config === 'object' ? parsed.config : {}) },
                services: parsed.services,
                washers: Array.isArray(parsed.washers) ? parsed.washers : base.washers,
                paymentMethods: Array.isArray(parsed.paymentMethods) ? parsed.paymentMethods : base.paymentMethods,
                expenseCategories: Array.isArray(parsed.expenseCategories) ? parsed.expenseCategories : base.expenseCategories,
                orders: parsed.orders,
                expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
                nextTicketNumber: Number(parsed.nextTicketNumber) || base.nextTicketNumber,
                tenantId: currentTenantId,
                currentRole: currentRole
              };
              await saveToStorage({ type: 'full' });
              renderAllViews();
              showToast('Copia de seguridad restaurada exitosamente.', 'success');
            }
          } else {
            showToast('El archivo seleccionado no tiene el formato válido de respaldo de WashQ.', 'error');
          }
        } catch (err) {
          showToast('Error al leer el archivo de copia: ' + err.message, 'error');
        }
      };
      reader.readAsText(file);
      event.target.value = '';
    }

    async function resetDemoData() {
      const confirmed = await showConfirmDialog({
        title: '¿Restablecer datos de fábrica?',
        message: 'Se borrarán los cambios locales y el sistema volverá a sus datos iniciales de demostración.',
        confirmText: 'Restablecer Todo',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        localStorage.removeItem('washq_cali_db');
        if (appState.tenantId) {
          if (typeof clearTenantStorage === 'function') {
            await clearTenantStorage(appState.tenantId);
          } else {
            localStorage.removeItem(getTenantStorageKey(appState.tenantId));
          }
        }
        location.reload();
      }
    }

    // ================= CORTE DE CAJA POR WHATSAPP AL DUEÑO =================