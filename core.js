// Pure functions (no DOM, no storage): validation, migration, export building. Tested in Node.
(function (root) {
  'use strict';
  const MIGRATIONS = {}; // n: doc => doc, upgrades a whole export document from n-1 to n

  function check(spec, v, path, errs, refs) {
    if (v === undefined || v === null) { if (typeof spec === 'string' && spec.endsWith('!')) errs.push(path + ' is required'); return; }
    if (Array.isArray(spec)) {
      if (!Array.isArray(v)) { errs.push(path + ' must be a list'); return; }
      v.forEach((x, i) => check(spec[0], x, path + '[' + i + ']', errs, refs)); return;
    }
    if (typeof spec === 'object') {
      if (typeof v !== 'object' || Array.isArray(v)) { errs.push(path + ' must be an object'); return; }
      for (const k in spec) check(spec[k], v[k], path + '.' + k, errs, refs); return;
    }
    const t = spec.replace(/!$/, '');
    let ok = true;
    if (t === 'string') ok = typeof v === 'string';
    else if (t === 'number') ok = typeof v === 'number' && isFinite(v);
    else if (t === 'int') ok = Number.isInteger(v);
    else if (t === 'bool') ok = typeof v === 'boolean';
    else if (t === 'date') ok = typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
    else if (t === 'iso') ok = typeof v === 'string' && !isNaN(Date.parse(v));
    else if (t.startsWith('enum:')) ok = t.slice(5).split('|').includes(v);
    else if (t.startsWith('ref:')) { ok = typeof v === 'string'; if (ok) refs.push([path, t.slice(4), v]); }
    if (!ok) errs.push(path + ': expected ' + t);
  }

  function validate(schema, doc) {
    if (!doc || doc.format !== schema.format) return ['Not a Bruce export file'];
    if (!doc.data || typeof doc.data !== 'object') return ['File has no data section'];
    const errs = [], refs = [], ids = {};
    for (const s in schema.stores) {
      const rows = doc.data[s];
      if (rows === undefined) continue;
      if (!Array.isArray(rows)) { errs.push(s + ' must be a list'); continue; }
      const spec = Object.assign({}, schema.common, schema.stores[s].fields);
      ids[s] = new Set();
      rows.forEach((r, i) => {
        check(spec, r, s + '[' + i + ']', errs, refs);
        if (r && typeof r.id === 'string') { if (ids[s].has(r.id)) errs.push(s + '[' + i + '] duplicate id ' + r.id); ids[s].add(r.id); }
      });
    }
    for (const [p, s, id] of refs) if (!(ids[s] && ids[s].has(id))) errs.push(p + ' points to a missing ' + s + ' record (' + id + ')');
    return errs;
  }

  function migrate(schema, doc) {
    if (!doc || !Number.isInteger(doc.schemaVersion) || doc.schemaVersion < 1) throw new Error('File has no valid schemaVersion');
    if (doc.schemaVersion > schema.schemaVersion) throw new Error('This file comes from a newer Bruce (data v' + doc.schemaVersion + '). Update the app first.');
    for (let v = doc.schemaVersion + 1; v <= schema.schemaVersion; v++) {
      if (!MIGRATIONS[v]) throw new Error('Missing migration to v' + v);
      doc = MIGRATIONS[v](doc); doc.schemaVersion = v;
    }
    return doc;
  }

  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  function buildExport(schema, rows, appVersion, includePrivate) {
    const data = {};
    for (const s in schema.stores) {
      if (schema.stores[s].private && !includePrivate) continue;
      data[s] = (rows[s] || []).slice().sort(byId);
    }
    return { format: schema.format, schemaVersion: schema.schemaVersion, appVersion, exportedAt: new Date().toISOString(), includesPrivate: !!includePrivate, data };
  }

  const storesToReplace = (schema, doc) => Object.keys(schema.stores).filter(s => !schema.stores[s].private || doc.includesPrivate);

  function stable(x) {
    if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']';
    if (x && typeof x === 'object') return '{' + Object.keys(x).sort().map(k => JSON.stringify(k) + ':' + stable(x[k])).join(',') + '}';
    return JSON.stringify(x);
  }

  // Readable JSON: header lines, then one record per line.
  function pretty(doc) {
    const head = Object.keys(doc).filter(k => k !== 'data').map(k => ' ' + JSON.stringify(k) + ': ' + JSON.stringify(doc[k]));
    const stores = Object.keys(doc.data).map(s => '  ' + JSON.stringify(s) + ': [' + doc.data[s].map(r => '\n   ' + JSON.stringify(r)).join(',') + (doc.data[s].length ? '\n  ' : '') + ']');
    return '{\n' + head.join(',\n') + ',\n "data": {\n' + stores.join(',\n') + '\n }\n}\n';
  }

  const api = { MIGRATIONS, validate, migrate, buildExport, storesToReplace, stable, pretty };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.BruceCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
