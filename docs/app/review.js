// MSN review: the review page. This file holds what every book shares: opening the book, questions, comments,
// replies, the list, the small windows. How the book itself is shown and edited is in text.js or pdf.js ("the surface").
(function () {
  "use strict";
  const M = window.MSN, S = M.store, Q = new URLSearchParams(location.search), $ = (id) => document.getElementById(id);
  const BOOK = Q.get("b") || "", KEY = Q.get("k") || "", SAMPLE = !!window.REVIEW_SAMPLE || !BOOK, API = SAMPLE ? "" : "/api/";
  const mem = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private window */ } } };
  const slot = (w) => w + "|" + (BOOK || "sample") + "|" + hash(KEY);
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
  const cut = (s, n) => (s.length > n ? s.slice(0, n) + "…" : s);

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "value" || k === "checked") e[k] = v; else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of kids.flat(3)) if (c !== null && c !== undefined && c !== false && c !== "") e.append(c);
    return e;
  }
  const btn = (label, fn, cls, extra) => el("button", Object.assign({ type: "button", class: cls, onclick: (ev) => { ev.stopPropagation(); fn(ev); } }, extra), label);

  // What the surfaces use. `t` are the words in the chosen language; f() fills in {n} and {s}.
  const A = { M, S, $, el, btn, hash, cut, mem, API, BOOK, KEY, SAMPLE, book: null, files: {}, questions: [], store: null, q: "", me: "", publisher: false, version: "", ui: "ja", t: M.words.ja, form: null, on: "", last: "", showing: "", surface: null };
  const f = (k, v) => M.fmt(A.t[k], v); A.f = f;
  function setUi(l) { A.ui = M.words[l] ? l : "en"; A.t = M.words[A.ui]; document.documentElement.lang = A.ui; }
  A.title = () => (A.ui !== "ja" && A.ui !== A.book.lang && A.book.title_en) || A.book.title;

  // ---------- questions and answers ----------
  const answerOf = (A.answerOf = (q) => A.store.get("q:" + q.id));
  const mine = (A.mine = (q) => !A.publisher || q.to === "publisher");   // the publisher's list holds only what they were asked
  A.openQs = () => A.questions.filter((q) => mine(q) && !answerOf(q));
  const sorted = (l) => l.slice().sort((a, b) => A.surface.order(a) - A.surface.order(b) || A.questions.indexOf(a) - A.questions.indexOf(b));
  A.items = (what) => [...A.store.items.values()].filter((i) => !i.gone && (!what || what.test(i.what)));

  // Marks can be hidden for a first reading without our questions. The switch stands beside the text size.
  A.hidden = () => mem.get("msn-marks") === "0";
  A.marksButton = (after) => (A.questions.some(mine) ? btn(A.hidden() ? A.t.marksOn : A.t.marksOff, () => { mem.set("msn-marks", A.hidden() ? "1" : "0"); hideMarks(); A.q = ""; A.redraw(); after(); }) : null);
  const hideMarks = () => document.body.classList.toggle("nomarks", A.hidden());

  // Buttons for the marked words: beside them with a mouse; above the bottom bar on a touch screen, where the system puts its own menu beside them.
  // `keep`: it was opened with a button (text size), so it does not close when no words are marked.
  A.selbar = function (rect, buttons, keep) {
    const e = $("selbar"); A.keepBar = !!rect && !!keep; if (!rect) { e.hidden = true; return; }
    e.textContent = ""; e.append(...buttons.filter(Boolean)); e.hidden = false; const touch = matchMedia("(pointer: coarse)").matches; e.classList.toggle("low", touch);
    if (touch) { e.style.left = e.style.top = ""; return; }
    const w = e.offsetWidth, h = e.offsetHeight; e.style.left = Math.max(8, Math.min(innerWidth - w - 8, rect.left + rect.width / 2 - w / 2)) + "px"; e.style.top = Math.min(innerHeight - h - 76, rect.bottom + h + 90 < innerHeight ? Math.max(60, rect.bottom + 8) : Math.max(60, rect.top - h - 8)) + "px";
  };
  $("selbar").addEventListener("pointerdown", (ev) => ev.preventDefault()); $("selbar").addEventListener("mousedown", (ev) => ev.preventDefault());

  // One step that can be taken back: remember the items as they were.
  A.step = function (keys, fn, msg) {
    const was = keys.map((k) => [k, A.store.items.get(k)]); fn();
    if (msg) A.toast(msg, A.t.undo, () => { for (const [k, v] of was) A.store.put(v ? Object.assign({}, v) : Object.assign({}, A.store.items.get(k), { gone: true })); A.redraw(); });
  };
  A.answer = (q, answer, more) => A.store.put(Object.assign({ key: "q:" + q.id, what: "answer", block: A.surface.place(q), question: [q.why, q.en].map(line).filter(Boolean).join(" / ") || q.kind || "", answer, base: q.cur || "", text: "", note: "", wants: false, gone: false }, more));
  A.redraw = function (id) { A.surface.redraw(id); bars(); if (!$("drawer").hidden) drawDrawer(); };

  A.replyView = function (i) {
    if (!i.reply && !i.status) return null;
    const s = { applied: A.t.applied, accepted: A.t.accepted, declined: A.t.declined }[i.status];
    return el("div", { class: "reply" }, s ? el("span", { class: "chip " + i.status }, s) : null, i.reply ? el("div", { class: "pre" }, el("b", {}, A.t.reply + ": "), i.reply) : null);
  };
  const ansWord = (a) => ({ ok: A.t.aOk, use: A.t.aUse, edit: A.t.aEdit, own: A.t.aEdit, write: A.t.aWrite, choice: A.t.aWrite, skip: A.t.aSkip }[a] || a || "");

  // Of the questions at one place only one stands open: the one that was tapped, or else the first without an answer. The others wait as one line each.
  A.openOf = (l) => l.find((q) => q.id === A.q) || l.find((q) => !answerOf(q)) || null;
  A.cards = function (l, open = A.openOf(l)) {
    return l.map((q) => (q === open || answerOf(q) ? A.card(q) : btn([el("span", { class: "mk q" + (q.level === "A" ? " hot" : ""), "aria-hidden": "true" }, "?"), el("span", {}, cut(ask(q), 70))], () => A.jumpQ(q), "qrow", { id: "card-" + q.id })));
  };
  // A question in two languages: the language of the menu comes first, the other stands under it. The first line asks, the lines after it say why.
  const line = (s) => (s || "").split("\n")[0], after = (s) => s.split("\n").slice(1).join("\n");
  function both(q) {
    const own = q.why || "", en = q.en || "", o = q.options || [], say = (l) => [M.fmt(M.words[l].askUse, { s: o[0] }), l], second = A.ui !== "en" ? "en" : M.words[A.book.lang] ? A.book.lang : "en";
    if (!own && !en && o.length === 1 && o[0].length <= 30) return A.ui === second ? [say(A.ui)] : [say(A.ui), say(second)];
    const l = [[own, /[\u3040-\u30ff]/.test(own) ? "ja" : A.book.lang], [en, "en"]].filter((x) => x[0]); return A.ui === "en" ? l.reverse() : l;
  }
  const ask = (q) => line((both(q)[0] || [])[0]) || q.kind || q.cur || A.t.question;
  // Questions of one group are one decision (a spelling, a term): the same answer can go to the rest of them at once.
  const rest = A.rest = (q, a) => (q.group && (/^(ok|skip|choice)$/.test(a.answer) || (a.answer === "use" && q.options.length === 1)) ? A.openQs().filter((x) => x.group === q.group && (a.answer !== "use" || (x.options || []).length === 1)) : []);
  function answerAll(l, a) {
    const word = (x) => (a.answer === "use" ? x.options[0] : a.answer === "choice" ? a.text : ""), change = (x) => a.answer === "use" && A.surface.use && A.surface.use(x, word(x));
    A.step(l.flatMap((x) => ["q:" + x.id].concat((change(x) || { keys: [] }).keys)), () => { for (const x of l) { const c = change(x); if (c) c.run(); A.answer(x, a.answer, { text: word(x) }); } }, `${A.t.recorded} (${l.length})`); A.redraw();
  }

  const keep = (q) => ((q.options || []).length && q.cur && q.cur.length <= 24 ? f("keep", { s: q.cur }) : A.t.ok);

  // One question, open or answered. On the text page it stands under its paragraph, on the PDF page in the side panel.
  A.card = function (q) {
    const t = A.t, a = answerOf(q), id = "card-" + q.id, anchor = A.surface.anchor(q), again = () => A.redraw(anchor);
    if (A.form && A.form.q === q.id) return el("div", { class: "card q", id }, qText(q), A.formView());
    if (a) {
      const words = /^(own|choice)$/.test(a.answer) || (a.answer === "use" && (q.options || []).length !== 1) || (a.answer === "use" && A.surface.kind === "text") ? a.text : "";
      const more = rest(q, a);
      return el("div", { class: "card done", id }, el("p", { class: "k" }, ask(q)),
        el("p", {}, "✓ ", el("b", {}, a.answer === "ok" ? keep(q) : ansWord(a.answer)), words ? el("span", { class: "pre", lang: A.book.lang }, "　" + words) : null, a.note ? el("span", { class: "pre" }, (a.answer === "write" ? ": " : "　") + a.note) : null, a.wants && !a.reply ? el("span", { class: "k" }, "・" + t.wants) : null),
        btn(t.change, () => { const c = a.answer === "use" && A.surface.unuse && A.surface.unuse(q, a.text); A.step(["q:" + q.id].concat(c ? c.keys : []), () => { if (c) c.run(); A.store.put(Object.assign({}, a, { gone: true })); }); again(); focusCard(q); }, "link"), a.note || a.answer === "own" ? null : btn(t.addNote, () => A.openForm({ kind: "note", anchor, q: q.id }), "link"), more.length ? btn(f("sameAll", { n: more.length, s: q.group }), () => answerAll(more, a), "same") : null, A.replyView(a));
    }
    const pick = (ans, more, keys, fn) => { A.step(["q:" + q.id].concat(keys || []), () => { if (fn) fn(); A.answer(q, ans, more); }, t.recorded); A.q = lastQ = q.id; again(); };
    A.pick = pick;
    // The likely answers are buttons; the rest are links under them.
    const options = q.options || [], fix = (c) => (A.surface.canFix(q) ? btn(t.fix, () => A.surface.fix(q), c) : null);
    if (q.choices) return el("div", { class: "card q", id }, qText(q), el("div", { class: "choices" }, q.choices.map((c) => btn(c, () => pick("choice", { text: c })))), el("div", { class: "more" }, btn(t.write, () => A.openForm({ kind: "write", anchor, q: q.id }), "link"), btn(t.skip, () => pick("skip"), "link")));
    return el("div", { class: "card q", id }, qText(q), el("div", { class: "choices" },
      btn(keep(q), () => pick("ok")),
      options.map((o) => btn(q.options.length === 1 && o.length > 30 ? t.aUse : f("use", { s: cut(o, 60) }), () => { const e = A.surface.use && A.surface.use(q, o); pick("use", { text: o }, e ? e.keys : [], e && e.run); })),
      options.length ? null : fix("")), el("div", { class: "more" }, options.length ? fix("link") : null,
      btn(t.write, () => A.openForm({ kind: "write", anchor, q: q.id }), "link"), btn(t.skip, () => pick("skip"), "link")));
  };
  // The suggestion with the changed words marked, when it is a rewrite of the same text.
  function marked(from, to) {
    const d = S.diff(from, to, A.book.lang), same = d.filter((x) => x.t === "=").reduce((n, x) => n + x.s.length, 0);
    return !from || same * 3 < to.length ? [to] : d.map((x) => (x.t === "=" ? x.s : el(x.t === "+" ? "ins" : "del", {}, x.s)));
  }
  A.marked = marked;
  function qText(q) {
    const t = A.t, long = (q.options || []).some((o) => o.length > 30), cur = A.surface.shows(q) && !long ? "" : q.cur, [[main, ml] = [], [other, ol] = []] = both(q);
    return [el("p", { class: "k" }, q.level === "A" ? el("b", { class: "hot" }, t.hot) : null, [t.question, A.surface.label(q), q.kind].filter(Boolean).join("・")),
      el("h3", ml ? { lang: ml } : {}, ask(q)), main && after(main) ? el("p", { class: "pre", lang: ml }, after(main)) : null,
      other ? el("div", { class: "alt", lang: ol }, el("p", {}, line(other)), after(other) ? el("p", { class: "pre" }, after(other)) : null) : null, q.src && !A.surface.shows(q, "src") ? el("p", { class: "k" }, t.original + ": " + q.src) : null,
      cur ? [el("p", { class: "k" }, t.now), el("blockquote", { lang: q.lang || A.book.lang }, cur)] : null,
      long ? q.options.map((o) => [el("p", { class: "k" }, t.suggestion), el("blockquote", { class: "sug", lang: q.lang || A.book.lang }, marked(q.cur || "", o))]) : null];
  }
  A.commentCard = function (c) {
    const t = A.t, again = () => A.redraw(c.anchor || A.surface.anchorOf(c));
    if (A.form && A.form.key === c.key) return A.formView();
    return el("div", { class: "card mine" + (A.on === c.key ? " now" : ""), id: "item-" + c.key, onclick: () => A.surface.touch && A.surface.touch(c) }, el("p", { class: "k" }, (c.what === "fix" ? t.changed : t.yourComment) + (c.wants && !c.reply ? "・" + t.wants : "")),
      c.what === "fix" ? el("p", { class: "pre", lang: A.book.lang }, marked(c.base, c.text)) : c.quote ? el("blockquote", { lang: A.book.lang }, cut(c.quote, 160)) : null, c.note ? el("p", { class: "pre" }, c.note) : null, A.replyView(c),
      btn(t.change, () => A.openForm(Object.assign({}, c, { kind: c.what, anchor: A.surface.anchorOf(c) })), "link"), btn(t.remove, () => { A.step([c.key], () => A.store.put(Object.assign({}, c, { gone: true })), t.removed); again(); }, "link"));
  };

  // The one small text box that can be open: a comment, a written answer, a note on an answer, or other words for a passage.
  A.openForm = function (o) {
    A.surface.stop(); A.form = Object.assign({ text: "", note: "", wants: false }, o); if (o.anchor && A.surface.kind === "text") A.on = o.anchor; if (o.q) A.q = o.q; A.redraw();
    const a = document.querySelector(".form textarea"); if (a) { a.focus({ preventScroll: true }); if (A.surface.kind === "text") a.scrollIntoView({ block: "center" }); grow(a); }
  };
  A.closeForm = function () { const x = A.form; A.form = null; if (x) A.redraw(x.anchor); };
  const grow = (A.grow = (a) => { a.style.height = "auto"; a.style.height = a.scrollHeight + 4 + "px"; });
  A.formView = function () {
    const F = A.form, t = A.t, fix = F.kind === "fix" || F.kind === "own", q = F.q && A.questions.find((x) => x.id === F.q);
    const keys = (ev) => { if (ev.isComposing || ev.keyCode === 229) return; if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) save(); else if (ev.key === "Escape") { ev.stopPropagation(); if (!(fix ? F.text !== F.base : F.note.trim())) A.closeForm(); } };
    const main = fix ? el("textarea", { rows: "3", lang: A.book.lang, class: "text", spellcheck: "false", "aria-label": t.fixT, value: F.text, oninput: (ev) => { F.text = ev.target.value; grow(ev.target); }, onkeydown: keys }) : null;
    const note = el("textarea", { rows: fix ? "1" : "3", placeholder: fix ? t.addNote : t.notePh, "aria-label": fix ? t.addNote : t.notePh, value: F.note, oninput: (ev) => { F.note = ev.target.value; grow(ev.target); }, onkeydown: keys });
    const save = () => {
      const x = { note: F.note.trim(), wants: F.wants };
      if (fix ? F.text === F.base && !x.note : !x.note) { (main || note).focus(); return; }
      if (F.kind === "note") A.step(["q:" + q.id], () => A.store.put(Object.assign({}, answerOf(q), x)), t.recorded);
      else if (F.kind === "write") A.step(["q:" + q.id], () => A.answer(q, "write", x), t.recorded);
      else if (F.kind === "own") A.step(["q:" + q.id], () => A.answer(q, "own", Object.assign(x, { text: F.text })), t.recorded);
      else {
        const key = F.key || `c:${A.surface.anchorName(F)}:${Date.now().toString(36)}`, item = Object.assign({ key, what: F.kind, block: F.block, gone: false, quote: F.quote || "", base: F.base || "", text: fix ? F.text : "" }, F.page ? { page: F.page, quads: F.quads } : {}, x);
        A.step([key], () => A.store.put(item), t.recorded); A.on = A.surface.kind === "pdf" ? key : A.on;
      }
      A.closeForm();
    };
    return el("div", { class: (q ? "" : "card ") + "form" }, F.kind === "comment" && F.quote ? el("blockquote", { lang: A.book.lang }, cut(F.quote, 160)) : null, fix ? el("p", { class: "k" }, t.fixT) : null, main, note,
      el("label", { class: "tick" }, el("input", { type: "checkbox", checked: F.wants, onchange: (ev) => { F.wants = ev.target.checked; } }), t.want), el("div", { class: "acts" }, btn(t.send, save, "main"), btn(t.cancel, A.closeForm)));
  };

  // The publisher sees what the reviewers wrote, can take over their text, and can reply.
  A.others = (anchor) => (A.publisher ? A.store.others.filter((i) => !i.gone && !/done$/.test(i.what) && String(A.surface.anchorOf(i)) === String(anchor)) : []);
  A.otherCard = function (o) {
    const t = A.t, anchor = A.surface.anchorOf(o), q = o.what === "answer" && A.questions.find((x) => "q:" + x.id === o.key), box = el("div", { class: "card other" }, el("p", { class: "k" }, el("b", {}, o.reviewer), "・" + ({ edit: t.changed, fix: t.changed, comment: t.comment, answer: ansWord(o.answer) }[o.what] || "")));
    if (o.what === "edit" || o.what === "fix") box.append(el("p", { class: "pre", lang: A.book.lang }, marked(o.base || "", o.text)));
    if (o.whole) box.append(el("p", {}, `${t.wholeOn} (${o.whole.from} → ${o.whole.to})`));
    if (q || o.question) box.append(el("p", { class: "k" }, q ? ask(q) : o.question)); if (o.what === "answer" && o.text) box.append(el("p", { class: "pre", lang: A.book.lang }, o.text));
    if (o.what === "comment" && o.quote) box.append(el("blockquote", { lang: A.book.lang }, cut(o.quote, 160))); if (o.note) box.append(el("p", { class: "pre" }, o.note));
    if (o.wants && !o.reply) box.append(el("p", {}, el("span", { class: "chip" }, t.wants)));
    const r = A.replyView(o); if (r) box.append(r);
    const send = async (more) => { try { await A.store.reply([Object.assign({ reviewer: o.reviewer, key: o.key }, more)]); Object.assign(o, more); A.toast(t.sent); } catch (e) { A.toast(t.notSent); } A.redraw(anchor); };
    const area = el("textarea", { rows: "1", placeholder: t.replyPh, "aria-label": t.replyPh, value: o.draft || "", oninput: (ev) => { o.draft = ev.target.value; grow(ev.target); } });
    const edit = /^(edit|fix)$/.test(o.what), adopt = edit && A.surface.adopt && A.surface.adopt(o);
    box.append(area, el("div", { class: "choices" }, btn(t.reply, () => { const reply = area.value.trim(); if (reply) { o.draft = ""; send({ reply }); } else area.focus(); }), edit && o.status !== "accepted" ? btn(t.adopt, () => { if (adopt) adopt(); send({ status: "accepted" }); }) : null, edit && o.status !== "declined" ? btn(t.decline, () => send({ status: "declined" })) : null));
    return box;
  };

  // ---------- bars ----------
  function bars() {
    $("where").textContent = A.surface.where();
    const n = $("nextQ"), left = A.surface.left().length, then = !left && A.surface.after(); n.classList.toggle("on", !!A.q); n.textContent = "";
    if (left) n.append(el("span", { class: "mk q", "aria-hidden": "true" }, "?"), f("nextQ", { n: left })); else n.append(then ? then.word : A.store.get("d:book") ? "✓ " + A.t.allDone : A.t.finishBook);
  }
  A.bars = bars;
  function labels() {
    const t = A.t; $("size").textContent = A.surface && A.surface.kind === "pdf" ? "＋ −" : "Aa"; $("size").title = t.size; $("size").setAttribute("aria-label", t.size);
    $("helpButton").textContent = "?"; $("helpButton").title = t.help; $("helpButton").setAttribute("aria-label", t.help); $("listButton").textContent = t.list;
    document.title = A.book ? A.title() : document.title; A.surface.labels();
  }
  A.labels = labels;
  // A phone shows the sign only; the words come back when something could not be sent.
  function onStatus(s) {
    const e = $("status"), t = A.t, bad = s === "waiting" && !!A.store && !!A.store.error, word = bad ? t.waiting : s === "waiting" ? t.saving : t[s];
    e.textContent = ""; e.classList.toggle("waiting", bad); e.title = word; e.append(s === "saved" ? "✓" : bad ? "●" : s === "local" ? "" : "…", el("span", { class: "long" }, " " + word));
  }

  // ---------- moving about ----------
  A.remember = () => S.update(slot("pos"), () => A.surface.position()).catch(() => {});
  let lastQ = "";
  function focusCard(q) { const c = $("card-" + q.id); if (!c) return; if (A.surface.kind === "text") { const r = c.getBoundingClientRect(); if (r.bottom > innerHeight - 90) scrollBy(0, Math.min(r.bottom - innerHeight + 100, r.top - 80)); } else c.scrollIntoView({ block: "nearest" }); const x = c.querySelector("button"); if (x) x.focus({ preventScroll: true }); }
  A.jumpQ = async function (q) { closeDrawer(); A.form = null; A.q = lastQ = q.id; A.on = A.surface.kind === "pdf" ? "q:" + q.id : A.on; await A.surface.toQuestion(q); bars(); focusCard(q); };
  function nextQ() {
    A.surface.stop(); const list = sorted(A.surface.left());
    if (!list.length) { const then = A.surface.after(); if (then) then.run(); else finish(); return; }
    const here = A.surface.here(), all = sorted(A.questions), from = lastQ && A.surface.anchor(all.find((q) => q.id === lastQ) || {}) === A.surface.current() ? all.findIndex((q) => q.id === lastQ) : -1;
    A.jumpQ(from >= 0 ? list.find((q) => all.indexOf(q) > from) || list[0] : list.find((q) => A.surface.order(q) >= here) || list[0]);
  }
  function finish() {
    const t = A.t, left = A.openQs().length;
    dialog(t.finT, [left ? el("p", {}, f("endLeft", { n: left })) : null, el("p", {}, t.finP)], [[t.finGo, async () => {
      if (A.surface.closing) A.surface.closing(); A.store.put({ key: "d:book", what: "book done", block: "", gone: false, note: "" }); const ok = await A.store.flush().catch(() => false); bars();
      dialog(A.t.allDone, [el("p", {}, SAMPLE ? t.local : ok ? t.finOk : t.finWait)], [[t.close, closeDialog, "main"]]);
    }, "main"], [t.later, closeDialog]]);
  }
  A.finish = finish;

  // ---------- the list ----------
  let tab = "ch", term = "", filter = "";
  A.openDrawer = function (which, word) { A.surface.stop(); if (word) term = word; if (which) tab = which; $("drawer").hidden = false; $("drawer").textContent = ""; drawDrawer(); const x = tab === "find" ? $("drawer").querySelector("input") : $("drawer").querySelector("[aria-selected=true]"); if (x) x.focus(); };
  function closeDrawer() { $("drawer").hidden = true; }
  A.closeDrawer = closeDrawer;
  const go = (i) => { if (innerWidth < 1300) closeDrawer(); A.surface.toItem(i); };
  function drawDrawer() {
    const t = A.t, d = $("drawer"), old = d.querySelector(".list"), top = old ? old.scrollTop : 0; d.setAttribute("aria-label", t.list); d.setAttribute("role", "dialog");
    if (tab === "find" && d.querySelector("input[type=search]")) return;
    d.textContent = "";
    const list = el("div", { class: "list" }), tabs = [["ch", t.tCh], A.questions.length ? ["q", t.tQ] : null, ["mine", t.tMine], ["find", t.tFind], A.publisher ? ["all", t.tAll] : null].filter(Boolean);
    d.append(el("header", {}, el("h2", {}, A.title()), btn(t.close, closeDrawer)), el("nav", { role: "tablist" }, tabs.map(([k, w]) => btn(w, () => A.openDrawer(k), "", { role: "tab", "aria-selected": String(k === tab) }))), list);
    if (tab === "ch") { A.surface.contents(list); if (!A.surface.nextPart() || A.surface.kind === "pdf") list.append(el("p", {}, btn(A.store.get("d:book") ? "✓ " + t.allDone : t.finishBook, () => { closeDrawer(); finish(); }, "main"))); }
    if (tab === "q") {
      const all = A.questions.filter(mine), done = all.filter(answerOf), open = all.filter((q) => !answerOf(q)); if (!all.length) list.append(el("p", {}, t.noQ));
      for (const q of sorted(open).concat(sorted(done))) { const a = answerOf(q); list.append(btn([el("span", { class: "k" }, [a ? "✓ " + ansWord(a.answer) : t.unanswered, q.level === "A" ? t.hot : "", A.surface.label(q, true)].filter(Boolean).join("・")), cut(ask(q), 90)], () => A.jumpQ(q), "item")); }
    }
    if (tab === "mine") {
      const all = A.items(/^(edit|fix|comment|answer)$/).sort((a, b) => (b.repliedAt || 0) - (a.repliedAt || 0) || b.at - a.at); if (!all.length) list.append(el("p", {}, t.none)); else list.append(el("p", {}, btn(t.copy, copyAll)));
      for (const i of all) list.append(row(i, false));
      if (all.some((i) => i.repliedAt)) S.update(slot("seen") + "|" + A.me, () => Math.max(...all.map((i) => i.repliedAt || 0)));
    }
    if (tab === "find") {
      const res = el("div", { class: "results" }), run = (v) => { term = v; results(res); };
      list.append(el("input", { type: "search", placeholder: t.findPh, "aria-label": t.findPh, value: term, oninput: (ev) => { if (!ev.isComposing) run(ev.target.value); }, oncompositionend: (ev) => run(ev.target.value) }), res); results(res);
    }
    if (tab === "all") {
      const who = [...new Set(A.store.others.map((i) => i.reviewer))], all = A.store.others.filter((i) => !i.gone && (!filter || (filter === "?" ? i.wants && !i.reply : i.reviewer === filter.slice(1)))).sort((a, b) => (b.wants && !b.reply ? 1 : 0) - (a.wants && !a.reply ? 1 : 0) || (b.savedAt || b.at) - (a.savedAt || a.at));
      list.append(el("p", {}, el("select", { "aria-label": t.tAll, onchange: (ev) => { filter = ev.target.value; drawDrawer(); } }, [["", t.everyone], ["?", t.waitingOnly], ...who.map((w) => ["=" + w, w])].map(([v, w]) => el("option", { value: v, selected: v === filter }, w)))));
      if (!all.length) list.append(el("p", {}, t.none)); for (const i of all) list.append(row(i, true));
    }
    list.append(el("p", { class: "foot" }, uiPicker(() => { d.textContent = ""; drawDrawer(); }), SAMPLE ? null : btn(`${t.other} (${A.me})`, () => { closeDrawer(); askName(A.me).then((n) => { if (n !== A.me) location.reload(); }); }, "link")));
    list.scrollTop = top;
  }
  function row(i, who) {
    const t = A.t, what = { edit: t.changed, fix: t.changed, comment: t.comment, answer: ansWord(i.answer), "chapter done": t.chDone, "book done": t.allDone }[i.what] || i.what, st = { applied: t.applied, accepted: t.accepted, declined: t.declined }[i.status];
    return btn([el("span", { class: "k" }, [who ? i.reviewer : "", what, A.surface.itemLabel(i), i.wants && !i.reply ? t.wants : "", st].filter(Boolean).join("・")), i.question ? el("span", { class: "k" }, cut(i.question, 70)) : null,
      cut(/^(edit|fix)$/.test(i.what) || i.text ? A.surface.plain(i.text) : i.note || i.quote || "", 90), i.reply ? el("span", { class: "reply" }, i.reply) : null], () => go(i), "item");
  }
  let run = 0;
  async function results(box) {
    const s = term.trim(), me = ++run; if (!s) { box.textContent = ""; return; }
    let n = 0; const low = s.toLowerCase(), hits = [], out = [];
    await A.surface.eachText((label, text, open) => { const p = text.toLowerCase(); let i = p.indexOf(low); if (i < 0) return; n += p.split(low).length - 1; if (hits.length < 200) hits.push([label, text, i, open]); }, () => me !== run);
    if (me !== run) return;
    for (const [label, p, i, open] of hits) out.push(btn([el("span", { class: "k" }, label), (i > 24 ? "…" : "") + p.slice(Math.max(0, i - 24), i), el("mark", {}, p.slice(i, i + s.length)), cut(p.slice(i + s.length), 40)], () => { if (innerWidth < 1300) closeDrawer(); open(s); }, "item"));
    box.textContent = ""; box.append(el("p", {}, f("found", { n }) + (hits.length === 200 ? " " + A.t.more : "")), ...out);
  }
  async function copyAll() {
    const t = A.t, out = [A.book.title, A.me, ""];
    for (const i of A.items(/^(edit|fix|comment|answer)$/).sort((a, b) => A.surface.orderItem(a) - A.surface.orderItem(b))) {
      const at = `[${A.surface.itemLabel(i) || i.block}] `;
      if (/^(edit|fix)$/.test(i.what)) out.push(at + t.changed, "− " + i.base, "＋ " + i.text); else if (i.what === "comment") out.push(at + t.comment + (i.quote ? `: “${i.quote}”` : "")); else out.push(at + t.question + ": " + i.question, "→ " + ansWord(i.answer) + (i.text ? ": " + i.text : ""));
      if (i.note) out.push(i.note); if (i.reply) out.push(t.reply + ": " + i.reply); out.push("");
    }
    const s = out.join("\n");
    try { await navigator.clipboard.writeText(s); A.toast(t.copied); } catch (e) { const a = el("textarea", { rows: "12", readonly: true, value: s }); dialog(t.copy, [el("p", {}, t.copyAsk), a], [[t.close, closeDialog, "main"]]); a.select(); }
  }

  // ---------- small windows ----------
  let back = null, toastTimer = null;
  function dialog(title, body, buttons, stay) {
    if ($("cover").hidden) back = document.activeElement;
    const box = el("div", { class: "box", role: "dialog", "aria-modal": "true", "aria-label": title }, el("h2", {}, title), body, el("div", { class: "acts" }, buttons.map(([l, fn, c]) => btn(l, fn, c)))), c = $("cover");
    c.textContent = ""; c.append(box); c.hidden = false; c.dataset.stay = stay ? "1" : ""; const x = box.querySelector("input, .main"); if (x) x.focus();
  }
  function closeDialog() { if ($("cover").dataset.stay) return; $("cover").hidden = true; if (back && back.isConnected) back.focus({ preventScroll: true }); }
  A.dialog = dialog; A.closeDialog = closeDialog;
  A.toast = function (msg, act, fn) {
    const e = $("toast"); e.textContent = ""; e.append(el("span", {}, msg)); if (act) e.append(btn(act, () => { e.hidden = true; fn(); }));
    e.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { e.hidden = true; }, act ? 8000 : 3000);
  };
  const uiPicker = (after) => el("select", { class: "ui", "aria-label": "Language / 言語 / 语言 / Idioma / 언어", onchange: (ev) => { setUi(ev.target.value); mem.set("msn-ui", A.ui); if (A.store) { labels(); onStatus(A.store.state); A.redraw(); } after(); } }, M.langs.map((l) => el("option", { value: l, selected: l === A.ui }, M.langName(l))));
  // The first time only what is needed to begin; "?" shows all of it.
  const steps = (all) => { const t = A.t, pdf = A.surface.kind === "pdf", ask = A.questions.some(mine); return [t.h1, ask ? t.h2 : "", all && ask ? t.h3 : "", t.h4, !all ? "" : pdf || A.data.chapters.length < 2 ? t.h5p : t.h5t].filter(Boolean); };
  function help(all) { dialog(A.t.helpT, [el("ul", {}, steps(all).map((s) => el("li", {}, s))), all && A.surface.kind === "text" ? el("p", {}, A.t.keys) : null, A.book.help ? el("p", { class: "pre note" }, A.book.help) : null], [[A.t.close, closeDialog, "main"]]); }
  function askName(was) {
    return new Promise((done) => {
      const t = A.t, bad = el("p", { role: "alert" }), input = el("input", { type: "text", autocomplete: "name", maxlength: "40", id: "nameBox", value: was || Q.get("n") || mem.get("msn-review-name") || "", onkeydown: (ev) => { if (ev.key === "Enter" && !ev.isComposing) ok(); } });
      const ok = () => { const n = input.value.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60); if (!n) { bad.textContent = t.nameNeed; input.focus(); return; } mem.set("msn-review-name", n); S.update(slot("name"), () => n).catch(() => {}); mem.set(slot("name"), n); $("cover").dataset.stay = ""; closeDialog(); done(n); };
      dialog(A.title(), [el("ul", {}, steps().map((s) => el("li", {}, s))), A.book.help ? el("p", { class: "pre note" }, A.book.help) : null, el("label", { for: "nameBox" }, t.nameT), input, el("p", { class: "k" }, t.nameP), bad, el("p", {}, uiPicker(() => { const v = input.value; $("cover").dataset.stay = ""; askName(v).then(done); }))], [[t.start, ok, "main"]], true);
    });
  }

  // ---------- start ----------
  // A book is kept on the device: it opens at once the next time, also without a connection, and a newer version replaces it.
  async function load(have) {
    if (SAMPLE) { const d = window.REVIEW_SAMPLE || (await (await fetch("../app/sample.json")).json()); const role = Q.get("role") || "reviewer"; return Object.assign({ role }, d, { questions: d.questions.filter((q) => role === "publisher" || q.to !== "publisher") }); }
    const o = await S.call(API + "open?" + S.query({ b: BOOK, k: KEY })), v = o.files.text && o.files.text.version;
    if (v) o.text = have && have.text && have.files.text.version === v ? have.text : await (await fetch(A.fileUrl.call(null, "text", v))).json();
    return o;
  }
  A.fileUrl = (part, v) => API + "file?" + S.query({ b: BOOK, k: KEY, part, v });
  function take(o) { A.book = o.book; A.files = o.files || {}; A.data = o.text; A.publisher = o.role === "publisher"; A.version = o.text ? (A.files.text || {}).version || "" : (A.files.pdf || {}).version || ""; A.questions = o.questions || []; }
  const same = (a, b) => JSON.stringify([a.book, a.questions, a.files, a.role]) === JSON.stringify([b.book, b.questions, b.files, b.role]);

  async function start() {
    setUi(Q.get("lang") || mem.get("msn-ui") || (navigator.language || "en").slice(0, 2)); $("page").append(el("p", { class: "loading" }, A.t.loading));
    let o, later = null; const kept = SAMPLE ? null : await S.get(slot("book"));
    try { if (kept) { o = kept; later = load(kept); later.catch((e) => { if (e.refused) failed(e); }); } else o = await load(); } catch (e) { return failed(e); }
    if (!kept && !SAMPLE) S.update(slot("book"), () => o).catch(() => {});
    take(o); if (!Q.get("lang") && !mem.get("msn-ui")) setUi(o.ui || (A.publisher ? "en" : A.book.lang.slice(0, 2)));
    if (!A.data && !A.files.pdf) return failed({ refused: true, message: "empty" });
    A.surface = (A.data ? M.textSurface : M.pdfSurface)(A);
    A.me = SAMPLE ? "sample" : mem.get(slot("name")) || (await S.get(slot("name"))) || (await askName());
    A.store = S.Store({ api: API, book: BOOK || "sample", key: KEY, name: A.me, get version() { return A.version; }, place: () => A.surface.itemLabel({ block: A.last }) || String(A.last), onStatus, onChange });
    await A.store.load(); if (dead) return; labels(); hideMarks(); $("page").textContent = ""; $("bar").hidden = false;
    try { await A.surface.start(await S.get(slot("pos"))); } catch (e) { return failed(e); }
    bars();
    A.store.pull().then(async () => {
      const seen = (await S.get(slot("seen") + "|" + A.me)) || 0, n = A.items().filter((i) => (i.repliedAt || 0) > seen && i.reply).length; if (n) A.toast(f("replies", { n }), A.t.see, () => A.openDrawer("mine"));
    }).catch((e) => console.warn("answers not loaded: " + e.message));
    if (later) later.then((n) => {
      if (same(n, kept)) return; S.update(slot("book"), () => n).catch(() => {});
      const swap = () => { A.surface.stop(); A.form = null; const v = A.version; take(n); labels(); if (A.version !== v && A.surface.kind === "pdf") location.reload(); else { A.surface.renew(); bars(); } };
      if (A.surface.busy() || A.form) A.toast(A.t.newVer, A.t.load, swap); else swap();
    }).catch(() => {});
    if (SAMPLE && !window.REVIEW_SAMPLE_QUIET) help();
  }
  let dead = false;
  function failed(e) {
    dead = true; $("cover").dataset.stay = ""; $("cover").hidden = true; closeDrawer(); console.warn(e); const t = A.t, no = e.refused && (e.message === "closed" ? t.closed : t.badLink); $("page").textContent = ""; $("bar").hidden = true; $("selbar").hidden = true; document.body.classList.remove("pdf");
    $("page").append(el("div", { class: "loading" }, el("h2", {}, no || t.bad), no ? null : el("p", {}, t.badP), no ? null : btn(t.retry, () => location.reload(), "main")));
  }
  function onChange() { if (!A.surface || !A.surface.ready) return; bars(); if (A.surface.busy() || (document.activeElement && /TEXTAREA|INPUT/.test(document.activeElement.tagName))) A.surface.stale = true; else A.redraw(); }

  $("menu").onclick = () => A.openDrawer("ch"); $("listButton").onclick = () => ($("drawer").hidden ? A.openDrawer() : closeDrawer());
  $("nextQ").onclick = nextQ; $("helpButton").onclick = () => help(true); $("orig").onclick = () => A.surface.original(); $("size").onclick = () => A.surface.size();
  document.addEventListener("keydown", (ev) => { if (ev.key !== "Escape" || ev.isComposing) return; if (!$("cover").hidden) closeDialog(); else if (!$("drawer").hidden) closeDrawer(); else if (A.surface) A.surface.escape(); });
  start();
})();
