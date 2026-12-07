/**
 * WashQ / KodiQuett — Vista de Caja y Arqueo
 * Cuadre diario, registro de egresos, reporte para WhatsApp del dueño y exportación a Excel.
 */

    function renderCaja() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowExcelExport: true, allowOverview: true };
      const isBasic = plan.allowOverview === false;
      const btnCajaExcel = document.getElementById('btnCajaExportExcel');
      if (btnCajaExcel) {
        btnCajaExcel.style.display = plan.allowExcelExport === false ? 'none' : '';
      }
      const statNetCard = document.getElementById('cajaStatNetCard');
      if (statNetCard) {
        statNetCard.style.display = '';
      }
      const channelsPanel = document.getElementById('cajaChannelsPanel');
      const waBasicBtn = document.getElementById('btnCajaWhatsAppBasic');
      const splitGrid = document.getElementById('cajaColumnsSplit');
      if (channelsPanel) channelsPanel.style.display = isBasic ? 'none' : '';
      if (waBasicBtn) waBasicBtn.style.display = isBasic ? 'inline-flex' : 'none';
      if (splitGrid) splitGrid.style.gridTemplateColumns = isBasic ? '1fr' : '';

      // Filtrar estrictamente órdenes cobradas/entregadas y gastos de la jornada de HOY
      const todayCollectedOrders = (appState.orders || []).filter(o => !o.deleted && isOrderToday(o) && isOrderCollected(o));
      const todayExpenses = (appState.expenses || []).filter(e => !e.deleted && isExpenseToday(e));

      const totalIngresos = todayCollectedOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      const totalComisiones = todayCollectedOrders.reduce((sum, o) => sum + (o.washerId ? (Number(o.commission) || 0) : 0), 0);
      const totalGastos = todayExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const neto = totalIngresos - totalComisiones - totalGastos;

      document.getElementById('cajaTotalIngresos').textContent = formatCOP(totalIngresos);
      document.getElementById('cajaTotalComisiones').textContent = formatCOP(totalComisiones);
      document.getElementById('cajaTotalGastos').textContent = formatCOP(totalGastos);
      document.getElementById('cajaNeto').textContent = formatCOP(neto);

      const cashHintEl = document.getElementById('cajaEfectivoCajonHint');
      if (cashHintEl) {
        const efectivoMethods = (appState.paymentMethods || []).filter(pm => getPaymentMethodMeta(pm).key === 'efectivo');
        const efectivoCobrado = todayCollectedOrders
          .filter(o => o.paymentMethod && efectivoMethods.some(pm => matchesPaymentMethod(o.paymentMethod, pm)))
          .reduce((sum, o) => sum + (Number(o.price) || 0), 0);
        const efectivoCajon = efectivoCobrado - totalComisiones - totalGastos;
        cashHintEl.textContent = `Efectivo físico en cajón: ${formatCOP(efectivoCajon)}`;
      }

      const pmContainer = document.getElementById('cajaPaymentMethodsBreakdown');
      if (pmContainer) {
        pmContainer.innerHTML = '';
        const paidTodayOrders = todayCollectedOrders.filter(o => Boolean(o.paymentMethod));
        const grandTotal = paidTodayOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);

        (appState.paymentMethods || []).forEach(pm => {
          const meta = getPaymentMethodMeta(pm);
          const pmOrders = paidTodayOrders.filter(o => matchesPaymentMethod(o.paymentMethod, pm));
          const total = pmOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
          const pct = grandTotal > 0 ? ((total / grandTotal) * 100).toFixed(0) : 0;

          const row = document.createElement('div');
          row.className = 'payment-row';
          row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed var(--border-subtle);';
          row.innerHTML = `
            <div class="payment-row-left" style="display: flex; align-items: center; gap: 8px;">
              <span style="width: 8px; height: 8px; border-radius: 50%; background: ${meta.color}; display: inline-block; flex-shrink: 0;"></span>
              <span style="display: flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 6px; background: ${meta.bg}; flex-shrink: 0;">${meta.iconSvg}</span>
              <span style="font-weight: 600; font-size: 0.88rem; color: var(--text-title);">${escapeHtml(pm.name)}</span>
              <span style="font-size: 0.74rem; color: var(--text-muted);">(${pmOrders.length} pagos)</span>
            </div>
            <div style="display: flex; align-items: center; gap: 8px;">
              <span class="payment-row-val" style="font-weight: 700; font-family: var(--font-mono); font-size: 0.92rem; color: var(--text-title);">${formatCOP(total)}</span>
              <span style="font-size: 0.72rem; font-weight: 700; color: ${total > 0 ? meta.color : 'var(--text-muted)'}; background: ${total > 0 ? meta.bg : 'var(--bg-surface-subtle)'}; padding: 2px 7px; border-radius: 10px; min-width: 36px; text-align: center;">${pct}%</span>
            </div>
          `;
          pmContainer.appendChild(row);
        });
      }

      const expensesBody = document.getElementById('expensesTableBody');
      if (expensesBody) {
        expensesBody.innerHTML = '';
        todayExpenses.forEach(e => {
          const tr = document.createElement('tr');
          tr.innerHTML = `
            <td><strong>${escapeHtml(e.desc)}</strong></td>
            <td><span class="queue-status-tag tag-waiting">${escapeHtml(e.category)}</span></td>
            <td class="table-num" style="color: var(--status-danger); font-weight: 700;">-${formatCOP(e.amount)}</td>
            <td style="text-align: right;">
              <button type="button" class="btn-admin-icon btn-exp-edit" title="Editar gasto"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
              <button type="button" class="btn-admin-icon danger btn-exp-del" title="Eliminar gasto"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
            </td>
          `;
          tr.querySelector('.btn-exp-edit').addEventListener('click', () => openEditExpenseModal(e.id));
          tr.querySelector('.btn-exp-del').addEventListener('click', () => deleteExpense(e.id));
          expensesBody.appendChild(tr);
        });
      }
    }

    function populateExpenseCategoriesDropdown(selectedCat = '') {
      const select = document.getElementById('expenseCategory');
      select.innerHTML = '';
      appState.expenseCategories.forEach(cat => {
        const opt = document.createElement('option');
        opt.value = cat;
        opt.textContent = cat;
        if (cat === selectedCat) opt.selected = true;
        select.appendChild(opt);
      });
    }

    function openExpenseModal() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden registrar gastos.', 'error');
        return;
      }
      document.getElementById('expenseEditId').value = '';
      document.getElementById('modalExpenseTitle').textContent = 'Registrar Gasto de Caja';
      document.getElementById('expenseDescription').value = '';
      document.getElementById('expenseAmount').value = '';
      document.getElementById('btnDeleteExpenseInModal').style.display = 'none';
      populateExpenseCategoriesDropdown();
      openModal('modalExpense');
    }

    function openEditExpenseModal(expId) {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden editar gastos.', 'error');
        return;
      }
      const exp = appState.expenses.find(e => e.id === expId);
      if (!exp) return;

      document.getElementById('expenseEditId').value = exp.id;
      document.getElementById('modalExpenseTitle').textContent = 'Editar Gasto de Caja';
      document.getElementById('expenseDescription').value = exp.desc;
      document.getElementById('expenseAmount').value = exp.amount;
      document.getElementById('btnDeleteExpenseInModal').style.display = 'block';
      populateExpenseCategoriesDropdown(exp.category);
      openModal('modalExpense');
    }

    function saveExpense() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden modificar gastos.', 'error');
        return;
      }
      const editId = document.getElementById('expenseEditId').value;
      const desc = document.getElementById('expenseDescription').value.trim();
      const cat = document.getElementById('expenseCategory').value;
      const amt = Number(document.getElementById('expenseAmount').value);

      if (!desc || !Number.isFinite(amt) || amt <= 0) {
        showToast('Complete la descripción y un monto válido mayor a 0.', 'warning');
        return;
      }

      const nowTs = Date.now();
      let savedExpId = editId;
      if (editId) {
        const exp = appState.expenses.find(e => e.id === editId);
        if (exp) {
          exp.desc = desc;
          exp.category = cat;
          exp.amount = amt;
          exp.updatedAt = nowTs;
        }
      } else {
        savedExpId = 'exp_' + nowTs;
        appState.expenses.unshift({
          id: savedExpId,
          desc: desc,
          category: cat,
          amount: amt,
          date: nowTs,
          updatedAt: nowTs,
          deleted: false
        });
      }

      saveToStorage({ type: 'expense', id: savedExpId });
      closeModal('modalExpense');
      renderAllViews();
    }

    async function deleteExpense(expId) {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden eliminar gastos.', 'error');
        return;
      }
      const confirmed = await showConfirmDialog({
        title: '¿Eliminar gasto de caja?',
        message: 'Este gasto se descontará del historial de salidas de caja del día.',
        confirmText: 'Eliminar Gasto',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        const exp = (appState.expenses || []).find(e => e.id === expId);
        if (exp) {
          exp.deleted = true;
          exp.updatedAt = Date.now();
          saveToStorage({ type: 'delete_expense', id: exp.id });
        }
        renderAllViews();
        showToast('Gasto eliminado de caja.', 'info');
      }
    }

    function deleteExpenseFromModal() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') return;
      const expId = document.getElementById('expenseEditId').value;
      if (expId) {
        deleteExpense(expId);
        closeModal('modalExpense');
      }
    }

    // Gestión de Categorías de Gasto
    function openCategoryManagerModal() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden gestionar categorías.', 'error');
        return;
      }
      renderCategoriesModalTable();
      openModal('modalCategories');
    }

    function renderCategoriesModalTable() {
      const tbody = document.getElementById('categoriesModalTableBody');
      tbody.innerHTML = '';
      appState.expenseCategories.forEach(cat => {
        const count = appState.expenses.filter(e => !e.deleted && e.category === cat).length;
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>${escapeHtml(cat)}</strong> <small style="color:var(--text-muted);">(${count} gastos asociados)</small></td>
          <td style="text-align: right;">
            <button class="btn-admin-icon btn-cat-edit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
            <button class="btn-admin-icon danger btn-cat-del"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
          </td>
        `;
        tr.querySelector('.btn-cat-edit').addEventListener('click', () => promptEditCategory(cat));
        tr.querySelector('.btn-cat-del').addEventListener('click', () => deleteCategory(cat));
        tbody.appendChild(tr);
      });
    }

    async function promptNewCategory() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden gestionar categorías.', 'error');
        return;
      }
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxExpenseCategories: 999, name: 'WashQ' };
      const maxCats = plan.maxExpenseCategories || 999;
      if ((appState.expenseCategories || []).length >= maxCats) {
        showToast(`Tu ${plan.name} permite máximo ${maxCats} categorías de gasto. Elimina una para crear otra o actualiza tu plan.`, 'warning');
        return;
      }
      const name = await showInputDialog({
        title: 'Nuevo Tipo de Gasto',
        subtitle: 'Crea una categoría para clasificar salidas de caja.',
        label: 'Nombre de la categoría',
        placeholder: 'Ej: Jabón, Arriendo, Servicios, Nómina...',
        confirmText: 'Añadir Categoría'
      });
      if (name && name.trim()) {
        const clean = name.trim();
        if (!appState.expenseCategories.includes(clean)) {
          appState.expenseCategories.push(clean);
          saveToStorage({ type: 'meta' });
          populateExpenseCategoriesDropdown(clean);
          renderCategoriesModalTable();
          renderExpenseCategoriesConfig();
          showToast('Categoría añadida.', 'success');
        }
      }
    }

    function addExpenseCategoryFromInput() {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden gestionar categorías.', 'error');
        return;
      }
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxExpenseCategories: 999, name: 'WashQ' };
      const maxCats = plan.maxExpenseCategories || 999;
      if ((appState.expenseCategories || []).length >= maxCats) {
        showToast(`Tu ${plan.name} permite máximo ${maxCats} categorías de gasto. Elimina una para crear otra o actualiza tu plan.`, 'warning');
        return;
      }
      const input = document.getElementById('newCategoryInputName');
      const val = input.value.trim();
      if (!val) return;
      if (!appState.expenseCategories.includes(val)) {
        appState.expenseCategories.push(val);
        input.value = '';
        saveToStorage({ type: 'meta' });
        renderCategoriesModalTable();
        renderExpenseCategoriesConfig();
        populateExpenseCategoriesDropdown();
      }
    }

    async function promptEditCategory(oldCat) {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden gestionar categorías.', 'error');
        return;
      }
      const newCat = await showInputDialog({
        title: 'Editar Categoría de Gasto',
        subtitle: `Renombra "${oldCat}" en tus registros de caja.`,
        label: 'Nuevo nombre',
        defaultValue: oldCat,
        confirmText: 'Guardar Cambios'
      });
      if (newCat && newCat.trim() && newCat !== oldCat) {
        const clean = newCat.trim();
        const idx = appState.expenseCategories.indexOf(oldCat);
        if (idx !== -1) {
          appState.expenseCategories[idx] = clean;
          const nowTs = Date.now();
          appState.expenses.forEach(e => {
            if (e.category === oldCat) {
              e.category = clean;
              e.updatedAt = nowTs;
            }
          });
          saveToStorage({ type: 'full' });
          renderCategoriesModalTable();
          renderExpenseCategoriesConfig();
          renderAllViews();
          showToast('Categoría actualizada.', 'success');
        }
      }
    }

    async function deleteCategory(cat) {
      if (appState.currentRole !== 'admin' && appState.currentRole !== 'cajero') {
        showToast('Acceso restringido: solo administrador o cajero pueden gestionar categorías.', 'error');
        return;
      }
      const confirmed = await showConfirmDialog({
        title: '¿Eliminar categoría?',
        message: '¿Estás seguro de eliminar la categoría "' + cat + '" de los gastos?',
        confirmText: 'Eliminar Categoría',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        appState.expenseCategories = appState.expenseCategories.filter(c => c !== cat);
        saveToStorage({ type: 'meta' });
        renderCategoriesModalTable();
        renderExpenseCategoriesConfig();
        renderAllViews();
        showToast('Categoría eliminada.', 'info');
      }
    }

    function renderExpenseCategoriesConfig() {
      const container = document.getElementById('configCategoriesList');
      if (!container) return;
      container.innerHTML = '';

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { maxExpenseCategories: 999, name: 'WashQ' };
      const maxCats = plan.maxExpenseCategories || 999;
      const subEl = document.getElementById('expenseCategoriesLimitSubtitle');
      if (subEl) {
        subEl.textContent = maxCats < 900
          ? `${(appState.expenseCategories || []).length} de ${maxCats} categorías permitidas en ${plan.name}`
          : 'Añade o elimina tipos de salida de dinero (ilimitadas)';
      }

      appState.expenseCategories.forEach(cat => {
        const pill = document.createElement('span');
        pill.className = 'queue-status-tag tag-waiting';
        pill.style.display = 'inline-flex';
        pill.style.alignItems = 'center';
        pill.style.gap = '6px';
        pill.style.padding = '4px 8px';
        pill.innerHTML = `
          <span>${escapeHtml(cat)}</span>
          <button style="border:none;background:transparent;cursor:pointer;color:var(--text-muted);">&times;</button>
        `;
        pill.querySelector('button').addEventListener('click', () => deleteCategory(cat));
        container.appendChild(pill);
      });
    }

    function exportCajaReportExcel() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowExcelExport: false };
      if (plan.allowExcelExport === false) {
        showToast('La exportación a Excel está disponible desde el Plan Turbo.', 'warning');
        return;
      }
      if (window.WashQBundles && window.WashQBundles.pro && typeof window.WashQBundles.pro.exportCajaReportExcel === 'function') {
        window.WashQBundles.pro.exportCajaReportExcel();
        return;
      }
      showToast('Módulo Excel cargando o no disponible sin conexión inicial.', 'warning');
    }

    function exportCajaReportCSV() {
      exportCajaReportExcel();
    }

    // ================= CORTE DE CAJA POR WHATSAPP AL DUEÑO =================

    function sendCajaReportWhatsApp() {
      const biz = appState.config;
      const ownerPhone = (biz.ownerPhone || '').replace(/\D/g, '');

      const todayStr = new Date().toLocaleDateString('es-CO', { weekday: 'short', day: 'numeric', month: 'short' });
      const timeStr = new Date().toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });

      const todayOrders = (appState.orders || []).filter(o => !o.deleted && isOrderToday(o) && isOrderCollected(o));
      const todayExpenses = (appState.expenses || []).filter(e => !e.deleted && isExpenseToday(e));

      const totalIngresos = todayOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      const totalComisiones = todayOrders.reduce((sum, o) => sum + (o.washerId ? (Number(o.commission) || 0) : 0), 0);
      const totalGastos = todayExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const netoEnCaja = totalIngresos - totalComisiones - totalGastos;

      const efectivoMethods = (appState.paymentMethods || []).filter(pm => getPaymentMethodMeta(pm).key === 'efectivo');
      const efectivoCobrado = todayOrders
        .filter(o => o.paymentMethod && efectivoMethods.some(pm => matchesPaymentMethod(o.paymentMethod, pm)))
        .reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      const efectivoFisicoCajon = efectivoCobrado - totalComisiones - totalGastos;

      const cleanBizName = (biz.businessName || 'WashQ').replace(/&bull;/g, '•');
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { whatsappReducedMode: true };

      const hasFullFormatter = !plan.whatsappReducedMode &&
        window.WashQBundles && window.WashQBundles.pro &&
        typeof window.WashQBundles.pro.formatFullCajaWhatsApp === 'function';

      const msg = hasFullFormatter
        ? window.WashQBundles.pro.formatFullCajaWhatsApp({
            cleanBizName, todayStr, timeStr, todayOrders, todayExpenses,
            totalIngresos, totalComisiones, totalGastos, netoEnCaja
          })
        : `*REPORTE DIARIO DE CAJA - ${cleanBizName.toUpperCase()}*\nFecha: ${todayStr} | ${timeStr}\n----------------------------------------\n*Total Ingresos:* ${formatCOP(totalIngresos)}\n*Comisiones de Operarios:* ${formatCOP(totalComisiones)}\n*Gastos Registrados:* ${formatCOP(totalGastos)}\n*Efectivo en Cajón:* *${formatCOP(efectivoFisicoCajon)}*\n*Balance Neto del Día:* *${formatCOP(netoEnCaja)}*\n\n_Sistema WashQ - kodiquett.com/washq_`;

      const targetPhone = ownerPhone ? (ownerPhone.startsWith('57') ? ownerPhone : '57' + ownerPhone) : '';
      const url = targetPhone 
        ? `https://wa.me/${targetPhone}?text=${encodeURIComponent(msg)}`
        : `https://wa.me/?text=${encodeURIComponent(msg)}`;

      window.open(url, '_blank');
    }
