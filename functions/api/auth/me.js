// GET /api/auth/me: whether the site has a login at all, and the account
// behind the cookie. The browser asks once and keeps the answer for a few
// minutes (see public/auth.js), so this is not one request per page.
import { COOKIE, configured, currentUser, json, nowSec, publicUser, sessionCookie } from '../../_lib/auth.js';
import { cookieValue } from '../../_lib/token.js';

export const onRequestGet = async ({ request, env }) => {
  const on = configured(env);
  const base = { enabled: on, bot: on ? env.TG_BOT_USERNAME : null };
  if (!on) return json({ ...base, user: null });

  const hadCookie = cookieValue(request.headers.get('cookie'), COOKIE) !== null;
  let user = null;
  try {
    user = await currentUser(request, env);
    // "last seen" moves at most once a day: one write, not one per page
    if (user && nowSec() - user.seen > 86400) {
      await env.DB.prepare('UPDATE users SET seen = ? WHERE tg_id = ?').bind(nowSec(), user.tg_id).run();
    }
  } catch {
    // the database is away: the site stays usable, the visitor is a guest for this page
    return json({ ...base, user: null });
  }
  // a cookie that no longer opens an account is taken away
  const headers = hadCookie && !user ? { 'set-cookie': sessionCookie('', 0) } : undefined;
  return json({ ...base, user: user ? publicUser(user) : null }, 200, headers);
};
