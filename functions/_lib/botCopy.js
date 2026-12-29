// What the login bot says. Plain text only: nothing here is sent with a parse
// mode. Ported from AIScalp's bot (functions/_lib/botCopy.ts there). The site's
// five compact editions (sw, ha, yo, ig, am) fall back to English in the bot.
export const BOT_COPY = {
  en: {
    ask: 'Sign in to ai-betting-tips.com\n\nCode on the site: {pin}\n\nConfirm only if you pressed "Log in" on the site yourself and the code matches.',
    ok: 'Confirm sign-in',
    no: 'This is not me',
    done: 'Sign-in confirmed. Go back to the tab with the site.',
    denied: 'Sign-in cancelled.',
    expired: 'This sign-in link has expired. Go back to the site and press "Log in" again.',
    hello: 'This is the sign-in bot of ai-betting-tips.com. To sign in, press "Log in" on the site: https://ai-betting-tips.com/\n\nDelete your account: /delete',
    deleted: 'Your account is deleted and its data erased.',
    noAccount: 'There is no account for this Telegram on the site.',
  },
  es: {
    ask: 'Inicio de sesión en ai-betting-tips.com\n\nCódigo en el sitio: {pin}\n\nConfirma solo si tú mismo pulsaste «Entrar» en el sitio y el código coincide.',
    ok: 'Confirmar el inicio',
    no: 'No soy yo',
    done: 'Inicio de sesión confirmado. Vuelve a la pestaña del sitio.',
    denied: 'Inicio de sesión cancelado.',
    expired: 'Este enlace de inicio ha caducado. Vuelve al sitio y pulsa «Entrar» otra vez.',
    hello: 'Este es el bot de inicio de sesión de ai-betting-tips.com. Para entrar, pulsa «Entrar» en el sitio: https://ai-betting-tips.com/es/\n\nEliminar la cuenta: /delete',
    deleted: 'Tu cuenta se ha eliminado y sus datos se han borrado.',
    noAccount: 'No hay ninguna cuenta para este Telegram en el sitio.',
  },
  pt: {
    ask: 'Entrada em ai-betting-tips.com\n\nCódigo no site: {pin}\n\nConfirme apenas se foi você quem clicou em «Entrar» no site e o código coincide.',
    ok: 'Confirmar a entrada',
    no: 'Não sou eu',
    done: 'Entrada confirmada. Volte à aba do site.',
    denied: 'Entrada cancelada.',
    expired: 'Este link de entrada expirou. Volte ao site e clique em «Entrar» de novo.',
    hello: 'Este é o bot de entrada do ai-betting-tips.com. Para entrar, clique em «Entrar» no site: https://ai-betting-tips.com/pt/\n\nExcluir a conta: /delete',
    deleted: 'A sua conta foi excluída e os dados apagados.',
    noAccount: 'Não há conta para este Telegram no site.',
  },
  de: {
    ask: 'Anmeldung bei ai-betting-tips.com\n\nCode auf der Seite: {pin}\n\nBestätigen Sie nur, wenn Sie selbst auf der Seite auf „Anmelden“ geklickt haben und der Code übereinstimmt.',
    ok: 'Anmeldung bestätigen',
    no: 'Das bin nicht ich',
    done: 'Anmeldung bestätigt. Kehren Sie zum Tab mit der Seite zurück.',
    denied: 'Anmeldung abgebrochen.',
    expired: 'Dieser Anmeldelink ist abgelaufen. Kehren Sie zur Seite zurück und klicken Sie erneut auf „Anmelden“.',
    hello: 'Dies ist der Anmelde-Bot von ai-betting-tips.com. Zum Anmelden klicken Sie auf der Seite auf „Anmelden“: https://ai-betting-tips.com/de/\n\nKonto löschen: /delete',
    deleted: 'Ihr Konto wurde gelöscht, die Daten sind entfernt.',
    noAccount: 'Für dieses Telegram gibt es auf der Seite kein Konto.',
  },
  fr: {
    ask: 'Connexion à ai-betting-tips.com\n\nCode sur le site : {pin}\n\nConfirmez seulement si vous avez vous-même cliqué sur « Connexion » sur le site et que le code correspond.',
    ok: 'Confirmer la connexion',
    no: 'Ce n’est pas moi',
    done: 'Connexion confirmée. Revenez à l’onglet du site.',
    denied: 'Connexion annulée.',
    expired: 'Ce lien de connexion a expiré. Revenez sur le site et cliquez de nouveau sur « Connexion ».',
    hello: 'Ceci est le bot de connexion d’ai-betting-tips.com. Pour vous connecter, cliquez sur « Connexion » sur le site : https://ai-betting-tips.com/fr/\n\nSupprimer le compte : /delete',
    deleted: 'Votre compte est supprimé et ses données effacées.',
    noAccount: 'Aucun compte n’existe pour ce Telegram sur le site.',
  },
};

export function botCopy(lang) {
  const key = (lang ?? '').slice(0, 2).toLowerCase();
  return BOT_COPY[key] ?? BOT_COPY.en;
}
