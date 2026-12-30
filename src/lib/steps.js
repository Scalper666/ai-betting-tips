// The way from a first visit to a payment, as the owner's page shows it
// (/admin/). Shared by the server (functions/) and the admin page's labels.
//
// lock:    a guest saw the cover over a paid page
// stay:    and was still there ten seconds later, or pressed the login sooner
// login:   "log in with Telegram" was opened
// account: a new account was created (counted by the bot's webhook)
// plans:   a member without a paid period saw the prices
// invoice: a member's first invoice (counted by /api/pay/create)
// paid:    a member's first real payment (counted when it is credited)
export const FUNNEL = ['lock', 'stay', 'login', 'account', 'plans', 'invoice', 'paid'];
// a partner button was pressed: by a guest, by a member
export const CLICKS = ['bx', 'bxu', 'as', 'asu'];
/** what a browser may report; the other steps are counted by the server itself */
export const FROM_BROWSER = ['lock', 'stay', 'login', 'plans', ...CLICKS];

// what a figure is split by; anything unknown becomes 'none' or 'other'
export const SOURCES = ['google', 'bing', 'yandex', 'search', 'ai', 'telegram', 'social', 'aiscalp', 'invite', 'direct', 'other'];
export const PAGES = ['home', 'match', 'tips', 'tools', 'guides', 'news', 'books', 'stats', 'legal', 'other'];
