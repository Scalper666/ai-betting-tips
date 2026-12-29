// POST /api/auth/logout: takes the session cookie away from this browser.
import { json, sessionCookie } from '../../_lib/auth.js';

export const onRequestPost = async () => json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
