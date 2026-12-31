// MSN review: a book as laid-out pages (PDF). Tap a paragraph or mark words, then edit or comment; the original stands beside it.
// Text on a page is handled in reading coordinates, so that vertical Japanese works like horizontal text:
//   u runs along the line, v across the lines (growing towards the next line), both in PDF points.
(function () {
  "use strict";
  const M = (window.MSN = window.MSN || {}), BASE = new URL("../lib/pdfjs/", document.currentScript.src).href;
  let libs = null;
  M.pdfLib = (viewer) => { libs = libs || import(BASE + "pdf.min.mjs").then((L) => { L.GlobalWorkerOptions.workerSrc = BASE + "pdf.worker.min.mjs"; return L; }); return viewer ? libs.then(async (L) => [L, await import(BASE + "pdf_viewer.mjs")]) : libs; };
  M.pdfOpen = async (src) => (await M.pdfLib()).getDocument(Object.assign({ cMapUrl: BASE + "cmaps/", cMapPacked: true, standardFontDataUrl: BASE + "standard_fonts/", wasmUrl: BASE + "wasm/", iccUrl: BASE + "iccs/", isEvalSupported: false }, src)).promise;

  // ---------- the text of a page ----------
  const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/, wide = (c) => (CJK.test(c) ? 1 : /[il.,;:'’|!()\[\]jtf ]/.test(c) ? 0.3 : /[mwMW—]/.test(c) ? 0.85 : 0.52);
  const joinLines = (M.joinLines = (l) => l.map((s) => s.trim()).filter(Boolean).reduce((a, b) => (!a ? b : CJK.test(a.slice(-1)) || CJK.test(b[0]) ? a + b : /[a-zà-ÿ]-$/.test(a) && /^[a-zà-ÿ]/.test(b) ? a.slice(0, -1) + b : a + " " + b), ""));
  const box = (l, a, b) => (l.vert ? [-l.v - l.h / 2, -b, -l.v + l.h / 2, -a] : [a, -l.v - l.h * 0.22, b, -l.v + l.h * 0.88]).map((n) => Math.round(n * 10) / 10);
  const NOTE = /^\s*([（(]?\d{1,3}\s*[)）.．]|[・•●■◆＊*※†])/;   // a footnote or a list entry: its next lines stand further in
  function pageText(doc) {
    const kept = new Map();
    async function model(n) {
      if (n < 1 || n > doc.numPages) return { lines: [], paras: [] }; if (kept.has(n)) return kept.get(n);
      const tc = await (await doc.getPage(n)).getTextContent({ includeMarkedContent: false }), lines = []; let cur = null;
      // Some programs place vertical text letter by letter: then nearly every piece is one letter that stands right below the one before.
      const one = tc.items.filter((i) => i.str.trim()), below = one.filter((i, k) => k && [...i.str].length < 3 && CJK.test(i.str) && Math.abs(i.transform[4] - one[k - 1].transform[4]) < i.height * 0.6 && one[k - 1].transform[5] - i.transform[5] > i.height * 0.6 && one[k - 1].transform[5] - i.transform[5] < i.height * 1.7).length, down = one.length > 8 && below > one.length * 0.6;
      for (const i of tc.items) {
        if (!i.str || !i.str.trim()) { if (cur && i.str) cur.gap = true; if (cur && i.hasEOL && !down) cur = null; continue; }
        const t = i.transform, vert = down || !!(tc.styles[i.fontName] || {}).vertical, h = Math.hypot(t[2], t[3]) || i.height, it = down ? { s: i.str, u1: -t[5] - h * 0.88, u2: -t[5] + h * 0.12, v: -t[4] - i.width / 2, h } : vert ? { s: i.str, u1: -t[5], u2: -t[5] + i.height, v: -t[4], h } : { s: i.str, u1: t[4], u2: t[4] + i.width, v: -t[5], h };
        if (cur && cur.vert === vert && Math.abs(it.v - cur.v) < Math.max(h, cur.h) * 0.6 && it.u1 > cur.u2 - h * (down ? 2.5 : 1) && it.u1 - cur.u2 < cur.h * 3 && Math.max(h, cur.h) / Math.min(h, cur.h) < 3) {
          if (h > cur.h * 1.05) { cur.h = h; cur.v = it.v; } if (cur.gap && !/\s$/.test(cur.items.at(-1).s)) cur.items.at(-1).s += " "; cur.items.push(it); cur.u2 = Math.max(cur.u2, it.u2);
        } else lines.push((cur = { items: [it], v: it.v, h, u1: it.u1, u2: it.u2, vert }));
        cur.gap = false; if (i.hasEOL && !down) cur = null;
      }
      for (const l of lines) { l.items = l.items.filter((i) => i.h > l.h * 0.66); l.text = l.items.map((i) => i.s).join(""); }   // without the small raised numbers
      // readings (ruby) set over a line are lines of small letters close to a larger one
      const ruby = (l) => lines.some((x) => x !== l && x.vert === l.vert && l.h < x.h * 0.62 && x.v - l.v > 0 && x.v - l.v < x.h * 1.5 && l.u1 >= x.u1 - x.h && l.u2 <= x.u2 + x.h);
      const main = lines.filter((l) => !ruby(l)), paras = []; let p = null;
      for (const l of main) {
        const last = p && p.lines.at(-1), cjk = CJK.test(l.text), word = l.text.split(/\s/)[0], gap = last && l.v - last.v;
        const edge = last && Math.max(...main.filter((x) => x.vert === l.vert && Math.abs(x.h - l.h) < 1 && x.u1 < l.u2 && x.u2 > l.u1).map((x) => x.u2));
        const joins = last && last.vert === l.vert && Math.abs(l.h - last.h) < last.h * 0.12 && gap > l.h * 0.8 && gap < l.h * 2.6 && (p.lines.length < 2 || gap < p.gap * 1.3) && l.u1 < p.u2 && l.u2 > p.u1
          && l.u1 < p.u1 + l.h * (p.lines.length > 1 ? 0.6 : NOTE.test(last.text) ? 5 : 2.6) && edge - last.u2 < (cjk ? l.h * 1.6 : l.h * 0.6 + [...word].reduce((n, c) => n + wide(c), 0) * l.h);
        if (joins) { if (p.lines.length < 2) p.gap = gap; p.lines.push(l); p.u1 = p.lines.length === 2 ? l.u1 : Math.min(p.u1, l.u1); p.u2 = Math.max(p.u2, l.u2); } else paras.push((p = { lines: [l], u1: l.u1, u2: l.u2, gap: 0 }));
      }
      for (const x of paras) { x.text = joinLines(x.lines.map((l) => l.text)); x.quads = x.lines.map((l) => box(l, l.u1, l.u2)); }
      const m = { lines: main, paras }; kept.set(n, m); if (kept.size > 400) kept.delete(kept.keys().next().value); return m;
    }
    const squash = (s) => s.normalize("NFKC").replace(/[\s\u00ad\u200b]+/g, "");
    async function find(n, str, part) {
      const want = squash(str || ""); if (!want) return [];
      const { lines } = await model(n), at = [], out = new Map(); let k = -1, len = 0, hit = at;
      for (const l of lines) for (const i of l.items) {
        const cs = [...i.s], W = cs.reduce((a, c) => a + wide(c), 0) || 1, x = (u) => i.u1 + ((i.u2 - i.u1) * u) / W; let u = 0;
        for (const c of cs) { const a = u; u += wide(c); for (const s of squash(c)) at.push({ s, l, a: x(a), b: x(u) }); }
      }
      const look = (list, w) => { if (k >= 0 || !w) return; k = list.map((c) => c.s).join("").indexOf(w); len = w.length; hit = list; };
      look(at, want); look(at.filter((c) => c.s !== "-"), want.replace(/-/g, ""));   // words divided at the end of a line
      if (part !== false) for (const m of [24, 12]) if (want.length > m + 4) look(at, want.slice(0, m));
      if (k < 0) return [];
      for (const { l, a, b } of hit.slice(k, k + len)) { const r = out.get(l); if (r) { r[0] = Math.min(r[0], a); r[1] = Math.max(r[1], b); } else out.set(l, [a, b]); }
      return [...out].map(([l, r]) => box(l, r[0], r[1]));
    }
    const inside = (q, x, y, d) => x >= q[0] - d && x <= q[2] + d && y >= q[1] - d && y <= q[3] + d;
    async function paraAt(n, x, y) { const { paras } = await model(n); return paras.find((p) => p.quads.some((q) => inside(q, x, y, 1))) || paras.find((p) => { const b = around(p.quads); return inside(b, x, y, 3); }) || null; }
    // Where a question points: its words on its page, or on the page before or after.
    async function locate(q) {
      const page = Number(q.page) || 0; if (!page || !q.cur) return { page, quads: [] };
      for (const n of [page, page + 1, page - 1]) { const quads = n === page || q.cur.length > 7 ? await find(n, q.cur, n === page) : []; if (quads.length) return { page: n, quads }; }
      return { page, quads: [] };
    }
    return { model, find, paraAt, locate, inside };
  }
  const around = (q) => [Math.min(...q.map((x) => x[0])), Math.min(...q.map((x) => x[1])), Math.max(...q.map((x) => x[2])), Math.max(...q.map((x) => x[3]))];
  const onView = (vp, q) => [...vp.convertToViewportPoint(q[0], q[1]), ...vp.convertToViewportPoint(q[2], q[3])];
  M.pageText = pageText;

  // ---------- the page on the screen ----------
  M.pdfSurface = function (A) {
    const { S, $, el, btn, mem, f } = A, T = new Proxy({}, { get: (_, k) => A.t[k] }), small = () => innerWidth < 1000;
    let doc, text, view, main, side, ref, page = 1, tags = [], hot = null, sheet = false, places = new Map(), refs = [], refNow = "", refLast = "";
    const lab = (n) => (tags[n - 1] || String(n)), name = (n) => A.M.pageNo(A.ui, lab(n));

    async function viewer(node, src, keep) {
      const [, V] = await M.pdfLib(true), c = el("div", { class: "vc", tabindex: "0" }, el("div", { class: "pdfViewer" })), eventBus = new V.EventBus(), linkService = new V.PDFLinkService({ eventBus, externalLinkTarget: 2 });
      node.append(c); const v = new V.PDFViewer({ container: c, eventBus, linkService, annotationEditorMode: -1, removePageBorders: true, imageResourcesPath: BASE + "images/", maxCanvasPixels: small() ? 8e6 : 2 ** 25 });
      const size = keep && keep.size, d = await M.pdfOpen(Object.assign({ url: src }, size > 15e6 ? { disableAutoFetch: true, disableStream: true } : {}));
      linkService.setViewer(v); linkService.setDocument(d); const ready = new Promise((r) => eventBus.on("pagesinit", r, { once: true })); v.setDocument(d); await ready; v.currentScaleValue = "page-width";
      let w = c.clientWidth; new ResizeObserver(() => { if (Math.abs(c.clientWidth - w) > 4 && c.clientWidth) { w = c.clientWidth; if (v.auto !== false) { const p = v.currentPageNumber; v.currentScaleValue = "page-width"; v.currentPageNumber = p; } v.update(); } }).observe(c);
      return { v, c, d, eventBus };
    }

    // ---------- marks on the pages ----------
    const qOn = (n) => A.questions.filter((q) => A.mine(q) && ((places.get(q.id) || {}).page ?? (Number(q.page) || 0)) === n), notes = () => A.items(/^(fix|comment)$/), pageOfItem = (i) => i.page || Number((/^p\.(\d+)/.exec(i.block || "") || [])[1]) || 0;
    const qOf = (i) => A.questions.find((q) => "q:" + q.id === i.key);
    async function drawMarks(n) {
      const pv = view.getPageView(n - 1); if (!pv || !pv.pdfPage) return;
      for (const q of A.questions) if (A.mine(q) && Math.abs((Number(q.page) || -9) - n) < 2 && !places.has(q.id)) { places.set(q.id, { page: Number(q.page), quads: [] }); const l = await text.locate(q); places.set(q.id, l); if (l.page !== n) drawMarks(l.page); }
      const vp = pv.viewport, layer = el("div", { class: "marks" }), put = (quads, c) => { for (const q of quads || []) { const [a, b, x, y] = onView(vp, q); layer.append(el("i", { class: c, style: `left:${(100 * Math.min(a, x)) / vp.width}%;top:${(100 * Math.min(b, y)) / vp.height}%;width:${(100 * Math.abs(x - a)) / vp.width}%;height:${(100 * Math.abs(y - b)) / vp.height}%` })); } };
      const now = n === page && (!A.on || A.on.startsWith("q:")) && (sheet || !small()) && !(A.hidden() && !A.q) ? A.openOf(qOn(n)) : null;   // the words that the open question in the panel is about
      for (const q of qOn(n)) put((places.get(q.id) || {}).quads, (A.answerOf(q) ? "qd" : "q") + (q === now || A.on === "q:" + q.id ? " now" : ""));
      for (const i of notes()) if (pageOfItem(i) === n) put(i.quads, "m" + (A.on === i.key ? " now" : ""));
      if (A.publisher) for (const o of A.others(n)) put(o.quads, "o" + (A.on === o.reviewer + o.key ? " now" : ""));
      if (hot && hot.page === n) put(hot.quads, "hot"); if (A.form && A.form.page === n && !A.form.key) put(A.form.quads, "hot");
      const open = qOn(n).filter((q) => !A.answerOf(q)).length; if (open) layer.append(el("button", { type: "button", class: "tag", onclick: () => { showSheet(true, n); } }, `${T.question} ${open}`));
      const old = pv.div.querySelector(".marks"); if (old) old.remove(); pv.div.append(layer);
    }
    const drawAll = () => { for (const p of view._pages) if (p.canvas || p.div.querySelector(".marks")) drawMarks(p.id); };

    // ---------- the notes panel ----------
    function drawSide() {
      const top = side.scrollTop, F = A.form, on = A.questions.find((q) => A.on === "q:" + q.id), out = [], qs = qOn(page), free = A.questions.filter((q) => A.mine(q) && !(Number(q.page) || 0));
      const list = (page === 1 ? free : []).concat(qs); if (on && !list.includes(on)) list.unshift(on);
      if (F && !F.q && !F.key && F.page === page) out.push(A.formView());
      if (A.q || !A.hidden()) out.push(...A.cards(list)); for (const i of notes()) if (pageOfItem(i) === page) out.push(A.commentCard(i));
      if (A.publisher) for (const o of A.others(page).concat(page === 1 ? A.others(0) : [])) out.push(A.otherCard(o));
      side.textContent = ""; side.append(el("header", {}, el("b", {}, name(page)), F ? null : btn(T.pageNote, () => A.openForm({ kind: "comment", anchor: page, page, block: "p." + page, quads: [] }), "link"), small() ? btn("✕", () => showSheet(false), "x", { "aria-label": T.close }) : null), ...(out.length ? out : [el("p", { class: "k" }, T.noHere), el("p", { class: "k" }, T.hp1)]));
      side.scrollTop = top; $("page").classList.toggle("sheet", sheet || !small());
    }
    function showSheet(on, n) { sheet = on; if (n && n !== page) { page = n; } if (!on) { A.on = A.q = ""; A.form = null; hot = null; } A.redraw(page); }

    // ---------- pointing at text ----------
    const pageUnder = (x, y) => { for (const p of view._getVisiblePages().views) { const r = p.view.div.getBoundingClientRect(); if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { n: p.id, pv: p.view, r }; } return null; };
    async function tap(ev) {
      if (ev.target.closest("a, .tag") || !getSelection().isCollapsed) return; const at = pageUnder(ev.clientX, ev.clientY); A.selbar(null); if (!at) return;
      const [x, y] = at.pv.viewport.convertToPdfPoint(ev.clientX - at.r.left, ev.clientY - at.r.top), hit = (q) => (q || []).some((b) => text.inside(b, x, y, 2));
      if (A.form && (A.form.note.trim() || (A.form.base && A.form.text !== A.form.base))) return;   // something is half written
      A.form = null; hot = null; const q = qOn(at.n).find((q) => hit((places.get(q.id) || {}).quads)), i = notes().find((i) => pageOfItem(i) === at.n && hit(i.quads)), o = A.others(at.n).find((i) => hit(i.quads)), key = i ? i.key : q ? "q:" + q.id : o ? o.reviewer + o.key : "";
      turn(at.n); if (key && A.on !== key) { A.on = key; A.q = q && !i ? q.id : ""; sheet = true; A.redraw(page); const c = $(q && !i ? "card-" + q.id : "item-" + key); if (c) c.scrollIntoView({ block: "nearest" }); return; }
      const p = await text.paraAt(at.n, x, y); A.on = A.q = ""; if (!p) { sheet = false; A.redraw(page); return; }
      hot = { page: at.n, quads: p.quads, text: p.text }; A.redraw(page); const [a, b, c, d] = onView(at.pv.viewport, around(p.quads)), r = at.pv.div.getBoundingClientRect();
      offer({ left: r.left + Math.min(a, c), width: Math.abs(c - a), top: r.top + Math.min(b, d), bottom: Math.min(r.top + Math.max(b, d), Math.max(ev.clientY + 40, r.top + Math.min(b, d) + 40)) }, hot);
    }
    function offer(rect, h) {
      const openIt = (kind) => { hot = null; A.selbar(null); getSelection().removeAllRanges(); page = h.page; sheet = true; A.openForm({ kind, anchor: h.page, page: h.page, block: "p." + h.page, quads: h.quads, quote: h.text, base: kind === "fix" ? h.text : "", text: kind === "fix" ? h.text : "" }); };
      A.selbar(rect, [btn("✎ " + T.edit, () => openIt("fix"), "main"), btn(T.comment, () => openIt("comment"))]);
    }
    function picked() {
      const s = getSelection(); if (s.isCollapsed || !s.rangeCount) { if (!hot && !A.keepBar) A.selbar(null); return; }
      const n = s.getRangeAt(0), pg = (n.startContainer.nodeType === 1 ? n.startContainer : n.startContainer.parentElement).closest(".pane.main .page"), str = joinLines(String(s).split("\n")); if (!pg || !str) return;
      const pv = view.getPageView(+pg.dataset.pageNumber - 1), r = pg.getBoundingClientRect(), rows = [];
      for (const c of n.getClientRects()) { if (c.width < 1 || c.height < 2 || c.top < r.top || c.bottom > r.bottom + 2 || c.height > r.height / 2) continue; const l = rows.find((x) => Math.abs(x.top - c.top) < c.height * 0.5 && c.left < x.right + c.height * 3); if (l) { l.right = Math.max(l.right, c.right); l.left = Math.min(l.left, c.left); } else rows.push({ left: c.left, right: c.right, top: c.top, bottom: c.bottom }); }
      const quads = rows.map((c) => { const [a, b] = pv.viewport.convertToPdfPoint(c.left - r.left, c.top - r.top), [x, y] = pv.viewport.convertToPdfPoint(c.right - r.left, c.bottom - r.top); return [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)].map((v) => Math.round(v * 10) / 10); });
      if (quads.length) offer(n.getBoundingClientRect(), { page: +pg.dataset.pageNumber, quads, text: str });
    }

    // ---------- the original beside it ----------
    // ref-xx: another edition whose page N shows the same as page N here (a different start is given in its label, "English +2"). map-xx: the original as text.
    async function openRef(part) {
      refNow = part; mem.set("msn-ref|" + A.BOOK, part || "-"); me.labels(); $("page").classList.toggle("two", !!part); const old = document.querySelector(".pane.ref"); if (old) old.remove(); ref = null; refLast = ""; if (!part) return;
      const file = A.files[part], sw = refs.length > 1 ? el("select", { "aria-label": T.original, onchange: (ev) => openRef(ev.target.value) }, refs.map((p) => el("option", { value: p, selected: p === part }, refName(p)))) : el("b", {}, refName(part)), key = `msn-shift|${A.BOOK}|${part}`, shift = () => Number(mem.get(key) ?? ((/([+-]\d+)$/.exec(file.label || "") || [])[1] || 0));
      const move = (d) => { mem.set(key, String(shift() + d)); follow(); }, pdf = part.startsWith("ref"), node = el("div", { class: "pane ref", lang: part.split("-")[1] }, el("header", {}, sw, pdf ? [btn("‹", () => move(-1), "x", { "aria-label": "−1" }), btn("›", () => move(1), "x", { "aria-label": "+1" })] : null, btn("✕", () => openRef(""), "x", { "aria-label": T.off })));
      $("page").insertBefore(node, side); const wait = el("p", { class: "loading" }, T.loading); node.append(wait);
      try {
        if (pdf) { const r = await viewer(node, A.fileUrl(part, file.version), file); if (refNow !== part) return; ref = { go: () => { const n = Math.max(1, Math.min(r.d.numPages, page + shift())); if (r.v.currentPageNumber !== n) r.v.currentPageNumber = n; } }; }
        else { const d = await (await fetch(A.fileUrl(part, file.version))).json(), body = el("div", { class: "map" }); node.append(body); ref = { go: () => mapAt(d, body) }; }
        wait.remove(); follow();
      } catch (e) { console.warn(e); wait.textContent = T.offlinePdf; }
    }
    const refName = (p) => (A.files[p].label || "").replace(/\s*[+-]\d+$/, "") || A.M.langName(p.split("-")[1]), follow = () => { if (ref) ref.go(); };
    function mapAt(d, body) {   // the paragraph at the marked place, or a third of the way down the view
      const spot = hot || (A.form && A.form.page ? A.form : null), c = main.getBoundingClientRect(), at = pageUnder(c.left + c.width / 2, c.top + c.height / 3); let p = page, y = 0;
      if (spot && spot.quads.length) { p = spot.page; y = view.getPageView(p - 1).pdfPage.view[3] - around(spot.quads)[3]; } else if (at && at.pv.pdfPage) { p = at.n; y = ((c.top + c.height / 3 - at.r.top) / at.r.height) * (at.pv.pdfPage.view[3] - at.pv.pdfPage.view[1]); }
      let b = d.blocks[0]; for (const x of d.blocks) if (x.p < p || (x.p === p && x.y <= y + 4)) b = x; else break;
      const k = b.ch + ":" + b.en; if (k === refLast) return; refLast = k; body.textContent = ""; let first = null, pg = null;
      (d.chapters[b.ch] || []).forEach((x, i) => { if (x.p !== pg) { pg = x.p; body.append(el("div", { class: "pg" }, "p. " + pg)); } const e = el(x.h ? "h4" : "p", { class: b.en.includes(i) ? "match" : null }, x.t); if (b.en.includes(i) && !first) first = e; body.append(e); });
      if (first) first.scrollIntoView({ block: "center" });
    }

    const turn = (n) => { page = n; A.last = "p." + n; A.remember(); A.bars(); };
    function scrollToMark(n, quads) {
      const pv = view.getPageView(n - 1); turn(n); if (!pv) return;
      if (!quads || !quads.length || !pv.viewport) { view.currentPageNumber = n; return; }
      const [a, b, c, d] = onView(pv.viewport, around(quads)), y = pv.div.offsetTop + pv.div.clientTop + Math.min(b, d); main.scrollTo({ top: Math.max(0, y - main.clientHeight * (small() ? 0.12 : 0.25)), left: Math.max(0, Math.min(a, c) + pv.div.offsetLeft - 20) }); held = { n, top: main.scrollTop }; view.update();
    }
    // The page the reader is on. pdf.js says which page shows most of itself; right after a jump it is the page with the mark, and on a phone the panel hides the lower half.
    let held = null;
    function onPage(n) {
      if (held && Math.abs(main.scrollTop - held.top) < 40) n = held.n; else held = null;
      if (n === page) return; turn(n); if (!(A.form && !small())) drawSide(); follow();
    }
    const spread = () => (mem.get("msn-spread") === "1" && innerWidth >= 1000 ? 2 : 0);
    const me = {
      kind: "pdf", ready: false, stale: false, stop() {}, busy: () => false, canFix: (q) => !!q.cur, fix: (q) => A.openForm({ kind: "own", anchor: me.anchor(q), q: q.id, base: q.cur, text: q.cur }), current: () => { const q = A.questions.find((x) => "q:" + x.id === A.on); return q ? me.order(q) : -1; }, here: () => (page > 1 ? page : 0),
      order: (q) => (places.get(q.id) || {}).page ?? (Number(q.page) || 0), orderItem: (i) => me.anchorOf(i), place: (q) => (me.order(q) ? "p." + me.order(q) : ""), anchor: (q) => me.order(q), anchorOf: (i) => pageOfItem(i) || (qOf(i) ? me.order(qOf(i)) : 0), anchorName: (F) => "p" + F.page,
      label: (q) => (me.order(q) ? name(me.order(q)) : ""), itemLabel: (i) => { const n = me.anchorOf(i); return n ? name(n) : ""; }, shows: (q, what) => what !== "src" && !!((places.get(q.id) || {}).quads || []).length && q.cur.length < 60 && !(q.options || []).length, plain: (s) => s || "",
      redraw() { if (!view) return; drawSide(); drawAll(); follow(); }, where: () => (doc ? `${name(page)} / ${doc.numPages}` : A.title()), nextPart: () => null, left: () => A.openQs(), after: () => null, position: () => ({ page }),
      labels() { const b = $("orig"); b.hidden = !refs.length; b.textContent = refs.length === 1 ? refName(refs[0]) : T.original; b.setAttribute("aria-pressed", String(!!refNow)); }, original() { openRef(refNow ? "" : refs[0]); },
      size() {
        const z = (k) => () => { view.auto = false; view.currentScale = Math.max(0.3, Math.min(5, view.currentScale * k)); }, bar = [btn("−", z(1 / 1.2)), btn("＋", z(1.2)), btn("↔", () => { view.auto = true; view.currentScaleValue = "page-width"; }, "", { "aria-label": "100%" })];
        if (innerWidth >= 1000) bar.push(btn(spread() ? T.single : T.spread, () => { mem.set("msn-spread", spread() ? "0" : "1"); const p = page; view.spreadMode = spread(); view.auto = true; view.currentScaleValue = "page-width"; view.currentPageNumber = p; A.selbar(null); })); bar.push(A.marksButton(() => A.selbar(null)));
        A.selbar($("selbar").hidden ? $("size").getBoundingClientRect() : null, bar, true);
      },
      escape() { A.selbar(null); if (hot || A.on || (A.form && !A.form.note.trim() && A.form.text === A.form.base)) showSheet(false); }, touch(c) { if (A.on === c.key) return; A.on = c.key; scrollToMark(me.anchorOf(c), c.quads); A.redraw(); },
      async toQuestion(q) { sheet = true; hot = null; if (!places.has(q.id)) places.set(q.id, await text.locate(q)); const l = places.get(q.id); if (l.page) scrollToMark(l.page, l.quads); A.redraw(); },
      toItem(i) { const q = qOf(i); if (q && i.what === "answer") { A.jumpQ(q); return; } sheet = true; A.on = (i.reviewer && i.reviewer !== A.me ? i.reviewer : "") + i.key; scrollToMark(me.anchorOf(i) || 1, i.quads); A.redraw(); const c = $("item-" + i.key); if (c) c.scrollIntoView({ block: "nearest" }); },
      contents(list) {
        const go = (n) => { if (innerWidth < 1300) A.closeDrawer(); view.currentPageNumber = n; }, goto = (ev) => { const v = ev.target.value.trim(), i = tags.indexOf(v), n = i >= 0 ? i + 1 : Number(v); if (n >= 1 && n <= doc.numPages) go(n); };
        list.append(el("label", { class: "goto" }, "p. ", el("input", { type: "text", inputmode: "numeric", value: lab(page), onchange: goto }), ` / ${doc.numPages}`)); const w = el("div"); list.append(w);
        doc.getOutline().then(async (o) => { for (const x of o || []) { try { const d = typeof x.dest === "string" ? await doc.getDestination(x.dest) : x.dest, n = d && (typeof d[0] === "number" ? d[0] : await doc.getPageIndex(d[0])) + 1; if (n) w.append(btn([el("b", {}, x.title), el("span", { class: "k" }, name(n))], () => go(n), "item")); } catch (e) { /* a broken bookmark */ } } });
      },
      async eachText(cb, stopped) { for (let n = 1; n <= doc.numPages && !stopped(); n++) for (const p of (await text.model(n)).paras) cb(name(n), p.text, async (s) => { hot = { page: n, quads: (await text.find(n, s, false)) || p.quads, text: s }; scrollToMark(n, hot.quads.length ? hot.quads : p.quads); A.redraw(); }); },
      renew() { places.clear(); refs = Object.keys(A.files).filter((p) => /^(ref|map)-/.test(p)); me.labels(); A.redraw(); },
      async start(pos) {
        document.head.append(el("link", { rel: "stylesheet", href: BASE + "pdf_viewer.css" })); document.body.classList.add("pdf"); side = el("aside", { class: "side", lang: A.ui }); const pane = el("div", { class: "pane main" }), wait = el("p", { class: "loading" }, T.loading); $("page").append(pane, side); pane.append(wait);
        let r; try { r = await viewer(pane, A.pdfUrl || A.fileUrl("pdf", A.version), A.files.pdf); } catch (e) { wait.textContent = T.offlinePdf; throw e; } wait.remove();
        view = r.v; doc = r.d; main = r.c; text = pageText(doc); tags = (await doc.getPageLabels().catch(() => null)) || []; if (spread()) { view.spreadMode = spread(); view.currentScaleValue = "page-width"; }
        r.eventBus.on("pagerendered", (e) => drawMarks(e.pageNumber)); r.eventBus.on("pagechanging", (e) => onPage(e.pageNumber)); main.addEventListener("click", tap); let mt; main.addEventListener("scroll", () => { clearTimeout(mt); mt = setTimeout(() => { onPage(view.currentPageNumber); follow(); }, 200); }, { passive: true });
        let pt; document.addEventListener("selectionchange", () => { clearTimeout(pt); pt = setTimeout(picked, 250); });
        if (window.visualViewport) visualViewport.addEventListener("resize", () => document.documentElement.style.setProperty("--kb", Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) + "px"));
        page = pos && pos.page <= doc.numPages ? pos.page : 1; me.ready = true; if (page > 1) view.currentPageNumber = page; refs = Object.keys(A.files).filter((p) => /^(ref|map)-/.test(p)); const w = mem.get("msn-ref|" + A.BOOK); if (refs.length && w !== "-" && (w || !small())) await openRef(refs.includes(w) ? w : refs[0]); me.labels(); A.redraw();
      },
    };
    return me;
  };

  // ---------- a copy of the PDF with every note as a normal PDF comment ----------
  // For InDesign (File > Import PDF Comments), Acrobat or Preview. items: { reviewer, page, quads, text } — quads may be missing.
  M.annotate = async function (bytes, items) {
    const doc = await M.pdfOpen({ data: bytes }), C = { edit: [255, 214, 80], comment: [140, 200, 255], answer: [150, 225, 160] }; let k = 0; const used = {};
    for (const i of items) {
      const pg = await doc.getPage(Math.max(1, Math.min(doc.numPages, i.page || 1))), v = pg.view; let q = i.quads && i.quads.length ? i.quads : null;
      if (!q) { const n = (used[pg.pageNumber] = (used[pg.pageNumber] || 0) + 1); q = [[v[0] + 6, v[3] - 6 - 16 * n, v[0] + 20, v[3] + 6 - 16 * n]]; }
      const r = around(q), quadPoints = q.flatMap(([a, b, c, d]) => [a, d, c, d, a, b, c, b]), outlines = q.map(([a, b, c, d]) => [a, d, c, d, c, b, a, b]);
      doc.annotationStorage.setValue("pdfjs_internal_editor_" + k++, { annotationType: 9, color: C[i.kind] || C.comment, opacity: 1, thickness: 0, quadPoints, outlines, pageIndex: pg.pageNumber - 1, rect: r, rotation: 0, structTreeParentId: null, user: i.reviewer, date: i.at ? new Date(i.at) : undefined, popup: { contents: i.text, rect: [r[2], r[1] - 60, r[2] + 180, r[1]] } });
    }
    return doc.saveDocument();
  };
})();
