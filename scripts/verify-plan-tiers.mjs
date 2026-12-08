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

test('Device quota (1 for Básico), revokeDevice, PIN hash hiding, and listOrgTenants', async () => {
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
      body: { action: 'createTenant', code, name: 'Test Basico', city: 'Cali', plan: 'express', washType: 'solo_motos', adminPin: '5678' }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.ok, true);

    // 2. GET público NO expone PINs ni hashes de PIN (F2-02) y reporta maxDevices = 1
    r = makeRes();
    await licensesHandler({ method: 'GET', headers: {}, query: { tenant: code } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.adminPin, undefined);
    assert.equal(r.out.body.cajeroPin, undefined);
    assert.equal(r.out.body.adminPinHash, undefined);
    assert.equal(r.out.body.cajeroPinHash, undefined);
    assert.equal(r.out.body.maxDevices, 1);

    // 2B. activateDevice sin adminPin -> 401 ADMIN_PIN_REQUIRED; con PIN errado -> 403 INVALID_ADMIN_PIN (F2-01)
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000001', deviceLabel: 'PC Caja' } }, r);
    assert.equal(r.out.statusCode, 401);
    assert.equal(r.out.body.errorCode, 'ADMIN_PIN_REQUIRED');

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000001', deviceLabel: 'PC Caja', adminPin: '0000' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'INVALID_ADMIN_PIN');

    // 3. Activar dispositivo 1 con adminPin válido -> 200 (incluye adminPinHash y omite cajeroPinHash en express)
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000001', deviceLabel: 'PC Caja', adminPin: '5678' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.ok, true);
    assert.equal(r.out.body.adminPinHash, cryptoMod.hashPin(code, '5678'));
    assert.equal(r.out.body.cajeroPinHash, undefined);
    const token1 = r.out.body.signedToken;
    assert.equal(cryptoMod.verifyLicenseToken(token1).valid, true);

    // 3B. Re-sync de dispositivo ya registrado usando X-WashQ-License (sin pedir PIN de nuevo) -> 200
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: { 'x-washq-license': token1 }, body: { action: 'activateDevice', code, deviceId: 'dev_000001', deviceLabel: 'PC Caja' } }, r);
    assert.equal(r.out.statusCode, 200);

    // 4. Activar dispositivo 2 en Plan Básico -> 403 MAX_DEVICES_REACHED
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000002', deviceLabel: 'Segundo Equipo', adminPin: '5678' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // 5. Master libera dispositivo 1 -> dispositivo 2 ahora activa con 200
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'revokeDevice', code, deviceId: 'dev_000001' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_000002', deviceLabel: 'Segundo Equipo', adminPin: '5678' } }, r);
    assert.equal(r.out.statusCode, 200);
    const token2 = r.out.body.signedToken;

    // 6. listOrgTenants con token revocado -> 403 DEVICE_REVOKED; con token activo -> 200; con token inválido -> 401 (F2-05)
    r = makeRes();
    await licensesHandler({ method: 'GET', headers: { 'x-washq-license': token1 }, query: { action: 'listOrgTenants' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'DEVICE_REVOKED');

    r = makeRes();
    await licensesHandler({ method: 'GET', headers: { 'x-washq-license': token2 }, query: { action: 'listOrgTenants' } }, r);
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
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan, adminPin: '1234' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    const activate = async (code, deviceId) => {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId, deviceLabel: 'Test', adminPin: '1234' } }, r);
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
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan, adminPin: '1234' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    const activate = async (code, deviceId) => {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId, deviceLabel: 'SyncTest', adminPin: '1234' } }, r);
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

test('Device quotas: Turbo (max 3) and Full (max 5) enforce MAX_DEVICES_REACHED', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const suffix = Date.now();
  const cTurbo = 'QTURBO-' + suffix;
  const cFull = 'QFULL-' + suffix;

  try {
    for (const [code, plan] of [[cTurbo, 'pro'], [cFull, 'elite']]) {
      const r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { authorization: 'Bearer test-master-key' },
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan, adminPin: '1234' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    // Turbo: 3 dispositivos OK, 4to -> 403 MAX_DEVICES_REACHED
    for (let i = 1; i <= 3; i++) {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cTurbo, deviceId: `dev_t_${i}`, deviceLabel: `T${i}`, adminPin: '1234' } }, r);
      assert.equal(r.out.statusCode, 200);
    }
    let r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cTurbo, deviceId: 'dev_t_4', deviceLabel: 'T4', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // Full: 5 dispositivos OK, 6to -> 403 MAX_DEVICES_REACHED
    for (let i = 1; i <= 5; i++) {
      const rf = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cFull, deviceId: `dev_f_${i}`, deviceLabel: `F${i}`, adminPin: '1234' } }, rf);
      assert.equal(rf.out.statusCode, 200);
    }
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cFull, deviceId: 'dev_f_6', deviceLabel: 'F6', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('Live downgrade elite -> express immediately blocks /api/bundle and /api/sync with 403', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const code = 'DOWN-' + Date.now();

  try {
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Downgrade Test', city: 'Cali', plan: 'elite', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_dg1', deviceLabel: 'PC', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 200);
    const oldEliteToken = r.out.body.signedToken;

    // Master hace downgrade a Básico (express)
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'updatePlan', code, newPlan: 'express', note: 'Downgrade test' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    // Token elite antiguo debe ser rechazado por /api/bundle y /api/sync
    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': oldEliteToken }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'PLAN_INSUFFICIENT');

    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': oldEliteToken }, body: { action: 'pull', since: '' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'PLAN_INSUFFICIENT');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('Inactive tenant returns 403 on activateDevice, /api/bundle, and /api/sync', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const code = 'INACT-' + Date.now();

  try {
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Inactive Test', city: 'Cali', plan: 'pro', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_in1', deviceLabel: 'PC', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 200);
    const token = r.out.body.signedToken;

    // Master desactiva la sede
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code, name: 'Inactive Test', plan: 'pro', status: 'inactive' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_in2', deviceLabel: 'PC2', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 403);

    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': token }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 403);

    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': token }, body: { action: 'pull', since: '' } }, r);
    assert.equal(r.out.statusCode, 403);
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('editTenant newCode lock (409 CODE_LOCKED_AFTER_ACTIVATION) and orgId cap (403 MAX_TENANTS_REACHED)', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const suffix = Date.now();
  const orgCode = 'ORGPRO-' + suffix;
  const renameOrig = 'REN-A-' + suffix;
  const renameNew = 'REN-B-' + suffix;

  try {
    // 1. Renombrar sede recién creada sin dispositivos -> 200
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: renameOrig, name: 'Rename Test', city: 'Cali', plan: 'express', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code: renameOrig, newCode: renameNew, name: 'Rename Test', plan: 'express' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    // 2. Activar un dispositivo y reintentar cambio de código -> 409 CODE_LOCKED_AFTER_ACTIVATION
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: renameNew, deviceId: 'dev_lock1', deviceLabel: 'PC', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code: renameNew, newCode: 'REN-C-' + suffix, name: 'Rename Test', plan: 'express' }
    }, r);
    assert.equal(r.out.statusCode, 409);
    assert.equal(r.out.body.errorCode, 'CODE_LOCKED_AFTER_ACTIVATION');

    // 3. orgId cap en Plan Turbo (máx 3 sedes): 3 OK, 4ta -> 403 MAX_TENANTS_REACHED
    for (let i = 1; i <= 3; i++) {
      r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { authorization: 'Bearer test-master-key' },
        body: { action: 'createTenant', code: `${orgCode}-${i}`, orgId: orgCode, name: `Sede ${i}`, city: 'Cali', plan: 'pro', adminPin: '1234' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: `${orgCode}-4`, orgId: orgCode, name: 'Sede 4', city: 'Cali', plan: 'pro', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_TENANTS_REACHED');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('/api/sync keyset cursor pagination (505 orders + 2 expenses), push dedup, and metaOnly', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const syncFile = path.join(process.cwd(), 'data', 'sync_store.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevDataContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const hadSyncFile = fs.existsSync(syncFile);
  const prevSyncContent = hadSyncFile ? fs.readFileSync(syncFile, 'utf8') : null;
  const code = 'PAGE-' + Date.now();

  try {
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Pagination Test', city: 'Cali', plan: 'pro', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_pg1', deviceLabel: 'PC', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 200);
    const token = r.out.body.signedToken;

    // Empujar 505 órdenes (en lotes de 100) + 1 duplicado en el mismo lote + 1 meta + 2 gastos
    const baseTs = Date.now() - 50000;
    for (let start = 0; start < 505; start += 100) {
      const ops = [];
      for (let i = start; i < Math.min(start + 100, 505); i++) {
        const id = `ord_${String(i).padStart(4, '0')}`;
        ops.push({
          opId: i + 1,
          entityType: 'order',
          entityId: id,
          payload: { id, plate: `AAA-${String(i).padStart(3, '0')}`, price: 20000 },
          deleted: false,
          clientUpdatedAt: baseTs
        });
      }
      if (start === 0) {
        // Duplicado del mismo entityId con timestamp mayor -> debe deduplicarse y ganar la versión más reciente
        ops.push({
          opId: 9999,
          entityType: 'order',
          entityId: 'ord_0000',
          payload: { id: 'ord_0000', plate: 'DED-999', price: 30000 },
          deleted: false,
          clientUpdatedAt: baseTs + 1000
        });
      }
      r = makeRes();
      await syncHandler({ method: 'POST', headers: { 'x-washq-license': token }, body: { action: 'push', ops } }, r);
      assert.equal(r.out.statusCode, 200);
    }

    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': token },
      body: {
        action: 'push',
        ops: [
          { opId: 600, entityType: 'meta', entityId: 'meta', payload: { washers: [{ id: 'w_1', name: 'Carlos', pinHash: 'abc', active: true }] }, deleted: false, clientUpdatedAt: baseTs + 2000 },
          { opId: 601, entityType: 'expense', entityId: 'exp_1', payload: { id: 'exp_1', desc: 'Agua', amount: 10000 }, deleted: false, clientUpdatedAt: baseTs + 3000 },
          { opId: 602, entityType: 'expense', entityId: 'exp_2', payload: { id: 'exp_2', desc: 'Luz', amount: 20000 }, deleted: false, clientUpdatedAt: baseTs + 3001 }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);

    // Pull metaOnly: true -> devuelve meta, 0 orders/expenses y nextCursor vacío
    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': token }, body: { action: 'pull', since: '', metaOnly: true } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.orders.length, 0);
    assert.equal(r.out.body.expenses.length, 0);
    assert.equal(r.out.body.nextCursor, '');
    assert.equal(r.out.body.meta.payload.washers[0].name, 'Carlos');

    // Pull paginado completo -> sin pérdida de órdenes ni gastos
    const seenOrders = new Map();
    const seenExpenses = new Map();
    let cursor = '';
    let pages = 0;
    while (pages < 5) {
      pages++;
      r = makeRes();
      await syncHandler({ method: 'POST', headers: { 'x-washq-license': token }, body: { action: 'pull', since: cursor, limit: 500 } }, r);
      assert.equal(r.out.statusCode, 200);
      for (const o of r.out.body.orders) seenOrders.set(o.id, o);
      for (const e of r.out.body.expenses) seenExpenses.set(e.id, e);
      cursor = r.out.body.nextCursor;
      if (!r.out.body.hasMore) break;
    }
    assert.equal(seenOrders.size, 505, 'Todas las 505 órdenes deben recuperarse sin huecos');
    assert.equal(seenOrders.get('ord_0000').payload.plate, 'DED-999', 'Deduplicación en push debe conservar la última versión');
    assert.equal(seenExpenses.size, 2, 'Los 2 gastos más recientes no deben quedar atrapados por la paginación de órdenes');
  } finally {
    if (hadDataFile && prevDataContent !== null) fs.writeFileSync(dataFile, prevDataContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
    if (hadSyncFile && prevSyncContent !== null) fs.writeFileSync(syncFile, prevSyncContent, 'utf8');
    else if (!hadSyncFile && fs.existsSync(syncFile)) fs.unlinkSync(syncFile);
  }
});

test('Static parity (DEFAULT_SERVICES, vercel.json) & Básico washers_config pinHash privacy', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const code = 'BWASH-' + Date.now();

  try {
    // 1. Verificar primeros 5 DEFAULT_SERVICES en js/config.js cubren moto, carro, suv, taxi
    const cfgSrc = fs.readFileSync(path.join(process.cwd(), 'js', 'config.js'), 'utf8');
    const typesMatch = [...cfgSrc.matchAll(/\{\s*id:\s*'s_[^']+',\s*type:\s*'([^']+)'/g)].slice(0, 5).map(m => m[1]);
    assert.ok(typesMatch.includes('moto') && typesMatch.includes('carro') && typesMatch.includes('suv') && typesMatch.includes('taxi'), 'Primeros 5 DEFAULT_SERVICES deben cubrir moto, carro, suv y taxi');

    // 2. Verificar vercel.json tiene /api/(.*) con private, no-store
    const vercelCfg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'));
    const apiHeaderRule = vercelCfg.headers.find(h => h.source === '/api/(.*)');
    assert.ok(apiHeaderRule, 'vercel.json debe declarar regla /api/(.*)');
    assert.equal(apiHeaderRule.headers[0].value, 'private, no-store');

    // 3. Crear sede Básica con 4 operarios -> 400 INVALID_WASHERS_CONFIG
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'createTenant',
        code,
        name: 'Basico Washers',
        plan: 'express',
        adminPin: '1234',
        washersConfig: [
          { id: 'w1', name: 'Op 1' },
          { id: 'w2', name: 'Op 2' },
          { id: 'w3', name: 'Op 3' },
          { id: 'w4', name: 'Op 4' }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 400);
    assert.equal(r.out.body.errorCode, 'INVALID_WASHERS_CONFIG');

    // 4. Crear sede Básica con 2 operarios sin PIN -> 200 (operarios nominales en Básico)
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'createTenant',
        code,
        name: 'Basico Washers',
        plan: 'express',
        adminPin: '1234',
        washersConfig: [
          { id: 'w1', name: 'Juan', active: true },
          { id: 'w2', name: 'Pedro', active: true }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);

    // 5. GET público NO incluye washers ni operarioPinHash
    r = makeRes();
    await licensesHandler({ method: 'GET', headers: {}, query: { tenant: code } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.washers, undefined);
    assert.equal(r.out.body.operarioPinHash, undefined);

    // 6. activateDevice SÍ incluye washers sin pin plano ni pinHash obligatorio
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_bw1', deviceLabel: 'PC', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 200);
    const bwToken = r.out.body.signedToken;
    assert.equal(r.out.body.washers.length, 2);
    assert.equal(r.out.body.washers[0].pin, undefined);
    assert.equal(r.out.body.washers[0].name, 'Juan');

    // 7. editTenant con washersConfig: [] devuelve washers: [] en activateDevice (para vaciar IndexedDB)
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'editTenant',
        code,
        name: 'Basico Washers',
        plan: 'express',
        washersConfig: []
      }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: { 'x-washq-license': bwToken }, body: { action: 'activateDevice', code, deviceId: 'dev_bw1', deviceLabel: 'PC' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.deepEqual(r.out.body.washers, []);
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('servidor_local.js on ephemeral port blocks /api/_* and serves /api/licenses', async () => {
  process.env.PORT = '0';
  process.env.WASHQ_NO_OPEN = '1';
  const { server } = require('../servidor_local.js');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const resBlocked = await fetch(`http://127.0.0.1:${port}/api/_crypto.js`);
    assert.ok(resBlocked.status === 403 || resBlocked.status === 404, 'Archivos privados /api/_* deben bloquearse');

    const res404 = await fetch(`http://127.0.0.1:${port}/api/does-not-exist`);
    assert.ok(res404.status === 403 || res404.status === 404, 'Rutas desconocidas /api/* deben bloquearse');

    const resHealth = await fetch(`http://127.0.0.1:${port}/api/licenses?tenant=NO_EXISTE_999`);
    assert.equal(resHealth.status, 200);
    const body = await resHealth.json();
    assert.equal(body.ok, true);
    assert.equal(body.found, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('F2 Security Hardening: PostgREST cursor injection, LWW future clock clamp, prototype keys, and missing deviceId fail-closed', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const syncFile = path.join(process.cwd(), 'data', 'sync_store.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevDataContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const hadSyncFile = fs.existsSync(syncFile);
  const prevSyncContent = hadSyncFile ? fs.readFileSync(syncFile, 'utf8') : null;
  const code = 'SEC-' + Date.now();

  try {
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Sec Test', city: 'Cali', plan: 'pro', adminPin: '4321' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: {},
      body: { action: 'activateDevice', code, deviceId: 'dev_sec1', deviceLabel: 'PC', adminPin: '4321' }
    }, r);
    assert.equal(r.out.statusCode, 200);
    const token = r.out.body.signedToken;

    // 1. Cursor con inyección PostgREST -> 400 INVALID_CURSOR (F2-03)
    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': token },
      body: { action: 'pull', since: '2026-01-01T00:00:00.000Z|a),tenant_code.neq.X' }
    }, r);
    assert.equal(r.out.statusCode, 400);
    assert.equal(r.out.body.errorCode, 'INVALID_CURSOR');

    // 2. Push con entityId __proto__ o con caracteres PostgREST debe ser ignorado + timestamp año 2099 debe acotarse (F2-03 & F2-04)
    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': token },
      body: {
        action: 'push',
        ops: [
          { opId: 1, entityType: 'order', entityId: '__proto__', payload: { polluted: true }, clientUpdatedAt: Date.now() },
          { opId: 2, entityType: 'order', entityId: 'ord_1"),id.neq.x', payload: { bad: true }, clientUpdatedAt: Date.now() },
          { opId: 3, entityType: 'order', entityId: 'ord_future', payload: { id: 'ord_future', plate: 'FUT-999' }, clientUpdatedAt: '2099-01-01T00:00:00.000Z' }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': token }, body: { action: 'pull', since: '' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.orders.length, 1);
    assert.equal(r.out.body.orders[0].id, 'ord_future');
    assert.ok(Date.parse(r.out.body.orders[0].client_updated_at) <= Date.now() + 6 * 60 * 1000, 'client_updated_at futuro debe acotarse');

    // 3. Token firmado sin deviceId debe fallar cerrado con 403 DEVICE_REVOKED en /api/bundle y /api/sync (F2-05)
    const tokenNoDevice = cryptoMod.signLicensePayload({
      v: 1,
      code,
      orgId: code,
      plan: 'pro',
      washType: 'mixto',
      name: 'Sec Test',
      maxDevices: 3,
      maxTenants: 3,
      seq: 1,
      issuedAt: new Date().toISOString()
    });
    r = makeRes();
    await bundleHandler({ method: 'GET', headers: { 'x-washq-license': tokenNoDevice }, query: { tier: 'pro' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'DEVICE_REVOKED');

    r = makeRes();
    await syncHandler({ method: 'POST', headers: { 'x-washq-license': tokenNoDevice }, body: { action: 'pull', since: '' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'DEVICE_REVOKED');
  } finally {
    if (hadDataFile && prevDataContent !== null) fs.writeFileSync(dataFile, prevDataContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
    if (hadSyncFile && prevSyncContent !== null) fs.writeFileSync(syncFile, prevSyncContent, 'utf8');
    else if (!hadSyncFile && fs.existsSync(syncFile)) fs.unlinkSync(syncFile);
  }
});

test('F3 Security Hardening: deviceId/code allowlist, no inline onclick XSS, Excel sanitizer, SW origin/master exclusion, and servidor_local.js hardening', async () => {
  // 1. F3-01: activateDevice rechaza deviceId con payload XSS y createTenant rechaza code con caracteres inválidos
  let r = makeRes();
  await licensesHandler({
    method: 'POST',
    headers: {},
    body: { action: 'activateDevice', code: 'KODIQ-TEST1', deviceId: "dev1',alert(1)//", deviceLabel: 'PC', adminPin: '1234' }
  }, r);
  assert.equal(r.out.statusCode, 400);
  assert.equal(r.out.body.errorCode, 'INVALID_REQUEST');

  r = makeRes();
  await licensesHandler({
    method: 'POST',
    headers: { authorization: 'Bearer test-master-key' },
    body: { action: 'createTenant', code: "BAD'CODE", name: 'Bad', city: 'Cali', plan: 'pro' }
  }, r);
  assert.equal(r.out.statusCode, 400);

  // 2. F3-01 & F3-02: Sin manejadores onclick interpolados con ${...} en master.html ni vistas cliente
  const uiFiles = [
    'master.html',
    'js/views/patio.js',
    'js/views/caja.js',
    'js/views/historial.js',
    'js/views/comisiones.js',
    'js/views/settings.js',
    'js/state.js'
  ];
  for (const rel of uiFiles) {
    const src = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.equal(/onclick="[^"]*\$\{/.test(src), false, `${rel} no debe interpolar expresiones dentro de onclick="..."`);
  }

  // 3. F3-03 & F3-04: Sanitizador de fórmulas en turbo-bundle.js y exclusión /master + same-origin en sw.js
  const turboSrc = fs.readFileSync(path.join(process.cwd(), 'api/_bundles/turbo-bundle.js'), 'utf8');
  assert.ok(turboSrc.includes('function sanitizeSpreadsheetCell('), 'turbo-bundle.js debe incluir sanitizeSpreadsheetCell');
  assert.ok(turboSrc.includes('function escapeCsvCell('), 'turbo-bundle.js debe incluir escapeCsvCell');

  const swSrc = fs.readFileSync(path.join(process.cwd(), 'sw.js'), 'utf8');
  assert.ok(swSrc.includes('url.origin !== self.location.origin'), 'sw.js debe restringir caché a mismo origen');
  assert.ok(swSrc.includes('/^\\/master(\\.html)?(\\/|$)/i'), 'sw.js debe excluir /master y /master.html');

  // 4. F3-05: servidor_local.js bloquea archivos internos, bloquea master.html tras proxy/túnel y emite cabeceras de seguridad
  process.env.PORT = '0';
  process.env.WASHQ_NO_OPEN = '1';
  const { server } = require('../servidor_local.js');
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const resHome = await fetch(`http://127.0.0.1:${port}/index.html`);
    assert.equal(resHome.status, 200);
    assert.equal(resHome.headers.get('x-frame-options'), 'DENY');
    assert.equal(resHome.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(resHome.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');

    for (const blockedPath of ['/docs/supabase_licenses_schema.sql', '/scripts/verify-plan-tiers.mjs', '/README.md', '/conectar_celular.bat']) {
      const resB = await fetch(`http://127.0.0.1:${port}${blockedPath}`);
      assert.equal(resB.status, 403, `${blockedPath} debe bloquearse con 403`);
    }

    const resTunneledMaster = await fetch(`http://127.0.0.1:${port}/master.html`, {
      headers: { 'x-forwarded-for': '203.0.113.10' }
    });
    assert.equal(resTunneledMaster.status, 403, 'master.html debe bloquearse si llega detrás de túnel/proxy');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('v6.5.0 Audit Fixes: allowCajeroOrderEdit (Master->API), activateDevice PIN rate limit (429), and editTenant orgId cap (403)', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const suffix = Date.now();
  const code = 'CAJPERM-' + suffix;
  const orgCap = 'ORGCAP-' + suffix;

  try {
    // 1. Crear sede con allowCajeroOrderEdit: false -> expuesto en GET y activateDevice
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'createTenant',
        code,
        name: 'Permiso Cajero Test',
        plan: 'elite',
        adminPin: '7410',
        cajeroPin: '8520',
        allowCajeroOrderEdit: false
      }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.tenant.allowCajeroOrderEdit, false);

    r = makeRes();
    await licensesHandler({ method: 'GET', headers: {}, query: { tenant: code } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.allowCajeroOrderEdit, false);

    // 2. Rate limiting en activateDevice: 5 intentos fallidos -> 6to devuelve 429 TOO_MANY_ATTEMPTS
    for (let i = 0; i < 5; i++) {
      r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { 'x-forwarded-for': '198.51.100.77' },
        body: { action: 'activateDevice', code, deviceId: 'dev_rl_01', adminPin: '0000' }
      }, r);
      assert.equal(r.out.statusCode, 403);
      assert.equal(r.out.body.errorCode, 'INVALID_ADMIN_PIN');
    }
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.77' },
      body: { action: 'activateDevice', code, deviceId: 'dev_rl_01', adminPin: '7410' }
    }, r);
    assert.equal(r.out.statusCode, 429);
    assert.equal(r.out.body.errorCode, 'TOO_MANY_ATTEMPTS');

    // Desde otra IP con PIN correcto sí activa y retorna allowCajeroOrderEdit: false
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { 'x-forwarded-for': '198.51.100.88' },
      body: { action: 'activateDevice', code, deviceId: 'dev_rl_02', adminPin: '7410' }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.allowCajeroOrderEdit, false);

    // 3. Master vuelve a otorgar allowCajeroOrderEdit: true
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code, name: 'Permiso Cajero Test', plan: 'elite', allowCajeroOrderEdit: true }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.tenant.allowCajeroOrderEdit, true);

    // 4. editTenant valida MAX_TENANTS_BY_PLAN al reasignar orgId
    for (let i = 1; i <= 3; i++) {
      r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: { authorization: 'Bearer test-master-key' },
        body: { action: 'createTenant', code: `${orgCap}-${i}`, orgId: orgCap, name: `Org ${i}`, plan: 'pro', adminPin: '1234' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }
    const extraCode = `${orgCap}-EXTRA`;
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: extraCode, name: 'Extra', plan: 'pro', adminPin: '1234' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code: extraCode, name: 'Extra', plan: 'pro', orgId: orgCap }
    }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_TENANTS_REACHED');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('v6.5.0 Static Hardening: .vercelignore, clean non-demo washers, and sanitized sync meta', () => {
  const vercelIgnore = fs.readFileSync(path.join(process.cwd(), '.vercelignore'), 'utf8');
  for (const entry of ['data/', 'docs/', 'scripts/', '*_report.md', 'servidor_local.js']) {
    assert.ok(vercelIgnore.includes(entry), `.vercelignore debe excluir ${entry}`);
  }

  const idbSrc = fs.readFileSync(path.join(process.cwd(), 'js/storage-idb.js'), 'utf8');
  assert.ok(idbSrc.includes('delete copy.pin;'), 'extractMetaFromState debe eliminar washer.pin en texto plano');
  assert.equal(/roles:\s*Array\.isArray\(stateObj\.roles\)/.test(idbSrc), false, 'extractMetaFromState no debe sincronizar roles legacy');

  const stateSrc = fs.readFileSync(path.join(process.cwd(), 'js/state.js'), 'utf8');
  assert.ok(stateSrc.includes("function canCurrentRoleEditOrders()"), 'js/state.js debe definir canCurrentRoleEditOrders()');
  assert.equal(stateSrc.includes('DEFAULT_WASHERS'), false, 'js/state.js no debe referenciar DEFAULT_WASHERS');
  assert.equal(stateSrc.includes('function seedInitialOrders'), false, 'js/state.js no debe incluir seedInitialOrders');
});

test('v6.6.0 Plan Básico API: explicit adminPin (400 INVALID_PIN), fail-closed activateDevice (403 ADMIN_PIN_NOT_CONFIGURED), and legacy maxDevices=2 clamped to 1', async () => {
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const suffix = Date.now();
  const legacyCode = 'LEG-' + suffix;
  const noPinCode = 'NOPIN-' + suffix;

  try {
    // 1. createTenant sin adminPin -> 400 INVALID_PIN
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: 'BADPIN-' + suffix, name: 'Sin PIN', plan: 'express' }
    }, r);
    assert.equal(r.out.statusCode, 400);
    assert.equal(r.out.body.errorCode, 'INVALID_PIN');

    // 2. Fila heredada con maxDevices: 2 en plan express debe acotarse a 1 en GET y activateDevice
    const store = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile, 'utf8')) : { tenants: {}, devices: {} };
    store.tenants[legacyCode] = {
      code: legacyCode,
      orgId: legacyCode,
      name: 'Legacy Basico',
      city: 'Cali',
      plan: 'express',
      status: 'active',
      adminPin: '4321',
      cajeroPin: '',
      washType: 'mixto',
      seq: 1,
      maxDevices: 2,
      washersConfig: []
    };
    store.tenants[noPinCode] = {
      code: noPinCode,
      orgId: noPinCode,
      name: 'Corrupt NoPin',
      city: 'Cali',
      plan: 'express',
      status: 'active',
      adminPin: '',
      cajeroPin: '',
      washType: 'mixto',
      seq: 1,
      maxDevices: 1,
      washersConfig: []
    };
    fs.writeFileSync(dataFile, JSON.stringify(store, null, 2), 'utf8');

    r = makeRes();
    await licensesHandler({ method: 'GET', headers: {}, query: { tenant: legacyCode } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.maxDevices, 1, 'GET debe acotar maxDevices heredado de 2 a 1 en express');

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: legacyCode, deviceId: 'dev_leg1', adminPin: '4321' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.maxDevices, 1);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: legacyCode, deviceId: 'dev_leg2', adminPin: '4321' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // 3. Sede sin adminPin válido -> 403 ADMIN_PIN_NOT_CONFIGURED (nunca fallback a 1234)
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: noPinCode, deviceId: 'dev_np1', adminPin: '1234' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'ADMIN_PIN_NOT_CONFIGURED');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});

test('v6.6.0 Core Offline Backup (js/backup.js): strips secrets, enforces Plan Básico caps, preserves Master washers & full history', () => {
  const backup = require('../js/backup.js');

  // 1. Exportación sanitizada: cero secretos ni PINs
  const payload = backup.buildSanitizedBackupPayload(
    {
      config: { businessName: 'Mi Lavadero', address: 'Cra 1', adminPin: '9999', signedToken: 'secret.tok' },
      services: [{ id: 's1', type: 'moto', name: 'Moto', price: 12000 }],
      washers: [{ id: 'w1', name: 'Carlos', phone: '300', pin: '1111', pinHash: 'deadbeef', active: true }],
      paymentMethods: [{ id: 'pm1', name: 'Efectivo' }],
      expenseCategories: ['Insumos'],
      orders: [{ id: 'o1', plate: 'ABC-123', price: 12000, createdAt: Date.now() - 30 * 86400000 }],
      expenses: [{ id: 'e1', desc: 'Jabón', amount: 5000 }],
      roles: [{ id: 'admin', pin: '9999' }],
      nextTicketNumber: 42
    },
    { code: 'KODIQ-AAA11', plan: 'express' },
    { id: 'express' }
  );

  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.tenantCode, 'KODIQ-AAA11');
  assert.equal(payload.roles, undefined);
  assert.equal(payload.config.adminPin, undefined);
  assert.equal(payload.config.signedToken, undefined);
  assert.equal(payload.washers[0].pin, undefined);
  assert.equal(payload.washers[0].pinHash, undefined);
  assert.equal(payload.orders.length, 1);

  // 2. Restauración en Plan Básico: respeta topes, filtra por washType, preserva operarios Master, businessName y printerWidth
  const expressPlan = {
    id: 'express',
    maxServices: 5,
    maxPaymentMethods: 2,
    maxExpenseCategories: 5,
    maxWashers: 3,
    allowWasherEdit: false,
    allowBusinessNameEdit: false,
    allowCloudSync: false
  };
  const masterWashers = [{ id: 'w_m1', name: 'Operario Oficial', phone: '310', active: true }];
  const incoming = {
    schemaVersion: 1,
    tenantCode: 'OTRA-SEDE',
    config: { businessName: 'Nombre Pirata', address: 'Calle Nueva', printerWidth: '80' },
    services: [
      { id: 's1', type: 'moto', name: 'M1', price: 10000 },
      { id: 's2', type: 'carro', name: 'C1', price: 20000 },
      { id: 's3', type: 'moto', name: 'M2', price: 12000 },
      { id: 's4', type: 'moto', name: 'M3', price: 14000 },
      { id: 's5', type: 'moto', name: 'M4', price: 16000 },
      { id: 's6', type: 'moto', name: 'M5', price: 18000 },
      { id: 's7', type: 'moto', name: 'M6', price: 20000 }
    ],
    washers: [
      { id: 'w_fake', name: 'Intruso', pin: '1234', active: true }
    ],
    paymentMethods: [
      { id: 'pm1', name: 'Efectivo' },
      { id: 'pm2', name: 'Nequi' },
      { id: 'pm3', name: 'Daviplata' }
    ],
    expenseCategories: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7'],
    orders: [
      { id: 'o_old', plate: 'OLD-001', price: 15000, createdAt: Date.now() - 45 * 86400000 },
      { id: 'o_new', plate: 'NEW-002', price: 20000, createdAt: Date.now() }
    ],
    expenses: [{ id: 'e1', desc: 'Agua', amount: 8000 }],
    nextTicketNumber: 99
  };

  const prep = backup.prepareSanitizedRestore(incoming, {
    plan: expressPlan,
    washType: 'solo_motos',
    currentConfig: { businessName: 'Lavadero Oficial', printerWidth: '58', washType: 'solo_motos' },
    existingWashers: masterWashers,
    tenantCode: 'KODIQ-AAA11'
  });

  assert.equal(prep.ok, true);
  assert.equal(prep.summary.tenantMismatch, true);
  assert.equal(prep.nextStatePatch.config.businessName, 'Lavadero Oficial');
  assert.equal(prep.nextStatePatch.config.printerWidth, '58');
  assert.equal(prep.nextStatePatch.config.address, 'Calle Nueva');
  assert.equal(prep.nextStatePatch.services.length, 5);
  assert.ok(prep.nextStatePatch.services.every(s => s.type === 'moto'));
  assert.equal(prep.nextStatePatch.paymentMethods.length, 2);
  assert.equal(prep.nextStatePatch.expenseCategories.length, 5);
  assert.deepEqual(prep.nextStatePatch.washers, masterWashers);
  assert.equal(prep.nextStatePatch.orders.length, 2, 'Restore debe conservar historial completo (>7 días)');

  // 3. Rechazar schemaVersion futura
  const futureRes = backup.prepareSanitizedRestore({ schemaVersion: 99, services: [], orders: [] }, { plan: expressPlan });
  assert.equal(futureRes.ok, false);
});

test('v6.6.0 Static Commercial Readiness: PLAN_TIERS.express flags, SW precache, and zero CALI-01', () => {
  const cfgSrc = fs.readFileSync(path.join(process.cwd(), 'js/config.js'), 'utf8');
  assert.ok(cfgSrc.includes("WASHQ_APP_VERSION = 'v6.6.2'"));
  assert.ok(cfgSrc.includes("WASHQ_CACHE_ID = 'washq-core-v6.6.2'"));
  assert.ok(cfgSrc.includes('DEFAULT_TENANTS = []'));
  assert.equal(cfgSrc.includes('DEFAULT_WASHERS'), false);
  assert.equal(cfgSrc.includes('CALI-01'), false);

  // Evaluar PLAN_TIERS en contexto aislado para verificar flags exactos
  const expressBlock = cfgSrc.slice(cfgSrc.indexOf('express: {'), cfgSrc.indexOf('pro: {'));
  assert.ok(expressBlock.includes('maxDevices: 1'));
  assert.ok(expressBlock.includes('allowBackup: true'));
  assert.ok(expressBlock.includes('allowOperarioLogin: false'));
  assert.ok(expressBlock.includes('allowRoleSwitch: false'));
  assert.ok(expressBlock.includes('allowCloudSync: false'));
  assert.ok(expressBlock.includes('allowCajero: false'));

  const proBlock = cfgSrc.slice(cfgSrc.indexOf('pro: {'), cfgSrc.indexOf('elite: {'));
  assert.ok(proBlock.includes('maxDevices: 3'));
  assert.ok(proBlock.includes('allowOperarioLogin: true'));
  assert.ok(proBlock.includes('allowRoleSwitch: true'));
  assert.ok(proBlock.includes('allowCloudSync: true'));

  const swSrc = fs.readFileSync(path.join(process.cwd(), 'sw.js'), 'utf8');
  assert.ok(swSrc.includes("CORE_CACHE = 'washq-core-v6.6.2'"));
  assert.ok(swSrc.includes("'/js/backup.js'"));
  assert.equal(swSrc.includes("'/index.html'"), false, 'sw.js no debe precachear /index.html (Cloudflare devuelve 307 redirected:true)');
  assert.ok(swSrc.includes('async function toCleanResponse('), 'sw.js debe limpiar respuestas redirected:true');
  assert.ok(swSrc.includes('async function handleNavigationRequest('), 'sw.js debe resolver navegación offline con async/await');
  assert.ok(swSrc.includes("ignoreSearch: true"), 'sw.js debe usar ignoreSearch: true en modo offline');

  const dataLic = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/licenses.json'), 'utf8'));
  assert.equal(dataLic.tenants['CALI-01'], undefined, 'data/licenses.json no debe contener CALI-01');
});

test('Cloudflare D1 adapter: real SQLite schema, licenses CRUD, maxDevices=1, bundle gating, and sync push/pull', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(':memory:');
  const schemaSql = fs.readFileSync(path.join(process.cwd(), 'docs/cloudflare_d1_schema.sql'), 'utf8');
  db.exec(schemaSql);

  // Shim fiel a la API de Cloudflare D1 sobre SQLite real
  const d1 = {
    prepare(sql) {
      let params = [];
      const stmt = db.prepare(sql);
      return {
        bind(...args) {
          params = args;
          return this;
        },
        async first() {
          const row = stmt.get(...params);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: stmt.all(...params) };
        },
        async run() {
          const info = stmt.run(...params);
          return { success: true, meta: info };
        }
      };
    },
    async batch(stmts) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    }
  };

  try {
    // 1. Crear sede Básica en D1 con 2 operarios sin PIN
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'createTenant',
        code: 'CF-BAS-01',
        name: 'Lavadero Cloudflare Basico',
        city: 'Cali',
        plan: 'express',
        adminPin: '4826',
        washersConfig: [
          { id: 'w1', name: 'Luis', active: true },
          { id: 'w2', name: 'Mario', active: true }
        ]
      },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.tenant.maxDevices, 1);

    // 2. Activar dispositivo 1 -> 200; dispositivo 2 -> 403 MAX_DEVICES_REACHED
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: {},
      body: { action: 'activateDevice', code: 'CF-BAS-01', deviceId: 'dev_cf_01', deviceLabel: 'PC', adminPin: '4826' },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.washers.length, 2);
    const basicTok = r.out.body.signedToken;

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: {},
      body: { action: 'activateDevice', code: 'CF-BAS-01', deviceId: 'dev_cf_02', deviceLabel: 'Cel', adminPin: '4826' },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // 3. Bundle en D1: Básico -> 403
    r = makeRes();
    await bundleHandler({
      method: 'GET',
      headers: { 'x-washq-license': basicTok },
      query: { tier: 'pro' },
      _d1: d1,
      _bundles: { pro: '// pro bundle', elite: '// elite bundle' }
    }, r);
    assert.equal(r.out.statusCode, 403);

    // 4. Crear sede Turbo en D1, activar, entregar bundle pre-cargado y ejecutar sync push + pull
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: 'CF-PRO-01', name: 'Lavadero Turbo D1', city: 'Cali', plan: 'pro', adminPin: '7531', cajeroPin: '9513' },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: {},
      body: { action: 'activateDevice', code: 'CF-PRO-01', deviceId: 'dev_cf_p1', deviceLabel: 'Caja 1', adminPin: '7531' },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    const proTok = r.out.body.signedToken;

    r = makeRes();
    await bundleHandler({
      method: 'GET',
      headers: { 'x-washq-license': proTok },
      query: { tier: 'pro' },
      _d1: d1,
      _bundles: { pro: '// pro bundle ok', elite: '// elite bundle' }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.text, '// pro bundle ok');

    const tNow = Date.now();
    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': proTok },
      body: {
        action: 'push',
        ops: [
          { opId: 1, entityType: 'meta', entityId: 'meta', payload: { washers: [{ id: 'w1', name: 'Carlos', active: true }] }, deleted: false, clientUpdatedAt: tNow },
          { opId: 2, entityType: 'order', entityId: 'ord_d1_1', payload: { id: 'ord_d1_1', plate: 'CFW-100', price: 22000 }, deleted: false, clientUpdatedAt: tNow }
        ]
      },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.deepEqual(r.out.body.ackIds, [1, 2]);

    r = makeRes();
    await syncHandler({
      method: 'POST',
      headers: { 'x-washq-license': proTok },
      body: { action: 'pull', since: '', limit: 100 },
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.meta.payload.washers[0].name, 'Carlos');
    assert.equal(r.out.body.orders.length, 1);
    assert.equal(r.out.body.orders[0].payload.plate, 'CFW-100');

    // 5. GET Master en D1 retorna storageMode = 'd1' y ambos tenants
    r = makeRes();
    await licensesHandler({
      method: 'GET',
      headers: { authorization: 'Bearer test-master-key' },
      query: {},
      _d1: d1
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.storageMode, 'd1');
    assert.equal(r.out.body.stats.total, 2);
  } finally {
    db.close();
  }
});

test('v6.6.1 Audit Fixes: getActivePlan in backup.js, cf-connecting-ip rate-limit, D1 fail-closed 503, master rate-limit, offline guard, and Cloudflare hardening', async () => {
  // 1. js/backup.js usa getActivePlan (nunca getCurrentPlan) y tiene reader.onerror
  const backupSrc = fs.readFileSync(path.join(process.cwd(), 'js/backup.js'), 'utf8');
  assert.equal(backupSrc.includes('getCurrentPlan'), false, 'js/backup.js no debe llamar getCurrentPlan()');
  assert.ok(backupSrc.includes('getActivePlan'), 'js/backup.js debe usar getActivePlan()');
  assert.ok(backupSrc.includes('reader.onerror'), 'js/backup.js debe manejar reader.onerror');

  // 2. js/app.js protege forcePwaCacheRefresh() contra modo offline
  const appSrc = fs.readFileSync(path.join(process.cwd(), 'js/app.js'), 'utf8');
  assert.ok(appSrc.includes('navigator.onLine === false'), 'forcePwaCacheRefresh debe bloquearse sin conexión');

  // 3. js/views/caja.js diferencia Efectivo en Cajón vs Balance Neto del Día en WhatsApp Básico
  const cajaSrc = fs.readFileSync(path.join(process.cwd(), 'js/views/caja.js'), 'utf8');
  assert.equal(cajaSrc.includes('*Efectivo Neto en Caja:*'), false);
  assert.ok(cajaSrc.includes('*Efectivo en Cajón:*'));
  assert.ok(cajaSrc.includes('*Balance Neto del Día:*'));

  // 4. .assetsignore y _headers
  const assetsIgnore = fs.readFileSync(path.join(process.cwd(), '.assetsignore'), 'utf8');
  for (const item of ['.env', '.env.*', 'v2/']) {
    assert.ok(assetsIgnore.includes(item), `.assetsignore debe excluir ${item}`);
  }
  const cfHeaders = fs.readFileSync(path.join(process.cwd(), '_headers'), 'utf8');
  assert.ok(cfHeaders.includes('/master.html') && cfHeaders.includes('private, no-store'));
  assert.ok(cfHeaders.includes('/index.html') && cfHeaders.includes('/js/*'));

  // 5. Cloudflare Worker sin env.DB debe fallar cerrado con 503 DATABASE_NOT_CONFIGURED
  let r = makeRes();
  await licensesHandler({
    method: 'GET',
    headers: {},
    query: { tenant: 'ANY-01' },
    _isCloudflareWorker: true,
    _d1: null
  }, r);
  assert.equal(r.out.statusCode, 503);
  assert.equal(r.out.body.errorCode, 'DATABASE_NOT_CONFIGURED');

  // 6. Rate-limit en MASTER_ADMIN_KEY y prioridad a cf-connecting-ip (ignora X-Forwarded-For falsificado)
  for (let i = 0; i < 5; i++) {
    r = makeRes();
    await licensesHandler({
      method: 'GET',
      headers: {
        'cf-connecting-ip': '203.0.113.55',
        'x-forwarded-for': `10.0.0.${i + 1}`,
        authorization: 'Bearer wrong-master-key'
      },
      query: {}
    }, r);
    assert.equal(r.out.statusCode, 403);
  }
  r = makeRes();
  await licensesHandler({
    method: 'GET',
    headers: {
      'cf-connecting-ip': '203.0.113.55',
      'x-forwarded-for': '10.0.0.99',
      authorization: 'Bearer test-master-key'
    },
    query: {}
  }, r);
  assert.equal(r.out.statusCode, 429);
  assert.equal(r.out.body.errorCode, 'TOO_MANY_ATTEMPTS');
});

test('v6.6.1 Express Closure: IDB auto-reconnect, empty paymentMethods fallback, editTenant downgrade device trim, and zero alert() in orders.js', async () => {
  // 1. IndexedDB auto-reconnect tras onclose (sin split-brain hacia localStorage)
  const idbSrc = fs.readFileSync(path.join(process.cwd(), 'js/storage-idb.js'), 'utf8');
  assert.ok(idbSrc.includes('async function ensureIdbOpen()'), 'js/storage-idb.js debe definir ensureIdbOpen()');
  assert.equal(idbSrc.includes('if (!washqIdbAvailable || !washqIdb) {\n    try {\n      const storageKey'), false, 'enqueueSave no debe desviar a localStorage cuando solo washqIdb es null');

  // 2. backup.js: fallback a defaultPaymentMethods si el JSON trae paymentMethods: [] + rollback RAM
  const backup = require('../js/backup.js');
  const prepEmptyPm = backup.prepareSanitizedRestore(
    { schemaVersion: 1, services: [{ id: 's1', type: 'moto', name: 'Moto', price: 12000 }], orders: [], paymentMethods: [] },
    {
      plan: { id: 'express', maxServices: 5, maxPaymentMethods: 2, maxExpenseCategories: 5, allowWasherEdit: false, allowBusinessNameEdit: false },
      defaultPaymentMethods: [{ id: 'pm_efectivo', name: 'Efectivo', icon: 'efectivo' }]
    }
  );
  assert.equal(prepEmptyPm.ok, true);
  assert.equal(prepEmptyPm.nextStatePatch.paymentMethods.length, 1);
  assert.equal(prepEmptyPm.nextStatePatch.paymentMethods[0].id, 'pm_efectivo');

  const backupSrc = fs.readFileSync(path.join(process.cwd(), 'js/backup.js'), 'utf8');
  assert.ok(backupSrc.includes('appState = prevAppState;'), 'backup.js debe revertir appState en RAM si falla saveToStorage');

  // 3. Cero alert() nativos en js/components/orders.js
  const ordersSrc = fs.readFileSync(path.join(process.cwd(), 'js/components/orders.js'), 'utf8');
  assert.equal(/\balert\s*\(/.test(ordersSrc), false, 'orders.js no debe usar alert() nativo');

  // 4. editTenant revoca dispositivos excedentes al hacer downgrade de Turbo (3) a Básico (1)
  const dataFile = path.join(process.cwd(), 'data', 'licenses.json');
  const hadDataFile = fs.existsSync(dataFile);
  const prevContent = hadDataFile ? fs.readFileSync(dataFile, 'utf8') : null;
  const code = 'EDTDWN-' + Date.now();
  try {
    let r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code, name: 'Edit Downgrade', city: 'Cali', plan: 'pro', adminPin: '6428', cajeroPin: '2468' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    for (let i = 1; i <= 2; i++) {
      r = makeRes();
      await licensesHandler({
        method: 'POST',
        headers: {},
        body: { action: 'activateDevice', code, deviceId: `dev_ed_${i}`, deviceLabel: `Eq ${i}`, adminPin: '6428' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'editTenant', code, name: 'Edit Downgrade', plan: 'express' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'listDevices', code }
    }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.maxDevices, 1);
    assert.equal(r.out.body.devices.length, 1, 'editTenant debe revocar dispositivos excedentes al bajar a express');
  } finally {
    if (hadDataFile && prevContent !== null) fs.writeFileSync(dataFile, prevContent, 'utf8');
    else if (!hadDataFile && fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  }
});
