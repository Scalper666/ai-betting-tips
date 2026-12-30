/* AI Betting Tips - Telegram login and the paid plan
   (see functions/api/auth, functions/api/pay, src/components/AuthUi.astro)

   The page ships with the login hidden and the content open. This script asks
   /api/auth/me whether the login is configured, whether the paid plan is on
   and who is logged in, keeps the answer for a few minutes, and sets on <html>:
     data-auth="guest|user"  shows the login button or the account
     data-pro="on"           the paid plan is on: shows the subscription entries
     data-lock="on"          covers the page for a visitor without a paid period
   Base.astro repeats the cached answer before paint, so nothing jumps on the
   next page.

   The lock is a cover over a page that is all there in the HTML (owner's
   decision: the pages stay in search). It keeps honest visitors out; it is
   not a vault. What is paid for is checked on the server only in /api/pay.

   Invitations: a visitor who arrives with ?ref=CODE keeps the code in this
   browser; it goes to the server with the login, and the account it creates
   is counted for the inviter. The first code a browser saw is the one kept.

   Steps: how many browsers got how far on the way to a payment is counted by
   day for the owner (functions/api/step.js). This browser remembers what it
   has already reported, each step once, and where its first visit came from. */
(function () {
  'use strict';
  var KEY = 'abt-auth';
  var GUEST_KEY = 'abt-guest';
  var ORDER_KEY = 'abt-order';
  var REF_KEY = 'abt-ref';
  var REF_RE = /^[A-Za-z0-9_-]{6,16}$/;
  var TTL_ON = 10 * 60 * 1000;   // login configured: re-check every 10 minutes
  var TTL_OFF = 30 * 60 * 1000;  // not configured: every 30
  var root = document.documentElement;
  var dlg = document.getElementById('authDlg');
  if (!dlg || !window.fetch) return;
  var lang = root.getAttribute('lang') || 'en';
  var state = null; // the last answer of /api/auth/me, as kept in localStorage

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function read() { try { return JSON.parse(ls(KEY) || 'null'); } catch (e) { return null; } }
  function write(d) {
    var v = {
      t: Date.now(),
      enabled: !!d.enabled,
      pro: !!d.pro,
      pay: !!d.pay,
      guestMinutes: Number(d.guestMinutes) || 0,
      user: d.user || null
    };
    lsSet(KEY, JSON.stringify(v));
    paint(v);
  }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }
  function storedRef() { var r = ls(REF_KEY); return r && REF_RE.test(r) ? r : null; }
  try {
    var came = new URLSearchParams(location.search).get('ref');
    if (came && REF_RE.test(came) && !ls(REF_KEY)) lsSet(REF_KEY, came);
  } catch (e) {}

  /* ---- the way to a payment, step by step (src/lib/steps.js has the lists) ---- */
  var STEPS_KEY = 'abt-steps';
  // a robot, or a browser that asks not to be tracked, is not counted
  var uncounted = !!(navigator.webdriver || navigator.globalPrivacyControl);
  function sourceOf(host, tagged) {
    var s = (tagged || host || '').toLowerCase();
    if (!s) return 'direct';
    if (/chatgpt|openai|perplexity|gemini|copilot|claude\.ai|deepseek/.test(s)) return 'ai';
    if (/telegram|^t\.me$|^tg$/.test(s)) return 'telegram';
    if (/aiscalp/.test(s)) return 'aiscalp';
    if (/(^|\.)google\./.test(s) || /^google|android\.gm|googlequicksearchbox/.test(s)) return 'google';
    if (/(^|\.)bing\.|^bing$/.test(s)) return 'bing';
    if (/(^|\.)(yandex|ya)\.|^yandex$/.test(s)) return 'yandex';
    if (/duckduckgo|yahoo|ecosia|search\.brave|startpage|baidu|qwant|seznam/.test(s)) return 'search';
    if (/facebook|instagram|twitter|^t\.co$|(^|\.)x\.com$|reddit|youtube|tiktok|linkedin|pinterest|whatsapp|discord|threads/.test(s)) return 'social';
    return 'other';
  }
  function pageKind(path) {
    var p = path.replace(/^\/(es|pt|de|fr|sw|ha|yo|ig|am)(?=\/|$)/, '').replace(/^\/|\/$/g, '').split('/');
    if (!p[0]) return 'home';
    if (p[0] === 'predictions' && p[1] && !/^(daily|today|tomorrow|weekend)$/.test(p[1])) return 'match';
    if (/^(predictions|tips|bet-of-the-day)$/.test(p[0])) return 'tips';
    if (/^(tools|screener|dropping-odds)$/.test(p[0])) return 'tools';
    if (/^(guides|glossary|research)$/.test(p[0])) return 'guides';
    if (p[0] === 'news') return 'news';
    if (/^(bookmakers|betting-apps|bonuses|casinos|countries)$/.test(p[0])) return 'books';
    if (/^(league|table|teams?|h2h|results|seasons|top-scorers|tipsters|model)$/.test(p[0])) return 'stats';
    if (/^(terms|privacy|about|contact|responsible-gambling|editorial-policy)$/.test(p[0])) return 'legal';
    return 'other';
  }
  function readSteps() {
    try { var v = JSON.parse(ls(STEPS_KEY) || 'null'); if (v && Array.isArray(v.sent)) return v; } catch (e) {}
    return null;
  }
  /* The first page this browser opened here, and what led to it. */
  function origin() {
    if (uncounted) return null;
    var v = readSteps();
    if (!v) {
      var q = new URLSearchParams(location.search), host = '';
      try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
      if (host === location.hostname) host = '';
      v = { sent: [], from: { src: REF_RE.test(q.get('ref') || '') ? 'invite' : sourceOf(host, q.get('utm_source')), page: pageKind(location.pathname), lang: lang } };
      lsSet(STEPS_KEY, JSON.stringify(v));
    }
    return v.from;
  }
  function counted(step) { var v = readSteps(); return !v || v.owner || v.sent.indexOf(step) >= 0; }
  function mark(step) {
    if (uncounted || !state || !state.enabled || !state.pro) return;
    var from = origin(), v = readSteps();
    // a browser that cannot remember would be counted on every page: it is left out
    if (!v || v.owner) return;
    if (state.user && state.user.admin) { v.owner = true; lsSet(STEPS_KEY, JSON.stringify(v)); return; }
    if (v.sent.indexOf(step) >= 0 || /^\/admin(\/|$)/.test(location.pathname)) return;
    v.sent.push(step);
    lsSet(STEPS_KEY, JSON.stringify(v));
    fetch('/api/step', {
      method: 'POST', credentials: 'omit', keepalive: true,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ step: step, from: from })
    }).catch(function () {});
  }
  /* The lock counts once it has been in sight for a second, "stayed" after ten. */
  var lockTimer = null, lockSecs = 0;
  function watchLock() {
    if (lockTimer || uncounted || (counted('lock') && counted('stay'))) return;
    lockTimer = setInterval(function () {
      if (document.hidden) return;
      if (root.getAttribute('data-lock') !== 'on' || !state || state.user) { clearInterval(lockTimer); lockTimer = null; return; }
      lockSecs++;
      if (lockSecs === 1) mark('lock');
      if (lockSecs >= 10) { mark('stay'); clearInterval(lockTimer); lockTimer = null; }
    }, 1000);
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest ? e.target.closest('a.bx') : null;
    if (a) mark((a.classList.contains('bx-aiscalp') ? 'as' : 'bx') + (state && state.user ? 'u' : ''));
  }, true);

  function money(c) { return (Math.round(c) / 100).toFixed(2).replace(/\.?0+$/, ''); }
  function dateText(sec) {
    try { return new Date(sec * 1000).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }); }
    catch (e) { return new Date(sec * 1000).toISOString().slice(0, 10); }
  }
  function hasPro(v) { return !!(v && v.user && v.user.paidUntil * 1000 > Date.now()); }
  /* The subscription window: for everyone once the paid plan is on, before that for the owner (the test purchase). */
  function canBuy(v) { return !!(v && (v.pro || (v.pay && v.user && v.user.admin))); }

  /* Whether this page is covered. The same rule is repeated in Base.astro. */
  var guestTimer = null;
  function locked(v) {
    if (!v || !v.enabled || !v.pro || root.hasAttribute('data-free')) return false;
    if (hasPro(v)) return false;
    if (v.guestMinutes > 0) {
      var first = +ls(GUEST_KEY) || 0;
      if (!first) { first = Date.now(); lsSet(GUEST_KEY, String(first)); }
      var left = first + v.guestMinutes * 60000 - Date.now();
      if (left > 0) {
        clearTimeout(guestTimer);
        guestTimer = setTimeout(function () { paint(state); }, Math.min(left + 500, 2147000000));
        return false;
      }
    }
    return true;
  }

  function paint(v) {
    state = v;
    try { document.dispatchEvent(new CustomEvent('abt-auth', { detail: v })); } catch (e) {}
    if (!v || !v.enabled) {
      root.removeAttribute('data-auth'); root.removeAttribute('data-pro'); root.removeAttribute('data-lock'); root.removeAttribute('data-admin');
      setInert(false);
      return;
    }
    var u = v.user;
    root.setAttribute('data-auth', u ? 'user' : 'guest');
    var name = u ? String(u.name || 'Telegram') : '';
    each('[data-auth-name]', function (el) { el.textContent = name; });
    each('[data-auth-initial]', function (el) { el.textContent = name ? Array.from(name)[0].toUpperCase() : ''; });
    each('[data-auth-handle]', function (el) { el.textContent = u && u.username ? '@' + u.username : ''; });

    if (u && u.admin) root.setAttribute('data-admin', 'on'); else root.removeAttribute('data-admin');
    if (canBuy(v)) root.setAttribute('data-pro', 'on'); else root.removeAttribute('data-pro');
    var lock = locked(v);
    if (lock) root.setAttribute('data-lock', 'on'); else root.removeAttribute('data-lock');
    if (u && u.admin) mark('lock'); // the owner's browser is taken out of the figures for good
    else if (lock && !u) watchLock();
    setInert(lock);
    paintPro(v);
  }

  /* A covered page is also out of reach of the keyboard and of screen readers. */
  function setInert(on) {
    each('body > *', function (el) {
      if (el.matches('.hdr,.btm-dock,.pro-lock,dialog,.mobile-nav,.mn-back,script,style')) return;
      if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
    });
  }

  function refresh() {
    return fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) { write(d || {}); })
      .catch(function () { /* offline or blocked: keep what is on screen */ });
  }

  /* ---- the login window ---- */
  var go = document.getElementById('authGo');
  var pin = document.getElementById('authPin');
  var token = null, timer = null, deadline = 0;
  var thenPro = false; // the login was started from the lock: show the periods next

  function view(s, msg) {
    dlg.setAttribute('data-state', s);
    if (msg) dlg.setAttribute('data-msg', msg); else dlg.removeAttribute('data-msg');
  }
  function stop() { token = null; clearTimeout(timer); timer = null; }
  function later() { clearTimeout(timer); timer = setTimeout(poll, 2500); }

  function begin() {
    stop();
    view('load');
    go.removeAttribute('href');
    each('#authPin span', function (el) { el.textContent = '·'; });
    fetch('/api/auth/start', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lang: lang, ref: storedRef(), from: origin() })
    })
      .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d || {} }; }); })
      .then(function (x) {
        if (!dlg.open) return;
        if (x.s === 429) return view('stop', 'busy');
        if (x.s !== 200 || !x.d.url || !x.d.token) return view('stop', 'failed');
        token = x.d.token;
        deadline = Date.now() + (x.d.ttl || 600) * 1000;
        go.setAttribute('href', x.d.url);
        var digits = String(x.d.pin || '');
        Array.prototype.forEach.call(pin.children, function (el, i) { el.textContent = digits.charAt(i) || '·'; });
        view('code');
        later();
      })
      .catch(function () { if (dlg.open) view('stop', 'failed'); });
  }

  function poll() {
    if (!token) return;
    if (Date.now() > deadline) { stop(); return view('stop', 'expired'); }
    var mine = token;
    fetch('/api/auth/poll?t=' + encodeURIComponent(mine), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (token !== mine) return;
        if (d.status === 'ok') {
          stop();
          var s = state || {};
          write({ enabled: true, pro: s.pro, pay: s.pay, guestMinutes: s.guestMinutes, user: d.user });
          closeDlg();
          // the login answer names the account only; the rest (the owner's mark) comes with /me
          refresh();
          var wantPro = thenPro; thenPro = false;
          if (wantPro && state.pro && !hasPro(state)) openPro();
        }
        else if (d.status === 'expired') { stop(); view('stop', 'expired'); }
        else later();
      })
      .catch(function () { if (token === mine) later(); });
  }

  // coming back from Telegram: ask at once instead of waiting for the timer
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && token) { clearTimeout(timer); poll(); }
  });

  function closeNav() {
    // the burger drawer would sit over a window
    ['mobileNav', 'mnBack'].forEach(function (id) { var el = document.getElementById(id); if (el) el.classList.remove('open'); });
  }
  function show(d) { if (d.open) return false; if (d.showModal) d.showModal(); else d.setAttribute('open', ''); return true; }
  function hide(d) { if (d.close) d.close(); else d.removeAttribute('open'); }

  function openDlg() {
    closeNav();
    if (!show(dlg)) return;
    // whoever presses the login under the lock has seen it and has stayed
    if (root.getAttribute('data-lock') === 'on') { mark('lock'); mark('stay'); }
    mark('login');
    begin();
  }
  function closeDlg() { stop(); hide(dlg); }
  dlg.addEventListener('close', stop);
  // a click on the dimmed area around a window closes it
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDlg(); });

  /* ---- the subscription window ---- */
  var pro = document.getElementById('proDlg');
  var payBtn = document.getElementById('proPay');
  var proMsg = document.getElementById('proMsg');
  var proStatus = document.getElementById('proStatus');
  var proOpen = document.getElementById('proOpen');
  var proInvoice = document.getElementById('proInvoice');
  var paying = false;

  function say(key, date) {
    if (!proMsg) return;
    var text = key ? (proMsg.getAttribute('data-' + key) || '') : '';
    proMsg.textContent = date ? text.replace('{date}', date) : text;
    proMsg.setAttribute('data-kind', key || '');
  }
  function chosen() { return pro ? pro.querySelector('input[name="proPlan"]:checked') : null; }
  function paintPay() {
    var c = chosen();
    if (payBtn && c) payBtn.textContent = (payBtn.getAttribute('data-tpl') || '').replace('{sum}', c.getAttribute('data-sum'));
  }
  function paintPro(v) {
    var until = v && v.user ? v.user.paidUntil : null;
    var line = '';
    var kind = 'none';
    if (until) {
      kind = until * 1000 > Date.now() ? 'until' : 'ended';
      line = (proStatus ? proStatus.getAttribute('data-' + kind) || '' : '').replace('{date}', dateText(until));
    }
    each('[data-pro-line]', function (el) { el.textContent = line; });
    if (!proStatus) return;
    proStatus.textContent = v && v.user ? (line || proStatus.getAttribute('data-none') || '') : '';
    proStatus.setAttribute('data-kind', kind);
    if (payBtn) payBtn.disabled = paying || !(v && v.pay);
    if (v && v.pro && !v.pay && proMsg && !proMsg.textContent) say('soon');
  }
  function showInvoice(url) {
    if (!proOpen) return;
    if (url) { proInvoice.setAttribute('href', url); proOpen.hidden = false; } else proOpen.hidden = true;
  }

  function openPro() {
    if (!pro || !canBuy(state)) return;
    closeNav();
    each('.auth-switch', function (el) { el.classList.remove('open'); });
    if (!show(pro)) return;
    pro.removeAttribute('data-paid');
    say('');
    paintPay();
    paintPro(state);
    if (state.user && !hasPro(state)) mark('plans');
    if (state.user && ls(ORDER_KEY)) check(false);
  }
  if (pro) {
    pro.addEventListener('click', function (e) { if (e.target === pro) hide(pro); });
    pro.addEventListener('change', paintPay);
    pro.addEventListener('close', function () { clearTimeout(watch); pro.removeAttribute('data-paid'); });
  }

  /* The invoice is paid: the prices give way to the period bought and the way back to the site. */
  function paidView(until) {
    if (!pro) return;
    say('');
    document.getElementById('proDoneLine').textContent = (proStatus.getAttribute('data-until') || '').replace('{date}', dateText(until));
    pro.setAttribute('data-paid', '');
    if (!pro.open) { closeNav(); show(pro); }
    document.getElementById('proDoneGo').focus();
  }

  function pay() {
    var c = chosen();
    if (!c || paying || !state || !state.user) return;
    paying = true; payBtn.disabled = true; say('');
    fetch('/api/pay/create', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: c.value, from: origin() })
    })
      .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d || {} }; }); })
      .then(function (x) {
        if (x.s === 401) { paying = false; write({ enabled: true, pro: state.pro, pay: state.pay, guestMinutes: state.guestMinutes, user: null }); return; }
        if (x.s === 429) { paying = false; paintPro(state); return say('busy'); }
        if (x.s !== 200 || !x.d.url) { paying = false; paintPro(state); return say('error'); }
        lsSet(ORDER_KEY, JSON.stringify({ id: x.d.order, t: Date.now() }));
        // the provider's page opens in this tab and sends the buyer back to the site
        window.location.assign(x.d.url);
      })
      .catch(function () { paying = false; paintPro(state); say('error'); });
  }

  /* While the window is open and an invoice waits, the server is asked again every 15 seconds. */
  var watch = null, watched = 0;
  function watchOrder() {
    clearTimeout(watch);
    if (!pro || !pro.open || watched >= 40 || !ls(ORDER_KEY)) return;
    watch = setTimeout(function () { watched++; check(false); }, 15000);
  }

  /* Asks the server what became of the last invoice. `loud`: the buyer pressed the button. */
  function check(loud) {
    var saved = null;
    try { saved = JSON.parse(ls(ORDER_KEY) || 'null'); } catch (e) {}
    if (!saved || !saved.id) { if (loud) say('notyet'); return; }
    // an invoice lives two hours; a day later there is nothing left to ask about
    if (Date.now() - saved.t > 86400000) { lsSet(ORDER_KEY, null); showInvoice(null); return; }
    if (loud) say('checking');
    fetch('/api/pay/status?order=' + encodeURIComponent(saved.id), { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (d.status === 'paid' && d.user) {
          lsSet(ORDER_KEY, null);
          showInvoice(null);
          // the answer names the account only: the owner's mark is kept
          if (state.user && state.user.admin) d.user.admin = true;
          write({ enabled: true, pro: state.pro, pay: state.pay, guestMinutes: state.guestMinutes, user: d.user });
          paidView(d.user.paidUntil);
        } else if (d.status === 'pending') {
          showInvoice(d.url || null);
          // back from the payment page before the network confirmed the transfer:
          // say so once instead of showing the lock as if nothing had happened
          var shown = null;
          try { shown = sessionStorage.getItem(ORDER_KEY); } catch (e) {}
          var fresh = Date.now() - saved.t < 30 * 60000 && shown !== saved.id;
          if (fresh && pro && !pro.open && !dlg.open) {
            try { sessionStorage.setItem(ORDER_KEY, saved.id); } catch (e) {}
            closeNav(); show(pro); paintPay(); paintPro(state);
            loud = true;
          }
          if (loud) say('notyet');
          watchOrder();
        } else {
          lsSet(ORDER_KEY, null);
          showInvoice(null);
          if (loud) say('');
        }
      })
      .catch(function () { if (loud) say('notyet'); });
  }

  /* ---- the invitation window ---- */
  var refDlg = document.getElementById('refDlg');
  var refMsg = document.getElementById('refMsg');
  var refForm = document.getElementById('refForm');
  var refSend = document.getElementById('refSend');
  var refBusy = false;
  function byId(id) { return document.getElementById(id); }
  function refSay(key, sum, net) {
    if (!refMsg) return;
    var text = key ? (refMsg.getAttribute('data-' + key) || '') : '';
    refMsg.textContent = text.replace('{sum}', sum || '').replace('{net}', net || '');
    refMsg.setAttribute('data-kind', key || '');
  }
  function paintRef(r) {
    var home = location.origin + (lang === 'en' ? '/' : '/' + lang + '/');
    byId('refUrl').value = r.code ? home + '?ref=' + r.code : '';
    var lead = byId('refLead');
    lead.textContent = (lead.getAttribute('data-tpl') || '').replace('{n}', String(r.percent));
    byId('refInvited').textContent = r.invited;
    byId('refPaying').textContent = r.paying;
    byId('refEarned').textContent = money(r.earned);
    byId('refPaidOut').textContent = money(r.paidOut);
    byId('refBalance').textContent = money(r.balance);
    var can = !r.request && r.payouts && r.balance >= r.min && r.balance > 0;
    refForm.hidden = !can;
    if (can) refSend.textContent = (refSend.getAttribute('data-tpl') || '').replace('{sum}', money(r.balance));
    if (r.request) refSay('pending', money(r.request.amount), r.request.network);
    else if (!r.payouts) refSay(r.balance > 0 ? 'off' : '');
    else if (!can) refSay('min', money(r.min));
    else refSay('');
  }
  function loadRef() {
    refDlg.setAttribute('data-state', 'load');
    return fetch('/api/account', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d || {} }; }); })
      .then(function (x) {
        if (x.s === 401) { hide(refDlg); write({ enabled: true, pro: state.pro, pay: state.pay, guestMinutes: state.guestMinutes, user: null }); return; }
        if (x.s !== 200 || !x.d.ref) { refSay('load'); return; }
        refDlg.setAttribute('data-state', 'ready');
        paintRef(x.d.ref);
      })
      .catch(function () { refSay('load'); });
  }
  function openRef() {
    if (!refDlg || !state || !state.user || !canBuy(state)) return;
    closeNav();
    each('.auth-switch', function (el) { el.classList.remove('open'); });
    if (!show(refDlg)) return;
    refSay('');
    refForm.hidden = true;
    loadRef();
  }
  if (refDlg) {
    refDlg.addEventListener('click', function (e) { if (e.target === refDlg) hide(refDlg); });
    byId('refUrl').addEventListener('focus', function () { this.select(); });
    byId('refCopy').addEventListener('click', function () {
      var btn = this, input = byId('refUrl');
      if (!input.value) return;
      function done() {
        btn.textContent = btn.getAttribute('data-copied');
        setTimeout(function () { btn.textContent = btn.getAttribute('data-copy'); }, 1600);
      }
      // the clipboard API needs a secure page; the old command covers the rest
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(input.value).then(done, function () { input.select(); });
      else { input.select(); try { if (document.execCommand('copy')) done(); } catch (e) {} }
    });
    refForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (refBusy) return;
      var wallet = byId('refWallet').value.trim();
      if (!/^[A-Za-z0-9_-]{24,100}$/.test(wallet)) { refSay('bad'); return; }
      refBusy = true; refSend.disabled = true; refSay('');
      fetch('/api/ref/payout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ network: byId('refNet').value, wallet: wallet })
      })
        .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d || {} }; }); })
        .then(function (x) {
          refBusy = false; refSend.disabled = false;
          if (x.s === 400) return refSay('bad');
          if (x.s === 503) return refSay('off');
          if (x.s !== 200 && x.s !== 409) return refSay('err');
          // sent, or the balance changed meanwhile: either way show what the server holds now
          byId('refWallet').value = '';
          loadRef();
        })
        .catch(function () { refBusy = false; refSend.disabled = false; refSay('err'); });
    });
  }

  /* a link in a window to the page already open only moves that page: the window has to go */
  [dlg, pro, refDlg].forEach(function (d) {
    if (d) d.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('a[href^="/terms/"]')) hide(d); });
  });

  /* ---- clicks ---- */
  var sw = document.querySelector('.auth-switch');
  var SEL = '[data-auth-open],[data-auth-close],[data-auth-retry],[data-auth-menu],[data-auth-logout],[data-pro-open],[data-pro-close],[data-pro-check],[data-ref-open],[data-ref-close],[data-admin-go],#proPay';
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest(SEL) : null;
    if (!el) { if (sw && !(e.target.closest && e.target.closest('.auth-menu'))) sw.classList.remove('open'); return; }
    if (el.hasAttribute('data-auth-open')) { thenPro = el.hasAttribute('data-then-pro'); openDlg(); }
    else if (el.hasAttribute('data-auth-close')) closeDlg();
    else if (el.hasAttribute('data-auth-retry')) begin();
    else if (el.hasAttribute('data-auth-menu')) { if (sw) sw.classList.toggle('open'); }
    else if (el.hasAttribute('data-admin-go')) window.location.assign('/admin/');
    else if (el.hasAttribute('data-pro-open')) openPro();
    else if (el.hasAttribute('data-pro-close')) hide(pro);
    else if (el.hasAttribute('data-ref-open')) openRef();
    else if (el.hasAttribute('data-ref-close')) hide(refDlg);
    else if (el.hasAttribute('data-pro-check')) check(true);
    else if (el.id === 'proPay') pay();
    else if (el.hasAttribute('data-auth-logout')) {
      if (sw) sw.classList.remove('open');
      var s = state || {};
      write({ enabled: true, pro: s.pro, pay: s.pay, guestMinutes: s.guestMinutes, user: null });
      // if the request did not get through, the cookie is still there: show the truth
      fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(refresh);
    }
  }, true); // capture: the other header menus stop their clicks from bubbling

  /* ---- start ---- */
  origin();
  var cached = read();
  paint(cached);
  var stale = !cached || Date.now() - cached.t > (cached.enabled ? TTL_ON : TTL_OFF);
  // a visitor facing the lock (once a minute at most) or back from the payment page gets a fresh answer
  var returning = !!ls(ORDER_KEY);
  var covered = root.getAttribute('data-lock') === 'on' && Date.now() - cached.t > 60000;
  var first = (stale || returning || covered) ? refresh() : Promise.resolve();
  first.then(function () {
    if (!canBuy(state)) return;
    if (returning && state.user) check(false);
    // the bot's reminders link here; on the terms page the same words are the
    // names of its sections, and a window would cover the text
    if (root.hasAttribute('data-free')) return;
    if (location.hash === '#pro') openPro();
    else if (location.hash === '#invite') openRef();
  });
})();
