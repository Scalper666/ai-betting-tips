// The login's small cryptography, shared by the auth endpoints. Web Crypto
// only: runs in a Worker and in Node alike. Ported from AIScalp
// (src/auth/token.ts there), where it has been in production since Dec 2026.
//
// A session is a signed, self-contained cookie value `uid.exp.signature`:
// nothing is stored for it on the server, and it cannot be forged without the
// site's secret.

const enc = new TextEncoder();

/** base64url without padding */
export function b64u(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A random id of `bytes` bytes: 16 give 22 characters, all valid in a Telegram deep link. */
export function randomId(bytes = 16) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return b64u(a);
}

/** The four digits shown on the site and repeated by the bot, for the visitor to compare. */
export function randomPin() {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return String(a[0] % 10000).padStart(4, '0');
}

export async function sha256(text) {
  return b64u(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(text)));
}

/** Compares without stopping at the first different character. */
export function sameText(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** The cookie value for the account `uid`, valid for `ttlSec` seconds. */
export async function signSession(uid, secret, ttlSec, now = Date.now()) {
  const body = `${uid}.${Math.floor(now / 1000) + ttlSec}`;
  return `${body}.${await hmac(secret, body)}`;
}

/** The account a cookie value belongs to; null when it is forged, malformed or expired. */
export async function readSession(token, secret, now = Date.now()) {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [uid, exp, sig] = parts;
  if (!/^\d{1,16}$/.test(uid) || !/^\d{1,12}$/.test(exp)) return null;
  if (!sameText(sig, await hmac(secret, `${uid}.${exp}`))) return null;
  if (Number(exp) * 1000 <= now) return null;
  return Number(uid);
}

/** One cookie out of a Cookie header. */
export function cookieValue(header, name) {
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** An address is kept only as a keyed hash: enough to limit repeats, useless for finding the visitor. */
export async function hashIp(ip, secret) {
  return (await hmac(secret, `ip:${ip}`)).slice(0, 22);
}

function unb64u(text) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * The payload of a JWT signed with HS256 and `secret`; null when the token is
 * malformed, signed with anything else, forged, not yet valid or expired. The
 * payment provider signs its notifications this way.
 */
export async function readJwtHs256(token, secret, now = Date.now()) {
  if (typeof token !== 'string' || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const head = unb64u(h);
  const body = unb64u(p);
  const sig = unb64u(s);
  if (!head || !body || !sig) return null;
  const dec = new TextDecoder();
  let header;
  let payload;
  try {
    header = JSON.parse(dec.decode(head));
    payload = JSON.parse(dec.decode(body));
  } catch {
    return null;
  }
  // "none" and the public-key algorithms are refused: only the shared secret counts
  if (!header || typeof header !== 'object' || header.alg !== 'HS256') return null;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  if (!(await crypto.subtle.verify('HMAC', key, sig, enc.encode(`${h}.${p}`)))) return null;
  const sec = now / 1000;
  // a minute of slack for clocks that disagree
  if (typeof payload.exp === 'number' && payload.exp + 60 < sec) return null;
  if (typeof payload.nbf === 'number' && payload.nbf - 60 > sec) return null;
  return payload;
}

/** A keyed fingerprint of an account id: tells a returning account from a new one without keeping the id. */
export async function fingerprint(uid, secret) {
  return (await hmac(secret, `gone:${uid}`)).slice(0, 32);
}
