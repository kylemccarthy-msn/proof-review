// MSN review: a book as text. Each paragraph stands beside its original and is edited in place.
// Data (made by parse.js): { lang, src_lang, chapters: [{ id, title, title_src, blocks: [{ id, role, text, src, p, n, lock }] }] }
(function () {
  "use strict";
  (window.MSN = window.MSN || {}).textSurface = function (A) {
    const { S, $, el, btn, hash, mem, f } = A;
    const T = new Proxy({}, { get: (_, k) => A.t[k] });   // always the words of the language chosen now
    const byId = new Map(), chOf = new Map(), order = new Map(), peek = new Set();
    let ch = null, last = "", editing = null, showSrc = false, hasSrc = false;

    // ---------- the text and its marks ----------
    // Stored text has a few marks: [^3] note, 《傍》x《/傍》 dots, 《小見》x《/小見》 lead-in, *x* italic.
    // flat() turns it into what the reader sees, plus which parts carry which mark.
    const FN = /\[\^([^\]\s]+)\]/;
    function flat(raw) {
      const out = { plain: "", runs: [] }, open = [], re = /\[\^([^\]\s]+)\]|《(傍|小見)》|《\/(傍|小見)》|\*(?=\S)|\*/g, stars = (raw.match(/\*/g) || []).length % 2 === 0; let m, at = 0;
      while ((m = re.exec(raw))) {
        if (m[0][0] === "*" && !stars) continue;
        out.plain += raw.slice(at, m.index); at = m.index + m[0].length; const p = out.plain.length;
        if (m[1]) { out.plain += `〔注${m[1]}〕`; out.runs.push({ a: p, b: out.plain.length, c: "fn", n: m[1] }); continue; }
        const kind = m[2] || m[3] || "*", i = open.findIndex((o) => o.kind === kind);
        if (m[2] || (kind === "*" && i < 0)) open.push({ kind, a: p });
        else if (i >= 0) { const o = open.splice(i, 1)[0]; out.runs.push({ a: o.a, b: p, c: kind === "傍" ? "em" : kind === "小見" ? "lead" : "it" }); }
      }
      out.plain += raw.slice(at); return out;
    }
    // Draw plain[a..b) of a flat text; `extra` are more ranges {a, b, c}.
    function paint(x, a, b, extra) {
      const runs = x.runs.concat(extra || []).filter((r) => r.a < b && r.b > a), cuts = new Set([a, b]), out = [];
      for (const r of runs) { cuts.add(Math.max(a, r.a)); cuts.add(Math.min(b, r.b)); }
      const pts = [...cuts].sort((p, q) => p - q);
      for (let i = 0; i + 1 < pts.length; i++) {
        const s = x.plain.slice(pts[i], pts[i + 1]), hit = runs.filter((r) => r.a <= pts[i] && r.b >= pts[i + 1]), fn = hit.find((r) => r.c === "fn"), q = hit.find((r) => r.q);
        if (fn) out.push(el("a", { class: "fn", href: "#", title: T.notes + " " + fn.n, onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); toNote(fn.n); } }, fn.n));
        else out.push(hit.length ? el("span", { class: hit.map((r) => r.c).join(" "), "data-q": q ? q.q : null }, s) : document.createTextNode(s));
      }
      return out;
    }
    const spans = (plain, needle, c, q) => { const r = []; if (!needle) return r; for (let i = plain.indexOf(needle); i >= 0; i = plain.indexOf(needle, i + needle.length)) r.push({ a: i, b: i + needle.length, c, q }); return r; };
    // Lines keep their own row; "> " at the start of a line means it is set in.
    function rows(x, extra) {
      const out = []; let a = 0;
      for (const line of x.plain.split("\n")) {
        const b = a + line.length, m = /^> ?/.exec(line);
        if (!out.length && !m && b === x.plain.length) return paint(x, a, b, extra);
        out.push(el("div", { class: "row" + (m ? " ind" : "") }, paint(x, a + (m ? m[0].length : 0), b, extra))); a = b + 1;
      }
      return out;
    }
    // The same text as it appears in the editing box, and back. If it would not come back the same, the marks stay as they are.
    const toBox = (s) => s.replace(/\[\^([^\]\s]+)\]/g, "〔注$1〕").replace(/《傍》([^《》]+)《\/傍》/g, "《$1》");
    const fromBox = (s) => s.replace(/〔注([^〕\s]+)〕/g, "[^$1]").replace(/《(?!\/|小見》|傍》)([^《》]+)》(?!《\/)/g, "《傍》$1《/傍》");

    // ---------- edits ----------
    const store = () => A.store, editKey = (b) => `e:${b.id}@${hash(b.text)}`, editOf = (b) => store().get(editKey(b)), textOf = (b) => { const e = editOf(b); return e ? e.text : b.text; };
    const qs = (id) => A.questions.filter((q) => q.block === id), itemsOn = (id) => A.items().filter((i) => i.block === id);
    const openIn = (c) => A.openQs().filter((q) => chOf.get(q.block) === c);
    function saveEdit(b, text) {
      const k = editKey(b), had = store().items.get(k), gone = text === b.text;
      if ((gone && !had) || (had && had.text === text && !!had.gone === gone)) return;
      store().put({ key: k, what: "edit", block: b.id, base: b.text, text, gone });
    }
    // Put back parts of the old text that must not change: ranges {a, b, whole} of the base text.
    function mend(base, now, ranges) {
      let p = 0, out = "", drop = false;
      for (const d of S.diff(base, now, A.book.lang, /(\[\^[^\]\s]+\])/)) {
        const a = p, b = p + d.s.length;
        if (d.t === "=") { out += d.s; p = b; drop = false; }
        else if (d.t === "-") {
          drop = false; p = b;
          for (const r of ranges) { const x = Math.max(a, r.a), y = Math.min(b, r.b); if (x < y) { out += base.slice(x, y); if (r.whole) drop = true; } }
        } else if (!drop && !ranges.some((r) => r.whole && r.a < p && r.b > p)) out += d.s;
      }
      return out;
    }
    function problems(b, text) {
      if (!text) return [];
      const out = [], at = (s) => ({ a: b.text.indexOf(s), b: b.text.indexOf(s) + s.length }), locks = (b.lock || []).filter((l) => b.text.includes(l) && !text.includes(l)), gone = (b.text.match(/\[\^[^\]\s]+\]/g) || []).filter((m) => !text.includes(m));
      if (locks.length) out.push({ id: "lock", msg: T.lockGone, fix: T.lockFix, ranges: locks.map((l) => Object.assign(at(l), { whole: true })), ok: (s) => locks.every((l) => s.includes(l)) });
      if (gone.length) out.push({ id: "fn", msg: T.fnGone, fix: T.fnFix, ranges: gone.map(at), ok: (s) => gone.every((m) => s.includes(m)) });
      return out;
    }
    // When one phrase was replaced by another, how often does the old phrase stand elsewhere?
    function onePhrase(b, text) {
      const d = S.diff(b.text, text, A.book.lang, /(\[\^[^\]\s]+\])/).filter((x) => x.t !== "="); if (d.length !== 2 || d[0].t !== "-" || d[1].t !== "+") return null;
      const from = d[0].s.trim(), to = d[1].s.trim(), cjk = /[\u3040-\u30ff\u4e00-\u9fff]/.test(from);
      if (from.length < (cjk ? 2 : 5) || from.length > 40 || !to || to.length > 60 || /^[\u3040-\u309f、。]{1,3}$/.test(from) || FN.test(from)) return null;
      let n = 0; for (const x of byId.values()) if (x !== b) n += textOf(x).split(from).length - 1;
      return n ? { from, to, n } : null;
    }

    // ---------- drawing ----------
    const cls = (r) => (/^(chap|chapter|title|h1|part)$/.test(r) ? "h1" : /^(h2|chapsub|sub|section)$/.test(r) ? "h2" : /^h[3-6]$/.test(r) ? "h3" : /quote|^(bq|poem|verse)/.test(r) ? "quote" : /^(fn|note|footnote)$/.test(r) ? "fnote" : "");
    const isNote = (b) => cls(b.role) === "fnote", again = (b) => A.redraw(b.id);
    function changedView(b, text, extra) {
      const o = flat(b.text), n = flat(text), out = []; let x = 0, y = 0;
      for (const d of S.diff(o.plain, n.plain, A.book.lang, /(〔注[^〕]+〕)/)) {
        const L = d.s.length;
        if (d.t === "-") { out.push(el("del", {}, paint(o, x, x + L))); x += L; } else { const kids = paint(n, y, y + L, extra); out.push(...(d.t === "+" ? [el("ins", {}, kids)] : kids)); y += L; if (d.t === "=") x += L; }
      }
      return el("div", { class: "pre" }, out);
    }
    function drawBlock(b) {
      const e = editOf(b), text = textOf(b), edits = editing && editing.id === b.id, on = A.on === b.id, asked = qs(b.id).filter(A.mine), open = asked.filter((q) => !A.answerOf(q)), now = on && !(A.hidden() && !A.q) ? A.openOf(asked) : null, others = A.others(b.id);
      const sec = el("section", { class: `blk ${cls(b.role)}${on ? " on" : ""}${itemsOn(b.id).length ? " did" : ""}`, id: b.id }), toggle = () => select(on ? "" : b.id);
      if (edits) sec.append(editing.node);
      else {
        const x = flat(text), extra = [];
        for (const l of b.lock || []) extra.push(...spans(x.plain, flat(l).plain, "lock"));
        for (const q of open) if (q.cur) extra.push(...spans(x.plain, flat(q.cur).plain, q === now ? "qm now" : "qm", q.id));
        const node = el("div", { class: "txt", lang: A.book.lang, tabindex: "0", role: "button", "aria-expanded": String(on),
          onclick: (ev) => { if (!getSelection().isCollapsed) return; const m = !A.hidden() && ev.target.closest("[data-q]"); if (m && !(now && now.id === m.dataset.q)) select(b.id, m.dataset.q); else toggle(); },
          onkeydown: (ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) { ev.preventDefault(); if (on) startEdit(b); else select(b.id); } } }, e && on ? changedView(b, text, extra) : rows(x, extra));   // a corrected paragraph reads clean; what was changed shows when it is tapped
        if (b.n && isNote(b)) node.prepend(el("span", { class: "fn", "aria-hidden": "true" }, b.n), " ");
        sec.append(node);
        const wait = others.some((o) => (/^(edit|fix)$/.test(o.what) && !o.status) || (o.wants && !o.reply));
        if (open.length || others.length) sec.prepend(el("div", { class: "gut" }, open.length ? btn("?", toggle, "mk q" + (open.some((q) => q.level === "A") ? " hot" : ""), { "aria-label": `${T.question} ${open.length}` }) : null, others.length ? btn(String(others.length), toggle, "mk o" + (wait ? " wait" : ""), { "aria-label": `${T.tAll} ${others.length}` }) : null));
      }
      if (b.src && (showSrc || peek.has(b.id) || edits)) sec.append(el("div", { class: "src", lang: A.data.src_lang || "en" }, rows(flat(b.src)), b.p ? el("span", { class: "pg" }, A.M.pageNo(A.ui, b.p)) : null)); else if (showSrc) sec.append(el("div", { class: "src" }));
      const u = under(b, e, text, edits); if (u.childNodes.length) sec.append(u);
      return sec;
    }
    function under(b, e, text, edits) {
      const u = el("div", { class: "under" }), put = (msg, fn) => () => { A.step([editKey(b)], fn, msg); again(b); }, F = A.form, warn = () => {
        for (const p of problems(b, text)) if (!(e.passed || []).includes(p.id)) u.append(el("div", { class: "warn" }, p.msg, el("div", {}, btn(p.fix, put(T.recorded, () => { const s = mend(b.text, text, p.ranges); saveEdit(b, p.ok(s) ? s : b.text); }), "main"), btn(T.leave, put("", () => store().put(Object.assign({}, e, { passed: (e.passed || []).concat(p.id) })))))));
      };
      // Back to the original text: questions that were answered by changing it are open again.
      const restore = () => { const back = qs(b.id).map((q) => A.answerOf(q)).filter((a) => a && /^(use|edit)$/.test(a.answer)); A.step([editKey(b)].concat(back.map((a) => a.key)), () => { saveEdit(b, b.text); for (const a of back) store().put(Object.assign({}, a, { gone: true })); }, T.recorded); again(b); };
      if (A.on !== b.id) { if (e && !edits) warn(); return u; }   // only what must not be missed stands under a paragraph that is not open
      // With a question open its card comes first and holds "Edit"; otherwise the buttons come first.
      const asked = A.q || !A.hidden() ? qs(b.id).filter(A.mine) : [], now = A.openOf(asked), first = !edits && now, cards = () => u.append(...A.cards(asked)); if (first) cards();
      if (!edits) u.append(el("div", { class: "acts" }, first && !A.answerOf(now) ? null : btn("✎ " + T.edit, () => startEdit(b), first ? "" : "main"), btn(T.comment, () => A.openForm({ kind: "comment", anchor: b.id, block: b.id })), b.src && !showSrc ? btn(peek.has(b.id) ? T.hideOrig : T.showOrig, () => { if (!peek.delete(b.id)) peek.add(b.id); again(b); }) : null));
      if (e && !edits) {
        const used = asked.find((q) => { const a = A.answerOf(q); return a && a.answer === "use" && q.cur && b.text.replace(q.cur, () => a.text) === text; }), same = used && A.rest(used, A.answerOf(used)).length ? null : onePhrase(b, text), only = flat(text).plain === flat(b.text).plain;
        if (!used) u.append(el("div", { class: "meta" }, only ? el("span", {}, T.markOnly) : null, btn(T.reset, restore, "link")));   // when all of it came from a suggestion, "Change" on the answer does this
        if (!text) u.append(el("div", { class: "warn" }, T.empty));
        warn();
        if (e.whole) u.append(el("div", { class: "meta" }, el("span", {}, `✓ ${T.wholeOn} (${e.whole.from} → ${e.whole.to})`), btn(T.cancel, put("", () => store().put(Object.assign({}, e, { whole: null }))), "link")));
        else if (same) u.append(el("div", { class: "meta" }, el("span", {}, f("same", { s: same.from, n: same.n })), btn(T.seeAll, () => A.openDrawer("find", same.from), "link"), btn(T.whole, put(T.recorded, () => store().put(Object.assign({}, editOf(b), { whole: { from: same.from, to: same.to } }))), "link")));
        const r = A.replyView(e); if (r) u.append(r);
      }
      for (const h of itemsOn(b.id).filter((i) => i.what === "edit" && i.key !== editKey(b))) {   // edits to an earlier version of this paragraph
        if (h.text === b.text) u.append(el("div", { class: "meta" }, el("span", { class: "chip applied" }, "✓ " + T.applied), h.reply ? A.replyView(Object.assign({}, h, { status: "" })) : null));
        else if (h.status !== "applied" || h.reply) u.append(el("div", { class: "card" }, el("p", { class: "k" }, T.older), el("p", { lang: A.book.lang }, rows(flat(h.text))), A.replyView(h), h.status ? null : btn(T.again, put(T.recorded, () => saveEdit(b, h.text)))));
      }
      if (!first) cards();
      for (const c of itemsOn(b.id).filter((i) => i.what === "comment")) u.append(A.commentCard(c));
      if (F && F.anchor === b.id && F.kind === "comment" && !F.key) u.append(A.formView());
      for (const o of A.others(b.id)) u.append(A.otherCard(o));
      return u;
    }
    function draw(keepPlace) {
      const page = $("page"), y = scrollY; page.textContent = ""; if (!ch) return;
      const loose = looseIn(ch), notes = ch.blocks.filter(isNote);
      if (loose.length) page.append(el("div", { class: "blk", id: "loose" }, el("div", { class: "under" }, el("p", { class: "k" }, T.loose), A.cards(loose, loose.find((q) => q.id === A.q) || null))));
      for (const b of ch.blocks) if (!isNote(b)) page.append(drawBlock(b));
      if (notes.length) page.append(el("h2", { class: "notesTitle" }, T.notes), ...notes.map(drawBlock));
      page.append(endView()); document.body.classList.toggle("showSrc", showSrc); if (keepPlace) scrollTo(0, y);
    }
    function select(id, q) {
      const was = A.on, F = A.form, top = (e) => (e ? e.getBoundingClientRect().top : 0), y = top($(id || was)); stop(); A.selbar(null); A.on = id; A.q = q || ""; if (F && F.anchor !== id && !F.note.trim()) A.form = null;
      if (was && was !== id) redraw(was); if (id) { last = A.last = id; A.remember(); } if (id || was) A.redraw(id || was);
      const j = id && document.querySelector(`#${CSS.escape(id)} .txt`); if (j) j.focus({ preventScroll: true });
      const e = $(id || was); if (e && Math.abs(top(e) - y) > 1) scrollBy(0, top(e) - y);   // the paragraph stays under the finger when the one before it closes
      if (id && e) { const r = e.getBoundingClientRect(); if (r.bottom > innerHeight - 90) scrollBy(0, Math.min(r.bottom - innerHeight + 100, Math.max(0, r.top - 76))); }   // what opened is not left behind the bar
    }
    function redraw(id) {
      const b = id && byId.get(id), old = id && $(id);
      if (b && old) { old.replaceWith(drawBlock(b)); const e = document.querySelector(".end"); if (e) e.replaceWith(endView()); } else if (!id || b === undefined) draw(true);
    }

    // ---------- chapters ----------
    const isDone = (c) => store().get("d:" + c.id), title = (c) => flat((A.ui !== A.book.lang && A.ui === (A.data.src_lang || "en") && c.title_src) || c.title || c.id).plain;
    const nextPart = () => { const l = A.data.chapters, i = l.indexOf(ch); return l.slice(i + 1).concat(l.slice(0, i)).find((c) => !isDone(c)) || null; };
    function endView() {
      const left = openIn(ch), fin = isDone(ch), next = nextPart(), box = el("section", { class: "end" }, el("h2", {}, fin ? "✓ " + T.endDone : T.endT));
      if (left.length && !fin) box.append(el("p", {}, f("endLeft", { n: left.length })));
      box.append(el("div", {}, fin ? (next ? btn(T.nextCh + " →", () => go(next), "main") : btn(T.finGo, A.finish, "main")) : left.length ? btn(T.endSee, () => A.jumpQ(left.sort((a, b) => order.get(a.block) - order.get(b.block))[0]), "main") : null,
        fin ? btn(T.reopen, () => { store().put(Object.assign({}, fin, { gone: true })); A.redraw(); }) : btn(left.length ? T.endAnyway : T.finishCh, finishChapter, left.length ? "" : "main")));
      return box;
    }
    const looseIn = (c) => (c === A.data.chapters[0] ? A.questions.filter((q) => A.mine(q) && !byId.has(q.block)) : []), markDone = (c) => store().put({ key: "d:" + c.id, what: "chapter done", chapter: title(c), block: "", gone: false, note: "" });
    function finishChapter() { stop(); const next = nextPart(); markDone(ch); store().flush(); if (!next) { A.redraw(); A.finish(); return; } const was = ch; A.toast("✓ " + T.endDone, T.undo, () => { store().put(Object.assign({}, isDone(was), { gone: true })); go(was); }); go(next); }

    // ---------- moving about ----------
    // A paragraph is shown with some of the text before it, because that is needed to judge it.
    function show(id, quiet) { const e = $(id); if (!e) return; scrollBy(0, e.getBoundingClientRect().top - Math.max(76, innerHeight * 0.2)); if (quiet) return; e.classList.add("flash"); setTimeout(() => e.classList.remove("flash"), 1700); }
    function go(c, block) { stop(); ch = c; A.on = A.q = ""; if (A.form && chOf.get(A.form.anchor) !== c) A.form = null; peek.clear(); last = A.last = block || (c.blocks[0] || {}).id || ""; draw(); if (block) show(block); else scrollTo(0, 0); A.remember(); A.bars(); }
    function to(block) { const c = chOf.get(block); if (!c) return; if (c !== ch) go(c, block); else { stop(); last = A.last = block; show(block); A.remember(); } }
    function open(block, q) { const c = chOf.get(block); if (c !== ch) go(c); select(block, q); show(block, true); }
    // Where the reader is: the open paragraph if it is in view, or else the first one in view. It is kept, so that the book opens there the next time.
    const inView = (e) => { const r = e && e.getBoundingClientRect(); return !!r && r.bottom > 70 && r.top < innerHeight - 70; }, firstSeen = () => ([...document.querySelectorAll("#page > .blk")].find((e) => byId.has(e.id) && e.getBoundingClientRect().bottom > 90) || {}).id || "";
    let scrolled; addEventListener("scroll", () => { clearTimeout(scrolled); scrolled = setTimeout(() => { if (!me.ready || editing || !ch) return; A.last = inView($(last)) ? last : firstSeen() || last; A.remember(); }, 400); }, { passive: true });
    function toNote(n) { const b = ch.blocks.find((x) => isNote(x) && String(x.n) === String(n)), from = last; if (b) { show(b.id); A.toast(T.notes + " " + n, "↑", () => { if (from) show(from); }); } }

    // ---------- editing ----------
    function startEdit(b, q, sel) {
      if (editing && editing.id === b.id) return; stop(); A.form = null; A.selbar(null); getSelection().removeAllRanges();
      const before = textOf(b), raw = fromBox(toBox(before)) !== before, box = (s) => (raw ? s : toBox(s)), un = (s) => (raw ? s : fromBox(s)).replace(/\r/g, ""); let timer = null;
      const keep = () => { clearTimeout(timer); timer = null; const v = un(area.value).replace(/\s+$/, ""); saveEdit(b, v === before.replace(/\s+$/, "") ? before : v); };
      const area = el("textarea", { lang: A.book.lang, "aria-label": T.edit, value: box(before), spellcheck: "false", oninput: (ev) => { A.grow(area); clearTimeout(timer); if (!ev.isComposing) timer = setTimeout(keep, 700); }, oncompositionend: () => { clearTimeout(timer); timer = setTimeout(keep, 700); },
        onkeydown: (ev) => { if (ev.isComposing || ev.keyCode === 229) return; if (ev.key === "Escape" || (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); ev.stopPropagation(); stop(); } } });
      const v = area.value, hints = [T.editHint, /〔注/.test(v) && T.hintFn, !raw && /《傍》/.test(before) && T.hintEm, /\*[^*]+\*/.test(v) && T.hintIt, raw && T.hintRaw].filter(Boolean).join(" ");
      editing = { id: b.id, q: q && q.id, before, keep, node: el("div", { class: "edit" }, area, el("p", { class: "hint" }, hints), el("div", { class: "acts" }, btn(T.done, stop, "main"), btn(T.cancel, () => { clearTimeout(timer); area.value = box(before); saveEdit(b, before); stop(); }))) };
      A.on = last = A.last = b.id; if (q) A.q = q.id; draw(true); A.bars(); A.grow(area); area.focus({ preventScroll: true });
      const word = sel || (q && q.cur ? box(q.cur) : ""), at = word ? area.value.indexOf(word) : -1; area.setSelectionRange(at >= 0 ? at : area.value.length, at >= 0 ? at + word.length : area.value.length);
      const r = area.getBoundingClientRect(); if (r.top < 70 || r.bottom > innerHeight - 100) area.scrollIntoView({ block: r.height > innerHeight * 0.6 ? "start" : "center" });
      A.remember();
    }
    function stop() {
      if (!editing) return; const e = editing, b = byId.get(e.id); e.keep(); editing = null; if (!b) return draw(true);
      const now = textOf(b), keys = [];
      if (now !== e.before) {   // a question is answered when its phrase was changed, or when the edit was opened from it
        for (const q of qs(b.id)) if (A.mine(q) && !A.answerOf(q) && (q.id === e.q || (q.cur && e.before.includes(q.cur) && !now.includes(q.cur)))) { keys.push("q:" + q.id); A.answer(q, "edit"); }
        A.toast(T.recorded, T.undo, () => { saveEdit(b, e.before); for (const k of keys) store().put(Object.assign({}, store().items.get(k), { gone: true })); A.redraw(); });
      }
      if (me.stale) { me.stale = false; A.redraw(); } else again(b);
    }
    // Words marked with the mouse or a finger inside one paragraph: edit or comment on exactly those.
    function picked() {
      const s = getSelection(), n = !s.isCollapsed && s.rangeCount && s.getRangeAt(0), of = (x) => (x && (x.nodeType === 1 ? x : x.parentElement).closest("#page .txt")), a = n && of(n.startContainer), z = n && of(n.endContainer), text = String(s).trim();
      if (!a || !text || editing || (z && z !== a)) return A.keepBar ? null : A.selbar(null);
      const b = byId.get(a.parentElement.id); A.selbar(n.getBoundingClientRect(), [btn("✎ " + T.edit, () => startEdit(b, null, text), "main"), btn(T.comment, () => { A.selbar(null); getSelection().removeAllRanges(); A.openForm({ kind: "comment", anchor: b.id, block: b.id, quote: text }); })]);
    }
    // A double click or double tap edits. The first click may move the lines, so the second one counts by time and place, whatever is under it then.
    let first = null; $("page").addEventListener("click", (ev) => {
      const t = ev.target.closest(".txt"), b = first && Date.now() - first.t < 450 && Math.hypot(ev.clientX - first.x, ev.clientY - first.y) < 12 && byId.get(first.id); first = t && { t: Date.now(), x: ev.clientX, y: ev.clientY, id: t.parentElement.id };
      if (b) { first = null; ev.stopPropagation(); ev.preventDefault(); startEdit(b); }
    }, true);
    let pickTimer; document.addEventListener("selectionchange", () => { clearTimeout(pickTimer); pickTimer = setTimeout(picked, 250); });

    function index() {
      byId.clear(); chOf.clear(); order.clear(); hasSrc = false;
      for (const c of A.data.chapters) for (const b of c.blocks) { byId.set(b.id, b); chOf.set(b.id, c); order.set(b.id, order.size); if (b.src) hasSrc = true; }
    }
    const pageOf = (id) => { const b = byId.get(id); return b && b.p ? A.M.pageNo(A.ui, b.p) : ""; };
    const me = {
      kind: "text", stale: false, ready: false, stop, redraw, canFix: (q) => byId.has(q.block), fix: (q) => startEdit(byId.get(q.block), q), busy: () => !!editing, current: () => (inView($(last)) ? last : ""),
      here() { const end = document.querySelector(".end"), at = inView($(last)) ? last : inView(end) ? "" : firstSeen(); return (order.get(at) ?? -1) > 0 ? order.get(at) : -1; },   // at the end of the chapter: from its first question
      // A reader finishes one chapter with its questions before the next; the publisher goes straight through the book.
      left: () => (A.publisher ? A.openQs() : openIn(ch).concat(looseIn(ch).filter((q) => !A.answerOf(q)))),
      after() { const next = nextPart(); return !A.publisher && !isDone(ch) ? { word: T.finishCh, run: finishChapter } : next ? { word: T.nextCh + " →", run: () => go(next) } : null; },
      order: (q) => order.get(q.block) ?? -1, orderItem: (i) => order.get(i.block) ?? -1, place: (q) => q.block || "", anchor: (q) => (byId.has(q.block) ? q.block : ""), anchorOf: (i) => i.block || "", anchorName: (F) => F.block,
      label: (q, long) => (long && chOf.get(q.block) ? [A.cut(title(chOf.get(q.block)), 16), pageOf(q.block)].filter(Boolean).join(" ") : pageOf(q.block)),
      itemLabel: (i) => { const c = chOf.get(i.block); return c ? [A.cut(title(c), 20), pageOf(i.block)].filter(Boolean).join(" ") : i.chapter || ""; },
      shows: (q, what) => { const b = byId.get(q.block); return !!b && (what === "src" ? !!b.src && showSrc : !!q.cur && textOf(b).includes(q.cur)); }, plain: (s) => flat(s || "").plain,
      // An option that is a ready wording goes straight into the text.
      use(q, o) { const b = byId.get(q.block), now = b && textOf(b), i = q.cur && now ? now.indexOf(q.cur) : -1; return i < 0 ? null : { keys: [editKey(b)], run: () => saveEdit(b, now.slice(0, i) + o + now.slice(i + q.cur.length)) }; },
      unuse(q, o) { const b = byId.get(q.block), now = b && textOf(b), i = o && now && editOf(b) ? now.indexOf(o) : -1; return i < 0 || now.includes(q.cur) ? null : { keys: [editKey(b)], run: () => saveEdit(b, now.slice(0, i) + q.cur + now.slice(i + o.length)) }; },
      adopt(o) { const b = byId.get(o.block); return b && o.base === b.text ? () => saveEdit(b, o.text) : null; },
      where: () => (ch ? title(ch) : A.title()), nextPart, closing: () => { if (!isDone(ch)) markDone(ch); }, position: () => ({ ch: ch.id, block: A.last }),
      labels() { $("orig").hidden = !hasSrc; $("orig").textContent = T.original; $("orig").setAttribute("aria-pressed", String(showSrc)); },
      original() { showSrc = !showSrc; mem.set("msn-src", showSrc ? "1" : "0"); me.labels(); const y = $(last), t0 = y && y.getBoundingClientRect().top; draw(true); const n = $(last); if (n && t0 > 0 && t0 < innerHeight) scrollBy(0, n.getBoundingClientRect().top - t0); },
      size(stay) {
        if (!stay && !$("selbar").hidden) return A.selbar(null); const l = ["15px", "17px", "19px", "22px", "26px"], i = Math.max(0, l.indexOf(mem.get("msn-fs") || "17px"));
        const set = (d) => () => { const v = l[Math.max(0, Math.min(l.length - 1, i + d))], y = $(A.last), t0 = y && y.getBoundingClientRect().top; mem.set("msn-fs", v); document.documentElement.style.setProperty("--fs", v); if (y) scrollBy(0, y.getBoundingClientRect().top - t0); me.size(true); };
        A.selbar($("size").getBoundingClientRect(), [btn("A −", set(-1), "", { disabled: !i }), btn("A ＋", set(1), "", { disabled: i === l.length - 1 }), A.marksButton(() => me.size(true))], true);
      },
      escape() { if (!$("selbar").hidden) A.selbar(null); else if (A.on) select(""); },
      async toQuestion(q) { if (byId.has(q.block)) return open(q.block, q.id); if (ch !== A.data.chapters[0]) go(A.data.chapters[0]); else select(""); A.q = q.id; last = A.last = ""; scrollTo(0, 0); A.redraw(); },
      toItem(i) { const q = i.what === "answer" && A.questions.find((x) => "q:" + x.id === i.key), c = A.data.chapters.find((x) => "d:" + x.id === i.key); if (q && A.mine(q)) A.jumpQ(q); else if (byId.has(i.block)) open(i.block); else if (c) go(c); },
      contents(list) {
        for (const c of A.data.chapters) {
          const all = A.questions.filter((q) => A.mine(q) && chOf.get(q.block) === c).length, left = openIn(c).length;
          list.append(btn([el("b", {}, title(c)), el("span", { class: "k" }, [isDone(c) ? "✓ " + T.chDone : "", left ? f("qLeft", { n: left }) : ""].filter(Boolean).join("・")), all ? el("span", { class: "meter" }, el("i", { style: `width:${Math.round((100 * (all - left)) / all)}%` })) : null], () => { if (innerWidth < 1300) A.closeDrawer(); go(c); }, "item" + (c === ch ? " now" : "")));
        }
      },
      async eachText(cb) { for (const b of byId.values()) { const at = me.itemLabel({ block: b.id }), open = () => to(b.id); cb(at, flat(textOf(b)).plain, open); if (b.src) cb(at + "・" + T.original, flat(b.src).plain, open); } },
      renew() { const id = ch.id; index(); ch = A.data.chapters.find((c) => c.id === id) || A.data.chapters[0]; if (!byId.has(last)) last = A.last = ch.blocks[0].id; draw(true); },
      async start(pos) {
        index(); document.documentElement.style.setProperty("--fs", mem.get("msn-fs") || "17px"); const s = mem.get("msn-src"); showSrc = hasSrc && (s ? s === "1" : innerWidth >= 900); me.labels();
        const c = (pos && A.data.chapters.find((x) => x.id === pos.ch)) || A.data.chapters[0]; ch = c; go(c, pos && byId.has(pos.block) && pos.block !== c.blocks[0].id ? pos.block : ""); me.ready = true;
      },
    };
    return me;
  };
})();
