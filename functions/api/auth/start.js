// POST /api/auth/start: begins a login. Answers with the link that opens the
// bot, the four digits to compare there, and a token only this browser holds:
// the link alone logs nobody in, the token alone confirms nothing.
import { CODE_TTL, LANGS, configured, ensureSchema, ensureWebhook, json, nowSec } from '../../_lib/auth.js';
import { originTag } from '../../_lib/steps.js';
import { hashIp, randomId, randomPin, sha256 } from '../../_lib/token.js';

/** login links one address may ask for within ten minutes */
const PER_ADDRESS = 8;

export const onRequestPost = async ({ request, env }) => {
  if (!configured(env)) return json({ error: 'off' }, 503);
  try {
    await ensureSchema(env.DB);
    const now = nowSec();
    await env.DB.prepare('DELETE FROM login_codes WHERE created < ?').bind(now - CODE_TTL).run();

    const ip = await hashIp(request.headers.get('cf-connecting-ip') ?? '', env.SESSION_SECRET);
    const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_codes WHERE ip = ?').bind(ip).first();
    if ((recent?.n ?? 0) >= PER_ADDRESS) return json({ error: 'busy' }, 429);

    if (!(await ensureWebhook(env, request))) return json({ error: 'bot' }, 502);

    let lang = 'en';
    // the invitation code the visitor arrived with, if any
    let ref = null;
    // where the visit began, for the owner's figures
    let from = null;
    try {
      const body = await request.json();
      if (typeof body.lang === 'string' && LANGS.includes(body.lang)) lang = body.lang;
      if (typeof body.ref === 'string' && /^[A-Za-z0-9_-]{6,16}$/.test(body.ref)) ref = body.ref;
      from = body.from;
    } catch { /* no body: English, no invitation */ }

    const code = randomId();
    const token = randomId(24);
    const pin = randomPin();
    await env.DB.prepare('INSERT INTO login_codes (code, poll, pin, lang, ip, created, ref, tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(code, await sha256(token), pin, lang, ip, now, ref, originTag(request, from)).run();

    return json({ url: `https://t.me/${env.TG_BOT_USERNAME}?start=${code}`, pin, token, ttl: CODE_TTL });
  } catch {
    return json({ error: 'db' }, 503);
  }
};
