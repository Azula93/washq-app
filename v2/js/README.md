# Marketing Site Scripts (`v2/js/`)

## Overview
Client-side interactivity for the static Kodiquett commercial landing pages (`v2/*.html`), handling WhatsApp/email contact links, desktop/mobile navigation, Salud vs. WashQ preview and pricing switchers, FAQ accordion, interactive odontogram demo, and patio demo timers.

## Interface
- `KODIQUETT_CONFIG` `[main.js:KODIQUETT_CONFIG]`: Contact config (`email`, `whatsappNumber`, `messages` for `general`, `salud`, `wash`, `custom`).
- Initializers `[main.js:DOMContentLoaded]`: `bindWhatsAppLinks()`, `initNavDropdown()`, `initMobileMenu()`, `initDashboardSwitcher()`, `initPricingSwitcher()`, `initFaqAccordion()`, `initInteractiveOdontogram()`, `initPatioTimers()`.

## Invariants
- Unknown `[data-wa]` keys fall back to `KODIQUETT_CONFIG.messages.general`; `whatsappNumber` is stripped to digits; `mailto:` is applied only to `<a>` elements `[main.js:bindWhatsAppLinks]`.
- Each UI initializer early-returns safely when its target DOM elements are absent on a given page `[main.js:initNavDropdown]` `[main.js:initMobileMenu]` `[main.js:initDashboardSwitcher]` `[main.js:initPricingSwitcher]` `[main.js:initInteractiveOdontogram]` `[main.js:initPatioTimers]`.
- Mobile drawer traps `Tab`/`Shift+Tab` focus while `.is-open` and auto-closes at `(min-width: 961px)` `[main.js:initMobileMenu]`.
- FAQ accordion allows at most one `.faq-item.is-open` at a time; dashboard and pricing tab/view pairs remain mutually exclusive `[main.js:initFaqAccordion]` `[main.js:initDashboardSwitcher]` `[main.js:initPricingSwitcher]`.
- Odontogram defaults `currentTool` to `'resina'`, seeds findings on teeth `15, 14, 13, 23, 42`, and resets a tooth to `'sano'` on repeat click `[main.js:initInteractiveOdontogram]`.

## Side Effects
- Registers `DOMContentLoaded`, `click`, `keydown`, and `matchMedia` listeners `[main.js:DOMContentLoaded]` `[main.js:initMobileMenu]`.
- Mutates DOM classes, ARIA attributes, `href`/`textContent`/`innerHTML`, inserts `#mobileNavBackdrop`, toggles `document.body.style.overflow`, and runs a 1000ms `setInterval` on `[data-timer-seconds]` `[main.js:initMobileMenu]` `[main.js:initInteractiveOdontogram]` `[main.js:initPatioTimers]`.

## Verification
- Run: `node --check v2/js/main.js`
