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
            ${!isOperario ? `
              <button class="btn-admin-icon" title="Editar orden" onclick="openEditOrderModal('${escapeHtml(o.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg></button>
              <button class="btn-admin-icon danger" title="Eliminar orden" onclick="deleteOrderById('${escapeHtml(o.id)}')"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></button>
            ` : ''}
            <button class="btn-card-action" style="padding: 2px 7px;" onclick="viewOrderTicket('${escapeHtml(o.id)}')">Ticket</button>
          </td>
        `;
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

    function resolvePaymentMethodName(rawPm) {
      if (!rawPm) return 'Pendiente';
      const found = (appState.paymentMethods || []).find(pm =>
        pm.id === rawPm || pm.name === rawPm || pm.id.replace('pm_', '') === String(rawPm).toLowerCase()
      );
      return found ? found.name : String(rawPm);
    }

    function exportHistoryExcel() {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowExcelExport: true };
      if (plan.allowExcelExport === false) {
        showToast('La exportación a Excel está disponible desde el Plan Turbo.', 'warning');
        return;
      }
      const activeOrders = (appState.orders || []).filter(o => !o.deleted);
      if (activeOrders.length === 0) {
        showToast('No hay órdenes registradas para exportar.', 'warning');
        return;
      }

      if (typeof XLSX !== 'undefined') {
        const rows = activeOrders.map(o => {
          const d = o.createdAt ? new Date(o.createdAt) : new Date();
          const fechaStr = d.toLocaleDateString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit' });
          const horaStr = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
          const precio = Number(o.price) || 0;
          const comision = Number(o.commission) || 0;
          const ganancia = precio - comision;

          return {
            'Ticket': o.ticketNumber || '',
            'Fecha': fechaStr,
            'Hora': horaStr,
            'Placa': (o.plate || '').toUpperCase(),
            'Tipo Vehículo': (o.vehicleType || '').toUpperCase(),
            'Servicio': o.serviceName || '',
            'Operario': o.washerName || 'Sin asignar',
            'Precio (COP)': precio,
            'Comisión (COP)': comision,
            'Ganancia Neta (COP)': ganancia,
            'Método Pago': resolvePaymentMethodName(o.paymentMethod),
            'Estado': (o.status || '').toUpperCase(),
            'Teléfono': o.phone || '',
            'Observaciones': o.notes || ''
          };
        });

        const ws = XLSX.utils.json_to_sheet(rows);

        // Anchos de columna óptimos para visualización inmediata en Excel
        ws['!cols'] = [
          { wch: 8 },  // Ticket
          { wch: 12 }, // Fecha
          { wch: 10 }, // Hora
          { wch: 12 }, // Placa
          { wch: 14 }, // Tipo Vehículo
          { wch: 34 }, // Servicio
          { wch: 22 }, // Operario
          { wch: 15 }, // Precio COP
          { wch: 15 }, // Comisión COP
          { wch: 18 }, // Ganancia Neta COP
          { wch: 22 }, // Método Pago
          { wch: 12 }, // Estado
          { wch: 14 }, // Teléfono
          { wch: 28 }  // Observaciones
        ];

        // Formato contable/moneda para columnas numéricas
        const range = XLSX.utils.decode_range(ws['!ref']);
        for (let R = 1; R <= range.e.r; ++R) {
          [7, 8, 9].forEach(C => {
            const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
            if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
          });
        }

        // Activar filtros automáticos en encabezados para buscar y filtrar en Excel
        ws['!autofilter'] = { ref: ws['!ref'] };

        // Hoja 2: Resumen Semanal (Domingo a Sábado actual)
        const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
        const now = new Date();
        const sundayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - now.getDay());
        const weeklyRows = [];
        for (let i = 0; i < 7; i++) {
          const d = new Date(sundayDate.getFullYear(), sundayDate.getMonth(), sundayDate.getDate() + i);
          const startTs = d.getTime();
          const endTs = startTs + (24 * 3600 * 1000) - 1;
          const dayOrders = activeOrders.filter(o => o.createdAt >= startTs && o.createdAt <= endTs);
          const ing = dayOrders.reduce((s, o) => s + (Number(o.price) || 0), 0);
          const com = dayOrders.reduce((s, o) => s + (Number(o.commission) || 0), 0);
          weeklyRows.push({
            'Día': dayNames[i],
            'Fecha': d.toLocaleDateString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit' }),
            'Vehículos': dayOrders.length,
            'Ingresos (COP)': ing,
            'Comisiones (COP)': com,
            'Ganancia Neta (COP)': ing - com
          });
        }

        const wsWeek = XLSX.utils.json_to_sheet(weeklyRows);
        wsWeek['!cols'] = [
          { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 18 }
        ];
        const wRange = XLSX.utils.decode_range(wsWeek['!ref']);
        for (let R = 1; R <= wRange.e.r; ++R) {
          [3, 4, 5].forEach(C => {
            const cell = wsWeek[XLSX.utils.encode_cell({ r: R, c: C })];
            if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
          });
        }

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Historial_Servicios');
        XLSX.utils.book_append_sheet(wb, wsWeek, 'Resumen_Semanal');

        const fechaHoy = new Date().toISOString().slice(0, 10);
        XLSX.writeFile(wb, `WashQ_Informe_Historial_${fechaHoy}.xlsx`);
        if (typeof showToast === 'function') {
          showToast('Informe Excel descargado con éxito.', 'success');
        }
        return;
      }

      exportHistoryCSVFallback();
    }

    function exportHistoryCSVFallback() {
      let csv = 'Ticket;Fecha;Hora;Placa;Tipo;Servicio;Operario;Precio COP;Comision COP;Ganancia COP;Metodo;Estado;Telefono;Notas\n';
      (appState.orders || []).filter(o => !o.deleted).forEach(o => {
        const d = o.createdAt ? new Date(o.createdAt) : new Date();
        const fStr = d.toLocaleDateString('es-CO');
        const hStr = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
        const precio = Number(o.price) || 0;
        const comision = Number(o.commission) || 0;
        const ganancia = precio - comision;
        const srv = (o.serviceName || '').replace(/;/g, ' ');
        const op = (o.washerName || 'Sin asignar').replace(/;/g, ' ');
        const notas = (o.notes || '').replace(/;/g, ' ');
        csv += `${o.ticketNumber};${fStr};${hStr};${(o.plate || '').toUpperCase()};${o.vehicleType};"${srv}";"${op}";${precio};${comision};${ganancia};${o.paymentMethod || 'Pendiente'};${o.status};${o.phone || ''};"${notas}"\n`;
      });
      downloadCSV(csv, 'Historial_WashQ.csv');
    }

    function exportHistoryCSV() {
      exportHistoryExcel();
    }

    // ================= SERVICIOS Y TARIFAS (CONTROL TOTAL) =================