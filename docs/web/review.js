// MSN proof review: wraps Mozilla's pdf.js viewer (Apache-2.0).
// Loads a proof from the review server, saves every highlight and comment as the reviewer
// works (on this device at once, and to the server a few seconds later), and has one
// "Done" button that tells the publisher the review is finished.
(function () {
  "use strict";
  const CFG = window.REVIEW_CONFIG || {};
  const q = new URLSearchParams(location.search);
  const isLocal = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  // local tests only: ?api=<mock server> or ?pdf=<file> (no server) override the configured server
  const endpoint = isLocal && (q.has("api") || q.has("pdf")) ? q.get("api") || "" : CFG.endpoint || "";
  const book = q.get("b") || "";
  const key = q.get("k") || "";
  const testPdf = endpoint ? null : q.get("pdf");   // offline test mode: no server at all
  const lang = q.get("lang") === "en" ? "en-US" : "ja";
  const T = (ja, en) => (lang === "ja" ? ja + " / " + en : en);
  const hhmm = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });

  const wide = () => window.innerWidth >= 700;   // narrower (phones): single pages only, no 見開き button

  const SYNC_EVERY_MS = 4000;       // look for changes this often
  const PDF_EVERY_MS = 90000;       // upload the full annotated PDF at most this often

  document.addEventListener("webviewerloaded", () => {
    const o = window.PDFViewerApplicationOptions;
    o.set("disablePreferences", true);
    o.set("defaultUrl", "");
    o.set("enableComment", true);
    o.set("enableHighlightFloatingButton", true);
    o.set("localeProperties", { lang });
    o.set("scrollModeOnLoad", 0);   // vertical: one page under another
    // single pages by default; a computer or tablet keeps the reviewer's last choice (見開き button)
    o.set("spreadModeOnLoad", wide() && localStorage.getItem("msn-review-spread") === "2" ? 2 : 0);
    o.set("defaultZoomValue", window.innerWidth < 700 ? "page-width" : "auto");
  });

  // ---------- device storage (IndexedDB) ----------
  function idb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open("msn-proof-review", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("drafts");
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  async function idbGet(k) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction("drafts").objectStore("drafts").get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); });
  }
  async function idbPut(k, v) {
    const db = await idb();
    return new Promise((res, rej) => { const t = db.transaction("drafts", "readwrite"); t.objectStore("drafts").put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  }
  function b64encode(bytes) {
    let s = ""; const n = 0x8000;
    for (let i = 0; i < bytes.length; i += n) s += String.fromCharCode.apply(null, bytes.subarray(i, i + n));
    return btoa(s);
  }
  function b64decode(str) {
    const s = atob(str); const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  let status, doneBtn, draftKey, title = "proof", version = "";
  let lastHash = "", dirty = false, busy = false, pdfSentAt = 0, pdfDirty = false, lastError = "";
  const say = (t) => { if (status) status.textContent = t; };
  const app = () => window.PDFViewerApplication;
  const reviewerName = () => (localStorage.getItem("msn-review-name") || "").trim();

  async function api(body) {
    const r = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || "server error");
    return j;
  }

  async function loadProof() {
    if (testPdf) {
      const r = await fetch(testPdf);
      if (!r.ok) throw new Error("PDF " + r.status);
      title = decodeURIComponent(testPdf.split("/").pop()).replace(/\.pdf$/i, "");
      const bytes = new Uint8Array(await r.arrayBuffer());
      return { bytes, version: testPdf + ":" + bytes.length, english: !!(isLocal && q.get("en")) };
    }
    if (!endpoint || !book || !key) throw new Error(T("リンクが不完全です。届いたリンクをそのまま開いてください。", "This link is incomplete. Open the full link you were sent."));
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 90000);
    let j;
    try {
      const r = await fetch(endpoint + "?b=" + encodeURIComponent(book) + "&k=" + encodeURIComponent(key), { signal: ctl.signal });
      const txt = await r.text();
      try { j = JSON.parse(txt); } catch (e) { throw new Error("server " + r.status + ": " + txt.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 120)); }
    } finally { clearTimeout(tm); }
    if (!j.ok) throw new Error(j.error || "load failed");
    title = j.title || book;
    return { bytes: b64decode(j.pdf), version: j.version, help: j.help, english: !!j.english };
  }

  // On a new device: fetch this reviewer's last saved copy from the server, if it was made on this proof.
  async function serverCopy() {
    if (!endpoint || !reviewerName()) return null;
    try {
      const j = await (await fetch(endpoint + "?b=" + encodeURIComponent(book) + "&k=" + encodeURIComponent(key) + "&snap=" + encodeURIComponent(reviewerName()))).json();
      return j.ok && j.pdf && j.version === version ? b64decode(j.pdf) : null;
    } catch (e) { return null; }
  }
  // Read every note back out of the saved PDF, so the server can list them in a Sheet.
  // The annotated PDF stays the master record; these rows are a convenience copy.
  const NOTE_TYPES = { Highlight: 1, Text: 1, FreeText: 1, Ink: 1, StrikeOut: 1, Underline: 1, Squiggly: 1 };
  async function collectNotes(bytes) {
    const O = window.PDFViewerApplicationOptions;
    const task = window.pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: O.get("cMapUrl"), cMapPacked: O.get("cMapPacked"),
      standardFontDataUrl: O.get("standardFontDataUrl"), wasmUrl: O.get("wasmUrl"), iccUrl: O.get("iccUrl") });
    const doc = await task.promise;
    const labels = (await doc.getPageLabels()) || [];
    const notes = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const annots = (await page.getAnnotations()).filter((a) => NOTE_TYPES[a.subtype]);
        if (!annots.length) continue;
        const items = (await page.getTextContent()).items.filter((t) => t.str);
        for (const a of annots) {
          const boxes = [];
          const qp = a.quadPoints;
          if (qp && qp.length >= 8) {
            for (let k = 0; k + 7 < qp.length; k += 8) {
              const xs = [qp[k], qp[k + 2], qp[k + 4], qp[k + 6]], ys = [qp[k + 1], qp[k + 3], qp[k + 5], qp[k + 7]];
              boxes.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
            }
          } else if (a.rect) boxes.push(a.rect);
          let marked = "", line = "";
          for (const [x0, y0, x1, y1] of boxes) {
            const midY = (y0 + y1) / 2;
            const onLine = items.filter((t) => { const h = Math.abs(t.transform[3]) || t.height || 10; const y = t.transform[5]; return midY >= y - 0.3 * h && midY <= y + 0.9 * h; })
              .sort((p, q) => p.transform[4] - q.transform[4]);
            if (!onLine.length && items.length) {   // a margin note: take the nearest printed line
              const near = items.reduce((b, t) => (Math.abs(t.transform[5] - midY) < Math.abs(b.transform[5] - midY) ? t : b));
              if (Math.abs(near.transform[5] - midY) < 40) onLine.push(...items.filter((t) => Math.abs(t.transform[5] - near.transform[5]) < 1).sort((p, q) => p.transform[4] - q.transform[4]));
            }
            if (!line) line = onLine.map((t) => t.str).join("");
            if (a.subtype === "Text" || a.subtype === "FreeText") continue;   // Ink = a freehand highlight: take the words under it
            for (const t of onLine) {
              const chars = Array.from(t.str), cw = t.width / chars.length;
              chars.forEach((c, n) => { const cx = t.transform[4] + (n + 0.5) * cw; if (cx >= x0 && cx <= x1) marked += c; });
            }
          }
          const note = (a.contentsObj && a.contentsObj.str) || "";
          notes.push({ pdfPage: i, folio: labels[i - 1] || String(i), type: a.subtype, marked, line, note });
        }
      }
    } finally { task.destroy(); }
    return notes;
  }

  // Save: this device first (instant), then the server (notes every change, the PDF now and then).
  async function sync(opts) {
    opts = opts || {};
    const doc = app().pdfDocument;
    if (!doc || busy) return false;
    const h = doc.annotationStorage.serializable.hash || "";
    if (h && h !== lastHash) { dirty = true; pdfDirty = true; }
    if (!dirty && !opts.done) return true;
    if (!reviewerName()) { showHelp(true); return false; }
    busy = true;
    try {
      const bytes = await doc.saveDocument();
      await idbPut(draftKey, { bytes, at: Date.now() });
      lastHash = h;
      if (!endpoint) { dirty = false; say(T("この端末に保存", "Saved on this device") + " " + hhmm()); return true; }
      const notes = await collectNotes(bytes);
      const body = { action: opts.done ? "done" : "save", b: book, k: key, name: reviewerName(), version, notes };
      const sendPdf = opts.done || (pdfDirty && Date.now() - pdfSentAt > PDF_EVERY_MS);
      if (sendPdf) body.pdf = b64encode(bytes);
      say(T("保存中…", "Saving…"));
      await api(body);
      await idbPut(draftKey, { bytes, at: Date.now(), synced: true });
      dirty = false; lastError = "";
      if (sendPdf) { pdfSentAt = Date.now(); pdfDirty = false; }
      say(T("保存済み " + hhmm() + "・" + notes.length + "件", "Saved " + hhmm() + " · " + notes.length + " notes"));
      return notes.length;
    } catch (e) {
      lastError = e.message;
      console.warn("review save failed:", e);
      say(T("未保存（この端末には保存済み）", "Not yet saved online (kept on this device)"));
      return false;
    } finally { busy = false; }
  }

  async function finish() {
    if (!reviewerName()) { showHelp(true); return; }
    if (!endpoint) { alert(T("テストモードです（サーバーなし）。", "Test mode (no server).")); return; }
    if (!confirm(T("校正を完了として知らせますか？　完了後もメモを足すことはできます。", "Tell the publisher your review is finished? You can still add notes afterwards."))) return;
    doneBtn.disabled = true;
    while (busy) await new Promise((r) => setTimeout(r, 300));
    const n = await sync({ done: true });
    doneBtn.disabled = false;
    if (n === false) {
      alert(T("送れませんでした。メモはこの端末に残っています。少し待ってからもう一度押してください。", "Could not reach the server. Your notes are kept on this device. Wait a moment and press Done again.") + (lastError ? "\n\n" + lastError : ""));
    } else {
      alert(T("ありがとうございました。完了をお知らせしました（メモ " + n + " 件）。", "Thank you. The publisher has been told you are finished (" + n + " notes)."));
    }
  }

  // ---------- loading box (visible progress, errors and retry) ----------
  let box, boxTimer;
  function showBox(kind, msg) {
    if (!box) {
      box = document.createElement("div"); box.id = "reviewBox";
      box.innerHTML = '<div class="inner"><p class="msg"></p><p class="sub"></p><button type="button" hidden></button></div>';
      document.body.appendChild(box);
      box.querySelector("button").addEventListener("click", () => location.reload());
    }
    clearInterval(boxTimer);
    box.hidden = false; box.className = kind;
    box.querySelector(".msg").textContent = msg;
    const sub = box.querySelector(".sub"), btn = box.querySelector("button");
    sub.textContent = ""; btn.hidden = kind !== "error";
    btn.textContent = T("もう一度読み込む", "Try again");
    if (kind === "loading") {
      const t0 = Date.now();
      boxTimer = setInterval(() => {
        const s = Math.round((Date.now() - t0) / 1000);
        sub.textContent = s + T(" 秒（最初は20秒ほどかかることがあります）", " s (the first time can take about 20 seconds)");
      }, 1000);
    }
  }
  function hideBox() { clearInterval(boxTimer); if (box) box.hidden = true; }
  function fail(e) {
    const detail = (e && (e.message || e.reason || e)) + "";
    showBox("error", T("校正刷りを読み込めませんでした。", "The proof could not be loaded."));
    box.querySelector(".sub").textContent = detail.slice(0, 300);
    console.warn("review load failed:", e);
  }

  // ---------- help / name dialog ----------
  let help;
  function buildHelp() {
    help = document.createElement("div");
    help.id = "reviewHelp"; help.hidden = true;
    help.innerHTML = `<div class="box" role="dialog" aria-modal="true">
      <h2>校正のしかた <span class="en">How to review</span></h2>
      <ol>
        <li>校正刷りの表示には数秒（最初は20秒ほど）かかることがあります。<span class="en">The proof may take a few seconds to appear (up to about 20 seconds the first time).</span></li>
        <li>直したい文字をドラッグで選び、出てくる <b>マーカー</b> ボタンで印を付けます。<span class="en">Select the words to change and press the highlight button that appears.</span></li>
        <li>印の横の <b>コメント</b> ボタンを押し、どう直すかを書きます（例：「見いだすでしょう」→「見いだすはずです」）。提案なら「（提案）」と書き添えてください。<span class="en">Press the comment button next to the highlight and write the change. Mark suggestions 「（提案）」.</span></li>
        <li>段落やページ全体についての意見は、その段落の最初の数文字に印を付けて、コメントに書いてください。<span class="en">For a note about a whole paragraph or page, highlight its first few words and write the note in the comment.</span></li>
        <li>メモはページと一緒に自動で保存されます。送信は不要です。途中でやめても、同じリンクを開けば続きから再開できます。<span class="en">Notes save automatically with their page; there is nothing to send. Open the same link again to continue.</span></li>
        <li>全部読み終えたら、右上の <b>完了</b> を押してください。<span class="en">When you have finished the whole book, press Done at the top right.</span></li>
      </ol>
      <h3>確認すること <span class="en">What to check</span></h3>
      <ul>
        <li>扉から奥付まで通して読む <span class="en">Read the whole proof, from the title page to the last page.</span></li>
        <li>誤字・脱字・衍字、助詞の誤り <span class="en">Typos: wrong kanji, missing or extra characters, wrong particles.</span></li>
        <li>不自然な日本語、分かりにくい表現、誤読されうる表現 <span class="en">Japanese that is unnatural, unclear, or could be misread.</span></li>
        <li>表記のゆれ、句読点や括弧の誤り・対応漏れ <span class="en">The same term written in different ways; wrong or unbalanced punctuation and brackets.</span></li>
        <li>ページ上で読者が引っかかるもの（不自然な改行、空き、おかしな記号など） <span class="en">Anything a reader would trip over on the page (a bad line break, a gap, a mark that looks wrong).</span></li>
      </ul>
      <p>新たな翻訳ではなく最終確認ですので、必要な修正のみお願いします。<span class="en">This is a final check, not a new translation: suggest only what is needed.</span></p>
      <div id="reviewBookHelp" hidden><h3>この本について <span class="en">About this book</span></h3><ul></ul></div>
      <label for="reviewName">お名前 <span class="en">Your name</span></label>
      <input id="reviewName" autocomplete="name">
      <div class="actions"><button id="reviewStart" type="button">はじめる Start</button></div>
    </div>`;
    document.body.appendChild(help);
    const name = help.querySelector("#reviewName");
    name.value = reviewerName();
    help.querySelector("#reviewStart").addEventListener("click", () => {
      const v = name.value.trim();
      if (!v) { name.focus(); name.placeholder = T("お名前を入れてください", "Please enter your name"); return; }
      localStorage.setItem("msn-review-name", v);
      help.hidden = true;
    });
  }
  // Book-specific notes come from the server (Books tab, "help" column): one line each, "日本語 / English".
  function setBookHelp(text) {
    const lines = String(text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean);
    const wrap = help.querySelector("#reviewBookHelp");
    if (!lines.length) return;
    const ul = wrap.querySelector("ul"); ul.textContent = "";
    for (const l of lines) {
      const li = document.createElement("li");
      const k = l.indexOf(" / ");
      li.textContent = k > 0 ? l.slice(0, k) + " " : l;
      if (k > 0) { const en = document.createElement("span"); en.className = "en"; en.textContent = l.slice(k + 3); li.appendChild(en); }
      ul.appendChild(li);
    }
    wrap.hidden = false;
  }
  function showHelp(focusName) {
    help.hidden = false;
    if (focusName) help.querySelector("#reviewName").focus();
  }

  async function open() {
    showBox("loading", T("校正刷りを読み込んでいます…", "Loading the proof…"));
    try {
      await app().initializedPromise;
      const proof = await loadProof();
      version = proof.version;
      setBookHelp(proof.help);
      window.MSNReview = { endpoint, book, key, T, isLocal, testEn: isLocal ? q.get("en") : null };
      if (proof.english) document.dispatchEvent(new CustomEvent("msn-english-available"));
      draftKey = (book || "test") + "|" + version;
      const draft = await idbGet(draftKey);
      const remote = draft ? null : await serverCopy();
      await app().open({ data: draft ? draft.bytes : remote || proof.bytes });
      document.title = title;
      hideBox();
      say(draft || remote ? T("前回の続きから", "Continuing from last time") : "");
      if (draft && !draft.synced && endpoint) { dirty = true; pdfDirty = true; }   // reach the server with what was kept on the device
    } catch (e) { fail(e); return; }
    setInterval(() => sync(), SYNC_EVERY_MS);
    document.addEventListener("visibilitychange", () => { if (document.hidden) sync(); });
    window.addEventListener("beforeunload", (ev) => { if (dirty || busy) { sync(); ev.preventDefault(); ev.returnValue = ""; } });
  }

  // ---------- single page / spread ----------
  // A spread is two facing pages as in the printed book: page 1 alone (a right-hand page), then 2|3, 4|5 …
  // (pdf.js SpreadMode.EVEN = 2). Notes are made and saved the same way in both views.
  const SPREAD = 2;
  function setupSpread() {
    const b = document.getElementById("reviewSpreadButton");
    if (!b) return;
    const label = () => {
      const on = app().pdfViewer.spreadMode === SPREAD;
      b.innerHTML = on ? '単ページ<span class="en"> Single</span>' : '見開き<span class="en"> Spreads</span>';
      b.title = on ? "1ページずつ表示します / Show one page at a time" : "見開きで表示します / Show two facing pages";
      b.setAttribute("aria-pressed", on ? "true" : "false");
    };
    b.addEventListener("click", () => {
      const v = app().pdfViewer;
      const page = v.currentPageNumber;
      v.spreadMode = v.spreadMode === SPREAD ? 0 : SPREAD;
      v.currentScaleValue = "auto";     // fit the page or the spread to the window
      v.currentPageNumber = page;       // stay on the same page
      localStorage.setItem("msn-review-spread", String(v.spreadMode));
      label();
    });
    app().initializedPromise.then(() => {
      app().eventBus.on("spreadmodechanged", label);
      label();
    });
    window.addEventListener("resize", () => {   // a window made narrow (or a tablet turned) goes back to single pages
      if (!wide() && app().pdfViewer && app().pdfViewer.spreadMode === SPREAD) { app().pdfViewer.spreadMode = 0; label(); }
    });
  }

  function start() {
    status = document.getElementById("reviewStatus");
    doneBtn = document.getElementById("reviewDoneButton");
    doneBtn.addEventListener("click", finish);
    document.getElementById("reviewHelpButton").addEventListener("click", () => showHelp(false));
    setupSpread();
    buildHelp();
    if (!reviewerName()) showHelp(true);   // the name is needed before the first save
    open();                                // load at once, while the reviewer reads the help
  }
  window.addEventListener("error", (e) => { if (box && !box.hidden) fail(e.error || e.message); });
  window.addEventListener("unhandledrejection", (e) => { if (box && !box.hidden) fail(e.reason); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
