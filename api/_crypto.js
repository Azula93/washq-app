/**
 * WashQ / KodiQuett — Utilidad Criptográfica de Licencias (ECDSA P-256 + SHA-256)
 * Firma tokens vitalicios en formato IEEE P1363 (64 bytes crudos r||s) compatible
 * directamente con crypto.subtle.verify() en navegadores Web Crypto API.
 */

const crypto = require('crypto');

const PLAN_RANK = { express: 1, pro: 2, elite: 3 };
const MAX_DEVICES_BY_PLAN = { express: 1, pro: 3, elite: 5 };
const MAX_TENANTS_BY_PLAN = { express: 1, pro: 3, elite: 999 };
const MAX_WASHERS_BY_PLAN = { express: 3, pro: 5, elite: 999 };

// Clave pública correspondiente al par ECDSA P-256 (JWK)
const PUBLIC_KEY_JWK = {
  kty: 'EC',
  x: 'CgWmByQjkuFeyUBBfGazS1ZVIKitvvzDTaMY2pwfIJc',
  y: 'cj8lX1hQlO61NZRyXeVg9iNoUvE_gotcNPgnleEz_6k',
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

function parsePrivateKeyPemOrBase64(rawEnv) {
  let cleaned = String(rawEnv || '').trim();
  // Quitar comillas envolventes si Vercel las conservó
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');

  // Si es base64 de un PEM completo, decodificar primero
  if (!cleaned.includes('-----BEGIN')) {
    try {
      const decoded = Buffer.from(cleaned.replace(/\s+/g, ''), 'base64').toString('utf8');
      if (decoded.includes('-----BEGIN')) {
        cleaned = decoded;
      }
    } catch (e) {}
  }

  // Extraer cuerpo base64 limpio (tolera saltos de línea colapsados a espacios por Vercel)
  const pkcs8Match = cleaned.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
  if (pkcs8Match) {
    const der = Buffer.from(pkcs8Match[1].replace(/\s+/g, ''), 'base64');
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  }

  const ecMatch = cleaned.match(/-----BEGIN EC PRIVATE KEY-----([\s\S]*?)-----END EC PRIVATE KEY-----/);
  if (ecMatch) {
    const der = Buffer.from(ecMatch[1].replace(/\s+/g, ''), 'base64');
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'sec1' });
  }

  // También aceptar Base64 crudo de DER PKCS#8 en una sola línea (sin cabeceras BEGIN/END)
  const rawB64 = cleaned.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]{80,}$/.test(rawB64)) {
    try {
      const der = Buffer.from(rawB64, 'base64');
      return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
    } catch (e) {}
  }

  try {
    return crypto.createPrivateKey(cleaned);
  } catch (e) {
    throw new Error('LICENSE_SIGNING_PRIVATE_KEY tiene un formato inválido en Vercel. Pega el contenido PEM o Base64 completo de la clave privada.');
  }
}

function getSigningKeyObject() {
  const rawEnv = (process.env.LICENSE_SIGNING_PRIVATE_KEY || process.env.license_signing_private_key || '').trim();
  if (rawEnv) {
    return parsePrivateKeyPemOrBase64(rawEnv);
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

function extractPkcs8Der(rawEnv) {
  let cleaned = String(rawEnv || '').trim();
  if ((cleaned.startsWith('"') && cleaned.endsWith('"')) || (cleaned.startsWith("'") && cleaned.endsWith("'"))) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');

  if (!cleaned.includes('-----BEGIN')) {
    try {
      const decoded = Buffer.from(cleaned.replace(/\s+/g, ''), 'base64').toString('utf8');
      if (decoded.includes('-----BEGIN')) {
        cleaned = decoded;
      }
    } catch (e) {}
  }

  const pkcs8Match = cleaned.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
  if (pkcs8Match) {
    return Buffer.from(pkcs8Match[1].replace(/\s+/g, ''), 'base64');
  }

  const rawB64 = cleaned.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/=]{80,}$/.test(rawB64)) {
    return Buffer.from(rawB64, 'base64');
  }

  return null;
}

let cachedSubtlePubKeyPromise = null;

async function signLicensePayloadAsync(payload, rawEnvOverride) {
  const rawEnv = String(
    rawEnvOverride ||
    (typeof process !== 'undefined' && process.env && (process.env.LICENSE_SIGNING_PRIVATE_KEY || process.env.license_signing_private_key)) ||
    ''
  ).trim();

  if (rawEnv && typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
    const der = extractPkcs8Der(rawEnv);
    if (!der) {
      throw new Error('LICENSE_SIGNING_PRIVATE_KEY tiene un formato PKCS#8 inválido.');
    }
    const key = await globalThis.crypto.subtle.importKey(
      'pkcs8',
      der,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['sign']
    );
    const payloadB64 = toBase64Url(Buffer.from(JSON.stringify(payload), 'utf8'));
    const sigBuf = await globalThis.crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new TextEncoder().encode(payloadB64)
    );
    return `${payloadB64}.${toBase64Url(Buffer.from(sigBuf))}`;
  }

  return signLicensePayload(payload);
}

async function verifyLicenseTokenAsync(token) {
  if (cachedDevKeyPair) {
    return verifyLicenseToken(token);
  }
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
    if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
      if (!cachedSubtlePubKeyPromise) {
        cachedSubtlePubKeyPromise = globalThis.crypto.subtle.importKey(
          'jwk',
          PUBLIC_KEY_JWK,
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify']
        );
      }
      const pubKey = await cachedSubtlePubKeyPromise;
      const ok = await globalThis.crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pubKey,
        sigBuf,
        new TextEncoder().encode(payloadB64)
      );
      if (!ok) {
        if (typeof process !== 'undefined' && process.env && process.env.NODE_ENV !== 'production') {
          return verifyLicenseToken(token);
        }
        return { valid: false, error: 'INVALID_SIGNATURE' };
      }
      const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf8'));
      if (!payload || !payload.code || !payload.plan || !PLAN_RANK[payload.plan]) {
        return { valid: false, error: 'INVALID_PAYLOAD' };
      }
      return { valid: true, payload };
    }
    return verifyLicenseToken(token);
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
  return MAX_DEVICES_BY_PLAN[plan] || 1;
}

module.exports = {
  PLAN_RANK,
  MAX_DEVICES_BY_PLAN,
  MAX_TENANTS_BY_PLAN,
  MAX_WASHERS_BY_PLAN,
  PUBLIC_KEY_JWK,
  signLicensePayload,
  signLicensePayloadAsync,
  verifyLicenseToken,
  verifyLicenseTokenAsync,
  hashPin,
  getMaxDevicesForPlan
};
