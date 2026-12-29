// GET /api/auth/poll?t=<token>: the browser that began a login asks whether
// it was confirmed in Telegram. On a yes it gets the session cookie, and the
// login link is spent.
import { CODE_TTL, SESSION_TTL, USER_COLUMNS, configured, ensureSchema, json, nowSec, publicUser, sessionCookie } from '../../_lib/auth.js';
import { sha256, signSession } from '../../_lib/token.js';

export const onRequestGet = async ({ request, env }) => {
  if (!configured(env)) return json({ status: 'expired' }, 503);
  const token = new URL(request.url).searchParams.get('t') ?? '';
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return json({ status: 'expired' }, 400);
  try {
    await ensureSchema(env.DB);
    const row = await env.DB.prepare('SELECT code, created, tg_id, confirmed FROM login_codes WHERE poll = ?')
      .bind(await sha256(token)).first();
    if (!row || nowSec() - row.created > CODE_TTL) return json({ status: 'expired' });
    if (!row.confirmed || row.tg_id === null) return json({ status: 'wait' });

    const user = await env.DB.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE tg_id = ?`).bind(row.tg_id).first();
    await env.DB.prepare('DELETE FROM login_codes WHERE code = ?').bind(row.code).run();
    if (!user) return json({ status: 'expired' });

    const session = await signSession(user.tg_id, env.SESSION_SECRET, SESSION_TTL);
    return json({ status: 'ok', user: publicUser(user) }, 200, { 'set-cookie': sessionCookie(session, SESSION_TTL) });
  } catch {
    // a hiccup of the database is not the end of the login: the browser asks again
    return json({ status: 'wait' });
  }
};
