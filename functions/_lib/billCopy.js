// What the bot says about paid periods and invitation rewards. Plain text:
// nothing here is sent with a parse mode. {date}, {url}, {days}, {sum},
// {balance}, {net} and {n} are replaced where they stand. The site's five
// compact editions (sw, ha, yo, ig, am) get English from the bot.
const BILL_COPY = {
  en: {
    paid: 'Payment received. Pro on ai-betting-tips.com is open until {date}.',
    remind3: 'Pro on ai-betting-tips.com ends in 3 days, on {date}. It does not renew by itself. Extend: {url}',
    remind1: 'Pro on ai-betting-tips.com ends tomorrow, on {date}. Extend: {url}',
    ended: 'Pro on ai-betting-tips.com has ended. Extend: {url}',
    gift: 'You have been given {days} days of Pro on ai-betting-tips.com. It is open until {date}.',
    refEarned: 'Someone you invited paid for a period: +{sum} USDT. Ready to pay out: {balance} USDT.',
    refInfo: 'Your link: {url}\n\nYou get {n}% of every payment made by people who came through it. Ready to pay out: {balance} USDT. Request a payout in your account on the site.',
    payoutDone: 'Payout of {sum} USDT sent ({net}).',
    payoutRejected: 'The payout request for {sum} USDT was declined and the sum is back on your balance. Check the address and the network and send the request again.',
    deleteWarn: 'Your invitation balance is {balance} USDT: deleting the account forfeits it. To delete anyway, send: /delete yes',
  },
  es: {
    paid: 'Pago recibido. Pro en ai-betting-tips.com está abierto hasta el {date}.',
    remind3: 'Pro en ai-betting-tips.com termina en 3 días, el {date}. No se renueva solo. Prolongar: {url}',
    remind1: 'Pro en ai-betting-tips.com termina mañana, el {date}. Prolongar: {url}',
    ended: 'Pro en ai-betting-tips.com ha terminado. Prolongar: {url}',
    gift: 'Has recibido {days} días de Pro en ai-betting-tips.com. Está abierto hasta el {date}.',
    refEarned: 'Alguien que invitaste pagó un periodo: +{sum} USDT. Por cobrar: {balance} USDT.',
    refInfo: 'Tu enlace: {url}\n\nRecibes el {n}% de cada pago de quienes llegaron por él. Por cobrar: {balance} USDT. El cobro se solicita en tu cuenta del sitio.',
    payoutDone: 'Pago de {sum} USDT enviado ({net}).',
    payoutRejected: 'La solicitud de cobro de {sum} USDT fue rechazada y la suma volvió a tu saldo. Revisa la dirección y la red y envía la solicitud de nuevo.',
    deleteWarn: 'Tu saldo de invitaciones es de {balance} USDT: al eliminar la cuenta se pierde. Para eliminarla de todos modos, envía: /delete yes',
  },
  pt: {
    paid: 'Pagamento recebido. O Pro no ai-betting-tips.com está aberto até {date}.',
    remind3: 'O Pro no ai-betting-tips.com termina em 3 dias, em {date}. Não se renova sozinho. Prolongar: {url}',
    remind1: 'O Pro no ai-betting-tips.com termina amanhã, em {date}. Prolongar: {url}',
    ended: 'O Pro no ai-betting-tips.com terminou. Prolongar: {url}',
    gift: 'Você recebeu {days} dias de Pro no ai-betting-tips.com. Está aberto até {date}.',
    refEarned: 'Alguém que você convidou pagou um período: +{sum} USDT. A receber: {balance} USDT.',
    refInfo: 'Seu link: {url}\n\nVocê recebe {n}% de cada pagamento de quem chegou por ele. A receber: {balance} USDT. O saque é pedido na sua conta no site.',
    payoutDone: 'Saque de {sum} USDT enviado ({net}).',
    payoutRejected: 'O pedido de saque de {sum} USDT foi recusado e o valor voltou ao seu saldo. Confira o endereço e a rede e envie o pedido de novo.',
    deleteWarn: 'Seu saldo de convites é de {balance} USDT: ao excluir a conta ele se perde. Para excluir mesmo assim, envie: /delete yes',
  },
  de: {
    paid: 'Zahlung erhalten. Pro auf ai-betting-tips.com ist bis {date} offen.',
    remind3: 'Pro auf ai-betting-tips.com endet in 3 Tagen, am {date}. Es verlängert sich nicht von selbst. Verlängern: {url}',
    remind1: 'Pro auf ai-betting-tips.com endet morgen, am {date}. Verlängern: {url}',
    ended: 'Pro auf ai-betting-tips.com ist beendet. Verlängern: {url}',
    gift: 'Sie haben {days} Tage Pro auf ai-betting-tips.com erhalten. Es ist bis {date} offen.',
    refEarned: 'Eine eingeladene Person hat einen Zeitraum bezahlt: +{sum} USDT. Auszahlbar: {balance} USDT.',
    refInfo: 'Ihr Link: {url}\n\nSie erhalten {n} % von jeder Zahlung der Personen, die über ihn gekommen sind. Auszahlbar: {balance} USDT. Die Auszahlung beantragen Sie in Ihrem Konto auf der Seite.',
    payoutDone: 'Auszahlung von {sum} USDT gesendet ({net}).',
    payoutRejected: 'Der Auszahlungsantrag über {sum} USDT wurde abgelehnt, der Betrag ist wieder auf Ihrem Guthaben. Prüfen Sie Adresse und Netzwerk und senden Sie den Antrag erneut.',
    deleteWarn: 'Ihr Einladungsguthaben beträgt {balance} USDT: Mit dem Löschen des Kontos verfällt es. Um trotzdem zu löschen, senden Sie: /delete yes',
  },
  fr: {
    paid: 'Paiement reçu. Pro sur ai-betting-tips.com est ouvert jusqu’au {date}.',
    remind3: 'Pro sur ai-betting-tips.com se termine dans 3 jours, le {date}. Il ne se renouvelle pas tout seul. Prolonger : {url}',
    remind1: 'Pro sur ai-betting-tips.com se termine demain, le {date}. Prolonger : {url}',
    ended: 'Pro sur ai-betting-tips.com est terminé. Prolonger : {url}',
    gift: 'Vous avez reçu {days} jours de Pro sur ai-betting-tips.com. Il est ouvert jusqu’au {date}.',
    refEarned: 'Une personne invitée a payé une période : +{sum} USDT. À verser : {balance} USDT.',
    refInfo: 'Votre lien : {url}\n\nVous recevez {n} % de chaque paiement des personnes venues par ce lien. À verser : {balance} USDT. La demande de versement se fait dans votre compte sur le site.',
    payoutDone: 'Versement de {sum} USDT envoyé ({net}).',
    payoutRejected: 'La demande de versement de {sum} USDT a été refusée, la somme est revenue sur votre solde. Vérifiez l’adresse et le réseau, puis renvoyez la demande.',
    deleteWarn: 'Votre solde d’invitation est de {balance} USDT : supprimer le compte le fait perdre. Pour supprimer quand même, envoyez : /delete yes',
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

/** The home page of the account's language carrying an invitation code. */
export function inviteLink(lang, code) {
  const key = (lang ?? '').slice(0, 2).toLowerCase();
  return `https://ai-betting-tips.com/${SITE_LANGS.includes(key) ? key + '/' : ''}?ref=${code}`;
}
