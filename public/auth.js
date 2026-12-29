/* AI Betting Tips - Telegram login (see functions/api/auth, src/components/AuthUi.astro)
   The page ships with the login hidden. This script asks /api/auth/me whether
   the login is configured and who is logged in, keeps the answer for a few
   minutes, and sets data-auth="guest|user" on <html>, which is what shows the
   button. Base.astro repeats the cached answer before paint, so the header
   does not jump on the next page. */
(function () {
  'use strict';
  var KEY = 'abt-auth';
  var TTL_ON = 10 * 60 * 1000;   // login configured: re-check every 10 minutes
  var TTL_OFF = 30 * 60 * 1000;  // not configured: every 30
  var root = document.documentElement;
  var dlg = document.getElementById('authDlg');
  if (!dlg || !window.fetch) return;
  var lang = root.getAttribute('lang') || 'en';

  function read() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function write(enabled, user) {
    var v = { t: Date.now(), enabled: !!enabled, user: user || null };
    try { localStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {}
    paint(v);
  }
  function each(sel, fn) { Array.prototype.forEach.call(document.querySelectorAll(sel), fn); }

  function paint(v) {
    if (!v || !v.enabled) { root.removeAttribute('data-auth'); return; }
    var u = v.user;
    root.setAttribute('data-auth', u ? 'user' : 'guest');
    var name = u ? String(u.name || 'Telegram') : '';
    each('[data-auth-name]', function (el) { el.textContent = name; });
    each('[data-auth-initial]', function (el) { el.textContent = name ? Array.from(name)[0].toUpperCase() : ''; });
    each('[data-auth-handle]', function (el) { el.textContent = u && u.username ? '@' + u.username : ''; });
  }

  function refresh() {
    fetch('/api/auth/me', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) { write(d && d.enabled, d && d.user); })
      .catch(function () { /* offline or blocked: keep what is on screen */ });
  }

  var cached = read();
  paint(cached);
  if (!cached || Date.now() - cached.t > (cached.enabled ? TTL_ON : TTL_OFF)) refresh();

  /* ---- the login window ---- */
  var go = document.getElementById('authGo');
  var pin = document.getElementById('authPin');
  var token = null, timer = null, deadline = 0;

  function state(s, msg) {
    dlg.setAttribute('data-state', s);
    if (msg) dlg.setAttribute('data-msg', msg); else dlg.removeAttribute('data-msg');
  }
  function stop() { token = null; clearTimeout(timer); timer = null; }
  function later() { clearTimeout(timer); timer = setTimeout(poll, 2500); }

  function begin() {
    stop();
    state('load');
    go.removeAttribute('href');
    each('#authPin span', function (el) { el.textContent = '·'; });
    fetch('/api/auth/start', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lang: lang })
    })
      .then(function (r) { return r.json().then(function (d) { return { s: r.status, d: d || {} }; }); })
      .then(function (x) {
        if (!dlg.open) return;
        if (x.s === 429) return state('stop', 'busy');
        if (x.s !== 200 || !x.d.url || !x.d.token) return state('stop', 'failed');
        token = x.d.token;
        deadline = Date.now() + (x.d.ttl || 600) * 1000;
        go.setAttribute('href', x.d.url);
        var digits = String(x.d.pin || '');
        Array.prototype.forEach.call(pin.children, function (el, i) { el.textContent = digits.charAt(i) || '·'; });
        state('code');
        later();
      })
      .catch(function () { if (dlg.open) state('stop', 'failed'); });
  }

  function poll() {
    if (!token) return;
    if (Date.now() > deadline) { stop(); return state('stop', 'expired'); }
    var mine = token;
    fetch('/api/auth/poll?t=' + encodeURIComponent(mine), { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (token !== mine) return;
        if (d.status === 'ok') { stop(); write(true, d.user); closeDlg(); }
        else if (d.status === 'expired') { stop(); state('stop', 'expired'); }
        else later();
      })
      .catch(function () { if (token === mine) later(); });
  }

  // coming back from Telegram: ask at once instead of waiting for the timer
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && token) { clearTimeout(timer); poll(); }
  });

  function openDlg() {
    // the burger drawer would sit over the window
    ['mobileNav', 'mnBack'].forEach(function (id) { var el = document.getElementById(id); if (el) el.classList.remove('open'); });
    if (dlg.open) return;
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    begin();
  }
  function closeDlg() {
    stop();
    if (dlg.close) dlg.close(); else dlg.removeAttribute('open');
  }
  dlg.addEventListener('close', stop);
  // a click on the dimmed area around the window closes it
  dlg.addEventListener('click', function (e) { if (e.target === dlg) closeDlg(); });

  var sw = document.querySelector('.auth-switch');
  document.addEventListener('click', function (e) {
    var el = e.target.closest ? e.target.closest('[data-auth-open],[data-auth-close],[data-auth-retry],[data-auth-menu],[data-auth-logout]') : null;
    if (!el) { if (sw && !(e.target.closest && e.target.closest('.auth-menu'))) sw.classList.remove('open'); return; }
    if (el.hasAttribute('data-auth-open')) openDlg();
    else if (el.hasAttribute('data-auth-close')) closeDlg();
    else if (el.hasAttribute('data-auth-retry')) begin();
    else if (el.hasAttribute('data-auth-menu')) { if (sw) sw.classList.toggle('open'); }
    else if (el.hasAttribute('data-auth-logout')) {
      if (sw) sw.classList.remove('open');
      write(true, null);
      // if the request did not get through, the cookie is still there: show the truth
      fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(refresh);
    }
  }, true); // capture: the other header menus stop their clicks from bubbling
})();
