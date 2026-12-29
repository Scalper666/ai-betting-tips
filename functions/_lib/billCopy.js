// What the bot says about paid periods. Plain text: nothing here is sent with
// a parse mode. {date} and {url} are replaced where they stand. The site's
// five compact editions (sw, ha, yo, ig, am) get English from the bot.
const BILL_COPY = {
  en: {
    paid: 'Payment received. Pro on ai-betting-tips.com is open until {date}.',
    remind3: 'Pro on ai-betting-tips.com ends in 3 days, on {date}. It does not renew by itself. Extend: {url}',
    remind1: 'Pro on ai-betting-tips.com ends tomorrow, on {date}. Extend: {url}',
    ended: 'Pro on ai-betting-tips.com has ended. Extend: {url}',
  },
  es: {
    paid: 'Pago recibido. Pro en ai-betting-tips.com está abierto hasta el {date}.',
    remind3: 'Pro en ai-betting-tips.com termina en 3 días, el {date}. No se renueva solo. Prolongar: {url}',
    remind1: 'Pro en ai-betting-tips.com termina mañana, el {date}. Prolongar: {url}',
    ended: 'Pro en ai-betting-tips.com ha terminado. Prolongar: {url}',
  },
  pt: {
    paid: 'Pagamento recebido. O Pro no ai-betting-tips.com está aberto até {date}.',
    remind3: 'O Pro no ai-betting-tips.com termina em 3 dias, em {date}. Não se renova sozinho. Prolongar: {url}',
    remind1: 'O Pro no ai-betting-tips.com termina amanhã, em {date}. Prolongar: {url}',
    ended: 'O Pro no ai-betting-tips.com terminou. Prolongar: {url}',
  },
  de: {
    paid: 'Zahlung erhalten. Pro auf ai-betting-tips.com ist bis {date} offen.',
    remind3: 'Pro auf ai-betting-tips.com endet in 3 Tagen, am {date}. Es verlängert sich nicht von selbst. Verlängern: {url}',
    remind1: 'Pro auf ai-betting-tips.com endet morgen, am {date}. Verlängern: {url}',
    ended: 'Pro auf ai-betting-tips.com ist beendet. Verlängern: {url}',
  },
  fr: {
    paid: 'Paiement reçu. Pro sur ai-betting-tips.com est ouvert jusqu’au {date}.',
    remind3: 'Pro sur ai-betting-tips.com se termine dans 3 jours, le {date}. Il ne se renouvelle pas tout seul. Prolonger : {url}',
    remind1: 'Pro sur ai-betting-tips.com se termine demain, le {date}. Prolonger : {url}',
    ended: 'Pro sur ai-betting-tips.com est terminé. Prolonger : {url}',
  },
};

export function billCopy(lang) {
  const key = (lang ?? '').slice(0, 2).toLowerCase();
  return BILL_COPY[key] ?? BILL_COPY.en;
}

const SITE_LANGS = ['es', 'pt', 'de', 'fr', 'sw', 'ha', 'yo', 'ig', 'am'];

/** The account's home page with the subscription window open (public/auth.js reads #pro). */
export function proLink(lang) {
  const key = (lang ?? '').slice(0, 2).toLowerCase();
  return `https://ai-betting-tips.com/${SITE_LANGS.includes(key) ? key + '/' : ''}#pro`;
}
