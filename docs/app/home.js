// MSN review: the publisher's home page. All books and their progress, adding and changing books, links for reviewers, downloads.
(function () {
  "use strict";
  const M = window.MSN, S = M.store, P = M.parse, $ = (id) => document.getElementById(id), API = "/api/", LANGS = ["ja", "en", "zh", "pt", "ko", "es", "tl", "vi", "id", "fr", "de"];
  const mem = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } } };
  let key = decodeURIComponent(location.hash.slice(1)) || mem.get("msn-admin") || "", books = [], kept = null;
  if (location.hash) history.replaceState(null, "", location.pathname);
  const EN = (c) => ({ ja: "Japanese", en: "English", zh: "Chinese (Simplified)", pt: "Portuguese", ko: "Korean", es: "Spanish", tl: "Filipino", vi: "Vietnamese", id: "Indonesian", fr: "French", de: "German" }[c] || c);

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (v === undefined || v === null || v === false) continue; if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "class") e.className = v; else if (k === "value" || k === "checked") e[k] = v; else e.setAttribute(k, v === true ? "" : v); }
    for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false && c !== "") e.append(c); return e;
  }
  const btn = (l, fn, cls) => el("button", { type: "button", class: cls, onclick: fn }, l);
  const call = (path, q, opt) => S.call(API + path + "?" + S.query(q || {}), Object.assign({}, opt, { headers: { "x-key": key } })), post = (path, q, body) => call(path, q, { method: "POST", body: JSON.stringify(body) });
  const file = async (b, part, v) => { const r = await fetch(API + "file?" + S.query({ b, part, v }), { headers: { "x-key": key } }); if (!r.ok) throw new Error("The file could not be read (" + r.status + ")."); return r; };
  const why = (e) => ({ "not allowed": "That key is not right.", "no admin key": "The server has no admin key yet. See “Going live” in the README.", exists: "There is already a book with this short name.", "no title": "Give the book a title.", "bad id": "The short name may only have letters, numbers, dots and hyphens.", "too big": "That is too big to send." }[e.message] || e.message || String(e));

  // ---------- small windows ----------
  let back = null, tm;
  function dialog(title, body, buttons, wide) { back = document.activeElement; const c = $("cover"); c.textContent = ""; c.append(el("div", { class: "box" + (wide ? " wide" : ""), role: "dialog", "aria-modal": "true", "aria-label": title }, el("h2", {}, title), body, el("div", { class: "acts" }, buttons))); c.hidden = false; const x = c.querySelector("input, textarea, select, button"); if (x) x.focus(); }
  function close() { $("cover").hidden = true; if (back && back.isConnected) back.focus(); }
  function toast(s) { const e = $("toast"); e.textContent = s; e.hidden = false; clearTimeout(tm); tm = setTimeout(() => { e.hidden = true; }, 5000); }
  async function copy(s, done) { try { await navigator.clipboard.writeText(s); toast(done || "Copied"); } catch (e) { const a = el("textarea", { rows: "8", readonly: true, value: s }); dialog("Copy this text", [a], [btn("Close", close, "main")]); a.select(); } }
  function save(data, name, type) { const a = el("a", { href: URL.createObjectURL(new Blob([data], { type })), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 30000); }
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("cover").hidden && !$("cover").querySelector("form")) close(); });

  // ---------- the list ----------
  const ago = (t) => { if (!t) return "never"; const m = Math.round((Date.now() - t) / 60000); return m < 2 ? "just now" : m < 60 ? m + " minutes ago" : m < 1440 ? Math.round(m / 60) + " hours ago" : m < 2880 ? "yesterday" : new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); };
  async function load() {
    try { const r = await call("books"); books = r.books; kept = r.backup; mem.set("msn-admin", key); draw(); } catch (e) { if (e.refused) signIn(why(e)); else { $("books").textContent = ""; $("books").append(el("p", {}, "The list could not be loaded. " + why(e)), btn("Try again", load, "main")); } }
  }
  function signIn(msg) {
    $("add").hidden = true; $("books").textContent = ""; const i = el("input", { type: "password", id: "key", autocomplete: "current-password" }), go = () => { key = i.value.trim(); load(); };
    $("books").append(el("form", { class: "book", onsubmit: (ev) => { ev.preventDefault(); go(); } }, el("input", { type: "text", autocomplete: "username", value: "MSN book reviews", hidden: true }), el("h2", {}, "Sign in"), el("p", {}, el("label", { for: "key" }, "Admin key")), i, key ? el("p", { class: "bad", role: "alert" }, msg) : null, el("div", { class: "row" }, el("button", { type: "submit", class: "main" }, "Open")))); i.focus();
  }
  function draw() {
    const m = $("books"); m.textContent = ""; $("add").hidden = false;
    if (!books.length) m.append(el("div", { class: "book" }, el("h2", {}, "No books yet"), el("p", {}, "Add the first one: a Word file, a text file or a PDF."), btn("Add a book", () => form(null), "main")));
    for (const b of books) {
      const part = Object.fromEntries(b.files.map((f) => [f.part, f])), qR = b.questions.reviewer || 0, qP = b.questions.publisher || 0, title = b.title + (b.title_en && b.title_en !== b.title ? ` (${b.title_en})` : "");
      const facts = [EN(b.lang), part.text ? "text" : part.pdf ? "PDF pages" : "no text or PDF yet", qR ? `${qR} questions for reviewers` : "", qP ? `${qP} questions for you` : "", b.status === "closed" ? "closed" : ""].filter(Boolean).join(" · ");
      m.append(el("section", { class: "book" + (b.status === "closed" ? " closed" : ""), id: "book-" + b.id }, el("h2", { lang: b.lang }, title), el("p", { class: "k" }, facts),
        b.people.length ? el("div", { class: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ["Name", "Last active", "Reached", "Answers", "Edits", "Comments", "Waiting for you", ""].map((h) => el("th", {}, h)))), el("tbody", {}, b.people.sort((x, y) => y.seen_at - x.seen_at).map((p) => el("tr", {}, el("td", {}, el("b", {}, p.reviewer)), el("td", { class: "n" }, ago(p.saved_at || p.seen_at)), el("td", {}, p.place), el("td", { class: "n" }, qR ? `${p.answers || 0} of ${qR}` : p.answers || ""), el("td", {}, String(p.edits || 0)), el("td", {}, String(p.comments || 0)), el("td", {}, p.waiting ? el("span", { class: "wait" }, String(p.waiting)) : ""), el("td", { class: "n" }, p.done_at ? "✓ finished" : p.chapters ? `${p.chapters} chapter${p.chapters > 1 ? "s" : ""} finished` : "")))))) : el("p", { class: "k" }, "Nobody has opened it yet."),
        el("div", { class: "row" }, btn("Read and reply", () => window.open(link(b, b.editor_key), "_blank", "noopener"), "main"), b.status === "closed" ? null : btn("Invite a reviewer", () => invite(b)), btn("Download", () => downloads(b, part)), btn("Change", () => form(b)), btn(b.status === "closed" ? "Open again" : "Close", async () => { try { await post("book", {}, { id: b.id, status: b.status === "closed" ? "open" : "closed" }); toast(b.status === "closed" ? "Open: the reviewers’ link works again." : "Closed: the reviewers’ link no longer opens the book."); load(); } catch (e) { toast(why(e)); } }))));
    }
    if (books.length) m.append(backupLine());
  }
  function backupLine() {
    const late = !kept || Date.now() - kept.at > 2 * 86400e3, go = btn("Back up now", async () => { go.disabled = true; try { kept = (await post("backup", {}, {})).backup; toast("Backed up."); draw(); } catch (e) { go.disabled = false; toast("The backup did not work. " + why(e)); } }, "link");
    return el("p", { class: "k", id: "backup" }, el("span", { class: late ? "bad" : null }, kept ? `Backed up every night. Last backup: ${ago(kept.at)}.` : "No backup yet. The first one is made tonight."), " ", go);
  }
  const link = (b, k, more) => location.origin + "/r/?" + S.query(Object.assign({ b: b.id, k }, more));

  // ---------- inviting ----------
  const TEXT = {
    ja: (n, t, l) => `${n ? n + "様\n\n" : ""}「${t}」の確認をお願いいたします。\n下のリンクを開くと、すぐに始められます。登録やアプリは必要ありません。入力した内容は自動で保存されるので、途中で閉じても同じリンクから続きができます。\n\n${l}`,
    en: (n, t, l) => `${n ? "Dear " + n + ",\n\n" : ""}Thank you for reviewing “${t}”.\nOpen the link below to begin. You do not need an account or an app. Everything is saved as you type, so you can stop at any time and carry on later from the same link.\n\n${l}`,
    zh: (n, t, l) => `${n ? n + "：\n\n" : ""}感谢您帮忙审阅《${t}》。\n打开下面的链接即可开始，不需要注册，也不需要安装应用。输入的内容会自动保存，中途关闭后，可以用同一个链接继续。\n\n${l}`,
    pt: (n, t, l) => `${n ? "Olá, " + n + "!\n\n" : ""}Obrigado por revisar “${t}”.\nAbra o link abaixo para começar. Não é preciso criar conta nem instalar aplicativo. Tudo é salvo enquanto você digita, e você pode parar e continuar depois pelo mesmo link.\n\n${l}`,
    ko: (n, t, l) => `${n ? n + "님께\n\n" : ""}「${t}」 검토를 부탁드립니다.\n아래 링크를 열면 바로 시작할 수 있습니다. 회원 가입이나 앱 설치는 필요 없습니다. 입력한 내용은 자동으로 저장되므로 중간에 닫아도 같은 링크에서 이어서 할 수 있습니다.\n\n${l}`,
  };
  function invite(b) {
    const name = el("input", { type: "text", id: "iv-name", oninput: () => write() }), ui = el("select", { id: "iv-lang", onchange: () => write() }, M.langs.map((l) => el("option", { value: l, selected: l === (TEXT[b.lang] ? b.lang : "en") }, EN(l)))), out = el("textarea", { rows: "10", "aria-label": "Message" });
    const url = () => link(b, b.review_key, { n: name.value.trim(), lang: ui.value }), write = () => { out.value = TEXT[ui.value](name.value.trim(), (ui.value !== b.lang && b.title_en) || b.title, url()); }; write();
    dialog("Invite a reviewer", [el("p", {}, "Copy this and send it yourself. This page sends nothing."), el("div", { class: "two" }, el("div", {}, el("label", { for: "iv-name" }, "Name (optional)"), name), el("div", {}, el("label", { for: "iv-lang" }, "Language of the menus"), ui)), el("label", {}, "Message"), out], [btn("Copy message", () => copy(out.value, "Message copied"), "main"), btn("Copy only the link", () => copy(url(), "Link copied")), btn("Replace the link…", () => replace(b)), btn("Close", close)], true);
  }

  // The link went to the wrong person: a new one for this book. Answers are kept.
  function replace(b) {
    dialog("Replace the link?", [el("p", {}, `The link you sent for “${b.title}” stops working for everybody. Send the new one to your reviewers. Their answers are kept, as long as they type the same name.`)], [btn("Replace the link", async () => {
      try { b = (await post("book", {}, { id: b.id, review_key: [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("") })).book; await load(); invite(b); toast("The old link no longer works."); } catch (e) { toast(why(e)); }
    }, "main"), btn("Cancel", close)]);
  }

  // ---------- downloads ----------
  async function all(b, part) {
    const items = (await call("items", { b: b.id })).items.filter((i) => !i.gone), text = part.text ? await (await file(b.id, "text", part.text.version)).json() : null; let tags = null, bytes = null, doc = null;
    if (part.pdf) { bytes = new Uint8Array(await (await file(b.id, "pdf", part.pdf.version)).arrayBuffer()); doc = await M.pdfOpen({ data: bytes.slice() }); tags = await doc.getPageLabels().catch(() => null); }
    return { items: P.label(items, text, tags), text, bytes, doc };
  }
  async function annotated(b, a) {
    const T = M.pageText(a.doc), qs = new Map((await call("open", { b: b.id })).questions.map((q) => ["q:" + q.id, q])), out = [];
    for (const i of a.items) {
      if (/done$/.test(i.what)) continue; const q = i.what === "answer" && qs.get(i.key), l = q ? await T.locate(q) : { page: i.page || i.n, quads: i.quads }; if (!l.page || l.page > 1e8) l.page = 1;
      out.push({ reviewer: i.reviewer, at: i.at, page: l.page, quads: l.quads, kind: i.what === "answer" ? "answer" : i.text ? "edit" : "comment", text: [i.status === "declined" ? "NOT USED" : i.status === "accepted" ? "ACCEPTED" : "", i.what === "answer" ? `QUESTION: ${i.question}\nANSWER: ${P.ANS[i.answer] || i.answer}` : i.text ? "CHANGE TO:" : "", i.text, i.text && i.base ? `(was: ${i.base})` : "", i.note, i.reply ? "REPLY: " + i.reply : ""].filter(Boolean).join("\n") });
    }
    return M.annotate(a.bytes, out);
  }
  function downloads(b, part) {
    const msg = el("p", { role: "status" }), run = (fn) => async () => { msg.textContent = "Preparing…"; try { const a = await all(b, part); if (!a.items.length) { msg.textContent = "Nobody has written anything yet."; return; } await fn(a); msg.textContent = "Done. Look in your downloads."; } catch (e) { console.error(e); msg.textContent = "That did not work: " + why(e); } }, one = (l, t, fn) => [el("p", {}, btn(l, run(fn), "main")), el("p", { class: "k" }, t)];
    dialog("Download", [part.text ? one("Word with tracked changes", "The whole text. Every edit is a tracked change under the reviewer’s name; answers and comments are Word comments.", (a) => save(P.word(a.text, a.items, b.title, S.diff), b.id + " reviewed.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")) : null,
      part.pdf ? one("PDF with comments", "Every edit, answer and comment is a PDF comment at its place.", async (a) => save(await annotated(b, a), b.id + " reviewed.pdf", "application/pdf")) : null, one("Spreadsheet", "One row for each edit, answer and comment (CSV, for Google Sheets or Excel).", (a) => save(P.csv(a.items), b.id + " answers.csv", "text/csv")), msg], [btn("Close", close)]);
  }

  // ---------- adding and changing ----------
  const MAX = 95e6, tooBig = (f) => `${f.name} is ${Math.round(f.size / 1e6)} MB. The limit is 95 MB. Export a smaller PDF first (in InDesign, the preset “Smallest File Size” or “High Quality Print”).`;
  async function form(b) {
    const part = b ? Object.fromEntries(b.files.map((f) => [f.part, f])) : {}, F = {}, L = (id, label, node, hint) => { node.id = "f-" + id; F[id] = node; return el("div", { id: "w-" + id }, el("label", { for: node.id }, label), hint ? el("p", { class: "k" }, hint) : null, node); };
    const langs = (sel, none) => el("select", {}, none ? el("option", { value: "" }, none) : null, LANGS.map((l) => el("option", { value: l, selected: l === sel }, EN(l)))), pick = (accept, multiple) => el("input", { type: "file", accept, multiple, onchange: check }), have = (p) => (part[p] ? ` Now: ${part[p].name}. Leave this empty to keep it.` : "");
    const rep = el("div", { class: "report", role: "status", hidden: true }), go = btn(b ? "Save" : "Add the book", send, "main"), kind = b ? (part.text ? "text" : part.pdf ? "pdf" : "") : "", radio = (v, t) => el("label", { class: "tick" }, el("input", { type: "radio", name: "kind", value: v, checked: v === (kind || "text"), onchange: () => { show(); check(); } }), t);
    let ready = null, busy = 0; const node = el("form", { onsubmit: (ev) => ev.preventDefault() },
      L("title", "Title", el("input", { type: "text", value: b ? b.title : "" })), el("div", { class: "two" }, L("title_en", "Title in English (optional)", el("input", { type: "text", value: b ? b.title_en : "" })), L("lang", "Language of the text", langs(b ? b.lang : "ja"))),
      el("fieldset", {}, el("label", {}, "What will they read?"), radio("text", "Text: before the layout. They edit each paragraph beside the original."), radio("pdf", "PDF: after the layout. They mark places on the pages.")),
      L("text", "The text", pick(".docx,.md,.txt,.csv,.tsv", true), "Word (.docx), a text file, a table with the columns Original and Translation, or our chapter files (choose all of them)." + have("text")), L("pdf", "The PDF", pick(".pdf"), "Up to 95 MB." + have("pdf")),
      el("div", { class: "two" }, L("src", "The original (optional)", pick(".docx,.md,.txt", true), "Shown beside the text."), L("ref", "The original or another edition (optional)", pick(".pdf,.json"), "A PDF: page 12 stands beside page 12. Or an English panel file (.json): it follows the paragraph they are reading." + ["en", "ja", "zh", "pt", "ko"].map((l) => (part["ref-" + l] || part["map-" + l] ? ` Now: ${EN(l)}.` : "")).join("")), L("src_lang", "Language of the original", langs("en"))),
      L("qs", "Questions for them or for you (optional)", pick(".csv,.tsv,.txt", true), "A sheet saved as CSV. Useful columns: Page, Current text, Suggestion, Question (Japanese), Question (English), Choices, Note (for you only). A new file replaces the old questions; answers already given are kept."), L("to", "Who answers questions that do not say?", el("select", { onchange: check }, el("option", { value: "publisher" }, "Only me"), el("option", { value: "reviewer" }, "The reviewers"))),
      L("bible", "Bible quotations to protect (optional)", pick(".csv,.tsv,.txt", true), "A list with paragraph ids and the published text. A reviewer who changes one of them is warned."), L("help", "A note for the reviewers (optional)", el("textarea", { rows: "3", value: b ? b.help : "" }), "Shown at the start and under Help, in the language of the reviewers."),
      b ? null : el("details", {}, el("summary", {}, "Moving a book from the old review page"), L("id", "Short name (the part after b= in the old link)", el("input", { type: "text" })), L("key", "Key (the part after k= in the old link)", el("input", { type: "text" }), "With both, the old link opens the book here.")), rep);
    const mode = () => (node.querySelector("[name=kind]:checked") || {}).value, show = () => { const p = mode() === "pdf"; for (const [id, on] of [["text", !p], ["src", !p], ["bible", !p], ["pdf", p], ["ref", p]]) node.querySelector("#w-" + id).hidden = !on; }, files = (id) => [...F[id].files], data = async (l) => Promise.all(l.map(async (f) => ({ name: f.name, data: await f.arrayBuffer() })));
    F.lang.onchange = F.src_lang.onchange = check; show(); dialog(b ? "Change: " + b.title : "Add a book", node, [btn("Cancel", close), go], true);

    // Reads the files here in the browser and says what it found, before anything is sent.
    async function check() {
      const me = ++busy, say = [], out = {}; ready = null; const any = ["text", "pdf", "src", "ref", "qs", "bible"].some((k) => files(k).length); if (!any) { rep.hidden = true; return; }
      rep.hidden = false; rep.textContent = ""; rep.append(el("p", {}, "Reading the files…"));
      try {
        const p = mode() === "pdf"; let text = null, doc = null;
        if (!p) {
          const old = part.text ? await (await file(b.id, "text", part.text.version)).json() : null;
          if (files("text").length) { const r = await P.book({ text: await data(files("text")), src: await data(files("src")), scripture: await data(files("bible")), lang: F.lang.value, src_lang: F.src_lang.value, old }); say.push(...r.report); if (old && !files("src").length) { const was = new Map(old.chapters.flatMap((c) => c.blocks).map((x) => [x.id, x])); let n = 0; for (const x of r.book.chapters.flatMap((c) => c.blocks)) { const w = was.get(x.id); if (w && w.src && !x.src) { x.src = w.src; n++; } if (w && w.lock && !x.lock) x.lock = w.lock.filter((l) => x.text.includes(l)); } if (n) say.push(`The original is taken over from the version before (${n} paragraphs).`); } out.text = r.book; text = r.book; }
          else if (files("src").length || files("bible").length) throw new Error("Choose the text again together with the original."); else text = old;
        } else {
          if (files("pdf")[0]) { const f = files("pdf")[0]; if (f.size > MAX) throw new Error(tooBig(f)); doc = await M.pdfOpen({ data: new Uint8Array(await f.arrayBuffer()) }); const T = M.pageText(doc); let n = 0; for (let i = 1; i <= Math.min(doc.numPages, 12); i++) n += (await T.model(i)).paras.length; say.push(`${f.name}: ${doc.numPages} pages`); if (!n) say.push("! No text was found in the first pages. Reviewers can only comment on whole pages. Export the PDF again without turning the text into outlines."); out.pdf = f; }
          else if (part.pdf && (files("ref")[0] || files("qs").length)) doc = await M.pdfOpen({ data: new Uint8Array(await (await file(b.id, "pdf", part.pdf.version)).arrayBuffer()) });
          if (files("ref")[0] && /\.json$/i.test(files("ref")[0].name)) {
            const f = files("ref")[0]; let d = null; try { d = JSON.parse(await f.text()); } catch (e) { /* not JSON */ }
            if (!d || !d.chapters || !Array.isArray(d.blocks) || !d.blocks.length || !d.blocks.every((x) => x.p > 0 && Array.isArray(x.en))) throw new Error(`${f.name} is not an English panel file.`);
            const last = Math.max(...d.blocks.map((x) => x.p)); say.push(`${f.name}: ${d.blocks.length} paragraphs of the original`); if (doc && last > doc.numPages) say.push("! This file belongs to a longer PDF. Make it again for this one."); out.map = f;
          } else if (files("ref")[0]) { const f = files("ref")[0]; if (f.size > MAX) throw new Error(tooBig(f)); const d = await M.pdfOpen({ data: new Uint8Array(await f.arrayBuffer()) }); say.push(`${f.name}: ${d.numPages} pages` + (doc && d.numPages !== doc.numPages ? "" : ", the same number")); if (doc && d.numPages !== doc.numPages) say.push("! The two PDFs do not have the same number of pages. Reviewers can shift the other edition with ‹ and ›."); out.ref = f; }
        }
        if (files("qs").length) {
          const ids = new Set(text ? text.chapters.flatMap((c) => c.blocks).map((x) => x.id) : []), read = async (offset) => { const seen = new Set(), r = { q: [], say: [] }; for (const f of files("qs")) { const x = P.questions(P.table(await f.text()), { ids, seen, offset, to: F.to.value, lang: F.lang.value }); r.q.push(...x.questions); r.say.push(...x.report.map((s, i) => (i ? s : `${f.name}: ${s}`))); } return r; }; let r = await read(0);
          if (doc && r.q.length) {   // the printed page number is often a few pages behind the PDF page: find out by looking for the words
            const T = M.pageText(doc), try_ = r.q.filter((q) => q.page && q.cur.length > 3).slice(0, 60), hits = async (o) => { let n = 0; for (const q of try_) if ((await T.find(q.page + o, q.cur, false)).length) n++; return n; }; let best = 0, top = await hits(0); for (let o = 1; o <= 16 && top < try_.length * 0.8; o++) for (const s of [o, -o]) { const n = await hits(s); if (n > top) { top = n; best = s; } }
            if (best) r = await read(best); let found = 0, words = 0; for (const q of r.q) if (q.cur) { words++; if ((await T.locate(q)).quads.length) found++; } r.say.push((best ? `Printed page 1 is PDF page ${1 + best}. ` : "") + `The words of ${found} of ${words} questions were found on their pages; the others are shown at their page without a mark.`);
          } else if (text) { const at = new Map(text.chapters.flatMap((c) => c.blocks).map((x) => [x.id, x])), lost = r.q.filter((q) => !at.has(q.block)).length; if (lost) r.say.push(`! ${lost} questions name no paragraph of this text; they are shown at the start.`); }
          say.push(...r.say); out.questions = r.q;
        }
        if (me !== busy) return; ready = out;
      } catch (e) { console.warn(e); if (me !== busy) return; say.push("! " + why(e)); ready = null; }
      rep.textContent = ""; for (const s of say) rep.append(el("p", { class: s.startsWith("!") ? "bad" : null }, s.replace(/^! /, "")));
    }
    const put = (id, partName, body, name, label) => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open("PUT", API + "file?" + S.query({ b: id, part: partName, name, label })); x.setRequestHeader("x-key", key); x.upload.onprogress = (ev) => { if (ev.total > 1e6) status(`Sending ${name}: ${Math.round((100 * ev.loaded) / ev.total)}%`); }; x.onload = () => { let j = {}; try { j = JSON.parse(x.responseText); } catch (e) { /* not ours */ } if (j.ok) ok(); else no(new Error(j.error || `The server said ${x.status}.`)); }; x.onerror = () => no(new Error("The connection was lost. Please try again.")); x.send(body); }), status = (s) => { rep.hidden = false; rep.textContent = ""; rep.append(el("p", {}, s)); };
    async function send() {
      const any = ["text", "pdf", "src", "ref", "qs", "bible"].some((k) => files(k).length), title = F.title.value.trim(), bad = (s) => { rep.hidden = false; rep.append(el("p", { class: "bad" }, s)); rep.scrollIntoView({ block: "nearest" }); };
      if (!title) { bad("Give the book a title."); F.title.focus(); return; } if (any && !ready) { bad("Wait until the files are read, or choose them again."); return; } if (!b && !(ready && (ready.text || ready.pdf))) { bad(mode() === "pdf" ? "Choose the PDF." : "Choose the text."); return; }
      go.disabled = true; let id = b ? b.id : F.id.value.trim() || (F.title_en.value || title).toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "book-" + Date.now().toString(36); const todo = ready || {}, k = b ? "" : F.key.value.trim();
      try {
        const body = { title, title_en: F.title_en.value.trim(), lang: F.lang.value, help: F.help.value.trim() }; if (k) body.review_key = k;
        for (let n = 2; ; n++) { try { await post("book", {}, Object.assign({ id, create: !b }, body)); break; } catch (e) { if (e.message !== "exists" || F.id && F.id.value.trim() || n > 20) throw e; id = id.replace(/-\d+$/, "") + "-" + n; } }
        b = b || { id, files: [] };   // a second try after a lost connection goes on with the same book
        if (todo.text) await put(id, "text", JSON.stringify(todo.text), files("text").map((f) => f.name).join(", ").slice(0, 180)); if (todo.pdf) await put(id, "pdf", todo.pdf, todo.pdf.name); if (todo.ref) await put(id, "ref-" + F.src_lang.value, todo.ref, todo.ref.name, M.langName(F.src_lang.value)); if (todo.map) await put(id, "map-" + F.src_lang.value, todo.map, todo.map.name, M.langName(F.src_lang.value));
        if (todo.questions) { const rev = Date.now().toString(36), l = todo.questions; for (let i = 0; i < Math.max(1, l.length); i += 200) await post("questions", { b: id }, { rev, from: i, questions: l.slice(i, i + 200), last: i + 200 >= l.length }); }
        close(); toast("Saved"); await load(); const c = $("book-" + id); if (c) c.scrollIntoView({ block: "center" });
      } catch (e) { go.disabled = false; status(""); bad("That did not work: " + why(e)); }
    }
  }
  $("add").onclick = () => form(null); if (key) load(); else signIn("");
})();
