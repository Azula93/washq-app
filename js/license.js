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
