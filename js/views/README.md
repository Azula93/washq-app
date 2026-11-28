# Application Views (`js/views/`)

## Overview
Implements the six primary WashQ dashboard views: executive KPIs and weekly bay matrix (`overview.js`), live 4-column Kanban bay board (`patio.js`), daily cash register, expenses, Excel, and WhatsApp reporting (`caja.js`), washer commission settlement and private washer view (`comisiones.js`), paginated searchable order history (`historial.js`), and business/tariff/payment/backup administration (`settings.js`).

## Interface
- Overview (`overview.js`): `currentOverviewPeriod`, `calculateTrendMetrics(period)`, `switchPeriod(btn, period)`, `renderOverview(period)`, `renderBayPerformanceCard(activeCount)` `[overview.js:renderOverview]`.
- Patio Kanban (`patio.js`): `isDeliveredToday(order)`, `renderKanban()`, `togglePatioFilter(mode)`, `createOrderCard(order)`, `getActionButtonsForOrder(order)`, `advanceOrderStatus(orderId, nextStatus)`, `updateKanbanTimers()` `[patio.js:renderKanban]`.
- Cash Register (`caja.js`): `renderCaja()`, `populateExpenseCategoriesDropdown(selectedCat)`, `openExpenseModal()`, `openEditExpenseModal(expId)`, `saveExpense()`, `deleteExpense(expId)`, `deleteExpenseFromModal()`, `openCategoryManagerModal()`, `renderCategoriesModalTable()`, `promptNewCategory()`, `addExpenseCategoryFromInput()`, `promptEditCategory(oldCat)`, `deleteCategory(cat)`, `renderExpenseCategoriesConfig()`, `exportCajaReportExcel()`, `exportCajaReportCSVFallback()`, `exportCajaReportCSV()`, `sendCajaReportWhatsApp()` `[caja.js:renderCaja]` `[caja.js:sendCajaReportWhatsApp]`.
- Commissions (`comisiones.js`): `renderWashers()`, `openNewWasherModal()`, `openEditWasherModal(wId)`, `saveWasher()`, `deleteWasher(wId)`, `deleteWasherFromModal()`, `toggleWasherActive(wId)`, `settleWasherCommission(wId, name, amount)` `[comisiones.js:renderWashers]` `[comisiones.js:settleWasherCommission]`.
- History (`historial.js`): `HISTORY_PAGE_SIZE` (`50`), `historyVisibleCount`, `renderHistory(filterText)`, `filterHistory()`, `loadMoreHistory()`, `resolvePaymentMethodName(rawPm)`, `exportHistoryExcel()`, `exportHistoryCSVFallback()`, `exportHistoryCSV()` `[historial.js:renderHistory]`.
- Settings (`settings.js`): `renderServicesConfig()`, `openNewServiceModal()`, `openEditServiceModal(sId)`, `saveServiceConfig()`, `deleteService(sId)`, `deleteServiceFromModal()`, `renderPaymentMethodsConfig()`, `promptNewPaymentMethod()`, `promptEditPaymentMethod(pmId)`, `deletePaymentMethod(pmId)`, `renderBusinessConfig()`, `saveBusinessConfig()`, `exportBackupJSON()`, `importBackupJSON(event)`, `resetDemoData()` `[settings.js:saveBusinessConfig]` `[settings.js:importBackupJSON]`.

## Invariants
- `renderCaja`, `exportCajaReportExcel`, and `sendCajaReportWhatsApp` strictly include only today's collected orders (`isOrderToday(o) && isOrderCollected(o)`) and today's expenses (`isExpenseToday(e)`) `[caja.js:renderCaja]` `[caja.js:sendCajaReportWhatsApp]`.
- `calculateTrendMetrics` filters orders by `isOrderCollected(o)` and expenses via `getExpenseTimestamp(e)` `[overview.js:calculateTrendMetrics]`.
- `saveExpense` requires non-empty description and finite `amount > 0`; `saveServiceConfig` requires non-empty name, finite `price > 0`, `duration > 0`, `commVal >= 0`, and `commVal <= 100` for `'porcentaje'` `[caja.js:saveExpense]` `[settings.js:saveServiceConfig]`.
- Washer CRUD in `comisiones.js` is restricted to `appState.currentRole === 'admin'`, requires 4-digit numeric PIN (`/^\d{4}$/`), and enforces `plan.maxWashers` on creation; pending commissions count only `status === 'entregado' && !o.commissionSettledAt` `[comisiones.js:saveWasher]` `[comisiones.js:renderWashers]`.
- `renderHistory` paginates to `historyVisibleCount` (step `50`) and hides edit/delete controls for `operario`/`lavador` `[historial.js:renderHistory]`.
- `importBackupJSON` validates `Array.isArray(parsed.services) && Array.isArray(parsed.orders)` and preserves the active `tenantId` and `currentRole` `[settings.js:importBackupJSON]`.

## Side Effects
- Mutates DOM across all 6 view containers and binds click listeners for category management and commission settlement `[caja.js:renderCaja]` `[comisiones.js:renderWashers]` `[patio.js:renderKanban]`.
- Mutates `appState` (`orders`, `expenses`, `expenseCategories`, `washers`, `services`, `paymentMethods`, `config`, `patioFilter`), persists via `saveToStorage()`, and updates `localStorage['washq_tenants_registry']` on `saveBusinessConfig` `[settings.js:saveBusinessConfig]`.
- Triggers file downloads (`.xlsx` via SheetJS `XLSX.writeFile`, `.csv` via `downloadCSV`, `.json` via `Blob`/`ObjectURL`), opens external `https://wa.me/` tabs, and removes `'washq_cali_db'` + `getTenantStorageKey(appState.tenantId)` from `localStorage` before reloading on `resetDemoData` `[caja.js:exportCajaReportExcel]` `[caja.js:sendCajaReportWhatsApp]` `[settings.js:exportBackupJSON]` `[settings.js:resetDemoData]`.

## Verification
- Run: `node --check js/views/caja.js && node --check js/views/comisiones.js && node --check js/views/historial.js && node --check js/views/overview.js && node --check js/views/patio.js && node --check js/views/settings.js`
