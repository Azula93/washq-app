/**
 * WashQ / KodiQuett — Gestión Operativa de Turnos y Órdenes
 * Registro rápido (F2), asignación de bahía/operario, cobro al checkout y edición.
 */

    function openEditOrderModal(orderId) {
      const canEdit = typeof canCurrentRoleEditOrders === 'function'
        ? canCurrentRoleEditOrders()
        : (appState.currentRole === 'admin');
      if (!canEdit) {
        showToast('Acceso restringido: no tienes permisos para editar órdenes.', 'error');
        return;
      }
      const order = appState.orders.find(o => o.id === orderId);
      if (!order) return;

      document.getElementById('editOrderId').value = order.id;
      document.getElementById('editOrderPlate').value = order.plate;
      document.getElementById('editOrderPrice').value = order.price;
      document.getElementById('editOrderCommission').value = order.commission;
      document.getElementById('editOrderPhone').value = order.phone || '';
      document.getElementById('editOrderNotes').value = order.notes || '';
      document.getElementById('editOrderStatusSelect').value = order.status;

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowCustomerFields: true };
      const showCust = plan.allowCustomerFields !== false;
      const editPhoneGrp = document.getElementById('editOrderPhoneGroup');
      const editNotesGrp = document.getElementById('editOrderNotesGroup');
      if (editPhoneGrp) editPhoneGrp.style.display = showCust ? '' : 'none';
      if (editNotesGrp) editNotesGrp.style.display = showCust ? '' : 'none';

      // Dropdown de servicios
      const sSelect = document.getElementById('editOrderServiceSelect');
      sSelect.innerHTML = '';
      appState.services.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.id;
        opt.textContent = `[${s.type.toUpperCase()}] ${s.name} - ${formatCOP(s.price)}`;
        if (s.id === order.serviceId) opt.selected = true;
        sSelect.appendChild(opt);
      });

      // Dropdown de operarioes
      const wSelect = document.getElementById('editOrderWasherSelect');
      wSelect.innerHTML = '<option value="">-- Sin Operario asignado --</option>';
      appState.washers.forEach(w => {
        const opt = document.createElement('option');
        opt.value = w.id;
        opt.textContent = w.name;
        if (w.id === order.washerId) opt.selected = true;
        wSelect.appendChild(opt);
      });

      // Dropdown de métodos de pago
      const pmSelect = document.getElementById('editOrderPaymentMethodSelect');
      pmSelect.innerHTML = '<option value="">-- Pendiente de Cobro --</option>';
      appState.paymentMethods.forEach(pm => {
        const opt = document.createElement('option');
        opt.value = pm.id;
        opt.textContent = pm.name;
        if (pm.id === order.paymentMethod) opt.selected = true;
        pmSelect.appendChild(opt);
      });

      openModal('modalEditOrder');
    }

    function syncEditOrderService() {
      const sId = document.getElementById('editOrderServiceSelect').value;
      const service = appState.services.find(s => s.id === sId);
      if (service) {
        document.getElementById('editOrderPrice').value = service.price;
        let comm = service.commType === 'porcentaje' ? Math.round(service.price * service.commVal / 100) : service.commVal;
        document.getElementById('editOrderCommission').value = comm;
      }
    }

    function saveOrderEdits() {
      const canEdit = typeof canCurrentRoleEditOrders === 'function'
        ? canCurrentRoleEditOrders()
        : (appState.currentRole === 'admin');
      if (!canEdit) {
        showToast('Acceso restringido: no tienes permisos para modificar órdenes.', 'error');
        return;
      }
      const orderId = document.getElementById('editOrderId').value;
      const order = appState.orders.find(o => o.id === orderId);
      if (!order) return;

      const plate = document.getElementById('editOrderPlate').value.trim().toUpperCase();
      if (!plate) {
        if (typeof showToast === 'function') showToast('La placa no puede estar vacía.', 'warning');
        return;
      }

      const sId = document.getElementById('editOrderServiceSelect').value;
      const service = appState.services.find(s => s.id === sId);
      const wId = document.getElementById('editOrderWasherSelect').value;
      const washer = appState.washers.find(w => w.id === wId);

      const price = Number(document.getElementById('editOrderPrice').value);
      const rawCommission = Number(document.getElementById('editOrderCommission').value);
      if (!Number.isFinite(price) || price < 0 || !Number.isFinite(rawCommission) || rawCommission < 0) {
        if (typeof showToast === 'function') showToast('El precio y la comisión deben ser valores numéricos iguales o mayores a 0.', 'warning');
        return;
      }

      const newStatus = document.getElementById('editOrderStatusSelect').value;
      const newPaymentMethod = document.getElementById('editOrderPaymentMethodSelect').value || null;
      if (newStatus === 'entregado' && !newPaymentMethod) {
        if (typeof showToast === 'function') showToast('Selecciona un método de pago para marcar la orden como Entregada.', 'warning');
        return;
      }

      order.plate = plate;
      if (service) {
        order.serviceId = service.id;
        order.serviceName = service.name;
        order.vehicleType = service.type;
      }
      order.price = price;
      order.washerId = washer ? washer.id : null;
      order.washerName = washer ? washer.name : null;
      order.commission = washer ? rawCommission : 0;
      order.status = newStatus;
      if (order.status === 'entregado' && !order.completedAt) {
        order.completedAt = Date.now();
      }
      order.paymentMethod = newPaymentMethod;
      order.phone = document.getElementById('editOrderPhone').value.trim();
      order.notes = document.getElementById('editOrderNotes').value.trim();
      order.updatedAt = Date.now();

      saveToStorage({ type: 'order', id: order.id });
      closeModal('modalEditOrder');
      renderAllViews();
    }

    function deleteCurrentOrder() {
      const orderId = document.getElementById('editOrderId').value;
      deleteOrderById(orderId);
      closeModal('modalEditOrder');
    }

    async function deleteOrderById(orderId) {
      const canEdit = typeof canCurrentRoleEditOrders === 'function'
        ? canCurrentRoleEditOrders()
        : (appState.currentRole === 'admin');
      if (!canEdit) {
        showToast('Acceso restringido: no tienes permisos para eliminar órdenes.', 'error');
        return;
      }
      const order = appState.orders.find(o => o.id === orderId);
      if (!order) return;
      const confirmed = await showConfirmDialog({
        title: '¿Eliminar vehículo ' + order.plate + '?',
        message: 'Esta acción ajustará los ingresos y comisiones automáticamente.',
        confirmText: 'Eliminar Vehículo',
        cancelText: 'Cancelar',
        type: 'danger'
      });
      if (confirmed) {
        order.deleted = true;
        order.updatedAt = Date.now();
        saveToStorage({ type: 'delete_order', id: order.id });
        renderAllViews();
        showToast('Vehículo ' + order.plate + ' eliminado del sistema.', 'info');
      }
    }


    function openNewOrderModal() {
      if (appState.currentRole === 'operario' || appState.currentRole === 'lavador') {
        showToast('Acceso restringido: solo administrador o cajero pueden ingresar vehículos.', 'error');
        return;
      }
      const soloMotos = isSedeSoloMotos();
      const soloCarros = typeof isSedeSoloCarros === 'function' && isSedeSoloCarros();
      const selector = document.getElementById('orderVehicleTypeSelector');
      if (selector) {
        const motoBtn = selector.querySelector('.vtype-btn[data-vtype="moto"]');
        const nonMotoBtns = selector.querySelectorAll('.vtype-btn:not([data-vtype="moto"])');
        nonMotoBtns.forEach(b => {
          b.style.display = soloMotos ? 'none' : 'flex';
        });
        if (motoBtn) {
          motoBtn.style.display = soloCarros ? 'none' : 'flex';
        }
        selector.style.gridTemplateColumns = soloMotos ? '1fr' : (soloCarros ? 'repeat(3, 1fr)' : '');
      }

      const badge = document.getElementById('orderPlateDetectedBadge');
      if (badge) {
        if (soloMotos) {
          badge.textContent = 'Exclusivo Motos';
          badge.style.display = 'inline-block';
          badge.style.background = '#FEF3C7';
          badge.style.color = '#D97706';
        } else if (soloCarros) {
          badge.textContent = 'Exclusivo Carros';
          badge.style.display = 'inline-block';
          badge.style.background = '#EFF6FF';
          badge.style.color = '#2563EB';
        } else {
          badge.style.display = 'none';
        }
      }

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowCustomerFields: true };
      const showCust = plan.allowCustomerFields !== false;
      const phoneGrp = document.getElementById('orderPhoneGroup');
      const notesGrp = document.getElementById('orderNotesGroup');
      if (phoneGrp) phoneGrp.style.display = showCust ? '' : 'none';
      if (notesGrp) notesGrp.style.display = showCust ? '' : 'none';

      const defaultType = soloMotos ? 'moto' : 'carro';
      selectVehicleType(defaultType);
      populateWashersDropdown();
      const pmIntakeSelect = document.getElementById('orderPaymentMethodInput');
      if (pmIntakeSelect) {
        pmIntakeSelect.innerHTML = '<option value="">Cobrar al entregar vehículo (Pendiente)</option>';
        (appState.paymentMethods || []).forEach(pm => {
          const opt = document.createElement('option');
          opt.value = pm.id;
          opt.textContent = pm.name + ' (Cobrado de inmediato)';
          pmIntakeSelect.appendChild(opt);
        });
      }
      document.getElementById('orderPlateInput').value = '';
      document.getElementById('orderPhoneInput').value = '';
      document.getElementById('orderNotesInput').value = '';
      openModal('modalNewOrder');
      setTimeout(() => document.getElementById('orderPlateInput').focus(), 150);
    }

    function selectVehicleType(type, btn) {
      appState.selectedVehicleType = type;
      const targetBtn = btn || document.querySelector(`.vtype-btn[data-vtype="${type}"]`);
      document.querySelectorAll('.vtype-btn').forEach(b => b.classList.remove('active'));
      if (targetBtn) {
        targetBtn.classList.add('active');
      }

      const grid = document.getElementById('modalServicesGrid');
      if (!grid) return;
      grid.innerHTML = '';
      appState.selectedServiceId = null;
      const services = appState.services.filter(s => s.type === type);
      if (services.length === 0) {
        grid.innerHTML = '<div style="grid-column: 1 / -1; padding: 14px; text-align: center; font-size: 0.82rem; color: var(--text-muted); background: var(--bg-canvas); border-radius: var(--radius-sm); border: 1px dashed var(--border-subtle);">No hay servicios configurados para este tipo de vehículo.</div>';
        return;
      }
      services.forEach((s, idx) => {
        const card = document.createElement('div');
        card.className = `service-select-card ${idx === 0 ? 'active' : ''}`;
        if (idx === 0) appState.selectedServiceId = s.id;
        card.onclick = () => {
          document.querySelectorAll('.service-select-card').forEach(c => c.classList.remove('active'));
          card.classList.add('active');
          appState.selectedServiceId = s.id;
        };
        card.innerHTML = `
          <div class="svc-card-name">${escapeHtml(s.name)}</div>
          <div class="svc-card-price">${formatCOP(s.price)} &bull; ${escapeHtml(s.duration)} min</div>
        `;
        grid.appendChild(card);
      });
    }

    function populateWashersDropdown() {
      const select = document.getElementById('orderWasherSelect');
      select.innerHTML = '<option value="">-- Asignación Automática / Por Asignar --</option>';
      appState.washers.filter(w => w.active).forEach(w => {
        const opt = document.createElement('option');
        opt.value = w.id;
        opt.textContent = w.name;
        select.appendChild(opt);
      });
    }

    function submitNewOrder() {
      const plate = document.getElementById('orderPlateInput').value.trim();
      if (!plate || plate.length < 5) {
        if (typeof showToast === 'function') showToast('Por favor ingrese una placa válida (ej: ABC-123).', 'warning');
        return;
      }

      const service = appState.services.find(s => s.id === appState.selectedServiceId);
      if (!service) {
        if (typeof showToast === 'function') showToast('Seleccione un servicio antes de registrar el vehículo.', 'warning');
        return;
      }

      const washerId = document.getElementById('orderWasherSelect').value;
      const washer = appState.washers.find(w => w.id === washerId);

      let commVal = 0;
      if (washer) {
        if (service.commType === 'porcentaje') {
          commVal = Math.round((service.price * service.commVal) / 100);
        } else {
          commVal = Number(service.commVal || 0);
        }
      }

      const maxExistingTicket = (appState.orders || []).reduce((max, o) => Math.max(max, Number(o.ticketNumber) || 0), 0);
      const nextTicket = Math.max(Number(appState.nextTicketNumber) || 1, maxExistingTicket + 1);
      appState.nextTicketNumber = nextTicket + 1;

      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowCustomerFields: true };
      const allowCust = plan.allowCustomerFields !== false;
      const nowTs = Date.now();
      const newOrder = {
        id: 'ord_' + nowTs,
        ticketNumber: nextTicket,
        plate: plate,
        vehicleType: appState.selectedVehicleType,
        serviceId: service.id,
        serviceName: service.name,
        price: service.price,
        washerId: washer ? washer.id : null,
        washerName: washer ? washer.name : null,
        commission: commVal,
        createdAt: nowTs,
        updatedAt: nowTs,
        deleted: false,
        estimatedDuration: service.duration,
        estimatedDelivery: nowTs + (service.duration * 60000),
        status: 'espera',
        phone: allowCust && document.getElementById('orderPhoneInput') ? document.getElementById('orderPhoneInput').value.trim() : '',
        notes: allowCust && document.getElementById('orderNotesInput') ? document.getElementById('orderNotesInput').value.trim() : '',
        paymentMethod: (document.getElementById('orderPaymentMethodInput') && document.getElementById('orderPaymentMethodInput').value) ? document.getElementById('orderPaymentMethodInput').value : null
      };

      appState.orders.unshift(newOrder);
      saveToStorage({ type: 'order', id: newOrder.id, updateMeta: true });
      closeModal('modalNewOrder');
      renderAllViews();
      setTimeout(() => {
        viewOrderTicket(newOrder.id);
      }, 50);
    }

    // ================= COBRO & CHECKOUT =================

    function openCheckoutModal(orderId) {
      const order = appState.orders.find(o => o.id === orderId);
      if (!order) return;

      document.getElementById('checkoutOrderId').value = order.id;
      document.getElementById('checkoutPlateDisplay').textContent = order.plate;
      document.getElementById('checkoutServiceDisplay').textContent = order.serviceName;
      document.getElementById('checkoutPriceDisplay').textContent = formatCOP(order.price);

      const pmSelect = document.getElementById('checkoutPaymentMethod');
      pmSelect.innerHTML = '';
      appState.paymentMethods.forEach(pm => {
        const opt = document.createElement('option');
        opt.value = pm.id;
        opt.textContent = pm.name;
        if (order.paymentMethod && typeof matchesPaymentMethod === 'function' && matchesPaymentMethod(order.paymentMethod, pm)) {
          opt.selected = true;
        } else if (order.paymentMethod && pm.id === order.paymentMethod) {
          opt.selected = true;
        }
        pmSelect.appendChild(opt);
      });

      const paidNotice = document.getElementById('checkoutPaidNotice');
      if (paidNotice) {
        if (order.paymentMethod) {
          paidNotice.textContent = `✓ Esta orden ya fue pagada al ingreso (${resolvePaymentMethodName(order.paymentMethod)}). Puedes confirmar la entrega sin cambiar el medio de pago.`;
          paidNotice.style.display = 'block';
        } else {
          paidNotice.style.display = 'none';
        }
      }

      openModal('modalCheckout');
    }

    function confirmCheckout() {
      const orderId = document.getElementById('checkoutOrderId').value;
      const pm = document.getElementById('checkoutPaymentMethod').value;
      const order = appState.orders.find(o => o.id === orderId);

      if (order) {
        const nowTs = Date.now();
        order.status = 'entregado';
        order.paymentMethod = pm;
        order.completedAt = nowTs;
        order.updatedAt = nowTs;
        saveToStorage({ type: 'order', id: order.id });
        closeModal('modalCheckout');
        renderAllViews();
      }
    }

    // ================= VISOR DE TICKET POS =================