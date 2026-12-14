/* Unknot analytics: tiny PostHog client (no SDK, no autocapture, no session recording).
   Privacy: never sends journal text, names, emails or passwords. Only screen names,
   coarse feature events and the mood id. Honour Do Not Track. */
(function () {
  var KEY = 'phc_vU5LS48idwdz8DW7AcManRYGH7usSLgbsSGDY2FYYZGK'; // public project key (write-only)
  var HOST = 'https://us.i.posthog.com';
  var dnt = navigator.doNotTrack === '1' || window.doNotTrack === '1';
  // Keep our own numbers clean: no events from Vercel per-deployment preview URLs
  // (unknot-<hash>-<team>.vercel.app, opened automatically on every deploy), localhost, or headless/automated browsers.
  var host = location.hostname;
  var skip = /^unknot-[a-z0-9]{8,10}-.+\.vercel\.app$/.test(host) || host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || navigator.webdriver === true;
  var id;
  try { id = localStorage.getItem('unknot_aid'); if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)); localStorage.setItem('unknot_aid', id); } } catch (e) { id = 'anon-' + Math.random().toString(16).slice(2); }
  // Logged-in users: after sign-in we switch to the opaque account id (Supabase user id only, never email or name).
  try { var uid0 = localStorage.getItem('unknot_uid'); if (uid0) id = uid0; } catch (e) {}
  var sid; try { sid = sessionStorage.getItem('unknot_sid'); if (!sid) { sid = id.slice(0, 8) + Date.now().toString(36); sessionStorage.setItem('unknot_sid', sid); } } catch (e) { sid = 'sess-' + Date.now(); }
  function track(event, props) {
    if (dnt || skip) return;
    var body = JSON.stringify({ api_key: KEY, event: event, distinct_id: id, timestamp: new Date().toISOString(),
      properties: Object.assign({ $current_url: location.origin + location.pathname, $host: location.host, $pathname: location.pathname, $session_id: sid, $lib: 'unknot-web', app: 'unknot-app',
        $screen_width: window.innerWidth, $screen_height: window.innerHeight }, props || {}) });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(HOST + '/capture/', new Blob([body], { type: 'text/plain' }))) return;
      fetch(HOST + '/capture/', { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
    } catch (e) {}
  }
  // Virtual page per screen so Web Analytics / pageview insights work (screen name only, no content)
  function page(screen) { track('$pageview', { $pathname: '/' + screen, $current_url: location.origin + '/' + screen, screen: screen }); }
  // Fire an event once per key on this device (e.g. one signup per account), so every signup path can call it safely
  function once(key, event, props) {
    try { var k = 'unknot_ev_' + key; if (localStorage.getItem(k)) return; localStorage.setItem(k, '1'); } catch (e) {}
    track(event, props);
  }
  // Link this device's anonymous history to the account id (once per sign-in). Sign-out gives the device a fresh anonymous id.
  function identify(uid) {
    if (!uid || uid === id) return;
    var prev = id;
    id = uid;
    try { localStorage.setItem('unknot_uid', uid); } catch (e) {}
    track('$identify', { $anon_distinct_id: prev });
  }
  function reset() {
    try { localStorage.removeItem('unknot_uid'); } catch (e) {}
    var n = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    try { localStorage.setItem('unknot_aid', n); } catch (e) {}
    id = n;
  }
  window.trackIdentify = identify; window.trackReset = reset;
  window.track = track; window.trackPage = page; window.trackOnce = once;
  track('app_opened');
})();
