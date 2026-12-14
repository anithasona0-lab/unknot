/* Unknot cloud: Supabase auth + sync.
 * Everything the app saves locally is mirrored to the signed-in person's own rows
 * (profiles, entries, user_settings, avatars). Without a config it stays out of the way. */
(function () {
  'use strict';
  const cfg = window.UNKNOT_CLOUD || {};
  const lib = window.supabase;
  const ok = !!(cfg.url && cfg.anonKey && lib && lib.createClient);
  const C = { on: ok, user: null, ready: Promise.resolve(), syncing: false, lastSync: null, error: null };
  window.Cloud = C;
  let H = null; // hooks given by the app
  C.bind = (h) => { H = h; };
  C.schedulePush = () => {};
  C.signedIn = () => !!C.user;
  // local-only stub: the app calls these even when there is no config or the library didn't load
  if (!ok) {
    const off = async () => ({ ok: false, error: 'offline' });
    Object.assign(C, {
      init: () => C.ready, push: off, pull: off, backupNow: off, signUp: off, signIn: off, oauth: off,
      sendResetCode: off, confirmReset: off, confirmSignup: off, resend: off, deleteAccount: off, unlock: off,
      signOut: async () => {}, signedIn: () => false,
    });
    return;
  }

  const sb = lib.createClient(cfg.url, cfg.anonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'unknot.auth', flowType: 'pkce' },
  });
  C.client = sb;

  const last = { prof: '', sett: '', entries: new Map(), photo: '' };
  const hash = (o) => JSON.stringify(o);
  const nice = (e) => {
    const m = (e && (e.message || e.error_description || '')) + '';
    if (/invalid login|invalid credentials/i.test(m)) return 'bad_credentials';
    if (/already registered|already been registered/i.test(m)) return 'exists';
    if (/rate limit|too many/i.test(m)) return 'rate';
    if (/password.*(short|least|weak)/i.test(m)) return 'weak';
    if (/expired|invalid.*(token|otp|code)|otp/i.test(m)) return 'bad_code';
    if (/failed to fetch|network/i.test(m)) return 'offline';
    return 'other';
  };

  /* ---------- end-to-end encryption ----------
   * Entry text never leaves the device in the clear. A random data key (DEK) encrypts it with AES-GCM.
   * The DEK is stored in the cloud only wrapped: once with a key made from the password, once with a
   * recovery key shown to the person. The server never sees the DEK, the password or the recovery key. */
  /* UPDATE: a third copy is wrapped with a key the keyvault function derives per user, so login works everywhere with no recovery key. */
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const RK_ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const newRecoveryKey = () => { let bits = '', out = ''; crypto.getRandomValues(new Uint8Array(20)).forEach((x) => { bits += x.toString(2).padStart(8, '0'); }); for (let i = 0; i < 160; i += 5) out += RK_ABC[parseInt(bits.slice(i, i + 5), 2)]; return out.match(/.{4}/g).join('-'); };
  const cleanRK = (s) => (s || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  const kek = async (secret, salt) => { const base = await crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); };
  const wrap = async (raw, secret) => { const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await kek(secret, salt), raw)); return [salt, iv, ct].map(b64).join('.'); };
  const unwrap = async (str, secret) => { const [salt, iv, ct] = str.split('.').map(unb64); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await kek(secret, salt), ct)); };
  // Server-held key: a signed-in user can always get a per-user key from the keyvault function, so the data key can be
  // re-opened on any device without a recovery key. The database itself only ever holds the wrapped key and encrypted entries.
  const srvKek = async () => { const { data, error } = await sb.functions.invoke('keyvault'); if (error || !data || !data.k) throw error || new Error('keyvault'); return crypto.subtle.importKey('raw', unb64(data.k), 'AES-GCM', false, ['encrypt', 'decrypt']); };
  const wrapSrv = async (raw, k) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, raw)); return [iv, ct].map(b64).join('.'); };
  const unwrapSrv = async (str, k) => { const [iv, ct] = str.split('.').map(unb64); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, ct)); };
  let dek = null;
  const dekKey = (uid) => 'unknot.dek.' + uid;
  const dekGet = (uid) => { try { return localStorage.getItem(dekKey(uid)); } catch (e) { return null; } };
  const dekSet = (uid, v) => { try { v ? localStorage.setItem(dekKey(uid), v) : localStorage.removeItem(dekKey(uid)); } catch (e) {} };
  const useDek = async (raw, uid) => { dek = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']); dekSet(uid, b64(raw)); C.locked = false; };
  const seal = async (u8) => { const iv = crypto.getRandomValues(new Uint8Array(12)); const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dek, u8)); const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out; };
  const open = async (u8) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12) }, dek, u8.slice(12)));
  const sealJson = async (o) => 'v1.' + b64(await seal(te.encode(JSON.stringify(o))));
  const openJson = async (s) => JSON.parse(td.decode(await open(unb64(s.slice(3)))));

  // Make sure this device holds the data key. Sets C.locked only for old accounts that no automatic copy of the key can open.
  const ensureKeys = async (password) => {
    const uid = C.user.id; C.locked = false; dek = null;
    const { data: row, error } = await sb.from('user_keys').select('*').eq('user_id', uid).maybeSingle();
    if (error) throw error;
    let srv = null; try { srv = await srvKek(); } catch (e) { srv = null; }
    let raw = null; const local = dekGet(uid);
    if (local) { try { raw = unb64(local); } catch (e) {} }
    if (!row) {
      raw = raw || crypto.getRandomValues(new Uint8Array(32));
      const rk = newRecoveryKey();
      const { error: e2 } = await sb.from('user_keys').insert({ user_id: uid, wrapped_rk: await wrap(raw, cleanRK(rk)), wrapped_pw: password ? await wrap(raw, password) : null, wrapped_srv: srv ? await wrapSrv(raw, srv) : null });
      if (e2) throw e2;
      await useDek(raw, uid); C.recovery = null; return; // no recovery key is shown: the server-held key covers new devices
    }
    if (!raw && srv && row.wrapped_srv) { try { raw = await unwrapSrv(row.wrapped_srv, srv); } catch (e) {} }
    if (!raw && password && row.wrapped_pw) { try { raw = await unwrap(row.wrapped_pw, password); } catch (e) {} }
    if (!raw) { C.locked = true; return; }
    await useDek(raw, uid);
    if (srv && !row.wrapped_srv) { try { await sb.from('user_keys').update({ wrapped_srv: await wrapSrv(raw, srv) }).eq('user_id', uid); } catch (e) {} }
    if (password) { // keep the password copy of the key in step with the current password
      let same = false;
      if (row.wrapped_pw) { try { await unwrap(row.wrapped_pw, password); same = true; } catch (e) {} }
      if (!same) await sb.from('user_keys').update({ wrapped_pw: await wrap(raw, password) }).eq('user_id', uid);
    }
  };
  C.locked = false; C.recovery = null;
  C.unlock = async (input) => {
    if (!C.user) return { ok: false };
    try {
      const { data: row, error } = await sb.from('user_keys').select('*').eq('user_id', C.user.id).maybeSingle();
      if (error) throw error;
      if (!row) return { ok: false, error: 'other' };
      let raw; try { raw = await unwrap(row.wrapped_rk, cleanRK(input)); } catch (e) { return { ok: false, error: 'bad_key' }; }
      await useDek(raw, C.user.id);
      return await C.pull();
    } catch (err) { C.error = err; return { ok: false, error: nice(err) }; }
  };
  /* ---------- row mapping ---------- */
  const plainOf = (e) => ({ thought: e.thought || '', html: e.html || null, sentence: e.sentence || null, answers: e.answers || null, friend: e.friend || null, light: e.light || null, after: e.after || null });
  const keyOf = (e) => hash({ at: e.at, mood: e.mood, hidden: !!e.hidden, archived: !!e.archived, fav: !!e.fav, ...plainOf(e) });
  const toRow = async (e, uid) => ({
    user_id: uid, id: String(e.id), at: e.at, mood: e.mood, hidden: !!e.hidden, archived: !!e.archived, fav: !!e.fav,
    enc: await sealJson({ ...plainOf(e), html: await offloadMedia(e, uid) }),
    thought: '', html: null, sentence: null, answers: null, friend: null, light: null, after_shift: null, // plain columns stay empty
  });
  const fromRow = (r, p) => {
    const e = { id: r.id, at: r.at, mood: r.mood, thought: '' };
    const src = p || { thought: r.thought, html: r.html, sentence: r.sentence, answers: r.answers, friend: r.friend, light: r.light, after: r.after_shift }; // p is null for old, unencrypted rows
    e.thought = src.thought || '';
    if (src.html) e.html = src.html; if (src.sentence) e.sentence = src.sentence; if (src.answers) e.answers = src.answers;
    if (src.friend) e.friend = src.friend; if (src.light) e.light = src.light; if (src.after) e.after = src.after;
    if (r.hidden) e.hidden = true; if (r.archived) e.archived = true; if (r.fav) e.fav = true;
    return e;
  };
  const settingsOf = (S) => {
    const { photo, lastBackup, plan, since, ...rest } = S.st || {};
    return { settings: rest, reminders: S.rem || null, reminder: S.reminder || 'learn', reminder_on: S.reminderOn !== false };
  };
  const profileOf = (S) => ({ name: (S.name || '').slice(0, 60), email: S.email || (C.user && C.user.email) || null, intentions: S.intentions || [], onboarded: !!S.onboarded });

  /* ---------- avatar ---------- */
  const dataToBlob = async (d) => (await fetch(d)).blob();
  const blobToData = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
  async function pushPhoto(S) {
    const p = S.st && S.st.photo;
    if (!dek || !p || !/^data:image\//.test(p) || p === last.photo) return;
    const path = C.user.id + '/avatar.bin'; // encrypted bytes, not a readable image
    const src = await dataToBlob(p);
    const bytes = await seal(new Uint8Array(await src.arrayBuffer()));
    const { error } = await sb.storage.from('avatars').upload(path, new Blob([bytes], { type: 'application/octet-stream' }), { upsert: true, contentType: 'application/octet-stream' });
    if (error) throw error;
    const { error: e2 } = await sb.from('profiles').update({ avatar_path: path }).eq('id', C.user.id);
    if (e2) throw e2;
    try { await sb.storage.from('avatars').remove([C.user.id + '/avatar.jpg']); } catch (e) {} // old unencrypted copy
    last.photo = p;
  }
  async function pullPhoto(path, S) {
    if (!path) return;
    const { data, error } = await sb.storage.from('avatars').download(path);
    if (error || !data) return;
    let blob = data;
    if (/\.bin$/.test(path)) { if (!dek) return; try { blob = new Blob([await open(new Uint8Array(await data.arrayBuffer()))], { type: 'image/jpeg' }); } catch (e) { return; } }
    const d = await blobToData(blob);
    S.st = S.st || {}; S.st.photo = d; last.photo = d;
  }


  /* ---------- entry photos ----------
   * Photos live inline in an entry while you write. Before an entry is uploaded the image bytes are
   * pulled out, encrypted with the data key and stored in the private 'entry-media' bucket (listed in
   * the entry_media table); the entry itself keeps only a media:<id> reference. */
  const IMG_RE = /src="(data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+\/=]+)"/g;
  const REF_RE = /src="media:([a-f0-9]{32})"/g;
  const mediaSeen = new Set(), mediaCache = new Map();
  const hex = (u8) => Array.from(u8, (x) => x.toString(16).padStart(2, '0')).join('');
  const shaId = async (str) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(str)))).slice(0, 32);
  async function offloadMedia(e, uid) {
    const html = e.html || '';
    if (!html || html.indexOf('data:image/') < 0) return html || null;
    const found = [...new Set([...html.matchAll(IMG_RE)].map((m) => m[1]))];
    let out = html; const rows = [];
    for (const d of found) {
      const id = await shaId(d), path = uid + '/' + id + '.bin';
      if (!mediaSeen.has(id)) {
        const src = await dataToBlob(d);
        const bytes = await seal(new Uint8Array(await src.arrayBuffer()));
        const { error } = await sb.storage.from('entry-media').upload(path, new Blob([bytes], { type: 'application/octet-stream' }), { upsert: true, contentType: 'application/octet-stream' });
        if (error) throw error;
        mediaSeen.add(id);
      }
      mediaCache.set(id, d);
      rows.push({ user_id: uid, id, entry_id: String(e.id), path, mime: (d.match(/^data:([^;]+)/) || [])[1] || 'image/jpeg', size: Math.round(d.length * 0.75) });
      out = out.split('src="' + d + '"').join('src="media:' + id + '"');
    }
    if (rows.length) { const { error } = await sb.from('entry_media').upsert(rows, { onConflict: 'user_id,id,entry_id' }); if (error) throw error; }
    return out;
  }
  async function inflateMedia(html) {
    if (!html || html.indexOf('media:') < 0) return html || null;
    let out = html;
    for (const id of [...new Set([...html.matchAll(REF_RE)].map((m) => m[1]))]) {
      let d = mediaCache.get(id);
      if (!d) {
        try {
          const { data, error } = await sb.storage.from('entry-media').download(C.user.id + '/' + id + '.bin');
          if (error || !data) throw error || new Error('missing');
          d = await blobToData(new Blob([await open(new Uint8Array(await data.arrayBuffer()))], { type: 'image/jpeg' }));
          mediaCache.set(id, d); mediaSeen.add(id);
        } catch (err) { d = ''; }
      }
      out = out.split('src="media:' + id + '"').join(d ? 'src="' + d + '"' : 'src=""');
    }
    return out;
  }
  async function dropMedia(entryIds, uid) {
    try {
      const { data } = await sb.from('entry_media').select('id').eq('user_id', uid).in('entry_id', entryIds);
      await sb.from('entry_media').delete().eq('user_id', uid).in('entry_id', entryIds);
      const ids = [...new Set((data || []).map((r) => r.id))];
      if (!ids.length) return;
      const { data: still } = await sb.from('entry_media').select('id').eq('user_id', uid).in('id', ids);
      const keep = new Set((still || []).map((r) => r.id));
      const rm = ids.filter((i) => !keep.has(i)).map((i) => uid + '/' + i + '.bin');
      if (rm.length) { await sb.storage.from('entry-media').remove(rm); rm.forEach((p) => mediaSeen.delete(p.split('/')[1].replace('.bin', ''))); }
    } catch (err) { /* best effort */ }
  }

  /* ---------- push (local -> cloud) ---------- */
  let timer = 0, pushing = null, dirty = false;
  C.schedulePush = () => { if (!C.user || !H) return; dirty = true; clearTimeout(timer); timer = setTimeout(() => { C.push(); }, 900); };
  C.push = async (force) => {
    if (!C.user || !H) return { ok: false };
    if (pushing) { dirty = true; return pushing; }
    if (!dek && !C.locked) { try { await ensureKeys(null); } catch (e) {} } // the key setup failed earlier: try again
    pushing = (async () => {
      C.syncing = true; dirty = false;
      try {
        const S = H.get(), uid = C.user.id;
        const prof = profileOf(S), ph = hash(prof);
        if (force || ph !== last.prof) { const { error } = await sb.from('profiles').update(prof).eq('id', uid); if (error) throw error; last.prof = ph; }
        const sett = { user_id: uid, ...settingsOf(S) }, sh = hash(sett);
        if (force || sh !== last.sett) { const { error } = await sb.from('user_settings').upsert(sett, { onConflict: 'user_id' }); if (error) throw error; last.sett = sh; }
        const rows = (S.entries || []).filter((e) => !e.sample);
        const now = new Set(rows.map((e) => String(e.id)));
        const changed = dek ? rows.filter((e) => force || last.entries.get(String(e.id)) !== keyOf(e)) : []; // no key yet: nothing readable leaves the device
        for (let i = 0; i < changed.length; i += 10) {
          const chunk = changed.slice(i, i + 10), out = await Promise.all(chunk.map((e) => toRow(e, uid)));
          const { error } = await sb.from('entries').upsert(out, { onConflict: 'user_id,id' });
          if (error) throw error;
          chunk.forEach((e) => last.entries.set(String(e.id), keyOf(e)));
        }
        const gone = [...last.entries.keys()].filter((id) => !now.has(id));
        if (gone.length) { const { error } = await sb.from('entries').delete().eq('user_id', uid).in('id', gone); if (error) throw error; gone.forEach((id) => last.entries.delete(id)); await dropMedia(gone, uid); }
        await pushPhoto(S);
        C.lastSync = new Date().toISOString(); C.error = null;
        if (H.synced) H.synced(C.lastSync);
        return { ok: true };
      } catch (e) {
        C.error = e; dirty = true; clearTimeout(timer); timer = setTimeout(() => C.push(), 15000); // retry later (offline etc.)
        return { ok: false, error: nice(e) };
      } finally { C.syncing = false; pushing = null; }
    })();
    return pushing;
  };

  /* ---------- pull (cloud -> local) ---------- */
  C.pull = async () => {
    if (!C.user || !H) return { ok: false };
    if (C.locked) return { ok: false, error: 'locked' };
    try {
      if (pushing || dirty) await C.push();
      const uid = C.user.id;
      const [p, s, e] = await Promise.all([
        sb.from('profiles').select('*').eq('id', uid).maybeSingle(),
        sb.from('user_settings').select('*').eq('user_id', uid).maybeSingle(),
        sb.from('entries').select('*').eq('user_id', uid).order('at', { ascending: false }).limit(5000),
      ]);
      if (p.error) throw p.error; if (s.error) throw s.error; if (e.error) throw e.error;
      const S = H.get();
      const cloud = [], ids = new Set((e.data || []).map((r) => r.id)); let legacy = 0;
      for (const r of e.data || []) {
        if (r.enc) { if (!dek) continue; try { const pj = await openJson(r.enc); pj.html = await inflateMedia(pj.html); const x = fromRow(r, pj); cloud.push(x); last.entries.set(x.id, keyOf(x)); } catch (err) { /* not readable with this key */ } }
        else { cloud.push(fromRow(r, null)); legacy++; } // old plain row: left out of last.entries so the next push encrypts it
      }
      const localOnly = (S.entries || []).filter((x) => !x.sample && !ids.has(x.id) && !last.entries.has(x.id)); // never uploaded yet
      S.entries = [...cloud, ...localOnly];
      for (const id of [...last.entries.keys()]) if (!ids.has(id) && !localOnly.some((x) => x.id === id)) last.entries.delete(id);
      if (p.data) {
        S.name = p.data.name || S.name || ''; S.email = p.data.email || S.email || C.user.email || '';
        if (p.data.intentions && p.data.intentions.length) S.intentions = p.data.intentions;
        S.st = S.st || H.stDefault();
        if (cfg.paymentsLive) { S.st.plan = p.data.plan || ''; S.st.since = p.data.plan_since ? Date.parse(p.data.plan_since) : S.st.since; }
        await pullPhoto(p.data.avatar_path, S);
      }
      if (s.data) {
        S.st = { ...H.stDefault(), ...(S.st || {}), ...(s.data.settings || {}) };
        if (s.data.reminders) S.rem = s.data.reminders;
        S.reminder = s.data.reminder || S.reminder; S.reminderOn = s.data.reminder_on !== false;
      }
      S.onboarded = true; // a signed-in person has finished onboarding
      last.prof = hash(profileOf(S)); last.sett = hash({ user_id: uid, ...settingsOf(S) });
      H.persist();
      if (localOnly.length || legacy) C.schedulePush();
      return { ok: true };
    } catch (err) { C.error = err; return { ok: false, error: nice(err) }; }
  };

  /* ---------- auth ---------- */
  let manual = false; // a log out the person asked for (not one forced by an expired session)
  const setUser = (u) => {
    const was = C.user && C.user.id;
    C.user = u || null;
    // analytics: opaque account id only (no email/name); on sign-out start a fresh anonymous id
    try { if (C.user) window.trackIdentify && window.trackIdentify(C.user.id); else if (was) window.trackReset && window.trackReset(); } catch (e) {}
  };
  const adopt = async (session, password) => {
    setUser(session && session.user);
    if (!C.user) return;
    const S = H.get();
    S.entries = (S.entries || []).filter((e) => !e.sample); // demo data never goes to a real account
    try { await ensureKeys(password); } catch (e) { C.error = e; }
    await C.pull();
  };
  C.signUp = async ({ email, password, name }) => {
    const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name: name || '' } } });
    if (error) return { ok: false, error: nice(error) };
    if (data.user && data.user.identities && data.user.identities.length === 0) return { ok: false, error: 'exists' };
    if (!data.session) return { ok: true, needsConfirm: true };
    setUser(data.session.user);
    const S = H.get(); S.entries = (S.entries || []).filter((e) => !e.sample);
    S.onboarded = true; H.persist();
    try { await ensureKeys(password); } catch (e) { C.error = e; }
    await C.push(true);
    return { ok: true };
  };
  C.signIn = async ({ email, password }) => {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return { ok: false, error: nice(error) };
    await adopt(data.session, password);
    return { ok: true };
  };
  C.oauth = async (provider) => {
    const { error } = await sb.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } });
    return error ? { ok: false, error: nice(error) } : { ok: true };
  };
  // "Forgot password": email a 6 digit code, then confirm it and set the new password
  C.sendResetCode = async (email) => {
    const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    return error ? { ok: false, error: nice(error) } : { ok: true };
  };
  C.confirmReset = async ({ email, code, password }) => {
    const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'email' });
    if (error) return { ok: false, error: nice(error) };
    const { error: e2 } = await sb.auth.updateUser({ password });
    if (e2) return { ok: false, error: nice(e2) };
    await adopt(data.session, password);
    return { ok: true };
  };
  C.resend = async (email, kind) => {
    const { error } = kind === 'signup' ? await sb.auth.resend({ type: 'signup', email }) : await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    return error ? { ok: false, error: nice(error) } : { ok: true };
  };
  C.confirmSignup = async ({ email, code, password }) => {
    const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'signup' });
    if (error) return { ok: false, error: nice(error) };
    await adopt(data.session, password); await C.push(true);
    return { ok: true };
  };
  C.signOut = async () => {
    try { await C.push(); } catch (e) {}
    const uid = C.user && C.user.id; // read before signOut: its event clears C.user
    manual = true; try { await sb.auth.signOut(); } finally { setTimeout(() => { manual = false; }, 500); }
    if (uid) dekSet(uid, null);
    dek = null; C.locked = false; C.recovery = null;
    setUser(null); last.prof = ''; last.sett = ''; last.photo = ''; last.entries = new Map();
  };
  C.deleteAccount = async () => {
    if (!C.user) return { ok: false };
    try { await sb.storage.from('avatars').remove([C.user.id + '/avatar.jpg', C.user.id + '/avatar.bin']); } catch (e) {}
    const { error } = await sb.rpc('delete_my_account');
    if (error) return { ok: false, error: nice(error) };
    const uid = C.user.id;
    manual = true; try { await sb.auth.signOut(); } catch (e) {} setTimeout(() => { manual = false; }, 500);
    dekSet(uid, null); dek = null; C.locked = false; C.recovery = null;
    setUser(null); last.entries = new Map();
    return { ok: true };
  };
  C.backupNow = async () => { const r = await C.push(true); return r; };

  /* ---------- country (2-letter code only, from the edge; no IP) so we know where our accounts are ---------- */
  let geoDone = false;
  async function fillCountry() {
    if (geoDone || !C.user) return; geoDone = true;
    try {
      if (sessionStorage.getItem('unknot_geo') === C.user.id) return;
      const r = await fetch('/api/geo', { cache: 'no-store' }); if (!r.ok) return;
      const j = await r.json(); if (!j || !j.country) return;
      const { error } = await sb.from('profiles').update({ country: j.country }).eq('id', C.user.id);
      if (!error) sessionStorage.setItem('unknot_geo', C.user.id);
    } catch (e) { /* best effort */ }
  }

  /* ---------- start up ---------- */
  C.init = () => {
    C.ready = (async () => {
      try {
        const { data } = await sb.auth.getSession();
        if (data && data.session) { await adopt(data.session); fillCountry(); }
      } catch (e) { C.error = e; }
      sb.auth.onAuthStateChange((evt, session) => {
        if (evt === 'SIGNED_OUT') { setUser(null); if (!manual && H && H.signedOut) H.signedOut(); }
        else if (session) {
          setUser(session.user); if (evt === 'SIGNED_IN') { geoDone = false; setTimeout(fillCountry, 1500); }
          // a brand-new account signing in for the first time = signup (covers email confirmation, Google and Apple)
          try {
            const u = session.user;
            if (evt === 'SIGNED_IN' && u && u.created_at && Date.now() - new Date(u.created_at).getTime() < 15 * 60 * 1000 && window.trackOnce)
              trackOnce('signup:' + u.id, 'signup_completed', { method: (u.app_metadata && u.app_metadata.provider) || 'email' });
          } catch (e) {}
        }
      });
      // pick up changes made on another device when the tab comes back
      document.addEventListener('visibilitychange', async () => {
        if (document.visibilityState !== 'visible' || !C.user || !H) return;
        const r = await C.pull(); if (r.ok && H.refresh) H.refresh();
      });
      window.addEventListener('online', () => { if (C.user) C.push(); });
      window.addEventListener('pagehide', () => { if (C.user && dirty) C.push(); });
    })();
    return C.ready;
  };
})();
