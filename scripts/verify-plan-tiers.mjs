import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Genera par ECDSA P-256 efímero para pruebas aisladas
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
process.env.LICENSE_SIGNING_PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
process.env.MASTER_ADMIN_KEY = 'test-master-key';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SECRET_KEY;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const testPubJwk = publicKey.export({ format: 'jwk' });
const cryptoMod = require('../api/_crypto.js');
const licensesHandler = require('../api/licenses.js');
const bundleHandler = require('../api/bundle.js');
const syncHandler = require('../api/sync.js');

function b64UrlToUint8(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return new Uint8Array(Buffer.from(padded + '='.repeat(padLen), 'base64'));
}

function makeRes() {
  const out = { statusCode: 200, headers: {}, body: null, text: '' };
  const api = {
    out,
    setHeader(k, v) { out.headers[k] = v; },
    status(code) {
      out.statusCode = code;
      return {
        json(obj) { out.body = obj; return out; },
        send(txt) { out.text = txt; return out; },
        end(txt) { if (txt) out.text = txt; return out; }
      };
    },
    send(txt) { out.text = txt; return out; },
    end(txt) { if (txt) out.text = txt; return out; }
  };
  return api;
}

test('ECDSA P-256 Node sign -> Web Crypto subtle.verify (IEEE P1363) & tamper detection', async () => {
  const payload = {
    v: 1,
    code: 'TEST-01',
    orgId: 'TEST-01',
    plan: 'express',
    washType: 'solo_motos',
    name: 'Lavadero Test',
    deviceId: 'dev_abc123',
    maxDevices: 2,
    maxTenants: 1,
    seq: 1,
    issuedAt: new Date().toISOString()
  };

  const token = cryptoMod.signLicensePayload(payload);
  assert.equal(cryptoMod.verifyLicenseToken(token).valid, true);

  // Verificación estilo navegador (Web Crypto API)
  const [payloadB64, sigB64] = token.split('.');
  const sigBytes = b64UrlToUint8(sigB64);
  assert.equal(sigBytes.length, 64, 'Firma IEEE P1363 P-256 debe medir exactamente 64 bytes');

  const webPubKey = await globalThis.crypto.subtle.importKey(
    'jwk',
    testPubJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify']
  );
  const ok = await globalThis.crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    webPubKey,
    sigBytes,
    new TextEncoder().encode(payloadB64)
  );
  assert.equal(ok, true, 'Web Crypto debe validar la firma emitida por Node');

  // Alterar plan en el payload debe fallar verificación
  const tamperedPayload = { ...payload, plan: 'elite' };
  const tamperedB64 = Buffer.from(JSON.stringify(tamperedPayload)).toString('base64url');
  const tamperedToken = `${tamperedB64}.${sigB64}`;
  assert.equal(cryptoMod.verifyLicenseToken(tamperedToken).valid, false);

  const okTampered = await globalThis.crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    webPubKey,
    sigBytes,
    new TextEncoder().encode(tamperedB64)
  );
  assert.equal(okTampered, false, 'Web Crypto debe rechazar payload alterado');

  // Tolerancia a PEM colapsado en una sola línea con espacios y comillas (Vercel env var)
  const origPem = process.env.LICENSE_SIGNING_PRIVATE_KEY;
  try {
    process.env.LICENSE_SIGNING_PRIVATE_KEY = '"' + origPem.replace(/\r?\n/g, ' ') + '"';
    const singleLineToken = cryptoMod.signLicensePayload(payload);
    assert.equal(cryptoMod.verifyLicenseToken(singleLineToken).valid, true);
  } finally {
    process.env.LICENSE_SIGNING_PRIVATE_KEY = origPem;
  }
});

test('hashPin Node vs Web Crypto SHA-256 parity', async () => {
  const nodeHash = cryptoMod.hashPin('autos-cali', '4821');
  const input = new TextEncoder().encode('AUTOS-CALI:washq:4821');
  const digest = await globalThis.crypto.subtle.digest('SHA-256', input);
  const webHash = Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
  assert.equal(nodeHash, webHash);
});

test('Device quota (2 for Básico), revokeDevice, PIN hash hiding, and listOrgTenants', async () => {
  const code = 'TEST-QUOTA-' + Date.now();
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;

  try {
    // 1. Crear sede Básica desde Master
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Test Basico', city: 'Cali', plan: 'express', washType: 'solo_motos', adminPin: '5678', cajeroPin: '9999' }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.ok, true);

    // 2. GET público NO expone PINs en texto plano
    r = makeRes();
    await licensesHandler({ method: 'GET', headers: {}, query: { tenant: code } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.adminPin, undefined);
    assert.equal(r.out.body.cajeroPin, undefined);
    assert.equal(r.out.body.adminPinHash, cryptoMod.hashPin(code, '5678'));
    assert.equal(r.out.body.maxDevices, 2);

    // 3. Activar dispositivo 1 y 2 -> 200
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000001', deviceLabel: 'PC Caja' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.ok, true);
    const token1 = r.out.body.signedToken;
    assert.equal(cryptoMod.verifyLicenseToken(token1).valid, true);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000002', deviceLabel: 'Celular Admin' } }, r);
    assert.equal(r.out.statusCode, 200);

    // 4. Activar dispositivo 3 -> 403 MAX_DEVICES_REACHED
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000003', deviceLabel: 'Tercer Equipo' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // 5. Master libera dispositivo 1 -> dispositivo 3 ahora activa con 200
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'revokeDevice', code, deviceId: 'dev_000001' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000003', deviceLabel: 'Tercer Equipo' } }, r);
    assert.equal(r.out.statusCode, 200);

    // 6. listOrgTenants con token válido -> 200; con token inválido -> 401
    r = makeRes();
    await licensesHandler({ method: 'GET', headers: { 'x-washq-license': token1 }, query: { action: 'listOrgTenants' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.tenants.length, 1);

    r = makeRes();
    await licensesHandler({ method: 'GET', headers: { 'x-washq-license': 'invalid.token' }, query: { action: 'listOrgTenants' } }, r);
    assert.equal(r.out.statusCode, 401);
  } finally {
    if (hadDataFile && prevContent !== null) {
      fs.writeFileSync(dataFile, prevContent, 'utf8');
    } else if (!hadDataFile && fs.existsSync(dataFile)) {
      fs.unlinkSync(dataFile);
    }
  }
});

test('GET /api/bundle gating: Básico 403, Turbo 200 pro / 403 elite, Full 200 all, revoked device 403', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const suffix = Date.now();
  const cBasic = 'TBASIC-' + suffix;
  const cTurbo = 'TTURBO-' + suffix;
  const cFull = 'TFULL-' + suffix;

  try {
    for (const [code, plan] of [[cBasic, 'express'], [cTurbo, 'pro'], [cFull, 'elite']]) {
      let r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { authorization: 'Bearer test-master-key' },
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    const activate = async (code, deviceId) => {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId, deviceLabel: 'Test' } }, r);
      assert.equal(r.out.statusCode, 200);
      return r.out.body.signedToken;
    };

    const tokBasic = await activate(cBasic, 'dev_b1');
    const tokTurbo = await activate(cTurbo, 'dev_t1');
    const tokFull = await activate(cFull, 'dev_f1');

    // Básico -> 403 en pro y elite
    let r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokBasic }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'PLAN_INSUFFICIENT');

    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokBasic }, query: { tier: 'elite' } }, r);
    assert.equal(r.out.statusCode, 403);

    // Turbo -> 200 en pro (contiene SheetJS + renderOverview), 403 en elite
    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokTurbo }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.ok(r.out.text.includes('WashQBundles.pro'), 'Debe incluir turbo-bundle.js');
    assert.ok(r.out.text.includes('XLSX'), 'Debe incluir xlsx.full.min.js');

    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokTurbo }, query: { tier: 'elite' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'PLAN_INSUFFICIENT');

    // Full -> 200 en pro y elite
    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokFull }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokFull }, query: { tier: 'elite' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.ok(r.out.text.includes('WashQBundles.elite'), 'Debe incluir full-bundle.js');

    // Revocar dispositivo Full -> 403 DEVICE_REVOKED
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'revokeDevice', code: cFull, deviceId: 'dev_f1' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokFull }, query: { tier: 'elite' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'DEVICE_REVOKED');
  } finally {
    if (hadDataFile && prevContent !== null) {
      fs.writeFileSync(dataFile, prevContent, 'utf8');
    } else if (!hadDataFile && fs.existsSync(dataFile)) {
      fs.unlinkSync(dataFile);
    }
  }
});

test('POST /api/sync: Básico 403, Turbo push/pull LWW, soft-delete propagation, and late offline edit visibility', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const syncFile = path.join(process.cwd(), 'data', 'sync_store.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevDataContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const hadSyncFile = fs.existsSync(syncFile);
  const prevSyncContent = hadSyncFile ? fs.readFileSync(syncFile, 'utf8') : null;

  const suffix = Date.now();
  const cBasic = 'SBASIC-' + suffix;
  const cTurbo = 'STURBO-' + suffix;

  try {
    for (const [code, plan] of [[cBasic, 'express'], [cTurbo, 'pro']]) {
      let r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { authorization: 'Bearer test-master-key' },
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    const activate = async (code, deviceId) => {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId, deviceLabel: 'SyncTest' } }, r);
      assert.equal(r.out.statusCode, 200);
      return r.out.body.signedToken;
    };

    const tokBasic = await activate(cBasic, 'dev_sb1');
    const tokTurbo1 = await activate(cTurbo, 'dev_st1');
    const tokTurbo2 = await activate(cTurbo, 'dev_st2');

    // 1. Básico -> 403 PLAN_INSUFFICIENT
    let r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': tokBasic }, body: { action: 'pull', since: '' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'PLAN_INSUFFICIENT');

    // 2. Turbo dispositivo 1 empuja una orden y un gasto
    const t1 = Date.now() - 10000;
    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': tokTurbo1 },
      body: {
        action: 'push',
        ops: [
          { opId: 1, entityType: 'order', entityId: 'ord_s1', payload: { id: 'ord_s1', plate: 'ABC-123', price: 25000, status: 'espera' }, deleted: false, clientUpdatedAt: t1 },
          { opId: 2, entityType: 'expense', entityId: 'exp_s1', payload: { id: 'exp_s1', desc: 'Shampoo', amount: 15000 }, deleted: false, clientUpdatedAt: t1 }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.deepEqual(r.out.body.ackIds, [1, 2]);

    // 3. Turbo dispositivo 2 hace pull inicial -> recibe orden y gasto
    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': tokTurbo2 }, body: { action: 'pull', since: '', limit: 500 } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.orders.length, 1);
    assert.equal(r.out.body.orders[0].payload.plate, 'ABC-123');
    assert.equal(r.out.body.expenses.length, 1);
    const cursor1 = r.out.body.nextCursor;
    assert.ok(cursor1);

    // 4. LWW: push antiguo (t1 - 5000) NO sobrescribe; push nuevo (t1 + 5000) con deleted=true SÍ sobrescribe
    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': tokTurbo1 },
      body: {
        action: 'push',
        ops: [
          { opId: 3, entityType: 'order', entityId: 'ord_s1', payload: { id: 'ord_s1', plate: 'OLD-999', price: 1000 }, deleted: false, clientUpdatedAt: t1 - 5000 },
          { opId: 4, entityType: 'order', entityId: 'ord_s1', payload: { id: 'ord_s1', plate: 'ABC-123', price: 25000 }, deleted: true, clientUpdatedAt: t1 + 5000 },
          // Edición offline tardía (clientUpdatedAt más viejo que cursor1, pero llega ahora -> debe aparecer en pull por server_updated_at)
          { opId: 5, entityType: 'order', entityId: 'ord_offline_late', payload: { id: 'ord_offline_late', plate: 'OFF-777', price: 18000 }, deleted: false, clientUpdatedAt: t1 - 60000 }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.deepEqual(r.out.body.ackIds, [3, 4, 5]);

    // 5. Pull desde cursor1 debe ver el borrado lógico de ord_s1 y la orden offline tardía ord_offline_late
    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': tokTurbo2 }, body: { action: 'pull', since: cursor1, limit: 500 } }, r);
    assert.equal(r.out.statusCode, 200);
    const byId = Object.fromEntries(r.out.body.orders.map(o => [o.id, o]));
    assert.equal(byId.ord_s1.deleted, true, 'Soft-delete debe propagarse al segundo dispositivo');
    assert.equal(byId.ord_s1.payload.plate, 'ABC-123', 'Push obsoleto no debe sobrescribir por LWW');
    assert.ok(byId.ord_offline_late, 'Edición offline tardía debe aparecer gracias a server_updated_at');
  } finally {
    if (hadDataFile && prevDataContent !== null) fs.writeFileSync(dataFile, prevDataContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
    if (hadSyncFile && prevSyncContent !== null) fs.writeFileSync(syncFile, prevSyncContent, 'utf8');
    else if (!hadSyncFile && fs.existsSync(syncFile)) fs.unlinkSync(syncFile);
  }
});
