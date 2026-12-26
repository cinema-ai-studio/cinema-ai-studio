// TOTP (RFC 6238) with SHA-1 and 6 digits, the scheme every authenticator app speaks.
// Nothing here is a placeholder: the same code an authenticator shows is computed from the same secret.

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  const clean = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function randomSecret(bytes = 20) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base32Encode(buf);
}

export async function totpCode(secret, step = Math.floor(Date.now() / 30000)) {
  const key = base32Decode(secret);
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new Uint8Array(8);
  let t = step;
  for (let i = 7; i >= 0; i -= 1) {
    msg[i] = t & 255;
    t = Math.floor(t / 256);
  }
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, msg));
  const offset = sig[sig.length - 1] & 15;
  const bin = ((sig[offset] & 127) << 24) | ((sig[offset + 1] & 255) << 16) | ((sig[offset + 2] & 255) << 8) | (sig[offset + 3] & 255);
  return String(bin % 1_000_000).padStart(6, '0');
}

// Accept the previous, current and next step, so a clock a few seconds out still signs in.
export async function verifyTotp(secret, code) {
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length !== 6) return false;
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now - 1, now, now + 1]) {
    if (await totpCode(secret, step) === clean) return true;
  }
  return false;
}
