/**
 * WashQ / KodiQuett — Generador de Tickets Térmicos POS
 * Visor de ticket de ingreso y entrega, formateado para impresoras de 58mm y 80mm.
 */

    function viewOrderTicket(orderId) {
      const order = appState.orders.find(o => o.id === orderId);
      if (!order) return;

      const dateStr = new Date(order.createdAt).toLocaleString('es-CO');
      const bizNameClean = String(appState.config.businessName || '').replace(/&bull;/g, '•');
      const ticketHtml = `
        <div class="ticket-header-biz">${escapeHtml(bizNameClean)}</div>
        <div>${escapeHtml(appState.config.address)}</div>
        <div>Tel: ${escapeHtml(appState.config.phone)}</div>
        <div class="ticket-divider"></div>
        <div><strong>TICKET DE TURNO #${escapeHtml(order.ticketNumber)}</strong></div>
        <div class="ticket-plate-box">${escapeHtml(order.plate)}</div>
        <div style="text-align: left; margin: 8px 0;">
          <div><strong>Fecha:</strong> ${escapeHtml(dateStr)}</div>
          <div><strong>Tipo:</strong> ${escapeHtml((order.vehicleType || '').toUpperCase())}</div>
          <div><strong>Servicio:</strong> ${escapeHtml(order.serviceName)}</div>
          <div><strong>Operario:</strong> ${escapeHtml(order.washerName || 'Por asignar')}</div>
          <div><strong>Tiempo Estimado:</strong> ${escapeHtml(order.estimatedDuration)} min</div>
        </div>
        <div class="ticket-divider"></div>
        <div style="font-size: 1.1rem; font-weight: 800;">TOTAL: ${formatCOP(order.price)}</div>
        <div class="ticket-divider"></div>
        <div style="font-size: 0.7rem;">${escapeHtml(appState.config.footerText)}</div>
      `;

      document.getElementById('printableTicketArea').innerHTML = ticketHtml;
      const printBtn = document.querySelector('#modalTicket .modal-btn-primary');
      if (printBtn) {
        const canPrint = typeof getActivePlan === 'function' ? getActivePlan().allowThermalPrinter !== false : true;
        printBtn.style.display = canPrint ? '' : 'none';
      }
      openModal('modalTicket');
    }

    // ================= GASTOS & CATEGORÍAS (CONTROL TOTAL) =================