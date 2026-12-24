import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { utf8, toBase64Url, fromBase64Url } from '../backend/src/bytes.js';
import { createVapidKeys, encrypt, vapidAuthorization } from '../backend/src/webpush.js';

const ece = createRequire(import.meta.url)('http_ece');
const random = (n) => new Uint8Array(crypto.randomBytes(n));

function phone() {
  const ecdh = crypto.createECDH('prime256v1');
  const publicKey = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return {
    keys: { p256dh: publicKey.toString('base64url'), auth: auth.toString('base64url') },
    read: (body) => ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ecdh, authSecret: auth }).toString('utf8'),
  };
}

test('text and base64url survive a round trip', () => {
  for (const text of ['', 'a', 'Їжак – №7', '🚲 bike']) {
    assert.deepEqual(Buffer.from(utf8(text)), Buffer.from(text, 'utf8'));
  }
  for (let n = 0; n < 20; n++) {
    const bytes = random(n);
    assert.equal(toBase64Url(bytes), Buffer.from(bytes).toString('base64url'));
    assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  }
});

test('the phone can read what was sent', () => {
  const device = phone();
  const message = JSON.stringify({ title: 'Є прогрес?', body: '№7 – міст' });
  assert.equal(device.read(encrypt(utf8(message), device.keys, random)), message);
});

test('the same message never looks the same twice', () => {
  const device = phone();
  assert.notDeepEqual(encrypt(utf8('hi'), device.keys, random), encrypt(utf8('hi'), device.keys, random));
});

test('the push service can check who is sending', () => {
  const keys = createVapidKeys(random);
  const now = 1791000000;
  const header = vapidAuthorization('https://push.example.com/send/abc', keys, 'https://example.org/', now);
  const [, token, publicKey] = /^vapid t=([^,]+), k=(.+)$/.exec(header);
  assert.equal(publicKey, keys.publicKey);

  const [head, claims, signature] = token.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(head, 'base64url')), { typ: 'JWT', alg: 'ES256' });
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')),
    { aud: 'https://push.example.com', exp: now + 12 * 3600, sub: 'https://example.org/' });

  const point = Buffer.from(publicKey, 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: {
    kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url'),
  } });
  assert.equal(crypto.verify('sha256', Buffer.from(`${head}.${claims}`),
    { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), true);
});
