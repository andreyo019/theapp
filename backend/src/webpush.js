// Standard web push: message encryption (RFC 8291 over RFC 8188) and sender
// identification (RFC 8292). Randomness is passed in because Apps Script has no
// crypto object.

import { p256 } from '@noble/curves/nist.js';
import { gcm } from '@noble/ciphers/aes.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8, toBase64Url, fromBase64Url, concat } from './bytes.js';

const TOKEN_LIFE_SECONDS = 12 * 3600;
const RECORD_SIZE = 4096;

function createKeyPair(randomBytes) {
  const secret = p256.utils.randomSecretKey(randomBytes(p256.lengths.seed));
  return { secret, public: p256.getPublicKey(secret, false) };
}

export function createVapidKeys(randomBytes) {
  const pair = createKeyPair(randomBytes);
  return { publicKey: toBase64Url(pair.public), secretKey: toBase64Url(pair.secret) };
}

export function encrypt(message, { p256dh, auth }, randomBytes) {
  const receiver = fromBase64Url(p256dh);
  const sender = createKeyPair(randomBytes);
  const salt = randomBytes(16);
  const shared = p256.getSharedSecret(sender.secret, receiver, true).slice(1);

  const info = concat(utf8('WebPush: info\0'), receiver, sender.public);
  const input = hkdf(sha256, shared, fromBase64Url(auth), info, 32);
  const key = hkdf(sha256, input, salt, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(sha256, input, salt, utf8('Content-Encoding: nonce\0'), 12);

  const header = concat(salt, Uint8Array.of(0, 0, RECORD_SIZE >> 8, RECORD_SIZE & 255, sender.public.length), sender.public);
  return concat(header, gcm(key, nonce).encrypt(concat(message, Uint8Array.of(2))));
}

export function vapidAuthorization(endpoint, keys, subject, nowSeconds) {
  const encode = (value) => toBase64Url(utf8(JSON.stringify(value)));
  const audience = /^https:\/\/[^/]+/.exec(endpoint)[0];
  const signed = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud: audience, exp: nowSeconds + TOKEN_LIFE_SECONDS, sub: subject })}`;
  const signature = p256.sign(utf8(signed), fromBase64Url(keys.secretKey));
  return `vapid t=${signed}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}
