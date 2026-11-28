/**
 * WashQ / KodiQuett — Bundle Exclusivo Plan Turbo & Full (tier: pro)
 * Entregado únicamente por GET /api/bundle?tier=pro previa validación ECDSA P-256.
 * Incluye: Resumen General (Overview), Exportadores Excel (SheetJS), Backup JSON y WhatsApp Completo.
 */
(function () {
  window.WashQBundles = window.WashQBundles || {};

  let currentOverviewPeriod = 'hoy';

  function calculateTrendMetrics(period) {
    const now = new Date();
    let currentStart, currentEnd, prevStart, prevEnd, label;

    if (period === 'hoy') {
      currentStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      currentEnd = now.getTime();
      prevStart = currentStart - (24 * 3600 * 1000);
      prevEnd = currentStart - 1;
      label = 'vs ayer';
    } else if (period === 'semana') {
      currentStart = now.getTime() - (7 * 24 * 3600 * 1000);
      currentEnd = now.getTime();
      prevStart = currentStart - (7 * 24 * 3600 * 1000);
      prevEnd = currentStart - 1;
      label = 'vs sem. anterior';
    } else {
      currentStart = now.getTime() - (30 * 24 * 3600 * 1000);
      currentEnd = now.getTime();
      prevStart = currentStart - (30 * 24 * 3600 * 1000);
      prevEnd = currentStart - 1;
      label = 'vs mes anterior';
    }

    const currentOrders = (appState.orders || []).filter(o => {
      if (o.deleted) return false;
      const time = o.createdAt || 0;
      return isOrderCollected(o) && time >= currentStart && time <= currentEnd;
    });

    const prevOrders = (appState.orders || []).filter(o => {
      if (o.deleted) return false;
      const time = o.createdAt || 0;
      return isOrderCollected(o) && time >= prevStart && time <= prevEnd;
    });

    const currentRevenue = currentOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
    const prevRevenue = prevOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
    const currentCommissions = currentOrders.reduce((sum, o) => sum + (Number(o.commission) || 0), 0);

    const currentExpenses = (appState.expenses || [])
      .filter(e => {
        if (e.deleted) return false;
        const ts = getExpenseTimestamp(e);
        return ts >= currentStart && ts <= currentEnd;
      })
      .reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

    let percentDiff = 0;
    let status = 'neutral';

    if (prevRevenue > 0) {
      percentDiff = ((currentRevenue - prevRevenue) / prevRevenue) * 100;
      if (percentDiff > 0.05) status = 'positive';
      else if (percentDiff < -0.05) status = 'negative';
      else status = 'neutral';
    } else if (currentRevenue > 0) {
      percentDiff = 100;
      status = 'positive';
    } else {
      percentDiff = 0;
      status = 'neutral';
    }

    return {
      currentRevenue,
      prevRevenue,
      currentCommissions,
      currentExpenses,
      neto: currentRevenue - currentCommissions - currentExpenses,
      percentDiff,
      status,
      label
    };
  }

  function switchPeriod(btn, period) {
    document.querySelectorAll('.time-tab').forEach(t => t.classList.remove('active'));
    if (btn) btn.classList.add('active');
    currentOverviewPeriod = period;
    renderOverview(period);
  }

  function renderOverview(period) {
    const targetPeriod = period || currentOverviewPeriod;
    const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowBayPerformance: false, allowExcelExport: true };
    const bayCard = document.getElementById('overviewBayPerformanceCard');
    const hasEliteBay = typeof window.WashQBundles?.elite?.renderBayPerformance === 'function';
    if (bayCard) {
      bayCard.style.display = (plan.allowBayPerformance === true && hasEliteBay) ? '' : 'none';
    }
    const btnExcel = document.getElementById('btnOverviewExportExcel');
    if (btnExcel) {
      btnExcel.style.display = plan.allowExcelExport === false ? 'none' : '';
    }

    const metrics = calculateTrendMetrics(targetPeriod);

    const eyebrowEl = document.getElementById('overviewEyebrow');
    if (eyebrowEl) {
      if (targetPeriod === 'hoy') eyebrowEl.innerHTML = 'Ingresos totales hoy';
      else if (targetPeriod === 'semana') eyebrowEl.innerHTML = 'Ingresos totales últimos 7 días';
      else eyebrowEl.innerHTML = 'Ingresos totales últimos 30 días';
    }

    const giantEl = document.getElementById('overviewGiantTotal');
    const commEl = document.getElementById('overviewComisiones');
    const expEl = document.getElementById('overviewGastos');
    const netEl = document.getElementById('overviewNeto');
    if (giantEl) giantEl.textContent = formatCOP(metrics.currentRevenue);
    if (commEl) commEl.textContent = formatCOP(metrics.currentCommissions);
    if (expEl) expEl.textContent = formatCOP(metrics.currentExpenses);
    if (netEl) netEl.textContent = formatCOP(metrics.neto);

    const badgeEl = document.getElementById('overviewTrendBadge');
    const iconEl = document.getElementById('overviewTrendIcon');
    const textEl = document.getElementById('overviewTrendText');

    if (badgeEl && textEl) {
      badgeEl.classList.remove('positive', 'negative', 'neutral');
      badgeEl.classList.add(metrics.status);

      const formatted = Math.abs(metrics.percentDiff).toFixed(1);
      if (metrics.status === 'positive') {
        textEl.textContent = `+${formatted}% ${metrics.label}`;
        if (iconEl) iconEl.innerHTML = '<polyline points="18 15 12 9 6 15"></polyline>';
      } else if (metrics.status === 'negative') {
        textEl.textContent = `-${formatted}% ${metrics.label}`;
        if (iconEl) iconEl.innerHTML = '<polyline points="6 9 12 15 18 9"></polyline>';
      } else {
        textEl.textContent = `0.0% ${metrics.label}`;
        if (iconEl) iconEl.innerHTML = '<line x1="5" y1="12" x2="19" y2="12"></line>';
      }
    }

    const todayOrders = (appState.orders || []).filter(o => !o.deleted && isOrderToday(o));
    const activePatioOrders = (appState.orders || []).filter(o => !o.deleted && (o.status === 'espera' || o.status === 'lavando'));
    const activeCount = activePatioOrders.length;

    const badgePatio = document.getElementById('badgeActivePatio');
    const activeVehEl = document.getElementById('overviewActiveVehiclesCount');
    const capEl = document.getElementById('sidebarPatioCapacity');
    if (badgePatio) badgePatio.textContent = activeCount;
    if (activeVehEl) activeVehEl.textContent = `${activeCount} en Proceso`;
    if (capEl) capEl.innerHTML = `${Math.min(100, activeCount * 20)}% <small>(${activeCount} bahías)</small>`;

    const miniQueue = document.getElementById('overviewMiniQueueList');
    if (miniQueue) {
      miniQueue.innerHTML = '';
      const queueOrders = activePatioOrders.length > 0
        ? activePatioOrders.slice(0, 4)
        : todayOrders.slice(0, 4);

      if (queueOrders.length === 0) {
        miniQueue.innerHTML = `
          <div style="padding: 24px 12px; text-align: center; color: var(--text-muted); font-size: 0.82rem; width: 100%;">
            No hay turnos registrados hoy.<br>
            <span style="font-size: 0.76rem; color: var(--accent-primary); font-weight: 600;">Presiona F2 para nuevo ingreso</span>
          </div>
        `;
      } else {
        queueOrders.forEach(o => {
          const item = document.createElement('div');
          item.className = 'queue-item';
          item.innerHTML = `
            <div style="display:flex; align-items:center;">
              <span class="colombian-plate">${escapeHtml(o.plate)}</span>
              <div class="vehicle-details">
                <span class="vehicle-service">${escapeHtml(o.serviceName)}</span>
                <span class="vehicle-washer">Operario: ${escapeHtml(o.washerName || 'Por Asignar')}</span>
              </div>
            </div>
            <div class="queue-right">
              <span class="queue-price">${formatCOP(o.price)}</span>
              <span class="queue-status-tag ${o.status === 'listo' ? 'tag-ready' : o.status === 'lavando' ? 'tag-washing' : 'tag-waiting'}">
                ${escapeHtml((o.status || '').toUpperCase())}
              </span>
            </div>
          `;
          miniQueue.appendChild(item);
        });
      }
    }

    const treemap = document.getElementById('overviewTreemapContainer');
    if (treemap) {
      treemap.innerHTML = '';
      const washerStats = (appState.washers || []).filter(w => w.active !== false).map(w => {
        const washerOrdersToday = todayOrders.filter(o => o.washerId === w.id && isOrderCollected(o));
        const washerTotalToday = washerOrdersToday.reduce((sum, o) => sum + (Number(o.commission) || 0), 0);
        return {
          id: w.id,
          name: w.name || 'Operario',
          count: washerOrdersToday.length,
          total: washerTotalToday
        };
      });

      washerStats.sort((a, b) => b.total - a.total);
      const totalCommissionsToday = washerStats.reduce((sum, w) => sum + w.total, 0);

      if (totalCommissionsToday === 0) {
        treemap.innerHTML = `
          <div style="padding: 24px 12px; text-align: center; color: var(--text-muted); font-size: 0.82rem; background: var(--bg-surface-subtle); border-radius: var(--radius-md); border: 1px dashed var(--border-subtle); width: 100%;">
            Sin comisiones generadas hoy.<br>
            <button onclick="switchView('comisiones')" style="margin-top: 6px; background: none; border: none; color: var(--accent-primary); font-weight: 700; cursor: pointer; text-decoration: underline;">Ver módulo de Comisiones &rarr;</button>
          </div>
        `;
      } else {
        const topWashers = washerStats.slice(0, 3);
        topWashers.forEach((w, idx) => {
          const tile = document.createElement('div');
          const isLead = idx === 0;
          tile.className = `treemap-tile ${isLead ? 'tile-lead' : idx === 1 ? 'tile-second' : 'tile-third'}`;
          tile.onclick = () => switchView('comisiones');
          tile.title = 'Clic para ver detalle de comisiones en Liquidación';
          tile.innerHTML = `
            <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
              <span class="treemap-rank-badge" style="font-family: var(--font-mono); font-size: 0.72rem; font-weight: 800; padding: 2px 7px; border-radius: var(--radius-pill); background: ${isLead ? 'var(--accent-primary)' : 'rgba(116, 116, 132, 0.15)'}; color: ${isLead ? '#fff' : 'inherit'}; flex-shrink: 0;">#${idx + 1}</span>
              <div style="min-width: 0; overflow: hidden;">
                <div class="treemap-name" style="text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">${escapeHtml(w.name)}</div>
                <div class="treemap-count">${w.count} ${w.count === 1 ? 'servicio' : 'servicios'}</div>
              </div>
            </div>
            <div class="treemap-val">${formatCOP(w.total)}</div>
          `;
          treemap.appendChild(tile);
        });
      }
    }

    const meterBar = document.getElementById('overviewPaymentMeterBar');
    const pmList = document.getElementById('overviewPaymentsBreakdownList');
    const paymentsSubtitleEl = document.getElementById('overviewPaymentsSubtitle');

    const nowTs = Date.now();
    const todayStartTs = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).getTime();
    let periodStartTs, periodSubtitleText;

    if (targetPeriod === 'semana') {
      periodStartTs = nowTs - (7 * 24 * 3600 * 1000);
      periodSubtitleText = 'Cobros registrados esta semana';
    } else if (targetPeriod === 'mes') {
      periodStartTs = nowTs - (30 * 24 * 3600 * 1000);
      periodSubtitleText = 'Cobros registrados este mes';
    } else {
      periodStartTs = todayStartTs;
      periodSubtitleText = 'Cobros registrados hoy';
    }

    if (paymentsSubtitleEl) paymentsSubtitleEl.textContent = periodSubtitleText;

    const targetOrders = (appState.orders || []).filter(o => {
      if (!o || o.deleted || !o.createdAt || !isOrderCollected(o) || !o.paymentMethod) return false;
      return o.createdAt >= periodStartTs && o.createdAt <= nowTs;
    });

    const pmStats = (appState.paymentMethods || []).map(pm => {
      const meta = getPaymentMethodMeta(pm);
      const pmOrders = targetOrders.filter(o => matchesPaymentMethod(o.paymentMethod, pm));
      const total = pmOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      return { pm, meta, total, ordersCount: pmOrders.length };
    });

    const grandTotalPayments = pmStats.reduce((sum, p) => sum + p.total, 0);

    if (meterBar) {
      meterBar.innerHTML = '';
      if (grandTotalPayments === 0) {
        meterBar.innerHTML = `<div style="width: 100%; height: 100%; background: var(--border-subtle); opacity: 0.6; border-radius: 999px; display: flex; align-items: center; justify-content: center; font-size: 0.68rem; color: var(--text-muted); font-weight: 600;" title="Sin cobros registrados">Sin cobros registrados</div>`;
      } else {
        pmStats.forEach(stat => {
          if (stat.total > 0) {
            const pct = (stat.total / grandTotalPayments) * 100;
            const seg = document.createElement('div');
            seg.style.cssText = `width: ${pct}%; flex: ${pct} 1 0%; min-width: 4px; height: 100%; background: ${stat.meta.color}; transition: width 0.35s ease;`;
            seg.title = `${stat.pm.name}: ${formatCOP(stat.total)} (${pct.toFixed(1)}%)`;
            meterBar.appendChild(seg);
          }
        });
      }
    }

    if (pmList) {
      pmList.innerHTML = '';
      pmStats.forEach(stat => {
        const pct = grandTotalPayments > 0 ? ((stat.total / grandTotalPayments) * 100).toFixed(0) : 0;
        const row = document.createElement('div');
        row.className = 'payment-row';
        row.style.cssText = 'display: flex; align-items: center; justify-content: space-between; padding: 7px 0; border-bottom: 1px dashed var(--border-subtle);';
        row.innerHTML = `
          <div class="payment-row-left" style="display: flex; align-items: center; gap: 8px;">
            <span style="width: 8px; height: 8px; border-radius: 50%; background: ${stat.meta.color}; display: inline-block; flex-shrink: 0;"></span>
            <span style="display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 6px; background: ${stat.meta.bg}; flex-shrink: 0;">${stat.meta.iconSvg}</span>
            <span style="font-size: 0.84rem; font-weight: 600; color: var(--text-title);">${escapeHtml(stat.pm.name)}</span>
          </div>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span class="payment-row-val" style="font-size: 0.86rem; font-weight: 700; font-family: var(--font-mono); color: var(--text-title);">${formatCOP(stat.total)}</span>
            <span style="font-size: 0.72rem; font-weight: 700; color: ${stat.total > 0 ? stat.meta.color : 'var(--text-muted)'}; background: ${stat.total > 0 ? stat.meta.bg : 'var(--bg-surface-subtle)'}; padding: 2px 6px; border-radius: 10px; min-width: 34px; text-align: center;">${pct}%</span>
          </div>
        `;
        pmList.appendChild(row);
      });
    }

    // Rendimiento de Zonas de Lavado (exclusivo Plan Full — cargado por full-bundle.js)
    if (plan.allowBayPerformance === true && hasEliteBay) {
      window.WashQBundles.elite.renderBayPerformance(activeCount);
    }
  }

  function exportHistoryExcel() {
    const activeOrders = (appState.orders || []).filter(o => !o.deleted);
    if (activeOrders.length === 0) {
      if (typeof showToast === 'function') showToast('No hay órdenes registradas para exportar.', 'warning');
      return;
    }

    if (typeof XLSX !== 'undefined') {
      const rows = activeOrders.map(o => {
        const d = o.createdAt ? new Date(o.createdAt) : new Date();
        const fechaStr = d.toLocaleDateString('es-CO', { year: 'numeric', month: '2-digit', day: '2-digit' });
        const horaStr = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
        const precio = Number(o.price) || 0;
        const comision = Number(o.commission) || 0;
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
          'Ganancia Neta (COP)': precio - comision,
          'Método Pago': resolvePaymentMethodName(o.paymentMethod),
          'Estado': (o.status || '').toUpperCase(),
          'Teléfono': o.phone || '',
          'Observaciones': o.notes || ''
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows);
      ws['!cols'] = [
        { wch: 8 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 14 },
        { wch: 34 }, { wch: 22 }, { wch: 15 }, { wch: 15 }, { wch: 18 },
        { wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 28 }
      ];
      const range = XLSX.utils.decode_range(ws['!ref']);
      for (let R = 1; R <= range.e.r; ++R) {
        [7, 8, 9].forEach(C => {
          const cell = ws[XLSX.utils.encode_cell({ r: R, c: C })];
          if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
        });
      }
      ws['!autofilter'] = { ref: ws['!ref'] };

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
      wsWeek['!cols'] = [{ wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 16 }, { wch: 18 }];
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
      if (typeof showToast === 'function') showToast('Informe Excel descargado con éxito.', 'success');
      return;
    }

    let csv = 'Ticket;Fecha;Hora;Placa;Tipo;Servicio;Operario;Precio COP;Comision COP;Ganancia COP;Metodo;Estado;Telefono;Notas\n';
    activeOrders.forEach(o => {
      const d = o.createdAt ? new Date(o.createdAt) : new Date();
      const fStr = d.toLocaleDateString('es-CO');
      const hStr = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
      const precio = Number(o.price) || 0;
      const comision = Number(o.commission) || 0;
      const srv = (o.serviceName || '').replace(/;/g, ' ');
      const op = (o.washerName || 'Sin asignar').replace(/;/g, ' ');
      const notas = (o.notes || '').replace(/;/g, ' ');
      csv += `${o.ticketNumber};${fStr};${hStr};${(o.plate || '').toUpperCase()};${o.vehicleType};"${srv}";"${op}";${precio};${comision};${precio - comision};${o.paymentMethod || 'Pendiente'};${o.status};${o.phone || ''};"${notas}"\n`;
    });
    downloadCSV(csv, 'Historial_WashQ.csv');
  }

  function exportCajaReportExcel() {
    const todayOrders = (appState.orders || []).filter(o => !o.deleted && isOrderToday(o) && isOrderCollected(o));
    const todayExpenses = (appState.expenses || []).filter(e => !e.deleted && isExpenseToday(e));

    if (typeof XLSX !== 'undefined') {
      const fechaHoy = new Date().toISOString().slice(0, 10);
      const ingresosRows = todayOrders.map(o => {
        const d = o.createdAt ? new Date(o.createdAt) : new Date();
        return {
          'Ticket': o.ticketNumber || '',
          'Fecha': d.toLocaleDateString('es-CO'),
          'Hora': d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }),
          'Placa': (o.plate || '').toUpperCase(),
          'Servicio': o.serviceName || '',
          'Operario': o.washerName || 'Sin asignar',
          'Monto (COP)': Number(o.price) || 0,
          'Comisión (COP)': Number(o.commission) || 0,
          'Método de Pago': resolvePaymentMethodName(o.paymentMethod)
        };
      });

      const gastosRows = todayExpenses.map(e => ({
        'Concepto': e.desc || e.concept || '',
        'Categoría': e.category || 'General',
        'Monto (COP)': Number(e.amount) || 0
      }));

      const totalIngresos = todayOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      const totalComisiones = todayOrders.reduce((sum, o) => sum + (Number(o.commission) || 0), 0);
      const totalGastos = todayExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      const balanceNeto = totalIngresos - totalComisiones - totalGastos;

      const resumenRows = [
        { 'Concepto': 'TOTAL INGRESOS (VENTAS)', 'Valor (COP)': totalIngresos },
        { 'Concepto': 'TOTAL COMISIONES OPERARIOS', 'Valor (COP)': totalComisiones },
        { 'Concepto': 'TOTAL GASTOS DE OPERACIÓN', 'Valor (COP)': totalGastos },
        { 'Concepto': 'BALANCE NETO DISPONIBLE', 'Valor (COP)': balanceNeto }
      ];

      const wb = XLSX.utils.book_new();
      const wsIngresos = XLSX.utils.json_to_sheet(ingresosRows.length ? ingresosRows : [{ Info: 'Sin ingresos registrados' }]);
      wsIngresos['!cols'] = [{ wch: 8 }, { wch: 12 }, { wch: 10 }, { wch: 12 }, { wch: 32 }, { wch: 22 }, { wch: 15 }, { wch: 15 }, { wch: 16 }];
      if (ingresosRows.length) {
        wsIngresos['!autofilter'] = { ref: wsIngresos['!ref'] };
        const range = XLSX.utils.decode_range(wsIngresos['!ref']);
        for (let R = 1; R <= range.e.r; ++R) {
          [6, 7].forEach(C => {
            const cell = wsIngresos[XLSX.utils.encode_cell({ r: R, c: C })];
            if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
          });
        }
      }
      XLSX.utils.book_append_sheet(wb, wsIngresos, 'Ingresos');

      const wsGastos = XLSX.utils.json_to_sheet(gastosRows.length ? gastosRows : [{ Info: 'Sin gastos registrados' }]);
      wsGastos['!cols'] = [{ wch: 32 }, { wch: 18 }, { wch: 15 }];
      if (gastosRows.length) {
        wsGastos['!autofilter'] = { ref: wsGastos['!ref'] };
        const range = XLSX.utils.decode_range(wsGastos['!ref']);
        for (let R = 1; R <= range.e.r; ++R) {
          const cell = wsGastos[XLSX.utils.encode_cell({ r: R, c: 2 })];
          if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
        }
      }
      XLSX.utils.book_append_sheet(wb, wsGastos, 'Gastos');

      const wsResumen = XLSX.utils.json_to_sheet(resumenRows);
      wsResumen['!cols'] = [{ wch: 35 }, { wch: 18 }];
      const rangeRes = XLSX.utils.decode_range(wsResumen['!ref']);
      for (let R = 1; R <= rangeRes.e.r; ++R) {
        const cell = wsResumen[XLSX.utils.encode_cell({ r: R, c: 1 })];
        if (cell && typeof cell.v === 'number') cell.z = '"$"#,##0';
      }
      XLSX.utils.book_append_sheet(wb, wsResumen, 'Resumen de Caja');

      XLSX.writeFile(wb, `WashQ_Cuadre_Caja_${fechaHoy}.xlsx`);
      return;
    }

    let csv = 'Tipo;Concepto / Placa;Monto COP;Metodo / Categoria\n';
    todayOrders.forEach(o => {
      csv += `Ingreso;"${o.plate} - ${o.serviceName}";${o.price};${resolvePaymentMethodName(o.paymentMethod)}\n`;
    });
    todayExpenses.forEach(e => {
      csv += `Gasto;"${e.desc || e.concept || ''}";-${e.amount};${e.category}\n`;
    });
    downloadCSV(csv, 'Cuadre_Caja_WashQ.csv');
  }

  function formatFullCajaWhatsApp(ctx) {
    const {
      cleanBizName, todayStr, timeStr, todayOrders, todayExpenses,
      totalIngresos, totalComisiones, totalGastos, netoEnCaja
    } = ctx;

    let pmBreakdown = '';
    let efectivoCobrado = 0;
    (appState.paymentMethods || []).forEach(pm => {
      const pmOrders = todayOrders.filter(o => matchesPaymentMethod(o.paymentMethod, pm));
      const pmTotal = pmOrders.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
      const meta = getPaymentMethodMeta(pm);
      if (meta.key === 'efectivo') efectivoCobrado += pmTotal;
      if (pmTotal > 0 || pmOrders.length > 0) {
        pmBreakdown += `- ${pm.name}: ${formatCOP(pmTotal)} (${pmOrders.length} pagos)\n`;
      }
    });
    if (!pmBreakdown) pmBreakdown = '• Sin recaudo registrado hoy\n';

    let washersBreakdown = '';
    (appState.washers || []).forEach(w => {
      const wOrders = todayOrders.filter(o => o.washerId === w.id);
      const wComm = wOrders.reduce((sum, o) => sum + (Number(o.commission) || 0), 0);
      if (wOrders.length > 0) {
        washersBreakdown += `- ${w.name}: ${formatCOP(wComm)} (${wOrders.length} vehíc.)\n`;
      }
    });
    if (!washersBreakdown) washersBreakdown = '• Sin comisiones liquidadas hoy\n';

    let expensesBreakdown = '';
    todayExpenses.forEach(e => {
      expensesBreakdown += `- ${e.desc}: ${formatCOP(e.amount)} (${e.category})\n`;
    });
    if (!expensesBreakdown) expensesBreakdown = '• Sin gastos registrados\n';

    const efectivoFisicoCajon = efectivoCobrado - totalComisiones - totalGastos;
    return `*REPORTE DIARIO DE CAJA - ${cleanBizName.toUpperCase()}*\nFecha: ${todayStr} | ${timeStr}\n----------------------------------------\n*Vehículos Atendidos:* ${todayOrders.length}\n*Total Facturado:* ${formatCOP(totalIngresos)}\n\n*RECAUDO POR CANALES:*\n${pmBreakdown}\n*LIQUIDACIÓN DE OPERARIOS:*\n${washersBreakdown}\n*SALIDAS Y GASTOS DE CAJA:*\n${expensesBreakdown}\n----------------------------------------\n*EFECTIVO EN CAJÓN:* *${formatCOP(efectivoFisicoCajon)}*\n*BALANCE NETO DEL DÍA:* *${formatCOP(netoEnCaja)}*\n\n_Sistema WashQ - kodiquett.com/washq_`;
  }

  function exportBackupJSON() {
    const backupPayload = {
      appVersion: typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.2.0',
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
    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function (e) {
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

  // ============================================================================
  // SINCRONIZACIÓN EN VIVO OFFLINE-FIRST (SOLO TURBO Y FULL -> POST /api/sync)
  // ============================================================================
  const syncClient = (function () {
    let pollTimer = null;
    let soonTimer = null;
    let inFlight = false;
    let backoffMs = 0;
    let nextAllowedAt = 0;
    let listenersAttached = false;

    function isSyncAllowedNow() {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      if (typeof activeTenant === 'undefined' || !activeTenant || !activeTenant.code) return false;
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : null;
      return Boolean(plan && plan.allowCloudSync === true);
    }

    async function runSyncCycle() {
      if (inFlight || !isSyncAllowedNow()) return;
      if (Date.now() < nextAllowedAt) return;

      const tenantId = appState.tenantId || activeTenant.id;
      const tenantCode = String(activeTenant.code || '').toUpperCase();
      const token = typeof getVerifiedLicenseToken === 'function' ? getVerifiedLicenseToken(tenantCode) : '';
      if (!token) return;

      inFlight = true;
      try {
        // 0. BOOTSTRAP INICIAL (una sola vez por equipo): subir registros locales previos a Fase 4
        const bootstrapKey = 'sync_bootstrapped_' + tenantCode;
        const alreadyBootstrapped = typeof idbGetSystem === 'function' ? Boolean(await idbGetSystem(bootstrapKey)) : true;
        if (!alreadyBootstrapped) {
          const localOrders = Array.isArray(appState.orders) ? appState.orders : [];
          const localExpenses = Array.isArray(appState.expenses) ? appState.expenses : [];
          const bootstrapOps = [];
          if (localOrders.length > 0 || localExpenses.length > 0) {
            const metaPayload = typeof extractMetaFromState === 'function'
              ? extractMetaFromState(tenantId, appState)
              : {
                  tenantId,
                  config: appState.config || {},
                  services: appState.services || [],
                  washers: appState.washers || [],
                  paymentMethods: appState.paymentMethods || [],
                  expenseCategories: appState.expenseCategories || [],
                  roles: appState.roles || [],
                  nextTicketNumber: Number(appState.nextTicketNumber) || 1
                };
            bootstrapOps.push({
              opId: 'boot_meta',
              entityType: 'meta',
              entityId: tenantId,
              payload: metaPayload,
              deleted: false,
              clientUpdatedAt: Number(metaPayload.updatedAt) || Date.now()
            });
          }
          localOrders.forEach((o, idx) => {
            if (!o || !o.id) return;
            bootstrapOps.push({
              opId: 'boot_ord_' + idx,
              entityType: 'order',
              entityId: o.id,
              payload: o,
              deleted: Boolean(o.deleted),
              clientUpdatedAt: Number(o.updatedAt) || Number(o.completedAt) || Number(o.createdAt) || Date.now()
            });
          });
          localExpenses.forEach((e, idx) => {
            if (!e || !e.id) return;
            bootstrapOps.push({
              opId: 'boot_exp_' + idx,
              entityType: 'expense',
              entityId: e.id,
              payload: e,
              deleted: Boolean(e.deleted),
              clientUpdatedAt: Number(e.updatedAt) || Number(e.date) || Date.now()
            });
          });

          for (let i = 0; i < bootstrapOps.length; i += 100) {
            const chunk = bootstrapOps.slice(i, i + 100);
            const resp = await fetch('/api/sync', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-WashQ-License': token
              },
              body: JSON.stringify({ action: 'push', ops: chunk })
            });
            if (resp.status === 403 || resp.status === 401) {
              const err = await resp.json().catch(() => ({}));
              await handleSyncAuthFailure(err.errorCode);
              return;
            }
            if (!resp.ok) throw new Error('Sync bootstrap HTTP ' + resp.status);
          }
          if (typeof idbSetSystem === 'function') {
            await idbSetSystem(bootstrapKey, true);
          }
        }

        // 1. DRENAR PUSH PRIMERO (strict push-before-pull)
        if (typeof getPendingSyncOps === 'function') {
          let pending = await getPendingSyncOps(tenantId);
          while (pending.length > 0) {
            const batch = pending.slice(0, 100);
            const resp = await fetch('/api/sync', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-WashQ-License': token
              },
              body: JSON.stringify({ action: 'push', ops: batch })
            });
            if (resp.status === 403 || resp.status === 401) {
              const err = await resp.json().catch(() => ({}));
              await handleSyncAuthFailure(err.errorCode);
              return;
            }
            if (!resp.ok) throw new Error('Sync push HTTP ' + resp.status);
            const data = await resp.json();
            if (data && Array.isArray(data.ackIds) && data.ackIds.length > 0 && typeof ackSyncOps === 'function') {
              await ackSyncOps(data.ackIds);
            }
            if (!data || !data.ackIds || data.ackIds.length === 0) break;
            pending = await getPendingSyncOps(tenantId);
          }
        }

        // 2. PULL INCREMENTAL PAGINADO (ignorando entityIds aún pendientes en sync_queue)
        const cursorKey = 'sync_cursor_' + tenantCode;
        let since = typeof idbGetSystem === 'function' ? (await idbGetSystem(cursorKey) || '') : '';
        let anyChanged = false;
        let pages = 0;

        while (pages < 10) {
          pages++;
          const resp = await fetch('/api/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-WashQ-License': token
            },
            body: JSON.stringify({ action: 'pull', since, limit: 500 })
          });
          if (resp.status === 403 || resp.status === 401) {
            const err = await resp.json().catch(() => ({}));
            await handleSyncAuthFailure(err.errorCode);
            return;
          }
          if (!resp.ok) throw new Error('Sync pull HTTP ' + resp.status);
          const data = await resp.json();
          if (!data || !data.ok) break;

          const currentPending = typeof getPendingSyncOps === 'function' ? await getPendingSyncOps(tenantId) : [];
          const pendingOrderIds = new Set(currentPending.filter(o => o.entityType === 'order').map(o => o.entityId));
          const pendingExpenseIds = new Set(currentPending.filter(o => o.entityType === 'expense').map(o => o.entityId));
          const skipMeta = currentPending.some(o => o.entityType === 'meta');

          if (typeof applyPulledSyncBatch === 'function') {
            const res = await applyPulledSyncBatch(tenantId, {
              meta: data.meta,
              orders: data.orders || [],
              expenses: data.expenses || [],
              pendingOrderIds,
              pendingExpenseIds,
              skipMeta
            });
            if (res && res.changed) {
              anyChanged = true;
              mergePulledIntoAppState(data, pendingOrderIds, pendingExpenseIds, skipMeta);
            }
          }

          if (data.nextCursor && data.nextCursor !== since) {
            since = data.nextCursor;
            if (typeof idbSetSystem === 'function') await idbSetSystem(cursorKey, since);
          }
          if (!data.hasMore) break;
        }

        backoffMs = 0;
        nextAllowedAt = 0;
        if (anyChanged && typeof renderAllViews === 'function') {
          renderAllViews();
        }
      } catch (e) {
        backoffMs = backoffMs ? Math.min(120000, backoffMs * 2) : 5000;
        nextAllowedAt = Date.now() + backoffMs;
      } finally {
        inFlight = false;
      }
    }

    function mergePulledIntoAppState(data, pendingOrderIds, pendingExpenseIds, skipMeta) {
      if (data.meta && data.meta.payload && !skipMeta) {
        const m = data.meta.payload;
        if (m.config && typeof m.config === 'object') appState.config = { ...appState.config, ...m.config };
        if (Array.isArray(m.services)) appState.services = m.services;
        if (Array.isArray(m.washers)) appState.washers = m.washers;
        if (Array.isArray(m.paymentMethods)) appState.paymentMethods = m.paymentMethods;
        if (Array.isArray(m.expenseCategories)) appState.expenseCategories = m.expenseCategories;
        if (Number(m.nextTicketNumber) > (Number(appState.nextTicketNumber) || 1)) {
          appState.nextTicketNumber = Number(m.nextTicketNumber);
        }
      }

      if (Array.isArray(data.orders) && data.orders.length > 0) {
        const map = new Map((appState.orders || []).map(o => [o.id, o]));
        data.orders.forEach(row => {
          if (!row || !row.id || pendingOrderIds.has(row.id)) return;
          map.set(row.id, {
            ...(row.payload || {}),
            id: row.id,
            deleted: Boolean(row.deleted),
            updatedAt: Date.parse(row.client_updated_at || '') || Date.now()
          });
        });
        appState.orders = Array.from(map.values()).sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
      }

      if (Array.isArray(data.expenses) && data.expenses.length > 0) {
        const map = new Map((appState.expenses || []).map(e => [e.id, e]));
        data.expenses.forEach(row => {
          if (!row || !row.id || pendingExpenseIds.has(row.id)) return;
          map.set(row.id, {
            ...(row.payload || {}),
            id: row.id,
            deleted: Boolean(row.deleted),
            updatedAt: Date.parse(row.client_updated_at || '') || Date.now()
          });
        });
        appState.expenses = Array.from(map.values()).sort((a, b) => (Number(b.date) || 0) - (Number(a.date) || 0));
      }
    }

    async function handleSyncAuthFailure(errorCode) {
      stop();
      if (errorCode === 'DEVICE_REVOKED' || errorCode === 'TENANT_INACTIVE' || errorCode === 'PLAN_INSUFFICIENT') {
        if (typeof purgeAuthorizedBundles === 'function') await purgeAuthorizedBundles();
        if (errorCode === 'DEVICE_REVOKED' || errorCode === 'TENANT_INACTIVE') {
          if (typeof clearActiveSession === 'function') clearActiveSession();
          if (typeof verifiedLicenseState !== 'undefined') verifiedLicenseState = null;
        }
        window.location.reload();
      }
    }

    function triggerSoon() {
      if (!isSyncAllowedNow()) return;
      if (soonTimer) clearTimeout(soonTimer);
      soonTimer = setTimeout(() => {
        soonTimer = null;
        runSyncCycle();
      }, 1500);
    }

    function start() {
      stop();
      if (!isSyncAllowedNow()) return;
      runSyncCycle();
      pollTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        runSyncCycle();
      }, 20000);

      if (!listenersAttached && typeof window !== 'undefined') {
        listenersAttached = true;
        window.addEventListener('online', () => {
          backoffMs = 0;
          nextAllowedAt = 0;
          runSyncCycle();
        });
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') runSyncCycle();
        });
      }
    }

    function stop() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
      if (soonTimer) { clearTimeout(soonTimer); soonTimer = null; }
    }

    return { start, stop, triggerSoon, runSyncCycle };
  })();

  window.WashQBundles.pro = {
    renderOverview,
    switchPeriod,
    exportHistoryExcel,
    exportCajaReportExcel,
    formatFullCajaWhatsApp,
    exportBackupJSON,
    importBackupJSON,
    syncClient
  };

  // Enlaces globales para manejadores inline en index.html
  window.renderOverview = renderOverview;
  window.switchPeriod = switchPeriod;
})();
