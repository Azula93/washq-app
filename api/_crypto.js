/**
 * WashQ / KodiQuett — Utilidad Criptográfica de Licencias (ECDSA P-256 + SHA-256)
 * Firma tokens vitalicios en formato IEEE P1363 (64 bytes crudos r||s) compatible
 * directamente con crypto.subtle.verify() en navegadores Web Crypto API.
 */

const crypto = require('crypto');

const PLAN_RANK = { express: 1, pro: 2, elite: 3 };
const MAX_DEVICES_BY_PLAN = { express: 2, pro: 3, elite: 5 };
const MAX_TENANTS_BY_PLAN = { express: 1, pro: 3, elite: 999 };
const MAX_WASHERS_BY_PLAN = { express: 5, pro: 8, elite: 999 };

// Clave pública correspondiente al par ECDSA P-256 (JWK)
const PUBLIC_KEY_JWK = {
  kty: 'EC',
  x: 'cz4VZBgjZig0_4Y1d1gvC9bDdDwGKOVqX3dE4sB3enI',
  y: 'kNhycyjm-URw4xgoEJJaawIBVI433UNkQxJ5g5p1vyc',
  crv: 'P-256'
};

let cachedDevKeyPair = null;

function toBase64Url(buf) {
  return Buffer.from(buf).toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(str) {
  const padded = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

function getSigningKeyObject() {
  const rawEnv = (process.env.LICENSE_SIGNING_PRIVATE_KEY || process.env.license_signing_private_key || '').trim();
  if (rawEnv) {
    const normalizedPem = rawEnv.includes('-----BEGIN')
      ? rawEnv.replace(/\\n/g, '\n')
      : Buffer.from(rawEnv, 'base64').toString('utf8');
    return crypto.createPrivateKey(normalizedPem);
  }
  const isProd = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  if (isProd) {
    return null;
  }
  // Desarrollo local sin env var: genera par efímero en memoria
  if (!cachedDevKeyPair) {
    cachedDevKeyPair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  }
  return cachedDevKeyPair.privateKey;
}

function getVerifyKeyObject() {
  const rawEnv = (process.env.LICENSE_SIGNING_PRIVATE_KEY || process.env.license_signing_private_key || '').trim();
  if (rawEnv) {
    const priv = getSigningKeyObject();
    return crypto.createPublicKey(priv);
  }
  if (cachedDevKeyPair) {
    return cachedDevKeyPair.publicKey;
  }
  return crypto.createPublicKey({ key: PUBLIC_KEY_JWK, format: 'jwk' });
}

function signLicensePayload(payload) {
  const privateKey = getSigningKeyObject();
  if (!privateKey) {
    throw new Error('LICENSE_SIGNING_PRIVATE_KEY no configurada en el servidor.');
  }
  const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
  const signature = crypto.sign('sha256', Buffer.from(payloadB64, 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  });
  return `${payloadB64}.${toBase64Url(signature)}`;
}

function verifyLicenseToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, error: 'INVALID_FORMAT' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return { valid: false, error: 'INVALID_FORMAT' };
  }
  const [payloadB64, sigB64] = parts;
  try {
    const sigBuf = fromBase64Url(sigB64);
    if (sigBuf.length !== 64) {
      return { valid: false, error: 'INVALID_SIGNATURE_LENGTH' };
    }
    const pubKey = getVerifyKeyObject();
    const ok = crypto.verify('sha256', Buffer.from(payloadB64, 'utf8'), {
      key: pubKey,
      dsaEncoding: 'ieee-p1363'
    }, sigBuf);
    if (!ok) {
      return { valid: false, error: 'INVALID_SIGNATURE' };
    }
    const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8'));
    if (!payload || !payload.code || !payload.plan || !PLAN_RANK[payload.plan]) {
      return { valid: false, error: 'INVALID_PAYLOAD' };
    }
    return { valid: true, payload };
  } catch (e) {
    return { valid: false, error: 'VERIFY_ERROR' };
  }
}

function hashPin(code, pin) {
  const normCode = String(code || '').trim().toUpperCase();
  const normPin = String(pin || '').trim();
  return crypto.createHash('sha256').update(`${normCode}:washq:${normPin}`, 'utf8').digest('hex');
}

function getMaxDevicesForPlan(plan) {
  return MAX_DEVICES_BY_PLAN[plan] || 2;
}

module.exports = {
  PLAN_RANK,
  MAX_DEVICES_BY_PLAN,
  MAX_TENANTS_BY_PLAN,
  MAX_WASHERS_BY_PLAN,
  PUBLIC_KEY_JWK,
  signLicensePayload,
  verifyLicenseToken,
  hashPin,
  getMaxDevicesForPlan
};
