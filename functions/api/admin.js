// GET /api/admin?view=stats|users|payments: the owner's view of the accounts
// and the money. Read-only: nothing here changes a row.
//
// Only the account whose Telegram id is TG_ADMIN_ID gets an answer. Everyone
// else, a guest included, gets the 404 a missing address gives, so the
// address tells a stranger nothing. Ported from AIScalp (functions/api/admin.ts
// there), without the invitation rewards and payouts.
import { configured, currentUser, isAdmin, json, nowSec } from '../_lib/auth.js';
import { INVOICE_HOURS } from '../_lib/billing.js';

const PAGE = 50;
const DAY = 86400;
// a payment confirmed in the provider's test mode brought no money: it is
// shown, tagged, and left out of the sums
const REAL = "status = 'paid' AND test = 0";

const nat = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};
/** a search string as a LIKE pattern, its own % and _ taken literally */
const like = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// Numbers the server computes itself (the clock) go into the SQL text;
// everything that came with the request is bound.
async function stats(env, now) {
  const open = now - INVOICE_HOURS * 3600;
  const r = await env.DB.prepare(`SELECT
    (SELECT COUNT(*) FROM users) AS total,
    (SELECT COUNT(*) FROM users WHERE created > ${now - DAY}) AS new1,
    (SELECT COUNT(*) FROM users WHERE created > ${now - 7 * DAY}) AS new7,
    (SELECT COUNT(*) FROM users WHERE created > ${now - 30 * DAY}) AS new30,
    (SELECT COUNT(*) FROM users WHERE seen > ${now - 7 * DAY}) AS seen7,
    (SELECT COUNT(*) FROM users WHERE seen > ${now - 30 * DAY}) AS seen30,
    (SELECT COUNT(*) FROM users WHERE trial = 1 AND paid_until > ${now}) AS trial,
    (SELECT COUNT(*) FROM users WHERE trial = 0 AND paid_until > ${now}) AS pro,
    (SELECT COUNT(*) FROM users WHERE paid_until <= ${now}) AS expired,
    (SELECT COUNT(*) FROM users WHERE paid_until IS NULL) AS fresh,
    (SELECT COUNT(*) FROM payments WHERE ${REAL}) AS paidN,
    (SELECT COALESCE(SUM(amount_c), 0) FROM payments WHERE ${REAL}) AS paidC,
    (SELECT COALESCE(SUM(amount_c), 0) FROM payments WHERE ${REAL} AND paid >= ${now - 30 * DAY}) AS paid30C,
    (SELECT COALESCE(SUM(amount_c), 0) FROM payments WHERE ${REAL} AND paid >= ${now - 7 * DAY}) AS paid7C,
    (SELECT COUNT(DISTINCT tg_id) FROM payments WHERE ${REAL} AND tg_id != 0) AS buyers,
    (SELECT COUNT(*) FROM payments WHERE status = 'paid' AND test = 1) AS testN,
    (SELECT COUNT(*) FROM payments WHERE status = 'pending' AND created > ${open}) AS openN`).first();
  const n = (k) => Number(r?.[k] ?? 0);
  return {
    users: { total: n('total'), new1: n('new1'), new7: n('new7'), new30: n('new30'), seen7: n('seen7'), seen30: n('seen30'), trial: n('trial'), pro: n('pro'), expired: n('expired'), fresh: n('fresh') },
    money: { paidN: n('paidN'), paidC: n('paidC'), paid30C: n('paid30C'), paid7C: n('paid7C'), buyers: n('buyers'), testN: n('testN'), openN: n('openN') },
  };
}

const USER_SORT = {
  created: 'u.created DESC',
  seen: 'u.seen DESC',
  until: 'u.paid_until IS NULL, u.paid_until DESC',
  paid: 'paid_c DESC, u.created DESC',
};

async function users(env, now, p) {
  const where = [];
  const binds = [];
  const q = (p.get('q') ?? '').trim().replace(/^@/, '').slice(0, 64);
  if (q) {
    const pat = like(q);
    if (/^\d{3,16}$/.test(q)) { where.push("(u.tg_id = ? OR u.first_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')"); binds.push(Number(q), pat, pat); }
    else { where.push("(u.first_name LIKE ? ESCAPE '\\' OR u.username LIKE ? ESCAPE '\\')"); binds.push(pat, pat); }
  }
  switch (p.get('status')) {
    case 'trial': where.push(`u.trial = 1 AND u.paid_until > ${now}`); break;
    case 'pro': where.push(`u.trial = 0 AND u.paid_until > ${now}`); break;
    case 'expired': where.push(`u.paid_until <= ${now}`); break;
    case 'fresh': where.push('u.paid_until IS NULL'); break;
    case 'buyers': where.push("EXISTS (SELECT 1 FROM payments b WHERE b.tg_id = u.tg_id AND b.status = 'paid' AND b.test = 0)"); break;
  }
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = USER_SORT[p.get('sort') ?? ''] ?? USER_SORT.created;
  const offset = nat(p.get('offset'));
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM users u ${cond}`).bind(...binds).first();
  const rows = await env.DB.prepare(`SELECT u.tg_id, u.first_name, u.username, u.lang, u.created, u.seen, u.paid_until, u.trial,
      (SELECT COALESCE(SUM(x.amount_c), 0) FROM payments x WHERE x.tg_id = u.tg_id AND x.status = 'paid' AND x.test = 0) AS paid_c,
      (SELECT COUNT(*) FROM payments x WHERE x.tg_id = u.tg_id AND x.status = 'paid' AND x.test = 0) AS paid_n
    FROM users u ${cond}
    ORDER BY ${order} LIMIT ${PAGE} OFFSET ${offset}`).bind(...binds).all();
  return {
    total: Number(total?.n ?? 0),
    offset,
    page: PAGE,
    rows: (rows.results ?? []).map((u) => ({
      id: u.tg_id, name: u.first_name, username: u.username, lang: u.lang,
      created: u.created, seen: u.seen, paidUntil: u.paid_until, trial: Boolean(u.trial),
      paidC: Number(u.paid_c), paidN: Number(u.paid_n),
    })),
  };
}

async function payments(env, now, p) {
  const where = [];
  const binds = [];
  const open = now - INVOICE_HOURS * 3600;
  switch (p.get('status')) {
    case 'paid': where.push("p.status = 'paid' AND p.test = 0"); break;
    case 'test': where.push("p.status = 'paid' AND p.test = 1"); break;
    case 'open': where.push(`p.status = 'pending' AND p.created > ${open}`); break;
    case 'unpaid': where.push(`(p.status = 'canceled' OR (p.status = 'pending' AND p.created <= ${open}))`); break;
  }
  const user = p.get('user');
  if (user !== null && /^\d{1,16}$/.test(user)) { where.push('p.tg_id = ?'); binds.push(Number(user)); }
  const cond = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const offset = nat(p.get('offset'));
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN p.status = 'paid' AND p.test = 0 THEN p.amount_c ELSE 0 END), 0) AS c FROM payments p ${cond}`)
    .bind(...binds).first();
  const rows = await env.DB.prepare(`SELECT p.id, p.tg_id, p.plan, p.days, p.amount_c, p.status, p.test, p.created, p.paid, p.invoice, u.first_name, u.username
    FROM payments p LEFT JOIN users u ON u.tg_id = p.tg_id ${cond}
    ORDER BY p.created DESC LIMIT ${PAGE} OFFSET ${offset}`).bind(...binds).all();
  return {
    total: Number(total?.n ?? 0),
    paidC: Number(total?.c ?? 0),
    offset,
    page: PAGE,
    rows: (rows.results ?? []).map((x) => ({
      id: x.id, invoice: x.invoice ? `INV-${x.invoice}` : null,
      user: { id: x.tg_id, name: x.first_name, username: x.username },
      plan: x.plan, days: x.days, amountC: x.amount_c, created: x.created, paid: x.paid,
      // what the row means to the owner: money in, a test confirmation, still waiting, or never paid
      state: x.status === 'paid' ? (x.test ? 'test' : 'paid') : x.status === 'pending' && x.created > open ? 'open' : 'unpaid',
    })),
  };
}

export const onRequestGet = async ({ request, env }) => {
  const missing = () => json({ error: 'not found' }, 404);
  if (!configured(env)) return missing();
  try {
    const user = await currentUser(request, env);
    if (!user || !isAdmin(env, user)) return missing();
    const p = new URL(request.url).searchParams;
    const now = nowSec();
    switch (p.get('view')) {
      case 'stats': return json(await stats(env, now));
      case 'users': return json(await users(env, now, p));
      case 'payments': return json(await payments(env, now, p));
      default: return json({ error: 'view' }, 400);
    }
  } catch {
    return json({ error: 'server' }, 500);
  }
};
