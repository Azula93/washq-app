/**
 * WashQ / KodiQuett — Helper compartido de Supabase PostgREST (cero dependencias)
 * Soporta tanto claves legacy JWT (service_role) como nuevas claves opacas (sb_secret_...).
 */

function getSupabaseConfig() {
  const rawUrl = (process.env.SUPABASE_URL || process.env.supabase_url || '').trim();
  const url = rawUrl.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  const key = (
    process.env.SUPABASE_SECRET_KEY ||
    process.env.supabase_secret_key ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.supabase_service_role_key ||
    process.env.SUPABASE_KEY ||
    ''
  ).trim();
  const licensesTable = (process.env.SUPABASE_LICENSES_TABLE || 'washq_licenses').trim();
  if (!url || !key) return null;
  return { url, key, licensesTable };
}

async function supabaseFetch(cfg, tableName, queryPath = '', options = {}) {
  const endpoint = `${cfg.url}/rest/v1/${encodeURIComponent(tableName)}${queryPath}`;
  const isOpaqueSbKey = cfg.key.startsWith('sb_secret_') || cfg.key.startsWith('sb_publishable_');
  const headers = {
    'apikey': cfg.key,
    ...(isOpaqueSbKey ? {} : { 'Authorization': `Bearer ${cfg.key}` }),
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const resp = await fetch(endpoint, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });

  const text = await resp.text();
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  }

  if (!resp.ok) {
    const msg = (json && (json.message || json.error || json.hint)) || `Supabase HTTP ${resp.status}`;
    const err = new Error(msg);
    err.status = resp.status;
    err.code = json && json.code;
    throw err;
  }
  return json;
}

module.exports = {
  getSupabaseConfig,
  supabaseFetch
};
