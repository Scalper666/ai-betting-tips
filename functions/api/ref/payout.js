// POST /api/ref/payout {network, wallet}: asks the whole invitation reward
// out. The site pays nothing by itself: the request goes to the owner, who
// sends the USDT by hand and closes the request in the bot or on /admin/.
// Ported from AIScalp (functions/api/ref/payout.ts there).
import { adminId, configured, currentUser, json, nowSec, refMinPayout } from '../../_lib/auth.js';
import { announcePayout } from '../../_lib/billing.js';
import { PAYOUT_NETWORKS, walletLooksRight } from '../../../src/lib/plans.js';

export const onRequestPost = async ({ request, env }) => {
  if (!configured(env) || adminId(env) === null) return json({ error: 'off' }, 503);
  let body;
  try { body = await request.json(); } catch { return json({ error: 'bad' }, 400); }
  const network = PAYOUT_NETWORKS.find((n) => n === body?.network);
  const wallet = typeof body?.wallet === 'string' ? body.wallet.trim() : '';
  if (!network || !walletLooksRight(wallet)) return json({ error: 'wallet' }, 400);

  try {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'login' }, 401);
    // One statement works out the balance and takes it: two requests sent at
    // once cannot both be granted, and nothing is asked out twice.
    const made = await env.DB.prepare(`INSERT INTO payouts (tg_id, amount_c, network, wallet, created)
      SELECT ?1, b.bal, ?2, ?3, ?4 FROM (SELECT
        (SELECT COALESCE(SUM(ref_c), 0) FROM payments WHERE ref_to = ?1 AND status = 'paid')
        - (SELECT COALESCE(SUM(amount_c), 0) FROM payouts WHERE tg_id = ?1 AND status IN ('pending', 'done')) AS bal) b
      WHERE b.bal >= ?5 AND NOT EXISTS (SELECT 1 FROM payouts WHERE tg_id = ?1 AND status = 'pending')`)
      .bind(user.tg_id, network, wallet, nowSec(), refMinPayout(env)).run();
    if (!made.meta?.changes) return json({ error: 'balance' }, 409);
    const row = await env.DB.prepare("SELECT id, amount_c FROM payouts WHERE tg_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1")
      .bind(user.tg_id).first();
    if (row) await announcePayout(env, row.id);
    return json({ ok: true, amount: row?.amount_c ?? 0, network });
  } catch {
    return json({ error: 'server' }, 500);
  }
};
