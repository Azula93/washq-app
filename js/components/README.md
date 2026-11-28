# UI Components (`js/components/`)

## Overview
Provides WashQ's interactive operational components shared across views: role-switching and modal lifecycle management (`modals.js`), vehicle order intake, editing, deletion, and checkout (`orders.js`), and 58mm/80mm thermal POS ticket rendering (`pos-ticket.js`).

## Interface
- Role & Modal Control (`modals.js`): `openRolePinModal()`, `requestSwitchRole(roleId)`, `onRoleWasherSelectChange()`, `confirmSwitchToOperario()`, `verifyRolePin()`, `setRole(roleId, washerId, washerName)`, `applyRoleInterfaceRestrictions(roleId)`, `openModal(modalId)`, `closeModal(modalId)`, `closeAllModals()` `[modals.js:openRolePinModal]` `[modals.js:setRole]` `[modals.js:applyRoleInterfaceRestrictions]`.
- Order Lifecycle (`orders.js`): `openEditOrderModal(orderId)`, `syncEditOrderService()`, `saveOrderEdits()`, `deleteCurrentOrder()`, `deleteOrderById(orderId)`, `openNewOrderModal()`, `selectVehicleType(type, btn)`, `populateWashersDropdown()`, `submitNewOrder()`, `openCheckoutModal(orderId)`, `confirmCheckout()` `[orders.js:openNewOrderModal]` `[orders.js:submitNewOrder]` `[orders.js:confirmCheckout]`.
- Thermal Ticket (`pos-ticket.js`): `viewOrderTicket(orderId)` `[pos-ticket.js:viewOrderTicket]`.

## Invariants
- `confirmSwitchToOperario` requires a matching washer in `appState.washers` and exact match against `washer.pin || '1111'` `[modals.js:confirmSwitchToOperario]`.
- `verifyRolePin` validates against `activeTenant.adminPin` / `activeTenant.cajeroPin` (with fallback to `appState.roles` / `'1234'` / `'0000'`) `[modals.js:verifyRolePin]`.
- `applyRoleInterfaceRestrictions` restricts `operario`/`lavador` to `patio`, `comisiones`, and `historial` (hiding overview/caja/config navs, `#sidebarRunwayWidget`, `#btnAddNewWasher`, and `#btnHeaderQuickNew`), and restricts `cajero` from `config` and `#btnAddNewWasher` `[modals.js:applyRoleInterfaceRestrictions]`.
- `openNewOrderModal`, `openEditOrderModal`, and `deleteOrderById` block execution for roles `operario` and `lavador` `[orders.js:openNewOrderModal]` `[orders.js:openEditOrderModal]` `[orders.js:deleteOrderById]`.
- `submitNewOrder` requires trimmed plate length `>= 5` and a valid service, assigns a strictly increasing `ticketNumber` via `appState.nextTicketNumber`, calculates percentage or fixed commission, and initializes `status` to `'espera'` `[orders.js:submitNewOrder]`.
- `saveOrderEdits` requires non-empty plate and finite non-negative `price`/`commission`, and sets `order.completedAt = Date.now()` when transitioning to `'entregado'` without an existing timestamp `[orders.js:saveOrderEdits]`.
- `viewOrderTicket` escapes all dynamic fields via `escapeHtml()` and hides the print button when `getActivePlan().allowThermalPrinter === false` `[pos-ticket.js:viewOrderTicket]`.

## Side Effects
- Mutates `appState` (`currentRole`, `currentWasherId`, `currentWasherName`, `pendingRoleSwitch`, `selectedVehicleType`, `selectedServiceId`, `orders`, `nextTicketNumber`) and persists via `saveToStorage()` `[modals.js:setRole]` `[orders.js:submitNewOrder]` `[orders.js:confirmCheckout]`.
- Updates `localStorage['washq_active_session']` on role switch when an active session exists `[modals.js:setRole]`.
- Mutates modal overlays, header role display, navigation visibility, ticket HTML (`#printableTicketArea`), and triggers `renderAllViews()`, `showToast()`, `showConfirmDialog()`, and `setTimeout` focus/ticket hooks `[modals.js:applyRoleInterfaceRestrictions]` `[orders.js:submitNewOrder]` `[pos-ticket.js:viewOrderTicket]`.

## Verification
- Run: `node --check js/components/modals.js && node --check js/components/orders.js && node --check js/components/pos-ticket.js`
