'use strict';
(async () => {
  const $ = id => document.getElementById(id);
  const V = self.BRUCE_VERSION, FILES = self.BRUCE_FILES, C = self.BruceCore;
  const say = (m, bad) => { const e = $('msg'); e.textContent = m; e.className = bad ? 'bad' : 'ok'; };
  const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const done = t => new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error || new Error('Database write failed')); });
  let schema, db;
  const names = () => Object.keys(schema.stores);
  const metaGet = k => req(db.transaction('meta').objectStore('meta').get(k));
  const metaPut = (k, value) => req(db.transaction('meta', 'readwrite').objectStore('meta').put({ id: k, value }));

  // ---- status panel (works even if storage fails) ----
  $('ver').textContent = 'v' + V;
  $('mode').textContent = matchMedia('(display-mode: standalone)').matches ? 'Installed app ✓' : 'In the browser';
  const net = () => { $('net').textContent = navigator.onLine ? 'Online' : 'Offline'; };
  addEventListener('online', net); addEventListener('offline', net); net();

  async function showOffline() {
    const keys = await caches.keys();
    $('offline').textContent = keys.includes('bruce-' + V) ? 'Ready ✓ (cache bruce-' + V + ')'
      : keys.length ? 'Newer version installed: reopen the app' : 'Not cached yet: reload once while online';
  }
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { say('Updated. Close and reopen Bruce to use the new version.'); showOffline(); } });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(e => say('Offline mode failed: ' + e.message, true));
    navigator.serviceWorker.ready.then(showOffline);
  } else $('offline').textContent = 'Not supported in this browser';

  if (navigator.storage && navigator.storage.persist) {
    const p = (await navigator.storage.persisted()) || (await navigator.storage.persist());
    $('store').textContent = p ? 'Persistent ✓' : 'Best effort: export regularly';
  } else $('store').textContent = 'Unknown';

  let prompt;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; $('install').hidden = false; });
  addEventListener('appinstalled', () => { $('install').hidden = true; say('Installed ✓'); });
  $('install').onclick = async () => { prompt.prompt(); await prompt.userChoice; prompt = null; $('install').hidden = true; };

  $('refresh').onclick = async () => {
    try {
      const bad = [];
      await Promise.all(FILES.map(f => fetch(f, { cache: 'reload' }).then(r => { if (!r.ok) bad.push(f); }).catch(() => bad.push(f))));
      if (bad.length) return say(navigator.onLine ? 'Missing on the server: ' + bad.join(', ') : 'You are offline, so nothing was changed. Try again with a connection.', true);
      for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
      for (const k of await caches.keys()) await caches.delete(k);
      location.reload(); // your stored data is not touched
    } catch (e) { say(e.message, true); }
  };

  // ---- storage ----
  function openDb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('bruce', schema.schemaVersion);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const [n, def] of Object.entries(schema.stores)) {
          const st = d.objectStoreNames.contains(n) ? r.transaction.objectStore(n) : d.createObjectStore(n, { keyPath: 'id' });
          for (const ix of def.indexes || []) if (!st.indexNames.contains(ix)) st.createIndex(ix, ix);
        }
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'id' });
      };
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
      r.onblocked = () => say('Close other Bruce tabs, then reload.', true);
    });
  }
  async function exportDoc(priv) {
    const t = db.transaction(names());
    const res = await Promise.all(names().map(n => req(t.objectStore(n).getAll())));
    const rows = {}; names().forEach((n, i) => { rows[n] = res[i]; });
    return C.buildExport(schema, rows, V, priv);
  }
  async function importDoc(doc) {
    doc = C.migrate(schema, doc);
    const errs = C.validate(schema, doc);
    if (errs.length) throw new Error(errs.slice(0, 6).join('\n') + (errs.length > 6 ? '\n…and ' + (errs.length - 6) + ' more' : ''));
    const list = C.storesToReplace(schema, doc), t = db.transaction(list, 'readwrite');
    list.forEach(n => { const s = t.objectStore(n); s.clear(); (doc.data[n] || []).forEach(r => s.put(r)); });
    await done(t); // one transaction: all or nothing
  }
  async function ensureCurrent() {
    const m = await metaGet('schemaVersion');
    if (m && m.value < schema.schemaVersion) { const d = await exportDoc(true); d.schemaVersion = m.value; await importDoc(d); }
    await metaPut('schemaVersion', schema.schemaVersion);
  }
  async function render() {
    const t = db.transaction(names());
    const n = await Promise.all(names().map(s => req(t.objectStore(s).count())));
    const shown = names().map((s, i) => s + ' ' + n[i]).filter((_, i) => n[i]);
    $('counts').textContent = shown.length ? shown.join(' · ') : 'No data stored yet';
    const le = await metaGet('lastExport'), days = le ? Math.floor((Date.now() - Date.parse(le.value)) / 864e5) : null;
    const el = $('last');
    el.textContent = le ? (days < 1 ? 'today' : days + ' days ago') : 'never';
    el.className = shown.length && (days === null || days > 7) ? 'warn' : '';
    return shown.length;
  }
  const download = (name, text) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const oops = e => say(e instanceof SyntaxError ? 'That file is not valid JSON.' : e.message, true);

  $('sample').onclick = async () => {
    try {
      if ((await render()) && !confirm('Replace the data on this phone with the sample data?')) return;
      await importDoc(await (await fetch('sample-export.json')).json());
      await render(); say('Sample data loaded.');
    } catch (e) { oops(e); }
  };
  $('export').onclick = async () => {
    try {
      const doc = await exportDoc($('priv').checked);
      download('bruce-export-' + doc.exportedAt.slice(0, 16).replace(/\D/g, '') + '.json', C.pretty(doc));
      await metaPut('lastExport', doc.exportedAt); await render();
      say('Exported. Check your Downloads folder.');
    } catch (e) { oops(e); }
  };
  $('file').onchange = async ev => {
    const f = ev.target.files[0]; ev.target.value = '';
    if (!f) return;
    try {
      const doc = JSON.parse(await f.text());
      const n = Object.values(doc.data || {}).reduce((a, r) => a + (Array.isArray(r) ? r.length : 0), 0);
      if (!confirm('Replace everything stored in Bruce on this phone with ' + f.name + ' (' + n + ' records)?')) return;
      await importDoc(doc); await render(); say('Imported ' + n + ' records from ' + f.name + '.');
    } catch (e) { oops(e); }
  };
  $('test').onclick = async () => {
    try {
      const a = await exportDoc(true);
      await importDoc(JSON.parse(C.pretty(a)));
      const b = await exportDoc(true), n = Object.values(a.data).reduce((s, r) => s + r.length, 0), ok = C.stable(a.data) === C.stable(b.data);
      await render();
      say(ok ? 'Round trip PASS: ' + n + ' records' + (n ? '' : ' (load the sample data first for a real test)') : 'Round trip FAIL', !ok);
    } catch (e) { say('Round trip FAIL: ' + e.message, true); }
  };

  try {
    schema = await (await fetch('schema.json')).json();
    db = await openDb(); await ensureCurrent(); await render();
  } catch (e) { say('Storage problem: ' + e.message, true); }
})();
