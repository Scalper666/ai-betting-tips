// GET /api/auth/me: whether the site has a login at all, whether the paid
// plan is on, and the account behind the cookie. The browser asks once and
// keeps the answer for a few minutes (see public/auth.js), so this is not one
// request per page.
import { COOKIE, configured, currentUser, guestMinutes, isAdmin, json, nowSec, payConfigured, publicUser, sessionCookie, trialDays } from '../../_lib/auth.js';
import { sweepReminders } from '../../_lib/billing.js';
import { cookieValue } from '../../_lib/token.js';

export const onRequestGet = async ({ request, env, waitUntil }) => {
  const on = configured(env);
  // the paid plan needs the provider's settings too: a site nobody can pay for stays open
  const pro = on && env.AUTH_PRO === 'on' && payConfigured(env);
  const base = {
    enabled: on,
    bot: on ? env.TG_BOT_USERNAME : null,
    // the site is for accounts with a paid period
    pro,
    // periods can be bought: the provider's settings are in place
    pay: pro,
    guestMinutes: pro ? guestMinutes(env) : 0,
  };
  if (!on) return json({ ...base, user: null });

  const hadCookie = cookieValue(request.headers.get('cookie'), COOKIE) !== null;
  let user = null;
  try {
    user = await currentUser(request, env);
    // the bot's reminders ride on visitors' requests, after the answer is sent
    if (pro) {
      const sweep = sweepReminders(env);
      if (waitUntil) waitUntil(sweep);
    }
    // A trial, when TRIAL_DAYS is set, begins with the first page an account
    // opens while the paid plan is on.
    const trial = trialDays(env);
    if (user && pro && trial > 0 && user.paid_until === null) {
      user.paid_until = nowSec() + trial * 86400;
      await env.DB.prepare('UPDATE users SET paid_until = ?, trial = 1 WHERE tg_id = ? AND paid_until IS NULL').bind(user.paid_until, user.tg_id).run();
    }
    // "last seen" moves at most once a day: one write, not one per page
    if (user && nowSec() - user.seen > 86400) {
      await env.DB.prepare('UPDATE users SET seen = ? WHERE tg_id = ?').bind(nowSec(), user.tg_id).run();
    }
  } catch {
    // the database is away: the site stays usable and open for this page
    return json({ ...base, pro: false, pay: false, user: null });
  }
  // a cookie that no longer opens an account is taken away
  const headers = hadCookie && !user ? { 'set-cookie': sessionCookie('', 0) } : undefined;
  // the owner's account is told so: the page shows it the link to /admin/
  const owner = isAdmin(env, user);
  const mine = user ? { ...publicUser(user), ...(owner ? { admin: true } : {}) } : null;
  // the owner can buy a period before the paid plan is on: the test purchase
  return json({ ...base, pay: base.pay || (owner && payConfigured(env)), user: mine }, 200, headers);
};
