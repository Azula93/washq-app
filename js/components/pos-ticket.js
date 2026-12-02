/**
 * WashQ / KodiQuett — Motor de Tickets Térmicos POS (58mm y 80mm)
 * - Impresión aislada vía iframe con altura exacta calculada en mm (evita el bug de 3276mm y papel en blanco).
 * - Alto contraste puro (#000) optimizado para cabezales térmicos de 203 DPI (ancho útil 48mm / 72mm).
 * - Impresión directa ESC/POS opcional vía Puerto Serial (Bluetooth COM / USB-Serial) o Bluetooth BLE.
 */

let currentTicketOrderId = null;
let washqSerialPort = null;
let washqBleDevice = null;
let washqBleCharacteristic = null;

function getThermalPrinterWidth() {
  const w = appState && appState.config ? String(appState.config.printerWidth || '58') : '58';
  return w === '80' ? '80' : '58';
}

function setTicketPaperWidth(width) {
  const normalized = String(width) === '80' ? '80' : '58';
  if (appState && appState.config) {
    appState.config.printerWidth = normalized;
    if (typeof saveToStorage === 'function') {
      saveToStorage({ type: 'meta' });
    }
  }

  const cfgSel = document.getElementById('configPrinterWidth');
  if (cfgSel) cfgSel.value = normalized;

  syncTicketWidthToggleUI(normalized);

  if (currentTicketOrderId) {
    viewOrderTicket(currentTicketOrderId, { skipOpenModal: true });
  }
}

function syncTicketWidthToggleUI(width) {
  const w = width === '80' ? '80' : '58';
  const btn58 = document.getElementById('btnTicketWidth58');
  const btn80 = document.getElementById('btnTicketWidth80');
  if (btn58) btn58.classList.toggle('active', w === '58');
  if (btn80) btn80.classList.toggle('active', w === '80');

  const previewEl = document.getElementById('printableTicketArea');
  if (previewEl) {
    previewEl.classList.toggle('ticket-w-58', w === '58');
    previewEl.classList.toggle('ticket-w-80', w === '80');
  }
}

function buildTicketData(order) {
  const dateObj = new Date(order.createdAt || Date.now());
  const dateStr = dateObj.toLocaleString('es-CO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
  const bizName = String((appState && appState.config && appState.config.businessName) || 'WASHQ AUTOLAVADO')
    .replace(/&bull;/g, '•')
    .trim();
  const bizAddress = String((appState && appState.config && appState.config.address) || '').trim();
  const bizPhone = String((appState && appState.config && appState.config.phone) || '').trim();
  const footerText = String((appState && appState.config && appState.config.footerText) || '¡Gracias por su visita!').trim();
  const hasPaymentMethod = Boolean(order.paymentMethod && String(order.paymentMethod).trim() !== '' && String(order.paymentMethod).toLowerCase() !== 'pendiente');
  const isPaid = hasPaymentMethod;
  const paymentLabel = hasPaymentMethod
    ? (typeof resolvePaymentMethodName === 'function' ? resolvePaymentMethodName(order.paymentMethod) : String(order.paymentMethod))
    : 'Por cobrar al entregar';

  return {
    bizName,
    bizAddress,
    bizPhone,
    ticketNumber: String(order.ticketNumber || '1'),
    plate: String(order.plate || 'SIN PLACA').toUpperCase(),
    dateStr,
    vehicleType: String(order.vehicleType || 'vehiculo').toUpperCase(),
    serviceName: String(order.serviceName || 'Servicio de lavado'),
    washerName: String(order.washerName || 'Por asignar'),
    isPaid,
    paymentStatusText: isPaid ? 'PAGADO' : 'PENDIENTE DE PAGO',
    paymentLabel,
    totalFormatted: typeof formatCOP === 'function' ? formatCOP(order.price) : ('$' + Number(order.price || 0).toLocaleString('es-CO')),
    footerText
  };
}

function buildThermalTicketInnerHtml(data) {
  return `
    <div class="ticket-header-biz">${escapeHtml(data.bizName)}</div>
    ${data.bizAddress ? `<div class="ticket-header-sub">${escapeHtml(data.bizAddress)}</div>` : ''}
    ${data.bizPhone ? `<div class="ticket-header-sub">Tel: ${escapeHtml(data.bizPhone)}</div>` : ''}
    <div class="ticket-divider"></div>
    <div class="ticket-turn-label">TICKET DE TURNO #${escapeHtml(data.ticketNumber)}</div>
    <div class="ticket-plate-box">${escapeHtml(data.plate)}</div>
    <div class="ticket-details-list">
      <div><strong>Fecha:</strong> ${escapeHtml(data.dateStr)}</div>
      <div><strong>Tipo:</strong> ${escapeHtml(data.vehicleType)}</div>
      <div><strong>Servicio:</strong> ${escapeHtml(data.serviceName)}</div>
      <div><strong>Operario:</strong> ${escapeHtml(data.washerName)}</div>
      <div><strong>Medio de pago:</strong> ${escapeHtml(data.paymentLabel)}</div>
    </div>
    <div class="ticket-divider"></div>
    <div class="ticket-total-row">TOTAL: ${escapeHtml(data.totalFormatted)}</div>
    <div class="ticket-payment-badge ${data.isPaid ? 'is-paid' : 'is-pending'}">
      <div class="ticket-payment-badge-title">ESTADO: ${escapeHtml(data.paymentStatusText)}</div>
      ${!data.isPaid ? '<div class="ticket-payment-badge-sub">Cancelar al retirar el vehículo</div>' : ''}
    </div>
    <div class="ticket-divider"></div>
    <div class="ticket-footer-text">${escapeHtml(data.footerText)}</div>
    <div class="ticket-cut-spacer">• WashQ POS •</div>
  `;
}

function viewOrderTicket(orderId, options) {
  const order = (appState.orders || []).find(o => o.id === orderId);
  if (!order) return;

  currentTicketOrderId = order.id;
  const width = getThermalPrinterWidth();
  const data = buildTicketData(order);

  const area = document.getElementById('printableTicketArea');
  if (area) {
    area.innerHTML = buildThermalTicketInnerHtml(data);
  }

  syncTicketWidthToggleUI(width);

  const canPrint = typeof getActivePlan === 'function' ? getActivePlan().allowThermalPrinter !== false : true;
  const printBtn = document.getElementById('btnPrintThermalTicket') || document.querySelector('#modalTicket .modal-btn-primary');
  if (printBtn) {
    printBtn.style.display = canPrint ? '' : 'none';
  }

  const directRow = document.getElementById('ticketDirectPrintRow');
  if (directRow) {
    const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
    const hasBle = typeof navigator !== 'undefined' && 'bluetooth' in navigator;
    directRow.style.display = (canPrint && (hasSerial || hasBle)) ? 'flex' : 'none';
    const serialBtn = document.getElementById('btnPrintDirectSerial');
    const bleBtn = document.getElementById('btnPrintDirectBle');
    if (serialBtn) serialBtn.style.display = hasSerial ? '' : 'none';
    if (bleBtn) bleBtn.style.display = hasBle ? '' : 'none';
  }

  if (!options || !options.skipOpenModal) {
    openModal('modalTicket');
  }
}

function syncMainDocumentPrintPageStyle(paperWidthMm) {
  let styleEl = document.getElementById('washqMainPrintPageStyle');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'washqMainPrintPageStyle';
    document.head.appendChild(styleEl);
  }
  const printableMm = paperWidthMm === 80 ? 72 : 48;
  // IMPORTANTE: No fijar altura en @page { size: ... } porque en drivers POS-58 (58x3276mm)
  // Chrome centra verticalmente el ticket a 1.6 metros del inicio y bloquea el selector de tamaño de papel.
  styleEl.textContent = `
    @media print {
      @page {
        margin: 0mm !important;
      }
      #printableTicketArea {
        width: 100% !important;
        max-width: ${printableMm}mm !important;
        margin: 0 auto !important;
      }
    }
  `;
}

function buildIsolatedTicketDocumentHtml(innerHtml, paperWidthMm) {
  const printableMm = paperWidthMm === 80 ? 72 : 48;
  const is80 = paperWidthMm === 80;

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>Ticket WashQ</title>
  <style>
    @page {
      margin: 0mm !important;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 100% !important;
      height: auto !important;
      min-height: 0 !important;
      background: #FFFFFF !important;
      color: #000000 !important;
      font-family: Arial, Helvetica, 'Liberation Sans', sans-serif !important;
      -webkit-font-smoothing: none;
      text-rendering: optimizeLegibility;
    }
    #thermalTicketRoot {
      width: 100%;
      max-width: ${printableMm}mm;
      margin: 0 auto;
      padding: 1.5mm 1mm 2.5mm 1mm;
      background: #FFFFFF;
      color: #000000;
      text-align: center;
      font-size: ${is80 ? '12px' : '11px'};
      font-weight: 600;
      line-height: 1.32;
      word-break: break-word;
    }
    .ticket-header-biz {
      font-size: ${is80 ? '15px' : '13px'};
      font-weight: 900;
      text-transform: uppercase;
      letter-spacing: 0.02em;
      line-height: 1.2;
      margin-bottom: 2px;
      color: #000000;
    }
    .ticket-header-sub {
      font-size: ${is80 ? '11px' : '10px'};
      font-weight: 600;
      line-height: 1.25;
      color: #000000;
    }
    .ticket-divider {
      border: 0;
      border-top: 1.5px dashed #000000;
      margin: 6px 0;
      height: 0;
    }
    .ticket-turn-label {
      font-size: ${is80 ? '13px' : '11.5px'};
      font-weight: 800;
      margin-bottom: 4px;
      color: #000000;
    }
    .ticket-plate-box {
      font-family: 'Courier New', Courier, monospace;
      font-size: ${is80 ? '24px' : '20px'};
      font-weight: 900;
      border: 2px solid #000000;
      padding: 4px 2px;
      margin: 5px 0 7px 0;
      letter-spacing: 1.5px;
      line-height: 1.1;
      color: #000000;
      background: #FFFFFF;
    }
    .ticket-details-list {
      text-align: left;
      margin: 5px 0;
      font-size: ${is80 ? '11.5px' : '10.5px'};
      line-height: 1.38;
      color: #000000;
    }
    .ticket-details-list div {
      margin-bottom: 2px;
    }
    .ticket-details-list strong {
      font-weight: 800;
      color: #000000;
    }
    .ticket-total-row {
      font-size: ${is80 ? '17px' : '15px'};
      font-weight: 900;
      margin: 4px 0;
      letter-spacing: 0.02em;
      color: #000000;
    }
    .ticket-payment-badge {
      margin: 5px 0 4px 0;
      padding: 4px 4px;
      text-align: center;
      color: #000000;
      background: #FFFFFF;
    }
    .ticket-payment-badge.is-paid {
      border: 2px solid #000000;
    }
    .ticket-payment-badge.is-pending {
      border: 1.5px dashed #000000;
    }
    .ticket-payment-badge-title {
      font-size: ${is80 ? '12.5px' : '11px'};
      font-weight: 900;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      color: #000000;
    }
    .ticket-payment-badge-sub {
      font-size: ${is80 ? '10px' : '9px'};
      font-weight: 700;
      margin-top: 2px;
      color: #000000;
    }
    .ticket-footer-text {
      font-size: ${is80 ? '10.5px' : '9.5px'};
      font-weight: 600;
      line-height: 1.3;
      margin-top: 3px;
      color: #000000;
    }
    .ticket-cut-spacer {
      margin-top: 4mm;
      padding-bottom: 3mm;
      font-size: 8.5px;
      font-weight: 700;
      letter-spacing: 0.06em;
      color: #000000;
    }
  </style>
</head>
<body>
  <div id="thermalTicketRoot">${innerHtml}</div>
</body>
</html>`;
}

function printCurrentThermalTicket() {
  const order = (appState.orders || []).find(o => o.id === currentTicketOrderId);
  const paperWidthMm = getThermalPrinterWidth() === '80' ? 80 : 58;
  const innerHtml = order
    ? buildThermalTicketInnerHtml(buildTicketData(order))
    : ((document.getElementById('printableTicketArea') || {}).innerHTML || '');

  if (!innerHtml.trim()) {
    if (typeof showToast === 'function') showToast('No hay contenido de ticket para imprimir.', 'warning');
    return;
  }

  // En iOS Safari, iframe.contentWindow.print() a veces imprime la ventana padre; usamos la hoja principal ya calibrada.
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  if (isIOS) {
    syncMainDocumentPrintPageStyle(paperWidthMm);
    window.print();
    return;
  }

  const prevFrame = document.getElementById('washqThermalPrintFrame');
  if (prevFrame) prevFrame.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'washqThermalPrintFrame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.left = '-9999px';
  iframe.style.top = '0';
  iframe.style.width = paperWidthMm + 'mm';
  iframe.style.height = '600px';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow.document;
  doc.open();
  doc.write(buildIsolatedTicketDocumentHtml(innerHtml, paperWidthMm));
  doc.close();

  const triggerPrint = () => {
    try {
      syncMainDocumentPrintPageStyle(paperWidthMm);

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        setTimeout(() => {
          if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 400);
      };

      iframe.contentWindow.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(cleanup, 60000);

      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch (err) {
      console.error('[WashQ POS] Error al abrir impresión aislada:', err);
      syncMainDocumentPrintPageStyle(paperWidthMm);
      window.print();
    }
  };

  setTimeout(triggerPrint, 80);
}

// ================= IMPRESIÓN DIRECTA ESC/POS (BLUETOOTH BLE / PUERTO SERIAL COM) =================

function toEscPosSafeAscii(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[ñÑ]/g, ch => (ch === 'ñ' ? 'n' : 'N'))
    .replace(/[¡¿]/g, '')
    .replace(/[•·]/g, '-')
    .replace(/[^\x20-\x7E\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapEscPosLine(text, maxCols) {
  const clean = toEscPosSafeAscii(text);
  if (clean.length <= maxCols) return [clean];
  const words = clean.split(' ');
  const lines = [];
  let current = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!current) {
      current = w;
    } else if ((current.length + 1 + w.length) <= maxCols) {
      current += ' ' + w;
    } else {
      lines.push(current);
      current = w;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function buildEscPosReceiptBytes(order, widthStr) {
  const data = buildTicketData(order);
  const cols = widthStr === '80' ? 48 : 32;
  const divider = '-'.repeat(cols);
  const bytes = [];

  const pushBytes = (...arr) => {
    for (let i = 0; i < arr.length; i++) bytes.push(arr[i] & 0xFF);
  };
  const pushText = (str) => {
    const safe = toEscPosSafeAscii(str);
    for (let i = 0; i < safe.length; i++) bytes.push(safe.charCodeAt(i) & 0x7F);
  };
  const pushLine = (str) => {
    pushText(str);
    pushBytes(0x0A);
  };
  const pushWrapped = (str) => {
    wrapEscPosLine(str, cols).forEach(line => pushLine(line));
  };

  // ESC @ (Inicializar impresora) + ESC t 0 (Tabla ASCII estándar)
  pushBytes(0x1B, 0x40, 0x1B, 0x74, 0x00);

  // Encabezado centrado en negrita
  pushBytes(0x1B, 0x61, 0x01); // Centrar
  pushBytes(0x1B, 0x45, 0x01); // Negrita ON
  pushWrapped(data.bizName.toUpperCase());
  pushBytes(0x1B, 0x45, 0x00); // Negrita OFF
  if (data.bizAddress) pushWrapped(data.bizAddress);
  if (data.bizPhone) pushLine('Tel: ' + data.bizPhone);
  pushLine(divider);

  // Número de turno
  pushBytes(0x1B, 0x45, 0x01);
  pushLine('TICKET DE TURNO #' + data.ticketNumber);
  pushBytes(0x1B, 0x45, 0x00);

  // Placa en doble ancho + doble alto
  pushBytes(0x1D, 0x21, 0x11); // Doble ancho y alto
  pushBytes(0x1B, 0x45, 0x01);
  pushLine(data.plate);
  pushBytes(0x1D, 0x21, 0x00); // Tamaño normal
  pushBytes(0x1B, 0x45, 0x00);
  pushLine(divider);

  // Detalles alineados a la izquierda
  pushBytes(0x1B, 0x61, 0x00); // Izquierda
  pushWrapped('Fecha: ' + data.dateStr);
  pushWrapped('Tipo: ' + data.vehicleType);
  pushWrapped('Servicio: ' + data.serviceName);
  pushWrapped('Operario: ' + data.washerName);
  pushWrapped('Pago: ' + data.paymentLabel);
  pushLine(divider);

  // Total centrado, doble alto, negrita
  pushBytes(0x1B, 0x61, 0x01);
  pushBytes(0x1D, 0x21, 0x01); // Doble alto
  pushBytes(0x1B, 0x45, 0x01);
  pushLine('TOTAL: ' + data.totalFormatted);
  pushBytes(0x1D, 0x21, 0x00);

  // Estado de pago destacado
  if (data.isPaid) {
    pushLine('[ ESTADO: PAGADO ]');
  } else {
    pushLine('*** PENDIENTE DE PAGO ***');
    pushBytes(0x1B, 0x45, 0x00);
    pushLine('Cancelar al retirar vehiculo');
  }
  pushBytes(0x1B, 0x45, 0x00);
  pushLine(divider);

  // Pie de ticket
  pushWrapped(data.footerText);
  pushLine('WashQ POS');

  // Avanzar 4 líneas para rasgar limpiamente (sin desperdiciar rollo)
  pushBytes(0x1B, 0x64, 0x04);

  return new Uint8Array(bytes);
}

async function printCurrentTicketSerial() {
  if (!('serial' in navigator)) {
    if (typeof showToast === 'function') showToast('Tu navegador no soporta puerto Serial directo. Usa Chrome o Edge en PC.', 'warning');
    return;
  }
  const order = (appState.orders || []).find(o => o.id === currentTicketOrderId);
  if (!order) return;

  try {
    if (!washqSerialPort || !washqSerialPort.writable) {
      washqSerialPort = await navigator.serial.requestPort();
      await washqSerialPort.open({ baudRate: 9600 });
    }
    const payload = buildEscPosReceiptBytes(order, getThermalPrinterWidth());
    const writer = washqSerialPort.writable.getWriter();
    try {
      await writer.write(payload);
    } finally {
      writer.releaseLock();
    }
    if (typeof showToast === 'function') showToast('Ticket enviado directo por puerto Serial (ESC/POS).', 'success');
  } catch (err) {
    if (err && err.name === 'NotFoundError') return; // Usuario canceló el selector
    washqSerialPort = null;
    console.error('[WashQ ESC/POS Serial]', err);
    if (typeof showToast === 'function') {
      showToast('No se pudo imprimir por Serial COM. Verifica que la impresora esté vinculada y encendida.', 'error');
    }
  }
}

async function printCurrentTicketBluetooth() {
  if (!('bluetooth' in navigator)) {
    if (typeof showToast === 'function') showToast('Tu navegador no soporta Bluetooth Web. Usa Chrome en PC o Android.', 'warning');
    return;
  }
  const order = (appState.orders || []).find(o => o.id === currentTicketOrderId);
  if (!order) return;

  const THERMAL_SERVICES = [
    '000018f0-0000-1000-8000-00805f9b34fb',
    '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    '0000ff00-0000-1000-8000-00805f9b34fb',
    'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
    '0000ae30-0000-1000-8000-00805f9b34fb',
    '0000fee7-0000-1000-8000-00805f9b34fb'
  ];

  try {
    if (!washqBleDevice || !washqBleDevice.gatt.connected || !washqBleCharacteristic) {
      washqBleDevice = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: THERMAL_SERVICES
      });
      const server = await washqBleDevice.gatt.connect();
      washqBleCharacteristic = null;

      for (let i = 0; i < THERMAL_SERVICES.length && !washqBleCharacteristic; i++) {
        try {
          const svc = await server.getPrimaryService(THERMAL_SERVICES[i]);
          const chars = await svc.getCharacteristics();
          const writable = chars.find(c => c.properties.writeWithoutResponse || c.properties.write);
          if (writable) washqBleCharacteristic = writable;
        } catch (e) {}
      }

      if (!washqBleCharacteristic) {
        throw new Error('No se encontró un servicio de impresión BLE compatible en este dispositivo.');
      }
    }

    const payload = buildEscPosReceiptBytes(order, getThermalPrinterWidth());
    const chunkSize = 100;
    for (let offset = 0; offset < payload.length; offset += chunkSize) {
      const chunk = payload.slice(offset, offset + chunkSize);
      if (washqBleCharacteristic.properties.writeWithoutResponse) {
        await washqBleCharacteristic.writeValueWithoutResponse(chunk);
      } else {
        await washqBleCharacteristic.writeValue(chunk);
      }
      await new Promise(r => setTimeout(r, 25));
    }

    if (typeof showToast === 'function') showToast('Ticket impreso directo vía Bluetooth (ESC/POS).', 'success');
  } catch (err) {
    if (err && err.name === 'NotFoundError') return; // Usuario canceló
    washqBleCharacteristic = null;
    console.error('[WashQ ESC/POS BLE]', err);
    if (typeof showToast === 'function') {
      showToast('No se pudo conectar vía Bluetooth BLE. Si tu impresora usa Bluetooth clásico en PC, prueba "Directo Serial (COM)" o el botón principal.', 'warning');
    }
  }
}
