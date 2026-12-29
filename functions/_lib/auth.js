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
// Ported from AIScalp (functions/_lib/auth.ts there). The users table already
// carries the columns a paid plan will need (paid_until, trial, ref, ref_by,
// reminded), so the billing code can be ported later without a migration.
import { cookieValue, readSession, sha256 } from './token.js';

export function configured(env) {
  return Boolean(env.DB && env.TG_BOT_TOKEN && env.TG_BOT_USERNAME && env.TG_WEBHOOK_SECRET && env.SESSION_SECRET);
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
