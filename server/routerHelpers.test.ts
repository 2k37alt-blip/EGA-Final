import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCollectorScript,
  buildRouterEnvSnippet,
  generateIngestApiKey,
  isValidHostOrIp,
  verifyEnvKeyTimingSafe,
  verifyKeyHashTimingSafe,
} from './routerHelpers';

test('generateIngestApiKey produces valid prefixed CSPRNG key and matches SHA-256 hash', () => {
  const first = generateIngestApiKey();
  const second = generateIngestApiKey();

  assert.ok(first.rawKey.startsWith('afl_'));
  assert.notEqual(first.rawKey, second.rawKey);
  assert.equal(first.keyHash.length, 64);
  assert.ok(first.keyPrefix.includes('...'));
  assert.equal(verifyKeyHashTimingSafe(first.rawKey, first.keyHash), true);
  assert.equal(verifyKeyHashTimingSafe(second.rawKey, first.keyHash), false);
  assert.equal(verifyKeyHashTimingSafe('', first.keyHash), false);
});

test('verifyEnvKeyTimingSafe compares keys strictly', () => {
  assert.equal(verifyEnvKeyTimingSafe('secret-123', 'secret-123'), true);
  assert.equal(verifyEnvKeyTimingSafe('secret-124', 'secret-123'), false);
  assert.equal(verifyEnvKeyTimingSafe('short', 'secret-123'), false);
  assert.equal(verifyEnvKeyTimingSafe('', 'secret-123'), false);
});

test('isValidHostOrIp accepts valid IPv4/hostnames and rejects bad values', () => {
  assert.equal(isValidHostOrIp('192.168.10.21'), true);
  assert.equal(isValidHostOrIp('10.8.0.1'), true);
  assert.equal(isValidHostOrIp('gw-boiler.example.vn'), true);
  assert.equal(isValidHostOrIp('999.168.10.1'), false);
  assert.equal(isValidHostOrIp('http://192.168.10.1'), false);
  assert.equal(isValidHostOrIp('bad host; rm -rf /'), false);
});

test('buildRouterEnvSnippet and buildCollectorScript omit real secrets and include router settings', () => {
  const cfg = {
    boilerId: 'b-lh01',
    routerModel: 'GL.iNet GL-X3000',
    routerVpnIp: '10.8.0.1',
    routerLanIp: '192.168.10.1',
    dtiIp: '192.168.10.21',
    dtiPort: 502,
    dtiUnitId: 1,
    pollIntervalSec: 10,
    batchSize: 60,
    simPrimary: 'Viettel',
    simBackup: 'VNPT',
    autoFailover: true,
    ingestUrlOverride: '',
  };
  const snippet = buildRouterEnvSnippet(cfg, 'https://boiler.onrender.com/api/ingest');
  assert.ok(snippet.includes('DTI_HOST=192.168.10.21'));
  assert.ok(snippet.includes('INGEST_BATCH_URL=https://boiler.onrender.com/api/ingest/batch'));
  assert.ok(snippet.includes('<DAN_KHOA_API_VAO_DAY>'));

  const script = buildCollectorScript(cfg, 'https://boiler.onrender.com/api/ingest');
  assert.ok(script.includes('process.env.INGEST_API_KEY'));
  assert.ok(script.includes('192.168.10.21'));
  assert.ok(script.includes('https://boiler.onrender.com/api/ingest/batch'));
  assert.ok(!script.includes('afl_'));
});
