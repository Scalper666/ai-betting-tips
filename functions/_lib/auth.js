// Accounts: what the login endpoints (functions/api/auth, functions/api/tg)
// share. A file without an onRequest export is not a route.
//
// An account is a Telegram user who confirmed a login in the site's bot. The
// site stores the Telegram id, the first name, the username and the language,
// nothing else: no phone number, no password, no message history.
//
// Nothing here works until the Pages project has all five settings (see
// `configured`). Until then /api/auth/me answers `enabled: false` and the
// site shows no login at all.
//
//   DB                 D1 database bound to the Pages project under this name
//   TG_BOT_TOKEN       the bot's token from BotFather (secret)
//   TG_BOT_USERNAME    the bot's username without @
//   TG_WEBHOOK_SECRET  any long random string of A-Z a-z 0-9 _ - : Telegram
//                      sends it back with every update (secret)
//   SESSION_SECRET     any long random string: signs the session cookie (secret)
//
// The paid plan (Pro) is a second switch on top of the login:
//
//   AUTH_PRO           "on": the site is for accounts with a paid period
//   TRYBIT_API_KEY     the payment provider's project API key (secret)
//   TRYBIT_SECRET      the provider's project secret key: its notifications
//                      are signed with it (secret)
//   TRYBIT_SHOP_ID     the shop's id in the provider's account
//   TRYBIT_TEST        "on": invoices confirmed in the provider's test mode
//                      open access too. Off in production.
//   TRYBIT_CURRENCIES  optional: the coins an invoice may be paid in, comma
//                      separated; every coin of the project when unset
//   TRYBIT_API_URL     optional: the provider's API address, for local tests
//   GUEST_MINUTES      optional: free minutes a visitor gets before the lock;
//                      0 when unset (owner's decision: the whole site is paid)
//   TRIAL_DAYS         optional: free days a new account gets; 0 when unset
//   TG_ADMIN_ID        optional: the owner's Telegram id; that account alone
//                      opens /admin/ (accounts and payments, read-only)
//
// Ported from AIScalp (functions/_lib/auth.ts there). The users and payments
// tables keep the invitation columns (ref, ref_by, ref_to, ref_c) unused, so
// invitation rewards can be added later without a migration.
import { cookieValue, readSession, sha256 } from './token.js';

export function configured(env) {
  return Boolean(env.DB && env.TG_BOT_TOKEN && env.TG_BOT_USERNAME && env.TG_WEBHOOK_SECRET && env.SESSION_SECRET);
}

/** Payments work once the provider's three settings are in place. */
export function payConfigured(env) {
  return Boolean(env.TRYBIT_API_KEY && env.TRYBIT_SECRET && env.TRYBIT_SHOP_ID);
}

export function adminId(env) {
  const n = Number(env.TG_ADMIN_ID);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** The owner's own account: the one the admin page opens for. */
export function isAdmin(env, u) {
  return Boolean(u) && adminId(env) === u.tg_id;
}

export function guestMinutes(env) {
  const n = Number(env.GUEST_MINUTES);
  return Number.isFinite(n) && n > 0 && n <= 1440 ? Math.round(n) : 0;
}

export function trialDays(env) {
  const n = Number(env.TRIAL_DAYS);
  return Number.isFinite(n) && n > 0 && n <= 365 ? Math.round(n) : 0;
}

export const COOKIE = 'abt_s';
/** a login lasts 90 days */
export const SESSION_TTL = 90 * 86400;
/** a login link is good for ten minutes */
export const CODE_TTL = 600;
export const SITE_HOST = 'ai-betting-tips.com';
export const LANGS = ['en', 'es', 'pt', 'de', 'fr', 'sw', 'ha', 'yo', 'ig', 'am'];

export const nowSec = () => Math.floor(Date.now() / 1000);

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function sessionCookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

let schemaReady = false;

/** Creates the tables on the first request an isolate serves; later calls cost nothing. */
export async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS users (
      tg_id INTEGER PRIMARY KEY,
      first_name TEXT,
      username TEXT,
      lang TEXT,
      created INTEGER NOT NULL,
      seen INTEGER NOT NULL,
      paid_until INTEGER,
      trial INTEGER NOT NULL DEFAULT 0,
      ref TEXT,
      ref_by INTEGER,
      reminded INTEGER NOT NULL DEFAULT 0
    )`),
    db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS users_ref ON users (ref)'),
    db.prepare(`CREATE TABLE IF NOT EXISTS login_codes (
      code TEXT PRIMARY KEY,
      poll TEXT NOT NULL UNIQUE,
      pin TEXT NOT NULL,
      lang TEXT,
      ip TEXT,
      created INTEGER NOT NULL,
      tg_id INTEGER,
      first_name TEXT,
      username TEXT,
      confirmed INTEGER NOT NULL DEFAULT 0
    )`),
    db.prepare('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)'),
    // one row per invoice; sums are USDT cents
    db.prepare(`CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      tg_id INTEGER NOT NULL,
      plan TEXT NOT NULL,
      days INTEGER NOT NULL,
      amount_c INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created INTEGER NOT NULL,
      paid INTEGER,
      invoice TEXT,
      link TEXT,
      ref_to INTEGER,
      ref_c INTEGER NOT NULL DEFAULT 0,
      -- 1: confirmed in the provider's test mode, no money came
      test INTEGER NOT NULL DEFAULT 0
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS payments_user ON payments (tg_id, created)'),
    db.prepare('CREATE INDEX IF NOT EXISTS payments_invoice ON payments (invoice)'),
    // what is left of a deleted account: a keyed fingerprint and the access it had
    db.prepare('CREATE TABLE IF NOT EXISTS gone (h TEXT PRIMARY KEY, paid_until INTEGER, trial INTEGER NOT NULL DEFAULT 0, reminded INTEGER NOT NULL DEFAULT 0)'),
  ]);
  schemaReady = true;
}

/** One Bot API call. Never throws: a login must not fail on a slow Telegram. */
export async function tg(env, method, payload) {
  try {
    const r = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await r.json();
  } catch {
    return null;
  }
}

export const USER_COLUMNS = 'tg_id, first_name, username, lang, seen, paid_until, trial, ref';

/** The account behind the request's cookie, or null. A deleted account ends its sessions. */
export async function currentUser(request, env) {
  const uid = await readSession(cookieValue(request.headers.get('cookie'), COOKIE), env.SESSION_SECRET);
  if (uid === null) return null;
  await ensureSchema(env.DB);
  return env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE tg_id = ?`).bind(uid).first();
}

/** What the browser is told about an account. */
export function publicUser(u) {
  return {
    name: u.first_name || u.username || 'Telegram',
    username: u.username ?? null,
    // the end of the paid period, in seconds; null before one was bought
    paidUntil: u.paid_until ?? null,
  };
}

/**
 * Points the bot's updates at this site. Done once, by the first login on the
 * production host, and again when the bot or the secret is changed. Preview
 * deployments and local runs never touch the bot.
 */
export async function ensureWebhook(env, request) {
  if (new URL(request.url).hostname !== SITE_HOST) return true;
  const want = (await sha256(`${env.TG_BOT_TOKEN}|${env.TG_WEBHOOK_SECRET}|1`)).slice(0, 16);
  const row = await env.DB.prepare("SELECT v FROM meta WHERE k = 'webhook'").first();
  if (row?.v === want) return true;
  const set = await tg(env, 'setWebhook', {
    url: `https://${SITE_HOST}/api/tg/webhook`,
    secret_token: env.TG_WEBHOOK_SECRET,
    allowed_updates: ['message', 'callback_query'],
  });
  if (!set?.ok) return false;
  await tg(env, 'setMyCommands', {
    commands: [
      { command: 'start', description: 'Sign in to ai-betting-tips.com' },
      { command: 'delete', description: 'Delete my account' },
    ],
  });
  await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('webhook', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(want).run();
  return true;
}
