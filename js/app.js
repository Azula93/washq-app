/**
 * WashQ / KodiQuett — Inicializador Principal y Enrutador
 * Conecta los eventos del sistema, teclado (F2), navegación entre vistas y PWA.
 */

    function setupEventListeners() {
      window.addEventListener('keydown', (e) => {
        if (e.key === 'F2') {
          e.preventDefault();
          const shell = document.getElementById('appShell');
          const isOperario = appState.currentRole === 'operario' || appState.currentRole === 'lavador';
          if (!shell || shell.style.display === 'none' || isScreenLocked || isOperario) return;
          openNewOrderModal();
        }
        if (e.key === 'Escape') {
          closeAllModals();
        }
      });

      const plateInput = document.getElementById('orderPlateInput');
      if (plateInput) {
        plateInput.addEventListener('input', (e) => {
          let raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
          let formatted = raw;
          if (raw.length > 3) {
            formatted = raw.slice(0, 3) + '-' + raw.slice(3, 6);
          }
          e.target.value = formatted;

          const badge = document.getElementById('orderPlateDetectedBadge');

          // Si la sede actual es exclusiva de motos, siempre permanece en moto
          if (typeof isSedeSoloMotos === 'function' && isSedeSoloMotos()) {
            if (appState.selectedVehicleType !== 'moto') {
              selectVehicleType('moto');
            }
            if (badge) {
              badge.textContent = 'Exclusivo Motos';
              badge.style.display = 'inline-block';
              badge.style.background = '#FEF3C7';
              badge.style.color = '#D97706';
            }
            return;
          }

          // Si la sede actual es exclusiva de carros, nunca cambia a moto
          if (typeof isSedeSoloCarros === 'function' && isSedeSoloCarros()) {
            if (appState.selectedVehicleType === 'moto') {
              selectVehicleType('carro');
            }
            if (badge) {
              badge.textContent = 'Exclusivo Carros';
              badge.style.display = 'inline-block';
              badge.style.background = '#EFF6FF';
              badge.style.color = '#2563EB';
            }
            return;
          }

          // Auto-detección por formato de placa en Colombia:
          // Placa de Moto: 3 letras + 2 números + 1 letra (ej: ABC-12D, KTF-89F, WXQ-45E).
          // En Colombia ningún carro particular ni público termina en letra.
          // Por tanto, si tiene 5 o más caracteres, contiene números y el último caracter es una letra: es 100% MOTO.
          const isMotoPlate = raw.length >= 5 && /[0-9]+[A-Z]$/.test(raw);
          const isCarPlate = raw.length === 6 && /^[A-Z]{3}[0-9]{3}$/.test(raw);

          if (isMotoPlate) {
            if (badge) {
              badge.textContent = 'Moto detectada';
              badge.style.display = 'inline-block';
              badge.style.background = '#FEF3C7';
              badge.style.color = '#D97706';
            }
            if (appState.selectedVehicleType !== 'moto') {
              selectVehicleType('moto');
              if (typeof showToast === 'function') {
                showToast('Tipo detectado: Moto', 'info', 1400);
              }
            }
          } else if (isCarPlate) {
            if (badge) {
              badge.textContent = 'Carro detectado';
              badge.style.display = 'inline-block';
              badge.style.background = '#EFF6FF';
              badge.style.color = '#2563EB';
            }
            if (appState.selectedVehicleType === 'moto') {
              selectVehicleType('carro');
              if (typeof showToast === 'function') {
                showToast('Tipo detectado: Carro', 'info', 1400);
              }
            }
          } else {
            if (badge && raw.length < 5) {
              badge.style.display = 'none';
            }
          }
        });
      }
    }

    function switchView(viewId) {
      const plan = typeof getActivePlan === 'function' ? getActivePlan() : { allowOverview: true };
      const role = appState.currentRole;
      const isOperario = role === 'operario' || role === 'lavador';
      if (isOperario && (viewId === 'caja' || viewId === 'config' || viewId === 'overview')) {
        viewId = 'patio';
      } else if (role === 'cajero' && viewId === 'config') {
        viewId = 'patio';
      }
      if (viewId === 'overview' && plan.allowOverview === false) {
        viewId = 'patio';
      }

      document.querySelectorAll('.view-container').forEach(el => el.classList.remove('active'));
      document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
      document.querySelectorAll('.mob-nav-btn').forEach(el => el.classList.remove('active'));

      const targetView = document.getElementById('view-' + viewId);
      const targetNav = document.getElementById('nav-' + viewId);
      const targetMobNav = document.getElementById('mob-nav-' + viewId);

      if (targetView) targetView.classList.add('active');
      if (targetNav) targetNav.classList.add('active');
      if (targetMobNav) targetMobNav.classList.add('active');

      const headings = {
        'overview': 'Resumen General',
        'patio': 'Zona de Lavado',
        'caja': 'Ingresos y Gastos',
        'comisiones': isOperario ? 'Mis Ganancias del Día' : 'Comisiones de Operarios',
        'historial': 'Historial de Vehículos',
        'config': 'Configuración'
      };
      const headingEl = document.getElementById('viewMainHeading');
      if (headingEl) headingEl.textContent = headings[viewId] || 'WashQ';
      renderAllViews();
    }

    function updateSidebarActiveCounters() {
      const activePatioOrders = (appState.orders || []).filter(o => !o.deleted && (o.status === 'espera' || o.status === 'lavando'));
      const activeCount = activePatioOrders.length;
      const badgeEl = document.getElementById('badgeActivePatio');
      const capEl = document.getElementById('sidebarPatioCapacity');
      if (badgeEl) badgeEl.textContent = activeCount;
      if (capEl) capEl.innerHTML = `${Math.min(100, activeCount * 20)}% <small>(${activeCount} bahías)</small>`;
    }

    function renderAllViews() {
      updateSidebarActiveCounters();
      const activeEl = document.querySelector('.view-container.active');
      const activeViewId = activeEl ? activeEl.id.replace('view-', '') : 'overview';

      if (activeViewId === 'overview') {
        if (window.WashQBundles && window.WashQBundles.pro && typeof window.WashQBundles.pro.renderOverview === 'function') {
          window.WashQBundles.pro.renderOverview();
        } else {
          switchView('patio');
          return;
        }
      } else if (activeViewId === 'patio') {
        renderKanban();
      } else if (activeViewId === 'caja') {
        renderCaja();
      } else if (activeViewId === 'comisiones') {
        renderWashers();
      } else if (activeViewId === 'historial') {
        const searchInput = document.getElementById('historySearchInput');
        renderHistory(searchInput ? searchInput.value : '');
      } else if (activeViewId === 'config') {
        renderServicesConfig();
        renderBusinessConfig();
        renderPaymentMethodsConfig();
        renderExpenseCategoriesConfig();
      } else {
        if (window.WashQBundles && window.WashQBundles.pro && typeof window.WashQBundles.pro.renderOverview === 'function') {
          window.WashQBundles.pro.renderOverview();
        } else {
          switchView('patio');
          return;
        }
      }
    }


    // ================= SOPORTE PWA (INSTALACIÓN & SERVICE WORKER) =================
    let deferredPwaPrompt = null;

    function initPwaInstallPrompt() {
      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        deferredPwaPrompt = e;
        const installBtn = document.getElementById('btnPwaInstall');
        if (installBtn) installBtn.style.display = 'inline-flex';
      });

      window.addEventListener('appinstalled', () => {
        console.log('WashQ PWA instalada exitosamente en el sistema');
        deferredPwaPrompt = null;
        const installBtn = document.getElementById('btnPwaInstall');
        if (installBtn) installBtn.style.display = 'none';
      });
    }

    function installPWA() {
      if (deferredPwaPrompt) {
        deferredPwaPrompt.prompt();
        deferredPwaPrompt.userChoice.then((choiceResult) => {
          if (choiceResult.outcome === 'accepted') {
            console.log('El usuario aceptó instalar WashQ');
          }
          deferredPwaPrompt = null;
          const installBtn = document.getElementById('btnPwaInstall');
          if (installBtn) installBtn.style.display = 'none';
        });
      } else {
        if (typeof showConfirmDialog === 'function') {
          showConfirmDialog({
            title: 'Instalar WashQ en tu dispositivo',
            message: '• Android / Chrome: Menú (3 puntos) → "Instalar aplicación".\n• iPhone / Safari: Botón Compartir → "Añadir a la pantalla de inicio".\n• PC / Windows: Icono de instalación en la barra de direcciones.',
            confirmText: 'Entendido',
            cancelText: 'Cerrar',
            type: 'primary'
          });
        } else {
          showToast('Usa el menú del navegador → "Instalar aplicación" o "Añadir a pantalla de inicio".', 'info', 6000);
        }
      }
    }

    function registerPwaServiceWorker() {
      const isLocalHost = Boolean(
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.hostname === '[::1]' ||
        window.location.protocol === 'file:'
      );

      if (isLocalHost) {
        console.log('🛠️ [WashQ Dev] Modo Local detectado: Service Worker desactivado para reflejar cambios en tiempo real sin caché.');
        if ('serviceWorker' in navigator) {
          navigator.serviceWorker.getRegistrations().then(regs => {
            regs.forEach(r => r.unregister());
          });
        }
        if ('caches' in window) {
          caches.keys().then(keys => keys.filter(k => k !== 'washq-bundles-v1').forEach(k => caches.delete(k)));
        }
        return;
      }

      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('./sw.js?v=6.6.2')
          .then((reg) => {
            console.log('[WashQ PWA] Service Worker registrado en alcance:', reg.scope);
            reg.update();
            updatePwaSyncStatus();
            reg.addEventListener('updatefound', () => {
              const newWorker = reg.installing;
              if (newWorker) {
                newWorker.addEventListener('statechange', () => {
                  if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                    console.log('[WashQ] Nueva versión instalada y lista para aplicar.');
                    if (typeof showToast === 'function') {
                      showToast('Nueva versión de WashQ lista. Recarga la app cuando termines tu operación actual.', 'info', 7000);
                    }
                  }
                });
              }
            });
          })
          .catch((err) => {
            console.log('Aviso: Service Worker no activo (común en modo file:// local):', err);
            updatePwaSyncStatus();
          });
      }
    }

    function updatePwaSyncStatus() {
      const version = typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.6.2';
      const buildDate = typeof WASHQ_BUILD_DATE !== 'undefined' ? WASHQ_BUILD_DATE : '';
      const cacheId = typeof WASHQ_CACHE_ID !== 'undefined' ? WASHQ_CACHE_ID : 'washq-core-v6.6.2';

      const badgeVer = document.getElementById('badgeAppVersion');
      const lblCurVer = document.getElementById('lblCurrentAppVersion');
      const lblCache = document.getElementById('lblActiveCacheVersion');
      const footerVer = document.getElementById('footerAppVersion');

      if (badgeVer) badgeVer.textContent = version;
      if (lblCurVer) lblCurVer.textContent = buildDate ? `${version} (${buildDate})` : version;
      if (lblCache) lblCache.textContent = cacheId;
      if (footerVer) footerVer.textContent = version;

      const pill = document.getElementById('pwaSyncStatusPill');
      const dot = document.getElementById('pwaSyncStatusDot');
      const text = document.getElementById('pwaSyncStatusText');
      if (!pill || !dot || !text) return;

      const isLocalHost = Boolean(
        window.location.hostname === 'localhost' ||
        window.location.hostname === '127.0.0.1' ||
        window.location.hostname === '[::1]' ||
        window.location.protocol === 'file:'
      );

      if (!navigator.onLine) {
        text.textContent = 'Sin conexión (Modo local)';
        pill.style.color = '#B45309';
        pill.style.background = '#FEF3C7';
        pill.style.borderColor = '#F59E0B';
        dot.style.background = '#D97706';
        return;
      }

      if (isLocalHost) {
        text.textContent = 'En línea (Local)';
        pill.style.color = 'var(--status-success)';
        pill.style.background = 'var(--status-success-bg)';
        pill.style.borderColor = 'var(--status-success)';
        dot.style.background = 'var(--status-success)';
        return;
      }

      const hasSwController = 'serviceWorker' in navigator && Boolean(navigator.serviceWorker.controller);
      text.textContent = hasSwController ? 'App Sincronizada' : 'En línea';
      pill.style.color = 'var(--status-success)';
      pill.style.background = 'var(--status-success-bg)';
      pill.style.borderColor = 'var(--status-success)';
      dot.style.background = 'var(--status-success)';
    }

    async function forcePwaCacheRefresh() {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (typeof showToast === 'function') {
          showToast('Sin conexión a internet: conéctate primero para actualizar sin perder el modo offline.', 'warning', 6000);
        }
        return;
      }
      const version = typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.6.2';
      const confirmed = typeof showConfirmDialog === 'function'
        ? await showConfirmDialog({
            title: '¿Forzar actualización de WashQ?',
            message: `Se limpiará la caché del núcleo offline para descargar la última versión oficial ${version}.`,
            confirmText: 'Actualizar Ahora',
            cancelText: 'Cancelar',
            type: 'primary'
          })
        : true;
      if (!confirmed) return;
      if ('caches' in window) {
        caches.keys().then(function(names) {
          // Preservar washq-bundles-v1 para no perder módulos offline si hay conexión débil
          return Promise.all(
            names
              .filter(name => name !== 'washq-bundles-v1')
              .map(name => caches.delete(name))
          );
        }).then(function() {
          if ('serviceWorker' in navigator) {
            navigator.serviceWorker.getRegistrations().then(function(registrations) {
              return Promise.all(registrations.map(r => r.unregister()));
            }).then(function() {
              window.location.href = window.location.pathname + '?v=' + Date.now();
            });
          } else {
            window.location.href = window.location.pathname + '?v=' + Date.now();
          }
        }).catch(function() {
          window.location.href = window.location.pathname + '?v=' + Date.now();
        });
      } else {
        window.location.href = window.location.pathname + '?v=' + Date.now();
      }
    }

// Inicialización de la aplicación al cargar el DOM
document.addEventListener('DOMContentLoaded', async () => {
  setupEventListeners();
  if (typeof initStorage === 'function') {
    await initStorage();
  }
  await checkAuthRouteOrSession();
  initPwaInstallPrompt();
  registerPwaServiceWorker();
  updatePwaSyncStatus();

  window.addEventListener('online', updatePwaSyncStatus);
  window.addEventListener('offline', updatePwaSyncStatus);

  // Actualizador de cronómetros en patio cada 15 segundos
  setInterval(() => {
    updateKanbanTimers();
  }, 15000);
});
