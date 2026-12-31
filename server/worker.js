// MSN review: the server (Cloudflare Worker). Static pages come from docs/; this file answers /api/*.
// Books' files are in R2 (FILES), everything people write is in D1 (DB). Nothing is readable without a key:
//   review_key  one book, as a reviewer: sees the book, the questions for reviewers, and only their own answers
//   editor_key  one book, as the publisher: also sees everybody's answers and can reply
//   ADMIN_KEY   (secret) every book, and adding or changing books
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS books (id TEXT PRIMARY KEY, title TEXT NOT NULL, title_en TEXT DEFAULT '', lang TEXT DEFAULT 'ja', help TEXT DEFAULT '', status TEXT DEFAULT 'open',
     review_key TEXT NOT NULL, editor_key TEXT NOT NULL, created_at INTEGER, updated_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS files (book TEXT, part TEXT, version TEXT, name TEXT, label TEXT DEFAULT '', type TEXT, size INTEGER, at INTEGER, PRIMARY KEY (book, part))`,
  `CREATE TABLE IF NOT EXISTS questions (book TEXT, id TEXT, seq INTEGER, aim TEXT, data TEXT, rev TEXT, closed INTEGER DEFAULT 0, PRIMARY KEY (book, id))`,
  `CREATE TABLE IF NOT EXISTS items (book TEXT, reviewer TEXT, key TEXT, at INTEGER, what TEXT, block TEXT, gone INTEGER DEFAULT 0, data TEXT, saved_at INTEGER,
     reply TEXT DEFAULT '', status TEXT DEFAULT '', replied_at INTEGER, PRIMARY KEY (book, reviewer, key))`,
  `CREATE TABLE IF NOT EXISTS people (book TEXT, reviewer TEXT, seen_at INTEGER, place TEXT DEFAULT '', done_at INTEGER, PRIMARY KEY (book, reviewer))`,
];
const PARTS = /^(text|pdf|ref-[a-z]{2,8}|map-[a-z]{2,8})$/;   // map-xx: the original as text, matched to places in the PDF
const MAX_BODY = 1_900_000;                                     // one D1 value holds at most 2 MB

class Refuse extends Error { constructor(code, status = 400) { super(code); this.status = status; } }
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const newKey = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const cleanName = (s) => String(s || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (!url.pathname.startsWith("/api/")) return await oldLink(url, req, env);
      try { return await route(url, req, env, ctx); }
      catch (e) {
        if (!/no such table/.test(String(e.message)) || !/^(GET|HEAD)$/.test(req.method)) throw e;
        await makeTables(env); return await route(url, req, env, ctx);   // the very first visit
      }
    } catch (e) {
      if (e instanceof Refuse) return json({ ok: false, error: e.message }, e.status);
      console.error(e.stack || e); return json({ ok: false, error: "server" }, 500);
    }
  },
  async scheduled(ev, env, ctx) { ctx.waitUntil(backup(env)); },   // every night, see "triggers" in wrangler.jsonc
};
const makeTables = (env) => env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));

// Links to the first version of this tool (/web/viewer?b=…&k=…) open the new page once the book has been moved here.
async function oldLink(url, req, env) {
  const b = url.searchParams.get("b"), k = url.searchParams.get("k");
  if (b && k && url.pathname.startsWith("/web/viewer")) {
    const r = await env.DB.prepare("SELECT 1 FROM books WHERE id = ? AND review_key = ?").bind(b, k).first().catch(() => null);
    if (r) return Response.redirect(url.origin + "/r/" + url.search, 302);
  }
  return env.ASSETS.fetch(req);
}

// Everything people wrote, as SQL, in the file store: backup/2026-12-31.sql, the last 60 days. README, "Backups", says how to put one back.
async function backup(env) {
  await makeTables(env); const out = [], day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);   // the date in Japan
  for (const sql of SCHEMA) {
    const t = /EXISTS (\w+)/.exec(sql)[1], cols = (await env.DB.prepare(`PRAGMA table_info(${t})`).all()).results.map((c) => c.name); out.push(sql + ";");
    for (let n = 0; ; n += 2000) {
      const r = (await env.DB.prepare(`SELECT 'INSERT OR REPLACE INTO ${t} (${cols.join(", ")}) VALUES (' || ${cols.map((c) => `quote(${c})`).join(" || ', ' || ")} || ');' AS s FROM ${t} ORDER BY rowid LIMIT 2000 OFFSET ${n}`).all()).results;
      for (const x of r) out.push(x.s); if (r.length < 2000) break;
    }
  }
  const o = await env.FILES.put(`backup/${day}.sql`, out.join("\n") + "\n", { httpMetadata: { contentType: "application/sql" } });
  const old = (await env.FILES.list({ prefix: "backup/" })).objects.map((x) => x.key).sort().slice(0, -60); if (old.length) await env.FILES.delete(old);
  return { at: o.uploaded.getTime(), size: o.size };
}
const lastBackup = async (env) => { const l = (await env.FILES.list({ prefix: "backup/" })).objects.sort((a, b) => a.uploaded - b.uploaded).at(-1); return l ? { at: l.uploaded.getTime(), size: l.size } : null; };

function same(a, b) { const e = new TextEncoder(), x = e.encode(String(a || "")), y = e.encode(String(b || "")); return x.length > 0 && x.length === y.length && crypto.subtle.timingSafeEqual(x, y); }
const isAdmin = (env, req) => String(env.ADMIN_KEY || "").length >= 20 && same(req.headers.get("x-key"), env.ADMIN_KEY);   // never from an address: addresses end up in histories and logs
async function open(env, req, b, k) {
  const book = b && k ? await env.DB.prepare("SELECT * FROM books WHERE id = ?").bind(b).first() : null;
  const role = !book ? "" : isAdmin(env, req) || same(k, book.editor_key) ? "publisher" : same(k, book.review_key) ? "reviewer" : "";
  if (!role) throw new Refuse("link", 403);
  if (role === "reviewer" && book.status === "closed") throw new Refuse("closed", 403);
  return { book, role };
}

async function route(url, req, env, ctx) {
  const q = url.searchParams, what = url.pathname.slice(5), b = q.get("b") || "", k = req.headers.get("x-key") || q.get("k") || "", m = req.method;
  const body = async () => { const t = await req.text(); if (t.length > MAX_BODY) throw new Refuse("too big", 413); try { return JSON.parse(t); } catch (e) { throw new Refuse("bad request"); } };

  // ---------- for reviewers and the publisher ----------
  if (what === "open") {
    const { book, role } = await open(env, req, b, k), pub = role === "publisher";
    const [files, qs] = await env.DB.batch([
      env.DB.prepare("SELECT part, version, name, label, size FROM files WHERE book = ?").bind(b),
      env.DB.prepare(`SELECT data FROM questions WHERE book = ? AND closed = 0 ${pub ? "" : "AND aim <> 'publisher'"} ORDER BY seq`).bind(b)]);
    return json({ ok: true, role, book: { id: book.id, title: book.title, title_en: book.title_en, lang: book.lang, help: book.help, status: book.status, link: pub ? url.origin + "/r/?b=" + encodeURIComponent(b) + "&k=" + book.review_key : undefined },
      files: Object.fromEntries(files.results.map((f) => [f.part, f])), questions: qs.results.map((r) => JSON.parse(r.data)) });
  }
  if (what === "file" && (m === "GET" || m === "HEAD")) {
    await open(env, req, b, k);
    const f = await env.DB.prepare("SELECT * FROM files WHERE book = ? AND part = ?").bind(b, q.get("part")).first();
    if (!f) throw new Refuse("no file", 404);
    const want = q.get("v") || f.version, o = await env.FILES.get(`${b}/${f.part}/${want}`, { range: req.headers });
    if (!o) throw new Refuse("no file", 404);
    const h = new Headers({ "Content-Type": f.type, "Cache-Control": "private, max-age=31536000, immutable", "Accept-Ranges": "bytes", ETag: o.httpEtag });
    let status = 200, n = o.size;
    if (req.headers.get("range") && o.range) {
      const at = o.range.suffix !== undefined ? o.size - o.range.suffix : o.range.offset || 0; n = o.range.suffix ?? o.range.length ?? o.size - at;
      h.set("Content-Range", `bytes ${at}-${at + n - 1}/${o.size}`); status = 206;
    }
    h.set("Content-Length", String(n));
    return new Response(m === "HEAD" ? null : o.body, { status, headers: h });
  }
  if (what === "items" && m === "GET") {
    const { role } = await open(env, req, b, k), name = cleanName(q.get("name"));
    const r = await (role === "publisher" ? env.DB.prepare("SELECT * FROM items WHERE book = ? ORDER BY saved_at").bind(b) : env.DB.prepare("SELECT * FROM items WHERE book = ? AND reviewer = ?").bind(b, name)).all();
    if (name) ctx.waitUntil(seen(env, b, name).run());
    return json({ ok: true, items: r.results.map((r) => Object.assign(JSON.parse(r.data), { reviewer: r.reviewer, savedAt: r.saved_at, reply: r.reply, status: r.status, repliedAt: r.replied_at || 0 })) });
  }
  if (what === "save" && m === "POST") {
    const { book } = await open(env, req, b, k), d = await body(), name = cleanName(d.name), now = Date.now();
    if (!name) throw new Refuse("no name");
    const items = (Array.isArray(d.items) ? d.items : []).slice(0, 500).filter((i) => i && typeof i.key === "string" && i.key.length <= 200 && Number.isFinite(i.at)).map((i) => ({ ...i, at: Math.min(i.at, now + 60000), v: String(d.version || "").slice(0, 60) }));
    const news = items.filter((i) => !i.gone && /^(chapter|book) done$/.test(i.what));
    const had = news.length ? (await env.DB.prepare("SELECT key FROM items WHERE book = ? AND reviewer = ? AND gone = 0 AND what LIKE '% done'").bind(b, name).all()).results.map((r) => r.key) : [];
    const list = JSON.stringify(items); if (list.length > MAX_BODY) throw new Refuse("too big", 413);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO items (book, reviewer, key, at, what, block, gone, data, saved_at)
        SELECT ?1, ?2, json_extract(value, '$.key'), json_extract(value, '$.at'), coalesce(json_extract(value, '$.what'), ''), coalesce(json_extract(value, '$.block'), ''), coalesce(json_extract(value, '$.gone'), 0), value, ?3
        FROM json_each(?4) WHERE true
        ON CONFLICT (book, reviewer, key) DO UPDATE SET at = excluded.at, what = excluded.what, block = excluded.block, gone = excluded.gone, data = excluded.data, saved_at = excluded.saved_at WHERE excluded.at >= items.at`).bind(b, name, now, list),
      seen(env, b, name, String(d.place || "").slice(0, 120), news.some((i) => i.what === "book done") ? now : null)]);
    const fresh = news.filter((i) => !had.includes(i.key));
    if (fresh.length) ctx.waitUntil(tell(env, url.origin, book, name, fresh));
    return json({ ok: true, saved: items.length });
  }
  if (what === "reply" && m === "POST") {
    const { role } = await open(env, req, b, k); if (role !== "publisher") throw new Refuse("not allowed", 403);
    const list = (await body()).replies || [], now = Date.now();
    if (!list.length || list.length > 500) throw new Refuse("bad request");
    const r = await env.DB.batch(list.map((x) => env.DB.prepare("UPDATE items SET reply = coalesce(?4, reply), status = coalesce(?5, status), replied_at = ?6 WHERE book = ?1 AND reviewer = ?2 AND key = ?3")
      .bind(b, String(x.reviewer), String(x.key), typeof x.reply === "string" ? x.reply.slice(0, 20000) : null, /^(|accepted|declined|applied)$/.test(x.status ?? "-") ? x.status : null, now)));
    return json({ ok: true, saved: r.reduce((n, x) => n + x.meta.changes, 0) });
  }

  // ---------- for the home page and tools/review.mjs ----------
  if (!isAdmin(env, req)) throw new Refuse(env.ADMIN_KEY ? "not allowed" : "no admin key", 403);
  if (what === "books" && m === "GET") {
    const [books, files, qs, people, items] = await env.DB.batch([
      "SELECT * FROM books ORDER BY status = 'closed', updated_at DESC", "SELECT book, part, name, label, size, at, version FROM files", "SELECT book, aim, count(*) n FROM questions WHERE closed = 0 GROUP BY book, aim", "SELECT * FROM people",
      `SELECT book, reviewer, max(saved_at) saved_at, sum(what IN ('edit', 'fix')) edits, sum(what = 'comment') comments, sum(what = 'answer' AND EXISTS (SELECT 1 FROM questions q WHERE q.book = items.book AND 'q:' || q.id = items.key AND q.closed = 0)) answers, sum(what = 'chapter done') chapters,
         sum(coalesce(json_extract(data, '$.wants'), 0) AND reply = '') waiting FROM items WHERE gone = 0 GROUP BY book, reviewer`].map((s) => env.DB.prepare(s)));
    const of = (r, id) => r.results.filter((x) => x.book === id);
    return json({ ok: true, backup: await lastBackup(env), books: books.results.map((x) => ({ ...x, files: of(files, x.id), questions: Object.fromEntries(of(qs, x.id).map((r) => [r.aim, r.n])), people: of(people, x.id).map((p) => ({ ...p, ...of(items, x.id).find((i) => i.reviewer === p.reviewer) })) })) });
  }
  if (what === "book" && m === "POST") {
    const d = await body(), id = String(d.id || ""), now = Date.now();
    if (!/^[a-z0-9][a-z0-9._-]{0,40}$/i.test(id)) throw new Refuse("bad id");
    const old = await env.DB.prepare("SELECT * FROM books WHERE id = ?").bind(id).first(); if (old && d.create) throw new Refuse("exists", 409);
    const v = (h, dflt) => (typeof d[h] === "string" ? d[h].slice(0, 20000) : old ? old[h] : dflt);
    if (!v("title", "").trim()) throw new Refuse("no title");
    if (typeof d.review_key === "string" && d.review_key.length < 16) throw new Refuse("bad key");
    await env.DB.prepare("INSERT OR REPLACE INTO books (id, title, title_en, lang, help, status, review_key, editor_key, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(id, v("title"), v("title_en", ""), v("lang", "ja"), v("help", ""), v("status", "open"), v("review_key", newKey()), old ? old.editor_key : newKey(), old ? old.created_at : now, now).run();
    return json({ ok: true, book: await env.DB.prepare("SELECT * FROM books WHERE id = ?").bind(id).first() });
  }
  if (what === "file" && m === "PUT") {
    const part = q.get("part") || "", now = Date.now(), version = now.toString(36);
    if (!PARTS.test(part) || !(await env.DB.prepare("SELECT 1 FROM books WHERE id = ?").bind(b).first())) throw new Refuse("bad request");
    const type = /^(pdf|ref)/.test(part) ? "application/pdf" : "application/json; charset=utf-8";
    const o = await env.FILES.put(`${b}/${part}/${version}`, req.body, { httpMetadata: { contentType: type } });   // earlier versions stay in R2
    if (!o || !o.size) throw new Refuse("empty file");
    await env.DB.batch([env.DB.prepare("INSERT OR REPLACE INTO files (book, part, version, name, label, type, size, at) VALUES (?,?,?,?,?,?,?,?)").bind(b, part, version, (q.get("name") || part).slice(0, 200), (q.get("label") || "").slice(0, 40), type, o.size, now),
      env.DB.prepare("UPDATE books SET updated_at = ? WHERE id = ?").bind(now, b)]);
    return json({ ok: true, version, size: o.size });
  }
  if (what === "backup" && m === "POST") return json({ ok: true, backup: await backup(env) });
  if (what === "file" && m === "DELETE") { await env.DB.prepare("DELETE FROM files WHERE book = ? AND part = ?").bind(b, q.get("part")).run(); return json({ ok: true }); }
  if (what === "questions" && m === "POST") {
    // Sent in pieces that share one `rev`. With `last`, questions that were not sent again are closed; their answers stay.
    const d = await body(), rev = String(d.rev || ""); if (!rev || !Array.isArray(d.questions) || d.questions.some((x) => !x || !x.id)) throw new Refuse("bad request");
    const todo = [env.DB.prepare(`INSERT INTO questions (book, id, seq, aim, data, rev, closed) SELECT ?1, json_extract(value, '$.id'), ?2 + key, coalesce(json_extract(value, '$.to'), 'publisher'), value, ?3, 0 FROM json_each(?4) WHERE true
      ON CONFLICT (book, id) DO UPDATE SET seq = excluded.seq, aim = excluded.aim, data = excluded.data, rev = excluded.rev, closed = 0`).bind(b, Number(d.from) || 0, rev, JSON.stringify(d.questions))];
    if (d.last) todo.push(env.DB.prepare("UPDATE questions SET closed = 1 WHERE book = ? AND rev <> ?").bind(b, rev), env.DB.prepare("UPDATE books SET updated_at = ? WHERE id = ?").bind(Date.now(), b));
    await env.DB.batch(todo); return json({ ok: true, saved: d.questions.length });
  }
  throw new Refuse("bad request", 404);
}

const seen = (env, b, name, place, done) => env.DB.prepare(`INSERT INTO people (book, reviewer, seen_at, place, done_at) VALUES (?1, ?2, ?3, coalesce(?4, ''), ?5)
  ON CONFLICT (book, reviewer) DO UPDATE SET seen_at = excluded.seen_at, place = coalesce(?4, place), done_at = coalesce(?5, done_at)`).bind(b, name, Date.now(), place ?? null, done ?? null);

// An email when somebody finishes. It needs the EMAIL binding and two variables; without them the home page still shows it.
async function tell(env, origin, book, name, news) {
  if (!env.EMAIL || !env.NOTIFY_TO || !env.NOTIFY_FROM) return;
  try {
    const all = news.some((i) => i.what === "book done"), rows = (await env.DB.prepare("SELECT what, block, data, reply FROM items WHERE book = ? AND reviewer = ? AND gone = 0").bind(book.id, name).all()).results;
    const n = (re) => rows.filter((r) => re.test(r.what)).length, wait = rows.map((r) => ({ ...JSON.parse(r.data), reply: r.reply })).filter((i) => i.wants && !i.reply);
    await env.EMAIL.send({ from: env.NOTIFY_FROM, to: env.NOTIFY_TO, subject: `${all ? "Review finished" : "Chapter finished"}: ${book.title} (${name})`,
      text: `${name} has finished ${all ? "the whole of" : news.map((i) => i.chapter).join(", ") + " in"} ${book.title}.\n\nSo far: ${n(/^(edit|fix)$/)} edits, ${n(/^answer$/)} answers, ${n(/^comment$/)} comments.\n` +
        (wait.length ? `\nWaiting for your reply:\n${wait.map((i) => `- [${i.block}] ${i.note || i.text}`).join("\n")}\n` : "") + `\nRead and reply: ${origin}/r/?b=${encodeURIComponent(book.id)}&k=${book.editor_key}\n` });
  } catch (e) { console.error("mail not sent: " + e.message); }
}
