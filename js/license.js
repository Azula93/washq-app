/**
 * WashQ / KodiQuett — Verificador Criptográfico de Licencias Offline (ECDSA P-256)
 * Verifica tokens firmados por api/licenses.js mediante Web Crypto API (IEEE P1363)
 * y gestiona el identificador único del dispositivo y hashing SHA-256 de PINs.
 */

const WASHQ_LICENSE_PUB_JWK = {
  kty: 'EC',
  x: 'cz4VZBgjZig0_4Y1d1gvC9bDdDwGKOVqX3dE4sB3enI',
  y: 'kNhycyjm-URw4xgoEJJaawIBVI433UNkQxJ5g5p1vyc',
  crv: 'P-256'
};

let washqCryptoPubKeyPromise = null;
let verifiedLicenseState = null; // { code, orgId, plan, washType, name, deviceId, maxDevices, maxTenants, seq, token }

function getOrCreateDeviceId() {
  const key = 'washq_device_id';
  try {
    let id = localStorage.getItem(key);
    if (id && id.length >= 6) return id;
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      id = 'dev_' + crypto.randomUUID();
    } else {
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
    }
    localStorage.setItem(key, id);
    if (typeof idbSetSystem === 'function') idbSetSystem('device_id', id);
    return id;
  } catch (e) {
    return 'dev_fallback_' + Date.now().toString(36);
  }
}

function getDeviceLabel() {
  try {
    const ua = navigator.userAgent || '';
    let os = 'Equipo';
    if (/Android/i.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = 'Navegador';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome';
    else if (/Safari\//i.test(ua)) browser = 'Safari';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';

    return `${browser} / ${os}`.slice(0, 60);
  } catch (e) {
    return 'Navegador';
  }
}

function base64UrlToUint8Array(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + '='.repeat(padLen));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function getLicenseCryptoPublicKey() {
  if (!washqCryptoPubKeyPromise) {
    washqCryptoPubKeyPromise = crypto.subtle.importKey(
      'jwk',
      WASHQ_LICENSE_PUB_JWK,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
  }
  return washqCryptoPubKeyPromise;
}

async function verifySignedLicense(token, expectedCode) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, error: 'INVALID_FORMAT' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) return { valid: false, error: 'INVALID_FORMAT' };
  const [payloadB64, sigB64] = parts;

  try {
    const sigBytes = base64UrlToUint8Array(sigB64);
    if (sigBytes.length !== 64) {
      return { valid: false, error: 'INVALID_SIGNATURE_LENGTH' };
    }
    const pubKey = await getLicenseCryptoPublicKey();
    const dataBytes = new TextEncoder().encode(payloadB64);
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      pubKey,
      sigBytes,
      dataBytes
    );
    if (!ok) {
      return { valid: false, error: 'INVALID_SIGNATURE' };
    }
    const payloadJson = new TextDecoder().decode(base64UrlToUint8Array(payloadB64));
    const payload = JSON.parse(payloadJson);
    if (!payload || !payload.code || !payload.plan || !PLAN_TIERS[payload.plan]) {
      return { valid: false, error: 'INVALID_PAYLOAD' };
    }
    const localDeviceId = getOrCreateDeviceId();
    if (payload.deviceId && payload.deviceId !== localDeviceId) {
      return { valid: false, error: 'DEVICE_MISMATCH' };
    }
    if (expectedCode && String(payload.code).toUpperCase() !== String(expectedCode).toUpperCase()) {
      return { valid: false, error: 'TENANT_MISMATCH' };
    }
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, error: 'VERIFY_ERROR' };
  }
}

async function applyVerifiedLicenseToken(token, expectedCode) {
  const result = await verifySignedLicense(token, expectedCode);
  if (!result.valid) {
    verifiedLicenseState = null;
    return result;
  }
  verifiedLicenseState = { ...result.payload, token };
  const normCode = String(result.payload.code).toUpperCase();
  try {
    const storageKey = 'washq_signed_license_' + normCode;
    localStorage.setItem(storageKey, token);
  } catch (e) {}
  if (typeof idbSetSystem === 'function') {
    idbSetSystem('signed_license_' + normCode, token);
  }
  return result;
}

async function hydrateVerifiedLicenseForCode(code) {
  const normCode = String(code || '').trim().toUpperCase();
  if (!normCode) {
    verifiedLicenseState = null;
    return { valid: false, error: 'NO_CODE' };
  }
  try {
    let token = localStorage.getItem('washq_signed_license_' + normCode);
    if (!token && typeof idbGetSystem === 'function') {
      token = await idbGetSystem('signed_license_' + normCode);
      if (token) {
        try { localStorage.setItem('washq_signed_license_' + normCode, token); } catch (e) {}
      }
    }
    if (!token) {
      verifiedLicenseState = null;
      return { valid: false, error: 'NO_TOKEN' };
    }
    return await applyVerifiedLicenseToken(token, normCode);
  } catch (e) {
    verifiedLicenseState = null;
    return { valid: false, error: 'STORAGE_ERROR' };
  }
}

function getVerifiedLicenseToken(code) {
  const normCode = String(code || '').trim().toUpperCase();
  if (verifiedLicenseState && String(verifiedLicenseState.code).toUpperCase() === normCode) {
    return verifiedLicenseState.token || '';
  }
  try {
    return localStorage.getItem('washq_signed_license_' + normCode) || '';
  } catch (e) {
    return '';
  }
}

async function hashPinClient(code, pin) {
  const normCode = String(code || '').trim().toUpperCase();
  const normPin = String(pin || '').trim();
  const input = new TextEncoder().encode(`${normCode}:washq:${normPin}`);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

// ============================================================================
// CARGADOR AUTENTICADO DE BUNDLES POR PLAN (TURBO / FULL) + CACHÉ OFFLINE
// ============================================================================
const WASHQ_BUNDLES_CACHE = 'washq-bundles-v1';
window.WashQBundles = window.WashQBundles || {};
window.__washqBundlesLoaded = window.__washqBundlesLoaded || {};

async function purgeAuthorizedBundles() {
  try {
    if ('caches' in window) {
      await caches.delete(WASHQ_BUNDLES_CACHE);
    }
  } catch (e) {}
  window.WashQBundles = {};
  window.__washqBundlesLoaded = {};
}

function executeBundleCode(tier, jsText) {
  return new Promise((resolve, reject) => {
    if (window.__washqBundlesLoaded[tier]) {
      resolve(true);
      return;
    }
    const blob = new Blob([jsText], { type: 'application/javascript; charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const script = document.createElement('script');
    script.src = url;
    script.async = false;
    script.onload = () => {
      URL.revokeObjectURL(url);
      window.__washqBundlesLoaded[tier] = true;
      resolve(true);
    };
    script.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err || new Error('Error ejecutando bundle ' + tier));
    };
    document.head.appendChild(script);
  });
}

async function fetchAndCacheTierBundle(tier, token) {
  const version = typeof WASHQ_APP_VERSION !== 'undefined' ? WASHQ_APP_VERSION : 'v6.6.0';
  const cacheKeyUrl = `/__washq_bundle/${tier}?v=${encodeURIComponent(version)}`;

  // 1. Intentar leer desde washq-bundles-v1 (arranque instantáneo offline)
  if ('caches' in window) {
    try {
      const cache = await caches.open(WASHQ_BUNDLES_CACHE);
      let cachedResp = await cache.match(cacheKeyUrl);
      // Fallback offline: si subió la versión y no hay red, usar la última copia cacheada del mismo tier
      if ((!cachedResp || !cachedResp.ok) && typeof navigator !== 'undefined' && navigator.onLine === false) {
        const keys = await cache.keys();
        const prefix = `/__washq_bundle/${tier}?v=`;
        const matchKey = keys.reverse().find(req => req.url && req.url.includes(prefix));
        if (matchKey) cachedResp = await cache.match(matchKey);
      }
      if (cachedResp && cachedResp.ok) {
        const jsText = await cachedResp.text();
        if (jsText && jsText.length > 20) {
          await executeBundleCode(tier, jsText);
          return { ok: true, fromCache: true };
        }
      }
    } catch (e) {}
  }

  // 2. Descargar desde servidor con token ECDSA firmado
  if (!token) return { ok: false, errorCode: 'NO_TOKEN' };
  const resp = await fetch(`/api/bundle?tier=${encodeURIComponent(tier)}&v=${encodeURIComponent(version)}`, {
    method: 'GET',
    headers: { 'X-WashQ-License': token },
    cache: 'no-store'
  });

  if (resp.status === 403 || resp.status === 401) {
    const errJson = await resp.json().catch(() => ({}));
    return { ok: false, status: resp.status, errorCode: errJson.errorCode || 'FORBIDDEN', error: errJson.error };
  }
  if (!resp.ok) {
    return { ok: false, status: resp.status, errorCode: 'FETCH_ERROR' };
  }

  const jsText = await resp.text();
  if (!jsText || jsText.length < 20) {
    return { ok: false, errorCode: 'EMPTY_BUNDLE' };
  }

  // Guardar en caché separada washq-bundles-v1 y limpiar versiones antiguas de ese tier
  if ('caches' in window) {
    try {
      const cache = await caches.open(WASHQ_BUNDLES_CACHE);
      const keys = await cache.keys();
      await Promise.all(
        keys
          .filter(req => req.url.includes(`/__washq_bundle/${tier}`))
          .map(req => cache.delete(req))
      );
      await cache.put(cacheKeyUrl, new Response(jsText, {
        status: 200,
        headers: { 'Content-Type': 'application/javascript; charset=utf-8' }
      }));
    } catch (e) {}
  }

  await executeBundleCode(tier, jsText);
  return { ok: true, fromCache: false };
}

async function loadAuthorizedBundles(planId, token) {
  const requiredTiers = planId === 'elite'
    ? ['pro', 'elite']
    : (planId === 'pro' ? ['pro'] : []);

  const hadLoadedElite = Boolean(window.__washqBundlesLoaded.elite);
  const hadLoadedPro = Boolean(window.__washqBundlesLoaded.pro);
  const downgraded = (hadLoadedPro && !requiredTiers.includes('pro')) ||
                     (hadLoadedElite && !requiredTiers.includes('elite'));

  if (requiredTiers.length === 0) {
    await purgeAuthorizedBundles();
    if (downgraded) {
      window.location.reload();
      return { ok: true, reloaded: true };
    }
    return { ok: true, loaded: [] };
  }

  if (downgraded) {
    await purgeAuthorizedBundles();
    window.location.reload();
    return { ok: true, reloaded: true };
  }

  const loaded = [];
  for (let i = 0; i < requiredTiers.length; i++) {
    const tier = requiredTiers[i];
    try {
      const res = await fetchAndCacheTierBundle(tier, token);
      if (res.ok) {
        loaded.push(tier);
      } else if (res.errorCode === 'DEVICE_REVOKED' || res.errorCode === 'TENANT_INACTIVE' || res.errorCode === 'PLAN_INSUFFICIENT') {
        await purgeAuthorizedBundles();
        if (res.errorCode === 'DEVICE_REVOKED' || res.errorCode === 'TENANT_INACTIVE') {
          if (typeof clearActiveSession === 'function') clearActiveSession();
          if (typeof verifiedLicenseState !== 'undefined') verifiedLicenseState = null;
        }
        if (hadLoadedPro || hadLoadedElite || res.errorCode === 'DEVICE_REVOKED' || res.errorCode === 'TENANT_INACTIVE') {
          window.location.reload();
          return { ok: false, errorCode: res.errorCode, reloaded: true };
        }
      }
    } catch (e) {
      // Sin conexión: si el bundle ya estaba en caché se cargó arriba; si no, degradación elegante
      console.warn('[WashQ Bundles] No se pudo cargar bundle', tier, e);
    }
  }
  return { ok: true, loaded };
}
