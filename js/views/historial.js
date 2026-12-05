/**
 * WashQ / KodiQuett — Vista de Historial y Auditoría
 * Búsqueda de vehículos por placa, filtros por fecha y exportación de reportes.
 */

    const HISTORY_PAGE_SIZE = 50;
    let historyVisibleCount = HISTORY_PAGE_SIZE;

    function renderHistory(filterText = '') {
      const tbody = document.getElementById('historyTableBody');
      if (!tbody) return;
      tbody.innerHTML = '';
      const filter = String(filterText || '').toLowerCase().trim();
      const isOperario = appState.currentRole === 'operario' || appState.currentRole === 'lavador';
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { historyMaxDays: 0, allowExcelExport: true };

      const btnHistExcel = document.getElementById('btnHistoryExportExcel');
      if (btnHistExcel) {
        btnHistExcel.style.display = plan.allowExcelExport === false ? 'none' : 'inline-flex';
      }
      const limitNotice = document.getElementById('historyPlanLimitNotice');
      const maxDays = Number(plan.historyMaxDays) || 0;
      if (limitNotice) {
        limitNotice.style.display = maxDays > 0 ? 'block' : 'none';
      }
      const minCutoffTs = maxDays > 0 ? (Date.now() - (maxDays * 24 * 3600 * 1000)) : 0;

      const filtered = (appState.orders || []).filter(o => {
        if (o.deleted) return false;
        if (isOperario && appState.currentWasherId && o.washerId !== appState.currentWasherId) return false;
        if (minCutoffTs > 0 && (o.createdAt || 0) < minCutoffTs) return false;
        if (!filter) return true;
        return (o.plate || '').toLowerCase().includes(filter) ||
               (o.serviceName || '').toLowerCase().includes(filter) ||
               (o.washerName && o.washerName.toLowerCase().includes(filter));
      });

      const visibleSlice = filtered.slice(0, historyVisibleCount);

      const canEditOrders = typeof canCurrentRoleEditOrders === 'function' ? canCurrentRoleEditOrders() : !isOperario;
      visibleSlice.forEach(o => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>#${escapeHtml(o.ticketNumber)}</strong></td>
          <td><span class="colombian-plate">${escapeHtml(o.plate)}</span></td>
          <td style="text-transform: capitalize;">${escapeHtml(o.vehicleType)}</td>
          <td>${escapeHtml(o.serviceName)}</td>
          <td>${escapeHtml(o.washerName || 'Por asignar')}</td>
          <td class="table-num">${formatCOP(o.price)}</td>
          <td>${escapeHtml(resolvePaymentMethodName(o.paymentMethod))}</td>
          <td><span class="queue-status-tag ${o.status === 'entregado' ? 'tag-ready' : 'tag-washing'}">${escapeHtml(o.status)}</span></td>
          <td style="text-align: right;">
            ${canEditOrders ? `
              <button type="button" class="btn-admin-icon btn-hist-edit" title="Editar orden"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
              <button type="button" class="btn-admin-icon danger btn-hist-del" title="Eliminar orden"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
            ` : ''}
            <button type="button" class="btn-card-action btn-hist-ticket" style="padding: 2px 7px;">Ticket</button>
          </td>
        `;
        const editBtn = tr.querySelector('.btn-hist-edit');
        if (editBtn) editBtn.addEventListener('click', () => openEditOrderModal(o.id));
        const delBtn = tr.querySelector('.btn-hist-del');
        if (delBtn) delBtn.addEventListener('click', () => deleteOrderById(o.id));
        const ticketBtn = tr.querySelector('.btn-hist-ticket');
        if (ticketBtn) ticketBtn.addEventListener('click', () => viewOrderTicket(o.id));
        tbody.appendChild(tr);
      });

      const pagBar = document.getElementById('historyPaginationBar');
      const pagInfo = document.getElementById('historyPaginationInfo');
      const loadMoreBtn = document.getElementById('btnHistoryLoadMore');
      if (pagBar && pagInfo && loadMoreBtn) {
        if (filtered.length > HISTORY_PAGE_SIZE) {
          pagBar.style.display = 'flex';
          pagInfo.textContent = `Mostrando ${visibleSlice.length} de ${filtered.length} registros`;
          loadMoreBtn.style.display = visibleSlice.length < filtered.length ? 'inline-flex' : 'none';
        } else {
          pagBar.style.display = 'none';
        }
      }
    }

    function filterHistory() {
      historyVisibleCount = HISTORY_PAGE_SIZE;
      const txt = document.getElementById('historySearchInput').value;
      renderHistory(txt);
    }

    function loadMoreHistory() {
      historyVisibleCount += HISTORY_PAGE_SIZE;
      const searchInput = document.getElementById('historySearchInput');
      renderHistory(searchInput ? searchInput.value : '');
    }

    function exportHistoryExcel() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowExcelExport: false };
      if (plan.allowExcelExport === false) {
        showToast('La exportación a Excel está disponible desde el Plan Turbo.', 'warning');
        return;
      }
      if (window.WashQBundles && window.WashQBundles.pro && typeof window.WashQBundles.pro.exportHistoryExcel === 'function') {
        window.WashQBundles.pro.exportHistoryExcel();
        return;
      }
      showToast('Módulo Excel cargando o no disponible sin conexión inicial.', 'warning');
    }

    function exportHistoryCSV() {
      exportHistoryExcel();
    }

    // ================= SERVICIOS Y TARIFAS (CONTROL TOTAL) =================