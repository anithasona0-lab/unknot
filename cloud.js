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
      sendResetCode: off, confirmReset: off, confirmSignup: off, resend: off, deleteAccount: off,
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

  /* ---------- row mapping ---------- */
  const toRow = (e, uid) => ({
    user_id: uid, id: String(e.id), at: e.at, mood: e.mood, thought: e.thought || '',
    html: e.html || null, sentence: e.sentence || null, answers: e.answers || null, friend: e.friend || null,
    light: e.light || null, after_shift: e.after || null, hidden: !!e.hidden, archived: !!e.archived, fav: !!e.fav,
  });
  const fromRow = (r) => {
    const e = { id: r.id, at: r.at, mood: r.mood, thought: r.thought || '' };
    if (r.html) e.html = r.html; if (r.sentence) e.sentence = r.sentence; if (r.answers) e.answers = r.answers;
    if (r.friend) e.friend = r.friend; if (r.light) e.light = r.light; if (r.after_shift) e.after = r.after_shift;
    if (r.hidden) e.hidden = true; if (r.archived) e.archived = true; if (r.fav) e.fav = true;
    return e;
  };
  const rowKey = (r) => { const { user_id, ...rest } = r; return hash(rest); };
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
    if (!p || !/^data:image\//.test(p) || p === last.photo) return;
    const path = C.user.id + '/avatar.jpg';
    const blob = await dataToBlob(p);
    const { error } = await sb.storage.from('avatars').upload(path, blob, { upsert: true, contentType: blob.type || 'image/jpeg' });
    if (error) throw error;
    const { error: e2 } = await sb.from('profiles').update({ avatar_path: path }).eq('id', C.user.id);
    if (e2) throw e2;
    last.photo = p;
  }
  async function pullPhoto(path, S) {
    if (!path) return;
    const { data, error } = await sb.storage.from('avatars').download(path);
    if (error || !data) return;
    const d = await blobToData(data);
    S.st = S.st || {}; S.st.photo = d; last.photo = d;
  }

  /* ---------- push (local -> cloud) ---------- */
  let timer = 0, pushing = null, dirty = false;
  C.schedulePush = () => { if (!C.user || !H) return; dirty = true; clearTimeout(timer); timer = setTimeout(() => { C.push(); }, 900); };
  C.push = async (force) => {
    if (!C.user || !H) return { ok: false };
    if (pushing) { dirty = true; return pushing; }
    pushing = (async () => {
      C.syncing = true; dirty = false;
      try {
        const S = H.get(), uid = C.user.id;
        const prof = profileOf(S), ph = hash(prof);
        if (force || ph !== last.prof) { const { error } = await sb.from('profiles').update(prof).eq('id', uid); if (error) throw error; last.prof = ph; }
        const sett = { user_id: uid, ...settingsOf(S) }, sh = hash(sett);
        if (force || sh !== last.sett) { const { error } = await sb.from('user_settings').upsert(sett, { onConflict: 'user_id' }); if (error) throw error; last.sett = sh; }
        const rows = (S.entries || []).filter((e) => !e.sample).map((e) => toRow(e, uid));
        const now = new Set(rows.map((r) => r.id));
        const changed = rows.filter((r) => force || last.entries.get(r.id) !== rowKey(r));
        for (let i = 0; i < changed.length; i += 50) {
          const chunk = changed.slice(i, i + 50);
          const { error } = await sb.from('entries').upsert(chunk, { onConflict: 'user_id,id' });
          if (error) throw error;
          chunk.forEach((r) => last.entries.set(r.id, rowKey(r)));
        }
        const gone = [...last.entries.keys()].filter((id) => !now.has(id));
        if (gone.length) { const { error } = await sb.from('entries').delete().eq('user_id', uid).in('id', gone); if (error) throw error; gone.forEach((id) => last.entries.delete(id)); }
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
      const cloud = (e.data || []).map(fromRow), ids = new Set(cloud.map((x) => x.id));
      const localOnly = (S.entries || []).filter((x) => !x.sample && !ids.has(x.id) && !last.entries.has(x.id)); // never uploaded yet
      S.entries = [...cloud, ...localOnly];
      cloud.forEach((x) => last.entries.set(x.id, rowKey(toRow(x, uid))));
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
      if (localOnly.length) C.schedulePush();
      return { ok: true };
    } catch (err) { C.error = err; return { ok: false, error: nice(err) }; }
  };

  /* ---------- auth ---------- */
  let manual = false; // a log out the person asked for (not one forced by an expired session)
  const setUser = (u) => { C.user = u || null; };
  const adopt = async (session) => {
    setUser(session && session.user);
    if (!C.user) return;
    const S = H.get();
    S.entries = (S.entries || []).filter((e) => !e.sample); // demo data never goes to a real account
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
    await C.push(true);
    return { ok: true };
  };
  C.signIn = async ({ email, password }) => {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) return { ok: false, error: nice(error) };
    await adopt(data.session);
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
    await adopt(data.session);
    return { ok: true };
  };
  C.resend = async (email, kind) => {
    const { error } = kind === 'signup' ? await sb.auth.resend({ type: 'signup', email }) : await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    return error ? { ok: false, error: nice(error) } : { ok: true };
  };
  C.confirmSignup = async ({ email, code }) => {
    const { data, error } = await sb.auth.verifyOtp({ email, token: code, type: 'signup' });
    if (error) return { ok: false, error: nice(error) };
    await adopt(data.session); await C.push(true);
    return { ok: true };
  };
  C.signOut = async () => {
    try { await C.push(); } catch (e) {}
    manual = true; try { await sb.auth.signOut(); } finally { setTimeout(() => { manual = false; }, 500); }
    setUser(null); last.prof = ''; last.sett = ''; last.photo = ''; last.entries = new Map();
  };
  C.deleteAccount = async () => {
    if (!C.user) return { ok: false };
    try { await sb.storage.from('avatars').remove([C.user.id + '/avatar.jpg']); } catch (e) {}
    const { error } = await sb.rpc('delete_my_account');
    if (error) return { ok: false, error: nice(error) };
    manual = true; try { await sb.auth.signOut(); } catch (e) {} setTimeout(() => { manual = false; }, 500);
    setUser(null); last.entries = new Map();
    return { ok: true };
  };
  C.backupNow = async () => { const r = await C.push(true); return r; };

  /* ---------- start up ---------- */
  C.init = () => {
    C.ready = (async () => {
      try {
        const { data } = await sb.auth.getSession();
        if (data && data.session) await adopt(data.session);
      } catch (e) { C.error = e; }
      sb.auth.onAuthStateChange((evt, session) => {
        if (evt === 'SIGNED_OUT') { setUser(null); if (!manual && H && H.signedOut) H.signedOut(); }
        else if (session) setUser(session.user);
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
