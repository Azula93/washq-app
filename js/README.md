# WashQ Core Application (`js/`)

## Overview
Core browser runtime of the WashQ PWA. Provides default configuration and license tier definitions (`config.js`), formatting, HTML escaping, date/payment normalization, and UI feedback utilities (`utils.js`), multi-tenant persistence, PIN authentication, inactivity lock, and license sync (`state.js`), and application bootstrap, lazy view routing, keyboard shortcuts, and PWA/Service Worker lifecycle (`app.js`).

## Interface
- Configuration & Global State (`config.js`): `WASHQ_APP_VERSION` (`'v5.3.7'`), `WASHQ_BUILD_DATE` (`'27-Nov-2026'`), `WASHQ_CACHE_ID` (`'washq-v5.3.7-kodiquett'`), `DEFAULT_TENANTS`, `PLAN_TIERS`, `DEFAULT_CONFIG`, `DEFAULT_SERVICES`, `DEFAULT_WASHERS`, `DEFAULT_PAYMENT_METHODS`, `DEFAULT_EXPENSE_CATEGORIES`, `DEFAULT_ROLES`, `tenantsRegistry`, `activeTenant`, `selectedAuthRole`, `appState` `[config.js:PLAN_TIERS]` `[config.js:appState]`.
- Utilities (`utils.js`): `formatCOP(num)`, `escapeHtml(str)`, `showConfirmDialog(opts)`, `closeConfirmDialog(confirmed)`, `showToast(msg, type, duration)`, `window.alert`, `isOrderToday(o)`, `getExpenseTimestamp(e)`, `isExpenseToday(e)`, `isOrderCollected(o)`, `matchesPaymentMethod(orderPm, pm)`, `resolvePaymentMethodName(rawPm)`, `getPaymentMethodMeta(pm)`, `getWhatsAppLink(order)`, `isSedeSoloMotos()`, `focusSearch()`, `downloadCSV(csv, filename)` `[utils.js:escapeHtml]` `[utils.js:isExpenseToday]` `[utils.js:isOrderCollected]`.
- State, Auth & Licensing (`state.js`): `getActivePlan()`, `isMultiSedeEnabled()`, `checkSystemLicenseWithServer(userTriggered)`, `renderLicenseInfo()`, `getTenantStorageKey(tId)`, `initTenantsRegistry()`, `checkAuthRouteOrSession()`, `showAuthScreen()`, `quickLoginLastTenant()`, `submitTenantCode()`, `chooseTenantForLogin(tenantId)`, `loadTenantWashersForPicker(tenantId)`, `backToTenantStep()`, `selectLoginRole(roleId)`, `onAuthWasherSelectChange()`, `updateOperarioPinHint()`, `submitAuthLogin()`, `pressPinKey(digit)`, `deletePinKey()`, `clearPinKey()`, `executeLoginSuccess(...)`, `recordUserActivity()`, `startInactivityWatchdog()`, `checkInactivityTimeout()`, `triggerScreenLock()`, `pressLockPinKey(num)`, `clearLockPinKey()`, `backspaceLockPinKey()`, `submitUnlockPin()`, `unlockAndSwitchSession()`, `renderAdminSedesList()`, `deleteTenant(tenantId)`, `switchTenantDirect(targetTenantId)`, `logoutTenant()`, `openCreateTenantModal()`, `saveNewTenant()`, `createDefaultAppState(tenant)`, `loadFromStorage(tenantId)`, `saveToStorage()`, `seedInitialOrders()` `[state.js:submitTenantCode]` `[state.js:createDefaultAppState]` `[state.js:loadFromStorage]`.
- App Bootstrap & Routing (`app.js`): `setupEventListeners()`, `switchView(viewId)`, `updateSidebarActiveCounters()`, `renderAllViews()`, `initPwaInstallPrompt()`, `installPWA()`, `registerPwaServiceWorker()`, `updatePwaSyncStatus()`, `forcePwaCacheRefresh()` `[app.js:switchView]` `[app.js:renderAllViews]`.
- Child packages:
  - `components`: [./components/README.md](./components/README.md) - Modals/RBAC (`modals.js`), order CRUD & checkout (`orders.js`), and thermal POS ticket (`pos-ticket.js`).
  - `views`: [./views/README.md](./views/README.md) - Six operational views (`overview.js`, `patio.js`, `caja.js`, `comisiones.js`, `historial.js`, `settings.js`).

## Invariants
- License resolution fails closed to `PLAN_TIERS['express']` unless `localStorage['washq_license_info']` holds a valid plan or the tenant code is founder `'CALI-01'`; server `status === 'inactive'` blocks login and clears `washq_active_session` `[state.js:getActivePlan]` `[state.js:checkSystemLicenseWithServer]`.
- Multi-tenant isolation by `orgId`: `renderAdminSedesList`, `deleteTenant`, and `switchTenantDirect` strictly scope visibility and actions to tenants sharing `(activeTenant.orgId || activeTenant.code)` `[state.js:renderAdminSedesList]` `[state.js:deleteTenant]` `[state.js:switchTenantDirect]`.
- Tenant data is isolated per `washq_tenant_<tenantId>_db` key via `createDefaultAppState(tenant)`; legacy `washq_cali_db` is read as fallback only for `'cali-express'` and removed on save `[state.js:loadFromStorage]` `[state.js:saveToStorage]`.
- `isOrderCollected(o)` holds iff `o.status === 'entregado' || Boolean(o.paymentMethod)` `[utils.js:isOrderCollected]`.
- `F2` new-order shortcut is blocked when `#appShell` is hidden, `isScreenLocked` is true, or role is `'operario'`/`'lavador'` `[app.js:setupEventListeners]`.
- Service Worker is never registered on `localhost`, `127.0.0.1`, `[::1]`, or `file:`; existing SWs and caches are purged in local environments `[app.js:registerPwaServiceWorker]`.

## Side Effects
- Overrides `window.alert` to route through `showToast()` and registers global `keydown`, `#orderPlateInput` `input`, activity-tracking (`mousemove`, `mousedown`, `keydown`, `touchstart`, `scroll`), `DOMContentLoaded`, `online`/`offline`, `beforeinstallprompt`, and `appinstalled` listeners `[utils.js:window.alert]` `[state.js:window.addEventListener]` `[app.js:document.addEventListener]` `[app.js:initPwaInstallPrompt]`.
- Performs `GET /api/licenses?tenant=...` requests and reads/writes/deletes `localStorage` keys (`washq_tenants_registry`, `washq_active_session`, `washq_last_tenant_code`, `washq_license_info`, `washq_tenant_<id>_db`, `washq_cali_db`) `[state.js:checkSystemLicenseWithServer]` `[state.js:saveToStorage]`.
- Runs two 15-second `setInterval` timers (`inactivityWatchdogInterval` and `updateKanbanTimers`) and registers/unregisters `./sw.js?v=5.3.7` + Cache Storage `[state.js:startInactivityWatchdog]` `[app.js:registerPwaServiceWorker]`.

## Verification
- Run: `node --check js/config.js && node --check js/utils.js && node --check js/state.js && node --check js/app.js`
