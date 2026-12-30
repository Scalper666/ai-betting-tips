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
//   GUEST_MINUTES      optional: minutes a new visitor reads before the lock;
//                      none when unset: the lock is there at once
//   TRIAL_DAYS         optional: free days a new account gets; 0 when unset
//   TG_ADMIN_ID        optional: the owner's Telegram id; that account alone
//                      opens /admin/ (accounts, payments, payout requests,
//                      days given by hand) and gets the payout requests in the bot
//   REF_PERCENT        optional: the inviter's share of a payment; 20 when unset
//   REF_MIN_PAYOUT     optional: the smallest reward that can be asked out,
//                      USDT; 10 when unset
//
// Ported from AIScalp (functions/_lib/auth.ts there).
import { cookieValue, readSession, sha256 } from './token.js';
import { REF_MIN_PAYOUT_C, REF_PERCENT } from '../../src/lib/plans.js';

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

/** Minutes a new visitor reads before the lock: none unless the setting gives some. */
export function guestMinutes(env) {
  const n = Number(env.GUEST_MINUTES);
  return Number.isFinite(n) && n > 0 && n <= 1440 ? Math.round(n) : 0;
}

/** The inviter's share of a payment, percent. */
export function refPercent(env) {
  const raw = env.REF_PERCENT;
  if (raw === undefined || raw === null || String(raw).trim() === '') return REF_PERCENT;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 90 ? n : REF_PERCENT;
}

/** The smallest reward that can be asked out, USDT cents. */
export function refMinPayout(env) {
  const n = Number(env.REF_MIN_PAYOUT);
  return Number.isFinite(n) && n > 0 && n <= 100000 ? Math.round(n * 100) : REF_MIN_PAYOUT_C;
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
      confirmed INTEGER NOT NULL DEFAULT 0,
      -- the invitation code the visitor arrived with
      ref TEXT,
      -- where the visit began (functions/_lib/steps.js): goes into the day's
      -- figures if an account is created, and away with the code either way
      tag TEXT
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
      test INTEGER NOT NULL DEFAULT 0,
      -- where the buyer's visit began, until the payment is counted
      tag TEXT
    )`),
    db.prepare('CREATE INDEX IF NOT EXISTS payments_user ON payments (tg_id, created)'),
    db.prepare('CREATE INDEX IF NOT EXISTS payments_invoice ON payments (invoice)'),
    db.prepare('CREATE INDEX IF NOT EXISTS payments_ref ON payments (ref_to)'),
    // a reward asked out; the owner pays it by hand and closes the request
    db.prepare(`CREATE TABLE IF NOT EXISTS payouts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tg_id INTEGER NOT NULL,
      amount_c INTEGER NOT NULL,
      network TEXT NOT NULL,
      wallet TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created INTEGER NOT NULL,
      done INTEGER
    )`),
    // days of access the owner gave (or took back) by hand, as a record
    db.prepare(`CREATE TABLE IF NOT EXISTS grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      tg_id INTEGER NOT NULL,
      days INTEGER NOT NULL,
      until INTEGER,
      created INTEGER NOT NULL
    )`),
    // the owner's figures by day (functions/_lib/steps.js)
    db.prepare('CREATE TABLE IF NOT EXISTS steps (day INTEGER NOT NULL, s TEXT NOT NULL, dim TEXT NOT NULL, v TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, s, dim, v)) WITHOUT ROWID'),
    // what is left of a deleted account: a keyed fingerprint and the access it had
    db.prepare('CREATE TABLE IF NOT EXISTS gone (h TEXT PRIMARY KEY, paid_until INTEGER, trial INTEGER NOT NULL DEFAULT 0, reminded INTEGER NOT NULL DEFAULT 0)'),
  ]);
  // a database made by an earlier version lacks the columns added since
  const version = await db.prepare("SELECT v FROM meta WHERE k = 'schema'").first();
  if (version?.v !== '3') {
    for (const add of ['login_codes ADD COLUMN ref TEXT', 'login_codes ADD COLUMN tag TEXT', 'payments ADD COLUMN tag TEXT']) {
      try { await db.prepare(`ALTER TABLE ${add}`).run(); } catch { /* the column is there */ }
    }
    await db.prepare("INSERT INTO meta (k, v) VALUES ('schema', '3') ON CONFLICT(k) DO UPDATE SET v = excluded.v").run();
  }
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
  // the trailing number is the version of the command list below
  const want = (await sha256(`${env.TG_BOT_TOKEN}|${env.TG_WEBHOOK_SECRET}|2`)).slice(0, 16);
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
      { command: 'ref', description: 'My invitation link' },
      { command: 'delete', description: 'Delete my account' },
    ],
  });
  await env.DB.prepare("INSERT INTO meta (k, v) VALUES ('webhook', ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(want).run();
  return true;
}
