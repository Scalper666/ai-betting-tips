// The daily counters behind the owner's "way to a payment". A row is a day, a
// step, one property (the source, the language, the country or the kind of
// page a visit began with) and a figure. The properties are counted apart
// from each other, so no row describes one visitor. After AIScalp
// (functions/_lib/steps.ts there); the split by property is this site's own.
import { LANGS, adminId, nowSec } from './auth.js';
import { CLICKS, FUNNEL, PAGES, SOURCES } from '../../src/lib/steps.js';

const DAY = 86400;
const DIMS = ['src', 'page', 'lang', 'cc'];

/**
 * Where a visit began, as one short text: source|page|language|country. The
 * first three are the browser's word, taken only from the known lists; the
 * country is the network's.
 */
export function originTag(request, from) {
  const f = from && typeof from === 'object' ? from : {};
  const cc = String(request.cf?.country ?? '');
  return [
    SOURCES.includes(f.src) ? f.src : 'none',
    PAGES.includes(f.page) ? f.page : 'none',
    LANGS.includes(f.lang) ? f.lang : 'none',
    /^[A-Z]{2}$/.test(cc) && cc !== 'XX' ? cc : 'none',
  ].join('|');
}

/** Adds one to today's figures. Never throws: a lost count is not worth an error. */
export async function addStep(env, step, tag) {
  try {
    const now = nowSec();
    const day = Math.floor(now / DAY);
    const parts = String(tag ?? '').split('|');
    const rows = [['all', ''], ...DIMS.map((d, i) => [d, parts[i] || 'none'])];
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO steps (day, s, dim, v, n) VALUES ${rows.map(() => '(?, ?, ?, ?, 1)').join(', ')}
        ON CONFLICT(day, s, dim, v) DO UPDATE SET n = n + 1`).bind(...rows.flatMap(([d, v]) => [day, step, d, v])),
      env.DB.prepare("INSERT INTO meta (k, v) VALUES ('steps_from', ?) ON CONFLICT(k) DO NOTHING").bind(String(now)),
    ]);
  } catch { /* the page, the login or the payment goes on */ }
}

/**
 * Everything the owner's page shows about the way to a payment: the last
 * `days` days (UTC, today included), or all of them when 0. What became of
 * the buyers is read from the payments themselves and covers all time.
 */
export async function funnel(env, now, days) {
  const known = [...FUNNEL, ...CLICKS];
  const zero = () => Object.fromEntries(known.map((s) => [s, 0]));
  const all = zero();
  const by = Object.fromEntries(DIMS.map((d) => [d, {}]));
  const began = Number((await env.DB.prepare("SELECT v FROM meta WHERE k = 'steps_from'").first())?.v ?? NaN);
  const day = days > 0 ? Math.floor(now / DAY) - days + 1 : 0;
  const rows = await env.DB.prepare('SELECT s, dim, v, SUM(n) AS n FROM steps WHERE day >= ? GROUP BY s, dim, v').bind(day).all();
  for (const r of rows.results ?? []) {
    if (!known.includes(r.s)) continue;
    if (r.dim === 'all') all[r.s] = Number(r.n);
    else if (by[r.dim]) (by[r.dim][r.v] ??= zero())[r.s] = Number(r.n);
  }

  const owner = adminId(env) ?? -1;
  const plans = await env.DB.prepare(`SELECT plan, COUNT(*) AS n, SUM(amount_c) AS c FROM payments
    WHERE status = 'paid' AND test = 0 AND tg_id != ? GROUP BY plan`).bind(owner).all();
  // a deleted account's payments all carry the id 0 and say nothing about renewals
  const b = await env.DB.prepare(`SELECT COUNT(*) AS buyers,
      COALESCE(SUM(until > ?1), 0) AS active,
      COALESCE(SUM(n > 1), 0) AS renewed,
      COALESCE(SUM(until <= ?1), 0) AS ended,
      COALESCE(SUM(n = 1 AND until <= ?1), 0) AS once
    FROM (SELECT p.tg_id, COUNT(*) AS n, COALESCE(u.paid_until, 0) AS until FROM payments p JOIN users u ON u.tg_id = p.tg_id
      WHERE p.status = 'paid' AND p.test = 0 AND p.tg_id != ?2 GROUP BY p.tg_id)`).bind(now, owner).first();
  const n = (k) => Number(b?.[k] ?? 0);
  return {
    // when the counting began, seconds; null while nothing is counted yet
    from: Number.isFinite(began) ? began : null,
    all,
    by,
    subs: {
      plans: Object.fromEntries((plans.results ?? []).map((p) => [p.plan, { n: Number(p.n), c: Number(p.c) }])),
      buyers: n('buyers'), active: n('active'), renewed: n('renewed'), ended: n('ended'), once: n('once'),
    },
  };
}
