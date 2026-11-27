const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeBase32,
  decodeQrPayload,
  sortDecodedItems,
  buildCsvExport,
} = require('../decoder.js');

// Minimal protobuf encoder helper for tests
function encodeVarint(n) {
  const bytes = [];
  let v = BigInt(n);
  while (v >= 0x80n) {
    bytes.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  bytes.push(Number(v));
  return bytes;
}

function fieldBytes(fieldNum, data) {
  const tag = encodeVarint((fieldNum << 3) | 2);
  const len = encodeVarint(data.length);
  return [...tag, ...len, ...data];
}

function fieldVarint(fieldNum, val) {
  const tag = encodeVarint((fieldNum << 3) | 0);
  return [...tag, ...encodeVarint(val)];
}

function buildOtpParam({ secret, name, issuer, algorithm = 1, digits = 1, type = 2 }) {
  return [
    ...fieldBytes(1, Buffer.from(secret)),
    ...fieldBytes(2, Buffer.from(name, 'utf8')),
    ...(issuer ? fieldBytes(3, Buffer.from(issuer, 'utf8')) : []),
    ...fieldVarint(4, algorithm),
    ...fieldVarint(5, digits),
    ...fieldVarint(6, type),
  ];
}

function buildMigrationUri({ accounts, batchSize = 1, batchIndex = 0, batchId = 42 }) {
  const bytes = [];
  for (const acc of accounts) {
    bytes.push(...fieldBytes(1, buildOtpParam(acc)));
  }
  bytes.push(...fieldVarint(2, 1));
  bytes.push(...fieldVarint(3, batchSize));
  bytes.push(...fieldVarint(4, batchIndex));
  bytes.push(...fieldVarint(5, batchId));

  const b64 = Buffer.from(bytes).toString('base64');
  return `otpauth-migration://offline?data=${encodeURIComponent(b64)}`;
}

test('encodeBase32 encodes RFC 4648 test vector', () => {
  assert.equal(encodeBase32(Buffer.from('foobar')), 'MZXW6YTBOI');
});

test('decodeQrPayload decodes single-key migration QR', () => {
  const uri = buildMigrationUri({
    accounts: [{ secret: '12345678901234567890', name: 'alice@example.com', issuer: 'GitHub' }],
    batchSize: 1,
    batchIndex: 0,
    batchId: 100,
  });

  const payload = decodeQrPayload(uri);
  assert.equal(payload.kind, 'migration');
  assert.equal(payload.batchSize, 1);
  assert.equal(payload.batchIndex, 0);
  assert.equal(payload.accounts.length, 1);
  assert.equal(payload.accounts[0].issuer, 'GitHub');
  assert.equal(payload.accounts[0].name, 'alice@example.com');
  assert.equal(payload.accounts[0].secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.ok(payload.accounts[0].uri.startsWith('otpauth://totp/GitHub%3Aalice%40example.com?'));
});

test('decodeQrPayload decodes multi-key migration QR', () => {
  const uri = buildMigrationUri({
    accounts: [
      { secret: 'secret-one', name: 'user1@test.com', issuer: 'AWS' },
      { secret: 'secret-two', name: 'user2@test.com', issuer: 'Cloudflare', algorithm: 2, digits: 2 },
    ],
  });

  const payload = decodeQrPayload(uri);
  assert.equal(payload.accounts.length, 2);
  assert.equal(payload.accounts[0].issuer, 'AWS');
  assert.equal(payload.accounts[1].issuer, 'Cloudflare');
  assert.equal(payload.accounts[1].algorithm, 'SHA256');
  assert.equal(payload.accounts[1].digits, 8);
});

test('sortDecodedItems auto-sorts out-of-order screenshots, deduplicates, and flags missing parts', () => {
  const part3 = decodeQrPayload(
    buildMigrationUri({
      accounts: [{ secret: 'key3', name: 'c@example.com', issuer: 'ServiceC' }],
      batchSize: 3,
      batchIndex: 2,
      batchId: 777,
    })
  );
  const part1 = decodeQrPayload(
    buildMigrationUri({
      accounts: [{ secret: 'key1', name: 'a@example.com', issuer: 'ServiceA' }],
      batchSize: 3,
      batchIndex: 0,
      batchId: 777,
    })
  );

  // Drop in reverse order + duplicate part1, missing part2 (index 1)
  const sorted = sortDecodedItems([
    { fileName: 'screen3.png', payload: part3 },
    { fileName: 'screen1.png', payload: part1 },
    { fileName: 'screen1-dup.png', payload: part1 },
  ]);

  assert.equal(sorted.duplicateCount, 1);
  assert.deepEqual(
    sorted.sortedItems.map((i) => i.fileName),
    ['screen1.png', 'screen3.png']
  );
  assert.deepEqual(
    sorted.accounts.map((a) => a.issuer),
    ['ServiceA', 'ServiceC']
  );
  assert.equal(sorted.batches[0].isComplete, false);
  assert.deepEqual(sorted.batches[0].missingIndices, [1]);
});

test('decodeQrPayload parses standard otpauth:// URI and builds CSV', () => {
  const payload = decodeQrPayload('otpauth://totp/Stripe:me%40site.com?secret=JBSWY3DPEHPK3PXP&issuer=Stripe');
  assert.equal(payload.kind, 'standard');
  assert.equal(payload.accounts[0].issuer, 'Stripe');
  assert.equal(payload.accounts[0].name, 'me@site.com');

  const csv = buildCsvExport(payload.accounts);
  assert.ok(csv.includes('Title,URL,Username,Password,Notes,OTPAuth'));
  assert.ok(csv.includes('Stripe'));
  assert.ok(csv.includes('otpauth://totp/'));
});
