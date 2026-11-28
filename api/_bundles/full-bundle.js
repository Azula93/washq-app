/**
 * WashQ / KodiQuett — Bundle Exclusivo Plan Full (tier: elite)
 * Entregado únicamente por GET /api/bundle?tier=elite previa validación ECDSA P-256.
 * Incluye: Rendimiento de Zonas de Lavado (matriz semanal) y Bloqueo Automático por Inactividad.
 */
(function () {
  window.WashQBundles = window.WashQBundles || {};

  function renderBayPerformance(activeCount) {
    const avgNoteEl = document.getElementById('overviewAvgTimeNote');
    const subtitleEl = document.getElementById('overviewBaySubtitle');
    const chartEl = document.getElementById('overviewBayMatrixChart');
    const labelsEl = document.getElementById('overviewBayMatrixLabels');

    const allOrders = (appState.orders || []).filter(o => o && !o.deleted);
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const now = new Date();
    const todayDayIdx = now.getDay();
    const sundayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - todayDayIdx);
    const saturdayDate = new Date(sundayDate.getFullYear(), sundayDate.getMonth(), sundayDate.getDate() + 6);
    const weekStartTs = sundayDate.getTime();
    const weekEndTs = saturdayDate.getTime() + (24 * 3600 * 1000) - 1;

    if (subtitleEl) {
      const rangeStr = `${sundayDate.getDate()}/${sundayDate.getMonth() + 1} al ${saturdayDate.getDate()}/${saturdayDate.getMonth() + 1}`;
      subtitleEl.textContent = `Semana actual (${rangeStr})`;
    }

    const weekOrders = allOrders.filter(o => o && o.createdAt && o.createdAt >= weekStartTs && o.createdAt <= weekEndTs);
    const deliveredOrders = weekOrders.filter(o => o.status === 'entregado');

    if (avgNoteEl) {
      if (deliveredOrders.length > 0) {
        let totalMin = 0;
        let validCount = 0;
        deliveredOrders.forEach(o => {
          if (o.completedAt && o.createdAt && o.completedAt > o.createdAt) {
            totalMin += Math.max(1, (o.completedAt - o.createdAt) / 60000);
            validCount++;
          } else if (o.estimatedDuration) {
            totalMin += Number(o.estimatedDuration);
            validCount++;
          }
        });
        if (validCount > 0) {
          const avgMin = Math.round(totalMin / validCount);
          avgNoteEl.textContent = `Tiempo promedio: ${avgMin} min (${deliveredOrders.length} ${deliveredOrders.length === 1 ? 'entregado' : 'entregados'})`;
        } else {
          avgNoteEl.textContent = `${deliveredOrders.length} ${deliveredOrders.length === 1 ? 'vehículo entregado' : 'vehículos entregados'}`;
        }
      } else {
        avgNoteEl.textContent = activeCount > 0
          ? 'Sin entregas completadas esta semana'
          : 'Sin actividad registrada esta semana';
      }
    }

    const buckets = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(sundayDate.getFullYear(), sundayDate.getMonth(), sundayDate.getDate() + i);
      const startTs = d.getTime();
      const endTs = startTs + (24 * 3600 * 1000) - 1;
      const count = weekOrders.filter(o => o.createdAt >= startTs && o.createdAt <= endTs).length;
      const shortDate = `${d.getDate()}/${d.getMonth() + 1}`;
      buckets.push({
        dayName: dayNames[i],
        shortDate,
        fullLabel: `${dayNames[i]} ${shortDate}`,
        isToday: i === todayDayIdx,
        count
      });
    }

    const maxCount = Math.max(0, ...buckets.map(b => b.count));
    const peakIdx = maxCount > 0 ? buckets.findIndex(b => b.count === maxCount) : -1;
    const totalWeekVehicles = buckets.reduce((sum, b) => sum + b.count, 0);

    if (chartEl) {
      chartEl.innerHTML = '';
      buckets.forEach((bucket, i) => {
        const filledBlocks = maxCount > 0 && bucket.count > 0
          ? Math.max(1, Math.round((bucket.count / maxCount) * 5))
          : 0;
        const isPeakCol = i === peakIdx && maxCount > 0;

        const col = document.createElement('div');
        col.className = 'matrix-column';
        col.title = `${bucket.fullLabel}: ${bucket.count} ${bucket.count === 1 ? 'vehículo' : 'vehículos'}`;

        const countEl = document.createElement('div');
        countEl.className = 'matrix-col-count' + (isPeakCol ? ' peak' : '');
        countEl.textContent = bucket.count > 0 ? String(bucket.count) : '';
        col.appendChild(countEl);

        const stackEl = document.createElement('div');
        stackEl.className = 'matrix-blocks-stack';
        for (let b = 0; b < 5; b++) {
          const block = document.createElement('div');
          block.className = 'matrix-block';
          if (b < filledBlocks) {
            if (isPeakCol && b === filledBlocks - 1) {
              block.classList.add('peak');
            } else {
              block.classList.add('active');
            }
          }
          stackEl.appendChild(block);
        }
        col.appendChild(stackEl);

        const labelEl = document.createElement('div');
        labelEl.className = 'matrix-col-label' + (isPeakCol ? ' peak' : '') + (bucket.isToday ? ' today' : '');
        labelEl.innerHTML = `<span>${bucket.dayName}</span><span class="matrix-col-date">${bucket.shortDate}</span>`;
        col.appendChild(labelEl);

        chartEl.appendChild(col);
      });
    }

    if (labelsEl) {
      const peakSummary = peakIdx !== -1
        ? `<span style="color: var(--accent-primary); font-weight: 700;">Día pico: ${buckets[peakIdx].fullLabel} (${maxCount})</span>`
        : `<span>Sin ingresos esta semana</span>`;

      labelsEl.innerHTML = `
        <span>Semana: ${totalWeekVehicles} ${totalWeekVehicles === 1 ? 'vehículo' : 'vehículos'}</span>
        ${peakSummary}
      `;
    }
  }

  function checkInactivityTimeout() {
    const appShell = document.getElementById('appShell');
    if (!appShell || appShell.style.display === 'none') return;
    if (typeof isScreenLocked !== 'undefined' && isScreenLocked) return;

    const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowInactivityLock: false };
    if (plan.allowInactivityLock !== true) return;

    const timeoutMinutes = appState.config && typeof appState.config.lockTimeoutMinutes === 'number'
      ? appState.config.lockTimeoutMinutes
      : 5;

    if (timeoutMinutes <= 0) return;

    const timeoutMs = timeoutMinutes * 60 * 1000;
    if (Date.now() - lastUserActivityTime >= timeoutMs) {
      if (typeof triggerScreenLock === 'function') triggerScreenLock();
    }
  }

  function startInactivityWatchdog() {
    if (typeof inactivityWatchdogInterval !== 'undefined' && inactivityWatchdogInterval) {
      clearInterval(inactivityWatchdogInterval);
    }
    inactivityWatchdogInterval = setInterval(checkInactivityTimeout, 15000);
  }

  window.WashQBundles.elite = {
    renderBayPerformance,
    startInactivityWatchdog
  };

  window.startInactivityWatchdog = startInactivityWatchdog;
})();
