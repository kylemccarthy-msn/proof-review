// MSN review: where a reviewer's answers live.
// Every answer, edit and comment is one item with its own key. An item is kept on this device at once,
// then sent to the server; it stays marked "not sent" until the server confirms it. Nothing is ever
// deleted: an item the reviewer takes back is sent as withdrawn.
(function () {
  "use strict";
  const DB = "msn-review";
  const memory = new Map();   // used when the browser keeps nothing (private window, blocked storage)

  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function get(k) {
    try {
      const db = await idb();
      return await new Promise((res, rej) => { const t = db.transaction("kv").objectStore("kv").get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
    } catch (e) { return memory.get(k); }
  }
  // Read, change and write in one transaction, so two open tabs cannot overwrite each other.
  async function update(k, fn) {
    try {
      const db = await idb();
      return await new Promise((res, rej) => {
        const t = db.transaction("kv", "readwrite"), s = t.objectStore("kv"), g = s.get(k); let v;
        g.onsuccess = () => { v = fn(g.result); s.put(v, k); };
        t.oncomplete = () => res(v); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
      });
    } catch (e) { const v = fn(memory.get(k)); memory.set(k, v); return v; }
  }

  // Of two copies of the same item, the later one counts; the server's reply is always taken over.
  function merge(a, b) {
    if (!a) return b; if (!b) return a;
    const w = (b.at || 0) >= (a.at || 0) ? b : a, o = w === a ? b : a;
    const r = Object.assign({}, w);
    if ((o.repliedAt || 0) > (r.repliedAt || 0)) { r.reply = o.reply; r.status = o.status; r.repliedAt = o.repliedAt; }
    if (w.at === o.at) r.sent = !!(a.sent || b.sent);
    return r;
  }

  const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();
  // A refusal by the server (wrong link, book closed) has .refused; anything else is worth trying again.
  async function call(url, opt) {
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 60000);
    try {
      const r = await fetch(url, Object.assign({ signal: ctl.signal }, opt)); let j;
      try { j = await r.json(); } catch (e) { throw new Error("server " + r.status); }
      if (!j.ok) { const e = new Error(j.error || "server " + r.status); e.refused = r.status < 500 && r.status !== 429; throw e; }
      return j;
    } finally { clearTimeout(tm); }
  }

  // o: { api, book, key, name, version, place(), onStatus(state), onChange() }; api is "/api/", or "" for the sample
  // state: "saved" | "saving" | "waiting" (kept on this device, not sent yet) | "local" (no server: test or sample)
  function Store(o) {
    const slot = "items|" + o.book + "|" + o.name;
    const items = new Map();
    let timer = null, busy = null, wait = 0, lastPull = 0;
    const status = (s) => { api.state = s; if (o.onStatus) o.onStatus(s); };
    const unsent = () => [...items.values()].filter((i) => !i.sent);

    async function keep(changed) {
      await update(slot, (old) => {
        const m = new Map((old || []).map((i) => [i.key, i]));
        for (const i of changed) m.set(i.key, merge(m.get(i.key), i));
        return [...m.values()];
      });
    }
    function schedule(ms) { clearTimeout(timer); timer = setTimeout(() => { flush().catch(() => {}); }, ms); }

    function put(item) {
      const prev = items.get(item.key);
      const next = Object.assign({}, prev, item, { at: Math.max(Date.now(), prev ? prev.at + 1 : 0), sent: !o.api });
      items.set(next.key, next);
      keep([next]).catch((e) => console.warn("device copy failed", e));
      if (o.api) { status("waiting"); wait = 0; schedule(1500); } else status("local");
      return next;
    }

    // Send what the server does not have yet. Resolves true when everything has arrived.
    async function flush() {
      if (!o.api) return true;
      if (busy) { await busy; return unsent().length ? flush() : true; }
      const list = unsent().slice(0, 60);
      if (!list.length) { status("saved"); return true; }
      busy = (async () => {
        status("saving");
        try {
          await call(o.api + "save?" + query({ b: o.book, k: o.key }), { method: "POST", body: JSON.stringify({ name: o.name, version: o.version, place: o.place ? o.place() : "", items: list.map(({ sent, reply, status, repliedAt, reviewer, savedAt, ...i }) => i) }) });
          const ok = [];
          for (const s of list) { const now = items.get(s.key); if (now && now.at === s.at) { now.sent = true; ok.push(now); } }
          await keep(ok); wait = 0; api.error = "";
          return true;
        } catch (e) {
          api.error = e.message; console.warn("review save failed:", e);
          wait = Math.min(60000, wait ? wait * 2 : 4000);
          status("waiting"); schedule(wait);
          return false;
        }
      })();
      const ok = await busy; busy = null;
      if (!ok) return false;
      if (unsent().length) return flush();
      status("saved"); return true;
    }

    // Bring in this reviewer's answers from another device, and the replies.
    async function pull() {
      if (!o.api) return;
      lastPull = Date.now();
      const j = await call(o.api + "items?" + query({ b: o.book, k: o.key, name: o.name }));
      const mine = (j.items || []).filter((i) => i.reviewer === o.name).map((i) => Object.assign(i, { sent: true }));
      for (const i of mine) items.set(i.key, merge(items.get(i.key), i));
      await keep(mine);
      api.others = (j.items || []).filter((i) => i.reviewer !== o.name);
      if (o.onChange) o.onChange();
    }

    async function load() {
      for (const i of (await get(slot)) || []) items.set(i.key, i);
      status(!o.api ? "local" : unsent().length ? "waiting" : "saved");
      if (unsent().length) schedule(500);
    }

    const api = {
      items, put, flush, pull, load, unsent, others: [], state: "saved", error: "",
      get: (k) => { const i = items.get(k); return i && !i.gone ? i : null; },
      reply: (replies) => call(o.api + "reply?" + query({ b: o.book, k: o.key }), { method: "POST", body: JSON.stringify({ replies }) }),
    };
    window.addEventListener("online", () => { wait = 0; flush(); });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) { if (unsent().length) flush(); }
      else if (Date.now() - lastPull > 300000) pull().catch(() => {});
    });
    window.addEventListener("beforeunload", (ev) => { if (o.api && unsent().length) { flush(); ev.preventDefault(); ev.returnValue = ""; } });
    return api;
  }

  // ---------- comparing two versions of a sentence ----------
  // Words, not letters: 「要点」→「おもな要点」 reads better than single characters. `atoms` (a RegExp) stay whole.
  const seg = {};
  function words(text, lang, atoms) {
    const out = [];
    const S = window.Intl && Intl.Segmenter ? (seg[lang] = seg[lang] || new Intl.Segmenter(lang || "ja", { granularity: "word" })) : null;
    for (const part of atoms ? text.split(atoms) : [text]) {
      if (part === undefined || part === "") continue;
      if (atoms && new RegExp("^(?:" + atoms.source + ")$", atoms.flags.replace("g", "")).test(part)) out.push(part);
      else if (S) for (const w of S.segment(part)) out.push(w.segment);
      else out.push(...(part.match(/[A-Za-z0-9’'-]+|[\u4e00-\u9fff々]+|[\u3040-\u309f]|[\u30a0-\u30ffー]+|\s+|[\s\S]/g) || []));
    }
    return out;
  }
  // Returns [{ t: "=" | "-" | "+", s: text }]; "=" and "-" together give the old text, "=" and "+" the new one.
  function diff(oldText, newText, lang, atoms) {
    const a = words(oldText, lang, atoms), b = words(newText, lang, atoms), out = [];
    const add = (t, s) => { const l = out[out.length - 1]; if (l && l.t === t) l.s += s; else out.push({ t, s }); };
    let i = 0, ea = a.length, eb = b.length;
    while (i < ea && i < eb && a[i] === b[i]) add("=", a[i++]);
    const tail = [];
    while (ea > i && eb > i && a[ea - 1] === b[eb - 1]) { tail.unshift(a[--ea]); eb--; }
    const A = a.slice(i, ea), B = b.slice(i, eb), n = A.length, m = B.length;
    if (n * m > 4e6) { if (n) add("-", A.join("")); if (m) add("+", B.join("")); }
    else {
      const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) L[x][y] = A[x] === B[y] ? L[x + 1][y + 1] + 1 : Math.max(L[x + 1][y], L[x][y + 1]);
      let x = 0, y = 0;
      while (x < n || y < m) {
        if (x < n && y < m && A[x] === B[y]) { add("=", A[x]); x++; y++; }
        else if (x < n && (y >= m || L[x + 1][y] >= L[x][y + 1])) add("-", A[x++]);
        else add("+", B[y++]);
      }
    }
    for (const t of tail) add("=", t);
    // put each deletion before the insertion that replaces it
    for (let k = 1; k < out.length; k++) if (out[k].t === "-" && out[k - 1].t === "+") { const s = out[k]; out[k] = out[k - 1]; out[k - 1] = s; }
    return out.reduce((r, x) => { const l = r[r.length - 1]; if (l && l.t === x.t) l.s += x.s; else r.push(x); return r; }, []);
  }

  (window.MSN = window.MSN || {}).store = { Store, get, update, call, query, diff };
})();
