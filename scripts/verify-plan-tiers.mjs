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
        body: { action: 'createTenant', code, name: code, city: 'Cali', plan }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }

    // Turbo: 3 dispositivos OK, 4to -> 403 MAX_DEVICES_REACHED
    for (let i = 1; i <= 3; i++) {
      const r = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cTurbo, deviceId: `dev_t_${i}`, deviceLabel: `T${i}` } }, r);
      assert.equal(r.out.statusCode, 200);
    }
    let r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cTurbo, deviceId: 'dev_t_4', deviceLabel: 'T4' } }, r);
    assert.equal(r.out.statusCode, 403);
    assert.equal(r.out.body.errorCode, 'MAX_DEVICES_REACHED');

    // Full: 5 dispositivos OK, 6to -> 403 MAX_DEVICES_REACHED
    for (let i = 1; i <= 5; i++) {
      const rf = makeRes();
      await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cFull, deviceId: `dev_f_${i}`, deviceLabel: `F${i}` } }, rf);
      assert.equal(rf.out.statusCode, 200);
    }
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: cFull, deviceId: 'dev_f_6', deviceLabel: 'F6' } }, r);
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
      body: { action: 'createTenant', code, name: 'Downgrade Test', city: 'Cali', plan: 'elite' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_dg1', deviceLabel: 'PC' } }, r);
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
      body: { action: 'createTenant', code, name: 'Inactive Test', city: 'Cali', plan: 'pro' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_in1', deviceLabel: 'PC' } }, r);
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
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_in2', deviceLabel: 'PC2' } }, r);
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
      body: { action: 'createTenant', code: renameOrig, name: 'Rename Test', city: 'Cali', plan: 'express' }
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
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code: renameNew, deviceId: 'dev_lock1', deviceLabel: 'PC' } }, r);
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
        body: { action: 'createTenant', code: `${orgCode}-${i}`, orgId: orgCode, name: `Sede ${i}`, city: 'Cali', plan: 'pro' }
      }, r);
      assert.equal(r.out.statusCode, 200);
    }
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: { action: 'createTenant', code: `${orgCode}-4`, orgId: orgCode, name: 'Sede 4', city: 'Cali', plan: 'pro' }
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
      body: { action: 'createTenant', code, name: 'Pagination Test', city: 'Cali', plan: 'pro' }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_pg1', deviceLabel: 'PC' } }, r);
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
        washersConfig: [
          { id: 'w1', name: 'Op 1', pin: '1111' },
          { id: 'w2', name: 'Op 2', pin: '2222' },
          { id: 'w3', name: 'Op 3', pin: '3333' },
          { id: 'w4', name: 'Op 4', pin: '4444' }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 400);
    assert.equal(r.out.body.errorCode, 'INVALID_WASHERS_CONFIG');

    // 4. Crear sede Básica con 2 operarios -> 200, sin PIN en texto plano
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'createTenant',
        code,
        name: 'Basico Washers',
        plan: 'express',
        washersConfig: [
          { id: 'w1', name: 'Juan', pin: '1111', active: true },
          { id: 'w2', name: 'Pedro', pin: '2222', active: true }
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

    // 6. activateDevice SÍ incluye washers con pinHash y sin pin plano
    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_bw1', deviceLabel: 'PC' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.washers.length, 2);
    assert.equal(r.out.body.washers[0].pin, undefined);
    assert.equal(r.out.body.washers[0].pinHash, cryptoMod.hashPin(code, 'w1:1111'));

    // 7. editTenant sin pin preserva pinHash existente
    r = makeRes();
    await licensesHandler({
      method: 'POST',
      headers: { authorization: 'Bearer test-master-key' },
      body: {
        action: 'editTenant',
        code,
        name: 'Basico Washers',
        plan: 'express',
        washersConfig: [
          { id: 'w1', name: 'Juan Editado', active: true }
        ]
      }
    }, r);
    assert.equal(r.out.statusCode, 200);

    r = makeRes();
    await licensesHandler({ method: 'POST', headers: {}, body: { action: 'activateDevice', code, deviceId: 'dev_bw1', deviceLabel: 'PC' } }, r);
    assert.equal(r.out.statusCode, 200);
    assert.equal(r.out.body.washers[0].name, 'Juan Editado');
    assert.equal(r.out.body.washers[0].pinHash, cryptoMod.hashPin(code, 'w1:1111'));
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
