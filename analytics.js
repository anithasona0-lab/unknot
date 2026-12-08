/* Unknot analytics: tiny PostHog client (no SDK, no autocapture, no session recording).
   Privacy: never sends journal text, names, emails or passwords. Only screen names,
   coarse feature events and the mood id. Honour Do Not Track. */
(function () {
  var KEY = 'phc_xfMXfX8vJ4ARYMhgEz8fkWmD6enF5YDL2wEqBAcSwBag'; // public project key (write-only)
  var HOST = 'https://us.i.posthog.com';
  var dnt = navigator.doNotTrack === '1' || window.doNotTrack === '1';
  var id;
  try { id = localStorage.getItem('unknot_aid'); if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)); localStorage.setItem('unknot_aid', id); } } catch (e) { id = 'anon-' + Math.random().toString(16).slice(2); }
  function track(event, props) {
    if (dnt) return;
    var body = JSON.stringify({ api_key: KEY, event: event, distinct_id: id, timestamp: new Date().toISOString(),
      properties: Object.assign({ $current_url: location.origin + location.pathname, $lib: 'unknot-web', app: 'unknot-app',
        $screen_width: window.innerWidth, $screen_height: window.innerHeight }, props || {}) });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(HOST + '/capture/', new Blob([body], { type: 'text/plain' }))) return;
      fetch(HOST + '/capture/', { method: 'POST', body: body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(function () {});
    } catch (e) {}
  }
  window.track = track;
  track('app_opened');
})();
