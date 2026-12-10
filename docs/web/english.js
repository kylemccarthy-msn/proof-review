// MSN proof review: optional English panel.
// Shown only when the book's server row names an English file. The reviewer selects words (or just
// reads); the panel shows the English chapter with the matching paragraph marked and scrolled into view.
(function () {
  "use strict";
  let data = null, loading = null, panel, body, btn, open = false, lastKey = "";

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  async function load() {
    if (data) return data;
    if (loading) return loading;
    const R = window.MSNReview;
    loading = (async () => {
      let j;
      if (R.testEn) j = { ok: true, data: await (await fetch(R.testEn)).text() };
      else j = await (await fetch(R.endpoint + "?b=" + encodeURIComponent(R.book) + "&k=" + encodeURIComponent(R.key) + "&part=english")).json();
      if (!j.ok) throw new Error(j.error || "load failed");
      data = JSON.parse(j.data);
      return data;
    })();
    try { return await loading; } finally { loading = null; }
  }

  // Where is the reader? The selection if there is one, else a point a third of the way down the view.
  function readingPoint() {
    const sel = window.getSelection();
    let rect = null, pageEl = null;
    if (sel && !sel.isCollapsed && sel.rangeCount) {
      const n = sel.getRangeAt(0).startContainer;
      pageEl = (n.nodeType === 1 ? n : n.parentElement)?.closest(".page");
      if (pageEl) rect = sel.getRangeAt(0).getBoundingClientRect();
    }
    if (!pageEl) {
      const c = document.getElementById("viewerContainer").getBoundingClientRect();
      const x = c.left + c.width / 2, y = c.top + c.height * 0.33;
      for (const p of document.querySelectorAll("#viewer .page")) {
        const r = p.getBoundingClientRect();
        if (r.top <= y && r.bottom >= y) { pageEl = p; rect = { top: y }; break; }
      }
      if (!pageEl) return null;
    }
    const pr = pageEl.getBoundingClientRect();
    const num = +pageEl.dataset.pageNumber;
    const view = window.PDFViewerApplication.pdfViewer.getPageView(num - 1);
    const hPts = view.pdfPage ? view.pdfPage.view[3] - view.pdfPage.view[1] : 595;
    return { p: num, y: (rect.top - pr.top) / pr.height * hPts };
  }

  function blockAt(pt) {
    let best = null;
    for (const b of data.blocks) {
      if (b.p < pt.p || (b.p === pt.p && b.y <= pt.y + 4)) best = b; else break;
    }
    return best || data.blocks[0];
  }

  function render(b) {
    const k = b.ch + ":" + b.en.join(",");
    if (k === lastKey) return;
    lastKey = k;
    const paras = data.chapters[b.ch] || [];
    body.textContent = "";
    let first = null, page = null;
    paras.forEach((p, i) => {
      if (p.p !== page) { page = p.p; body.appendChild(el("div", "pg", "p. " + p.p)); }
      const e = el(p.h ? "h4" : "p", null, p.t);
      if (b.en.includes(i)) { e.className = "match"; if (!first) first = e; }
      body.appendChild(e);
    });
    if (first) first.scrollIntoView({ block: "center" });
  }

  let timer;
  function update() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!open) return;
      try {
        await load();
        const pt = readingPoint();
        if (pt) render(blockAt(pt));
      } catch (e) {
        body.textContent = ""; body.appendChild(el("p", "err", window.MSNReview.T("英語原文を読み込めませんでした。", "The English could not be loaded.") + " " + e.message));
      }
    }, 250);
  }

  function toggle(force) {
    open = force != null ? force : !open;
    panel.hidden = !open; btn.classList.toggle("toggled", open);
    document.body.classList.toggle("englishOpen", open);
    const v = window.PDFViewerApplication.pdfViewer;   // refit the page to the narrower (or wider) view
    if (v && /^(auto|page-width|page-fit)$/.test(v.currentScaleValue)) v.currentScaleValue = v.currentScaleValue;
    if (open) {
      if (!data) { body.textContent = ""; body.appendChild(el("p", "note", window.MSNReview.T("読み込み中…", "Loading…"))); }
      lastKey = ""; update();
    }
  }

  document.addEventListener("msn-english-available", () => {
    const T = window.MSNReview.T;
    btn = el("button", "reviewButton", null);
    btn.id = "reviewEnglishButton"; btn.type = "button"; btn.title = T("英語原文と比べる", "Compare with the English");
    btn.innerHTML = '英語<span class="en"> English</span>';
    const g = document.getElementById("reviewGroup");
    g.insertBefore(btn, document.getElementById("reviewDoneButton"));
    btn.addEventListener("click", () => toggle());

    panel = el("aside", null, null); panel.id = "reviewEnglish"; panel.hidden = true;
    const head = el("div", "head", null);
    head.appendChild(el("span", "title", T("英語原文", "English original")));
    const x = el("button", "close", "×"); x.type = "button"; x.title = T("閉じる", "Close");
    x.addEventListener("click", () => toggle(false));
    head.appendChild(x);
    panel.appendChild(head);
    panel.appendChild(el("p", "hint", T("文字を選ぶか、ページを読み進めると、対応する英文に印が付きます。参考用です。", "Select words, or just read on: the matching English is marked. For reference only.")));
    body = el("div", "body", null); panel.appendChild(body);
    document.body.appendChild(panel);

    document.addEventListener("selectionchange", update);
    document.getElementById("viewerContainer").addEventListener("scroll", update, { passive: true });

    const li = document.createElement("li");
    li.innerHTML = '本文と英語原文を比べたいときは、右上の <b>英語</b> ボタンで原文を表示できます（参考用）。<span class="en">To compare with the English, press English at the top right (for reference only).</span>';
    const ol = document.querySelector("#reviewHelp ol");
    if (ol && ol.children.length > 3) ol.insertBefore(li, ol.children[3]);
  });
})();
