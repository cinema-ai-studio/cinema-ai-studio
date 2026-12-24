// WebCrypto helpers for the Workers runtime: PBKDF2 passwords, AES-GCM provider keys.

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) s += String.fromCharCode(arr[i]);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromB64url(str) {
  const s = atob(str.replaceAll('-', '+').replaceAll('_', '/'));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i);
  return out;
}

export function newId(prefix = '') {
  return `${prefix}${crypto.randomUUID()}`;
}

export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return b64url(buf);
}

async function pbkdf2(password, salt, iterations = 120000) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt);
  return `pbkdf2$${b64url(salt)}$${b64url(hash)}`;
}

export async function verifyPassword(password, stored) {
  try {
    const [scheme, saltB, hashB] = String(stored).split('$');
    if (scheme !== 'pbkdf2') return false;
    const salt = fromB64url(saltB);
    const expected = fromB64url(hashB);
    const derived = await pbkdf2(password, salt);
    if (derived.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < derived.length; i += 1) diff |= derived[i] ^ expected[i];
    return diff === 0;
  } catch {
    return false;
  }
}

async function aesKey(secret) {
  const base = await crypto.subtle.digest('SHA-256', enc.encode(secret || 'cinema-dev-secret'));
  return crypto.subtle.importKey('raw', base, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptJson(obj, secret) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(secret);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj)));
  return `v1.${b64url(iv)}.${b64url(new Uint8Array(data))}`;
}

export async function decryptJson(payload, secret) {
  try {
    const [v, ivB, dataB] = String(payload).split('.');
    if (v !== 'v1') return null;
    const key = await aesKey(secret);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(ivB) }, key, fromB64url(dataB));
    return JSON.parse(dec.decode(plain));
  } catch {
    return null;
  }
}

export function maskSecret(value) {
  if (!value) return '';
  const s = String(value);
  if (s.length <= 8) return '••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}
