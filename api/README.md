# API (`api/`)

## Overview
Serverless and local HTTP API package managing WashQ tenant licensing, plan tiers (`express`, `pro`, `elite`), per-tenant PINs, and multi-branch organization grouping (`orgId`). Operates with zero external dependencies using native `fetch` against Supabase PostgREST when configured, with automatic atomic JSON file fallback (`data/licenses.json`) for offline/local execution.

## Interface
- `module.exports(req, res)` `[licenses.js:module.exports]`: Async HTTP handler supporting:
  - `OPTIONS` → `200` CORS preflight.
  - `GET ?tenant=<code>` → Public tenant license, plan limits (`maxTenants`, `maxWashers`), status, PINs, and `orgId` lookup.
  - `GET` (authenticated via `Authorization: Bearer <key>`) → Master listing of all tenants, `storageMode` (`supabase` | `local_file`), and plan stats.
  - `POST` (authenticated via `Authorization: Bearer <key>` or `body.masterKey`) → Dispatches `body.action` in `{'createTenant', 'updatePlan', 'editTenant', 'deleteTenant'}` (`400` for unrecognized actions; `405` for unsupported HTTP methods).
- Environment configuration `[licenses.js:getSupabaseConfig]` `[licenses.js:module.exports]`: `SUPABASE_URL` / `supabase_url`, `SUPABASE_SECRET_KEY` / `supabase_secret_key` / `SUPABASE_SERVICE_ROLE_KEY` / `supabase_service_role_key` / `SUPABASE_KEY`, `SUPABASE_LICENSES_TABLE` (default `'washq_licenses'`), `MASTER_ADMIN_KEY` / `master_admin_key`, `ALLOWED_ORIGIN`, `VERCEL`, `NODE_ENV`.

## Invariants
- In production (`VERCEL` or `NODE_ENV === 'production'`), `MASTER_ADMIN_KEY` is mandatory; missing key returns `503` `[licenses.js:module.exports]`. Outside production, falls back to `MASTER_KEY_DEV_FALLBACK` (`'kodi2026'`) `[licenses.js:MASTER_KEY_DEV_FALLBACK]`.
- Master `GET` (without `?tenant`) and all `POST` actions require exact match against `masterSecret` (`403` otherwise) `[licenses.js:extractMasterKey]`.
- `supabase` repository mode is selected if and only if both `url` and `key` are non-empty; otherwise `local_file` mode reads/writes `data/licenses.json` `[licenses.js:createRepository]`.
- `supabaseFetch` sends `'apikey'` and omits `'Authorization: Bearer'` for opaque `sb_secret_*` / `sb_publishable_*` keys `[licenses.js:supabaseFetch]`.
- Tenant codes are trimmed and uppercased; `createTenant` requires non-empty unique `code` and `name` (`400`); `editTenant` rejects colliding `newCode` (`400`); `updatePlan`/`editTenant`/`deleteTenant` return `404` for unknown codes `[licenses.js:module.exports]`.
- Valid plans are `{'express', 'pro', 'elite'}` with limits `maxTenants = (plan === 'elite' ? 999 : 1)` and `maxWashers = (plan === 'express' ? 5 : 999)`; `createTenant` defaults omitted/invalid `body.plan` to `'elite'`, whereas unregistered `GET ?tenant` fails closed to `plan: 'express'`, `status: 'unregistered'` `[licenses.js:module.exports]`.
- `adminPin` and `cajeroPin` are validated against `/^\d{4}$/` in `createTenant` and `editTenant` `[licenses.js:module.exports]` (with fallback defaults `'1234'` / `'0000'` and `orgId` defaulting to `code` in `[licenses.js:rowToTenant]` `[licenses.js:tenantToRow]`).
- `Access-Control-Allow-Origin` is emitted only when `ALLOWED_ORIGIN` is non-empty `[licenses.js:module.exports]`.

## Side Effects
- Performs outbound HTTP `fetch` (`GET`, `POST`, `PATCH`, `DELETE`) to `${cfg.url}/rest/v1/${table}` in Supabase mode `[licenses.js:supabaseFetch]`.
- Reads `data/licenses.json` (cached by `mtimeMs`) and atomically writes `data/licenses.json.tmp` → `renameSync` in local mode `[licenses.js:loadLocalStore]` `[licenses.js:saveLocalStore]`.
- Mutates module-scoped `memoryStore` / `lastLoadedMtimeMs`, sets HTTP response headers/status/body, and logs warnings/errors via `console.warn` / `console.error` `[licenses.js:module.exports]`.

## Verification
- Run: `node --check api/licenses.js`
