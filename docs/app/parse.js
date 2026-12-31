// MSN review: files in, files out. Used by the home page (browser) and by tools/review.mjs (Node).
// In:  chapter files with paragraph ids, Word, plain text or Markdown, a two-column table; questions as CSV or TSV.
// Out: spreadsheet, Word with tracked changes, a report.
(function (root, make) { const X = make(root); if (typeof module !== "undefined" && module.exports) module.exports = X; else (root.MSN = root.MSN || {}).parse = X; })(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";
  const ROW = /^\[([A-Za-z0-9_.-]+)((?:\|[^|\]]*)+)\]\s?(.*)$/, MORE = /^\s+\|\s?(.*)$/, FOOT = /\[\^[^\]\s]+\]/g, NOTE = /^(fn|note|footnote)$/;
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36); };
  const clean = (s) => String(s || "").replace(FOOT, "").replace(/《\/?(傍|小見)》|\*/g, "").split("\n")[0].trim().slice(0, 80);
  const natural = (a, b) => a.localeCompare(b, "en", { numeric: true });

  // ---------- chapter files: [s12-b001|role] text, [s12-b001|page|role] text; more lines as "    | text" ----------
  function blocks(text) {
    const out = [], odd = []; let cur = null;
    text.replace(/^\uFEFF/, "").split(/\r?\n/).forEach((line, n) => {
      const m = ROW.exec(line);
      if (m) { const x = m[2].slice(1).split("|"); cur = { id: m[1], role: x[x.length - 1].trim(), p: x.length > 1 ? x[0].trim() : "", head: line.slice(0, line.length - m[3].length), lines: [m[3].trimEnd()], start: n, end: n }; out.push(cur); }
      else if (cur && MORE.test(line)) { cur.lines.push(MORE.exec(line)[1].trimEnd()); cur.end = n; }
      else { cur = null; if (line.trim() && !/^\s*(#|<!--|---)/.test(line)) odd.push([n + 1, line.trim()]); }
    });
    for (const b of out) b.text = b.lines.join("\n");
    return { blocks: out, odd };
  }
  const isBlocks = (t) => { const l = t.split(/\r?\n/).filter((x) => x.trim() && !/^\s*(#|\||<!--|---)/.test(x)); return l.length > 0 && l.filter((x) => ROW.test(x)).length > l.length * 0.6; };

  // ---------- plain text and Markdown ----------
  function plain(text) {
    const t = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim(), parts = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split("\n"), out = [];
    for (const p of parts) {
      let rest = p.replace(/\s+$/, ""), m; if (!rest.trim()) continue;
      while ((m = /^(#{1,6})\s+(.+)(?:\n|$)/.exec(rest))) { out.push({ role: "h" + m[1].length, text: m[2].trim() }); rest = rest.slice(m[0].length); }
      if (rest.trim()) out.push({ role: /^>/.test(rest) ? "quote" : /^([-*・•]|\d+[.)])\s/.test(rest) ? "list" : "body", text: rest.trim() });
    }
    return out;
  }

  // ---------- Word ----------
  async function unzip(buf) {
    const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength), files = {}; let e = b.length - 22;
    while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error("This is not a Word file (.docx).");
    let p = v.getUint32(e + 16, true); const n = v.getUint16(e + 10, true), dec = new TextDecoder();
    for (let i = 0; i < n; i++) {
      const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), name = dec.decode(b.subarray(p + 46, p + 46 + nl)), at = v.getUint32(p + 42, true), from = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true), raw = b.slice(from, from + size);
      files[name] = async () => dec.decode(how ? await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer() : raw);
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    return files;
  }
  const un = (s) => s.replace(/&#x([0-9a-f]+);|&#(\d+);|&(lt|gt|quot|apos|amp);/gi, (_, h, d, n) => (h ? String.fromCodePoint(parseInt(h, 16)) : d ? String.fromCodePoint(+d) : { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" }[n.toLowerCase()]));
  async function docx(buf) {
    const z = await unzip(buf); if (!z["word/document.xml"]) throw new Error("This is not a Word file (.docx).");
    const names = {}, notes = {}, out = [], on = (r, tag) => new RegExp(`<w:${tag}(?:\\s[^>]*)?/>`).test(r) && !new RegExp(`<w:${tag}\\s[^>]*w:val="(0|false|none)"`).test(r);
    for (const m of ((z["word/styles.xml"] && (await z["word/styles.xml"]())) || "").matchAll(/<w:style\s[^>]*w:styleId="([^"]+)"[\s\S]*?<w:name w:val="([^"]+)"/g)) names[m[1]] = m[2].toLowerCase();
    const para = (x) => {
      const pr = (/<w:pPr>[\s\S]*?<\/w:pPr>/.exec(x) || [""])[0], st = names[(/<w:pStyle w:val="([^"]+)"/.exec(pr) || [])[1]] || ""; let text = "", mode = "";
      const set = (m) => { if (m === mode) return; if (mode) text += mode === "*" ? "*" : "《/傍》"; mode = m; if (m) text += m === "*" ? "*" : "《傍》"; };
      for (const r of x.replace(pr, "").replace(/<w:del\s[\s\S]*?<\/w:del>/g, "").matchAll(/<w:r[\s>][\s\S]*?<\/w:r>/g)) {
        const rp = (/<w:rPr>[\s\S]*?<\/w:rPr>/.exec(r[0]) || [""])[0]; let s = "";
        for (const t of r[0].matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br(?:\s[^>]*)?\/>|<w:tab\/>|<w:footnoteReference\s[^>]*w:id="(\d+)"/g)) s += t[1] !== undefined ? un(t[1]) : t[2] ? `[^${t[2]}]` : t[0].startsWith("<w:tab") ? "\t" : /type="(page|column)"/.test(t[0]) ? "" : "\n";
        if (!s) continue; if (s.trim()) set(/<w:em w:val="(?!none)/.test(rp) ? "傍" : on(rp, "i") ? "*" : ""); text += s;
      }
      set(""); const h = /^heading (\d)/.exec(st); return { role: /^title$/.test(st) ? "h1" : h ? "h" + h[1] : /quote/.test(st) ? "quote" : /<w:numPr>/.test(pr) || /list/.test(st) ? "list" : "body", text: text.replace(/\*\*/g, "").replace(/《\/傍》《傍》/g, "").trim() };
    };
    for (const m of (await z["word/document.xml"]()).matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)) { const p = para(m[0]); if (p.text) out.push(p); }
    if (z["word/footnotes.xml"]) for (const m of (await z["word/footnotes.xml"]()).matchAll(/<w:footnote\s([^>]*)>([\s\S]*?)<\/w:footnote>/g)) if (!/w:type=/.test(m[1])) notes[/w:id="(\d+)"/.exec(m[1])[1]] = [...m[2].matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((x) => para(x[0]).text).join("\n").trim();
    const seen = []; for (const p of out) p.text = p.text.replace(/\[\^(\d+)\]/g, (_, id) => `[^${(seen.includes(id) ? seen : (seen.push(id), seen)).indexOf(id) + 1}]`);
    return out.concat(seen.map((id, i) => ({ role: "fn", n: String(i + 1), text: notes[id] || "" })).filter((x) => x.text));
  }

  // ---------- tables ----------
  function table(text) {
    const t = text.replace(/^\uFEFF/, ""), head = t.split("\n")[0], sep = head.includes("\t") ? "\t" : head.split(";").length > head.split(",").length ? ";" : ",", rows = []; let row = [], cell = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell && (sep !== "\t" || /^"(?:[^"]|"")*"(\t|\r?\n|$)/.test(t.slice(i)))) q = true;
      else if (c === sep) { row.push(cell); cell = ""; } else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some(Boolean));
  }
  // A column is known by its heading; without headings, by what is in it. A heading nobody knows is shown inside questions for the publisher, so nothing gets lost; reviewers never see it, because it may hold internal remarks.
  const NAMES = [["id", /^(id|no\.?|#|number|query( id)?|point|番号|编号|編號|nº|n\.?º?)$/], ["block", /^(block|block id|paragraph|para|segment|段落|位置)$/], ["pdf", /^pdf ?(page|p\.?|ページ|页)$/], ["page", /^(page|pages|p\.?|pp\.?|(printed |book )?page( no\.?| number)?|folio|ページ|頁|页|页码|página|pagina|pág\.?)$/],
    ["done", /^(decision|decided|final( wording| text)?|resolution|answer|answered|決定|最終|回答|决定|decisão)$/], ["to", /^(to|for|who|addressee|owner|asked|ask|asks|for whom|宛先|担当)$/], ["state", /^(status|state|open|settled|resolved|状態|状态)$/], ["level", /^(severity|level|priority|grade|importance|重要度|优先级|prioridade)$/],
    ["same", /^(group|same decision|グループ|组|組|grupo|그룹)$/], ["group", /^(section|chapter|lesson|章|課|课|seção|lição)$/], ["kind", /^(kind|type|category|topic|種類|类型|tipo)$/], ["src", /^(english( text)?|source( text)?|original( text)?|en|原文|英語|英文|inglês)$/],
    ["cur", /^(current( (text|wording|translation|ja|japanese|chinese|portuguese|korean|english))?|(the )?text( now)?|now|translation|japanese|chinese|portuguese|korean|ja|zh|pt|ko|今の訳|現在|訳|译文|现在的文字|texto atual|tradução)$/],
    ["options", /^(suggest(ion|ions|ed)?( (text|wording))?|options?|alternatives?|propos(ed|al)( (text|wording))?|recommend(ation|ed)?( (text|wording))?|案|提案|建议|sugestão|proposta)$/], ["choices", /^(choices?|answers to choose from|選択肢|选项|선택지|escolhas)$/],
    ["en", /^((question|query|note|point to decide) ?\(?(en|english|英語)\)?|english (question|note)|質問 ?[(（]?(英語|英|en)[)）]?)$/], ["why", /^(question|query|質問|问题|질문|pergunta|point to decide|what to decide)( ?[(（]?(ja|japanese|日本語|zh|chinese|中文|pt|portuguese|português|ko|korean|한국어)[)）]?)?$/], ["note", /^(notes?|comments?|issue|why|reason|メモ|コメント|说明|nota|motivo)$/]];
  const SETTLED = /^(settled|closed?|resolved|done|answered|fixed|applied|済|解決|已解决)/i, OPEN = /^(open|pending|unresolved|new|未)/i, PUB = /publisher|editor|owner|発行|編集|出版/i, REV = /review|reader|translator|native|校閲|校正|翻訳|査読|审阅|译者|revisor/i;
  function columns(rows, ids) {
    const w = Math.max(...rows.map((r) => r.length)), low = rows[0].map((c) => c.toLowerCase().replace(/[_\s]+/g, " ").replace(/[:：]$/, "").trim()), col = {}, extra = [], done = [], DONE = NAMES.find((n) => n[0] === "done")[1];
    for (const [n, re] of NAMES) { const i = low.findIndex((c, i) => re.test(c) && !Object.values(col).includes(i)); if (i >= 0) col[n] = i; }
    const head = Object.keys(col).length >= 2 && !rows[0].some((c) => ids.has(c)), body = head ? rows.slice(1) : rows;
    if ("note" in col) { if (!("why" in col || "en" in col)) col.why = col.note; delete col.note; }   // a note is the question only where no column is called that; otherwise it is internal
    if (!head) for (const k of Object.keys(col)) delete col[k]; else low.forEach((c, i) => { if (c && !Object.values(col).includes(i)) (DONE.test(c) ? done : extra).push([rows[0][i], i]); });
    const tests = { block: (c) => ids.has(c), state: (c) => c.length < 20 && (SETTLED.test(c) || OPEN.test(c)), to: (c) => c.length < 30 && (PUB.test(c) || REV.test(c)), level: (c) => /^[ABC]$/.test(c) }, all = [...Array(w).keys()], free = () => all.filter((i) => !Object.values(col).includes(i));
    for (const [n, t] of Object.entries(tests)) if (!(n in col)) for (const i of free()) { const c = body.map((r) => r[i]).filter(Boolean); if (c.length && (c.filter(t).length > c.length * 0.6 || (n === "to" && c.some(t) && new Set(c).size < 5 && c.every((x) => x.length < 30)))) { col[n] = i; const e = extra.findIndex((x) => x[1] === i); if (e >= 0) extra.splice(e, 1); break; } }
    if (!head) { const f = free(); ["kind", "src", "cur", "why"].forEach((n, k) => { if (f[k] !== undefined) col[n] = f[k]; }); }
    return { col, body, head, extra, done };
  }
  // o: { lang: language of the book, ids: Set of paragraph ids, offset: PDF page = printed page + offset, to: who answers when the file does not say, seen: Set, group }
  function questions(rows, o) {
    const seen = o.seen || new Set(), ids = o.ids || new Set(); if (!rows.length) return { questions: [], report: ["empty"] };
    const { col, body, head, extra, done } = columns(rows, ids), out = [], n = { done: 0, nobody: 0, nopage: 0 };
    for (const r of body) {
      const g = (k) => (k in col ? r[col[k]] || "" : ""); let why = g("why"), en = g("en"), level = g("level"), id = g("id"); const m = /^([ABC])\s*[:：]\s*/.exec(why); if (m) { level = m[1]; why = why.slice(m[0].length); }
      if (g("done") || done.some((d) => r[d[1]]) || SETTLED.test(g("state"))) { n.done++; continue; }
      const cur = g("cur"), src = g("src"); if (!(why || en || cur || src || g("options"))) continue;
      const to = PUB.test(g("to")) ? "publisher" : REV.test(g("to")) ? "reviewer" : g("to") ? "publisher" /* a name: somebody of ours */ : (n.nobody++, o.to || "publisher"); if (to === "publisher") { const x = extra.filter((e) => r[e[1]]).map((e) => e[0] + ": " + r[e[1]]); if (en) en = [en, ...x].join("\n"); else why = [why, ...x].filter(Boolean).join("\n"); }
      const pg = /\d+/.exec(g("pdf") || g("page")), block = g("block") || (ids.has(id) ? id : "");
      if (!id || id === block) id = (block || (pg ? "p" + pg[0] : "")) + "-q" + hash([g("kind"), src, cur, src || cur ? "" : why].join("|")); if (o.group) id = o.group + "-" + id; while (seen.has(id)) id += "x"; seen.add(id);
      const q = { id, to, level: /^(a|1|high|must|urgent|critical|高|重要|alta)/i.test(level) ? "A" : "", kind: [g("group"), g("same"), g("kind")].filter(Boolean).join("・"), why, cur, src, options: g("options").split(/\s*(?:\|\||｜)\s*/).filter((x) => x && x !== cur) }; if (en) q.en = en; if (g("choices")) q.choices = g("choices").split(/\s*(?:\|\||｜)\s*/).filter(Boolean);
      if (g("same")) q.group = g("same"); if (block) q.block = block; if (pg) q.page = Number(pg[0]) + (g("pdf") ? 0 : o.offset || 0); if (!pg && !block) n.nopage++; out.push(q);
    }
    const report = [`${out.length} open questions (${out.filter((q) => q.to === "reviewer").length} for reviewers, ${out.filter((q) => q.to === "publisher").length} for you)` + (n.done ? `, ${n.done} already decided and left out` : ""), "Columns " + (head ? "by heading: " : "by content: ") + Object.entries(col).sort((a, b) => a[1] - b[1]).map(([k, i]) => `${head ? rows[0][i] : i + 1} = ${{ cur: "current text", src: "original", why: "question", en: "question in English", choices: "answers to choose from", options: "suggestion", done: "decision", kind: "type", same: "one decision for all rows of the group", pdf: "PDF page", to: "for whom" }[k] || k}`).join(", ") + (extra.length ? `. Other columns (${extra.map((x) => x[0]).join(", ")}) are shown only to you, never to reviewers` : "")];
    const own = { ja: [/[\u3040-\u30ff]/, "Japanese"], zh: [/[\u4e00-\u9fff]/, "Chinese"], ko: [/[\uac00-\ud7af]/, "Korean"] }[(o.lang || "").slice(0, 2)], asked = out.filter((q) => q.to === "reviewer" && (q.why || q.en)), bare = (s) => (s || "").replace(/[「“"『][^」”"』]*[」”"』]/g, "");   // quoted words do not count
    const say = (l, what) => { if (l.length) report.push(`${l.length} of ${asked.length} questions for reviewers ${what}`); };
    if (own) { say(asked.filter((q) => !own[0].test(bare(q.why))), `are not in ${own[1]}`); say(asked.filter((q) => !q.en && own[0].test(bare(q.why))), 'have no English version (a column "Question (English)")'); }
    say(asked.filter((q) => ![q.why, q.en].some((s) => /[?？]|か。?$|吗。?$/.test((s || "").split("\n")[0]))), "do not ask anything: the first line should be one question");
    if (n.nobody && "to" in col) report.push(`${n.nobody} do not say who should answer`); if (n.nopage) report.push(`${n.nopage} have no page; they are shown at the start`);
    return { questions: out, report };
  }

  // ---------- one book out of its parts ----------
  const LEN = (s) => [...s].reduce((n, c) => n + (/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(c) ? 2.1 : 1), 0) + 1;
  // Pair two lists of paragraphs by their length and kind, when there is no other link between them.
  function pair(a, b) {
    if (a.length === b.length) return { pairs: a.map((_, i) => [[i], [i]]), sure: true };
    const A = a.map((x) => LEN(x.text)), B = b.map((x) => LEN(x.text)), k = A.reduce((x, y) => x + y, 0) / B.reduce((x, y) => x + y, 1), hd = (x) => /^h\d/.test(x.role), W = b.length + 1, D = new Float64Array((a.length + 1) * W).fill(1e18), P = new Uint8Array(D.length), moves = [[1, 1, 0], [1, 0, 6], [0, 1, 6], [2, 1, 2], [1, 2, 2]]; D[0] = 0;
    for (let i = 0; i <= a.length; i++) for (let j = 0; j <= b.length; j++) moves.forEach(([x, y, c], m) => {
      if (i < x || j < y) return; let la = 0, lb = 0; for (let s = 1; s <= x; s++) la += A[i - s]; for (let s = 1; s <= y; s++) lb += B[j - s] * k;
      if (x && y) c += (4 * Math.abs(la - lb)) / Math.sqrt(la + lb + 1) + (hd(a[i - 1]) === hd(b[j - 1]) ? 0 : 8); const d = D[(i - x) * W + j - y] + c; if (d < D[i * W + j]) { D[i * W + j] = d; P[i * W + j] = m; }
    });
    const pairs = []; for (let i = a.length, j = b.length; i || j; ) { const [x, y] = moves[P[i * W + j]]; pairs.unshift([[...Array(x).keys()].map((s) => i - x + s), [...Array(y).keys()].map((s) => j - y + s)]); i -= x; j -= y; }
    return { pairs, sure: false };
  }
  // A new version of the same text keeps the ids of its paragraphs, so that answers stay where they belong.
  function carry(old, now) {
    const count = (l) => l.reduce((m, b) => m.set(b.text, (m.get(b.text) || 0) + 1), new Map()), co = count(old), cn = count(now), where = new Map(old.map((b, i) => [b.text, i])), tail = [], prev = [], at = [];
    now.forEach((b, i) => { at[i] = co.get(b.text) === 1 && cn.get(b.text) === 1 ? where.get(b.text) : -1; if (at[i] < 0) return; let lo = 0, hi = tail.length; while (lo < hi) { const m = (lo + hi) >> 1; if (at[tail[m]] < at[i]) lo = m + 1; else hi = m; } prev[i] = tail[lo - 1] ?? -1; tail[lo] = i; });
    const keep = []; for (let i = tail.length ? tail[tail.length - 1] : -1; i >= 0; i = prev[i]) keep.unshift(i); keep.push(now.length); at[now.length] = old.length; let i = 0, j = 0; const used = new Set(old.map((b) => b.id));
    for (const k of keep) { while (i < k && j < at[k]) now[i++].id = old[j++].id; while (i < k) { let id = "n" + hash(now[i].text + i); while (used.has(id)) id += "x"; used.add(id); now[i++].id = id; } j = at[k]; if (k < now.length) { now[i++].id = old[j++].id; } }
  }
  function chapters(list) {
    const top = ["h1", "chapter", "chap", "title", "part"], cut = list.some((b) => top.includes(b.role)) ? (b) => top.includes(b.role) : list.some((b) => b.role === "h2") ? (b) => b.role === "h2" : () => false, out = [], notes = list.filter((b) => b.role === "fn" && b.n);
    for (const b of list) { if (notes.includes(b)) continue; if (!out.length || (cut(b) && out[out.length - 1].blocks.some((x) => !cut(x)))) out.push({ id: "", title: "", blocks: [] }); out[out.length - 1].blocks.push(b); }
    out.forEach((c, i) => { c.id = "c" + (i + 1); const h = c.blocks.find((b) => cut(b)) || c.blocks[0]; c.title = clean(h.text); c.title_src = clean(h.src); for (const m of c.blocks.flatMap((b) => b.text.match(FOOT) || [])) { const f = notes.find((x) => `[^${x.n}]` === m); if (f && !f.used) { f.used = 1; c.blocks.push(f); } } });
    for (const f of notes) { if (!f.used) out[out.length - 1].blocks.push(f); delete f.used; } return out;
  }
  // files: [{ name, data: string | ArrayBuffer }]; kind is told from the name and what is inside.
  async function read(file) {
    const text = typeof file.data === "string"; if (/\.docx$/i.test(file.name)) return { kind: "paras", list: await docx(file.data) };
    if (/\.(doc|pages|odt|rtf)$/i.test(file.name)) throw new Error(`${file.name}: save it as Word (.docx) first.`); const s = text ? file.data : new TextDecoder().decode(file.data);
    if (isBlocks(s)) return Object.assign({ kind: "blocks" }, blocks(s)); if (/\.(csv|tsv)$/i.test(file.name)) return { kind: "table", rows: table(s) }; return { kind: "paras", list: plain(s) };
  }
  // text and src: arrays of files. old: the version on the server, if any.
  async function book({ text, src, scripture, lang, src_lang, old }) {
    const report = [], T = [], O = [], sort = (l) => (l || []).slice().sort((a, b) => natural(a.name, b.name)); for (const x of sort(text)) T.push([x.name, await read(x)]); for (const x of sort(src)) O.push([x.name, await read(x)]);
    if (!T.length) throw new Error("Choose the text to review."); let list, chs; const kinds = new Set(T.map((x) => x[1].kind)); if (kinds.size > 1) throw new Error("Choose files of one kind for the text."); const kind = [...kinds][0];
    if (kind === "blocks") {
      const en = new Map(O.flatMap((x) => (x[1].blocks || []).map((b) => [b.id, b]))), seen = new Set(); chs = [];
      for (const [name, x] of T) {
        const out = []; for (const b of x.blocks) { if (seen.has(b.id)) throw new Error(`${name}: ${b.id} appears twice.`); seen.add(b.id); const e = en.get(b.id) || {}, n = /-n(\d+)/.exec(b.id), r = { id: b.id, role: n && !NOTE.test(b.role) ? "fn" : b.role, text: b.text, src: e.text || "", p: e.p || b.p }; if (n) r.n = n[1]; out.push(r); }
        report.push(`${name}: ${out.length} paragraphs` + (O.length ? `, ${out.filter((b) => !b.src).length} without the original` : "")); for (const [n, l] of x.odd.slice(0, 5)) report.push(`! ${name}, line ${n} was not understood and is left out: ${l.slice(0, 60)}`); if (x.odd.length > 5) report.push(`! and ${x.odd.length - 5} more such lines`);
        if (out.length) { const id = (/^(.*?)-[bn]\d/.exec(out[0].id) || [, name.replace(/\.\w+$/, "")])[1], h = out.find((b) => /^(chap|chapter|title|h1|part)$/.test(b.role)) || out.find((b) => /^(chapsub|h2)$/.test(b.role)) || out[0]; const same = chs.find((c) => c.id === id); if (same) same.blocks.push(...out); else chs.push({ id, title: clean(h.text), title_src: clean(h.src), blocks: out }); }
      }
    } else {
      if (kind === "table") {
        list = T.flatMap(([name, { rows }]) => { const { col, body, head } = columns(rows, new Set()), t = head && "cur" in col ? col.cur : 1, s = head && "src" in col ? col.src : 0; if (head && !("cur" in col)) throw new Error(`${name}: name the columns "Original" and "Translation".`); report.push(`${name}: original = column ${s + 1}, text = column ${t + 1}`); return body.filter((r) => r[t] || r[s]).map((r) => ({ role: ("kind" in col && r[col.kind]) || "body", text: r[t] || "", src: r[s] || "", p: "page" in col ? r[col.page] : "" })); });
      } else {
        list = T.flatMap((x) => x[1].list); const s = O.flatMap((x) => x[1].list || []);
        if (s.length) { const m = (l) => l.filter((b) => b.role !== "fn"), a = m(list), b = m(s), { pairs, sure } = pair(a, b); for (const [x, y] of pairs) if (x.length) { a[x[0]].src = y.map((i) => b[i].text).join("\n"); } for (const n of list) if (n.role === "fn") n.src = (s.find((x) => x.role === "fn" && x.n === n.n) || {}).text || ""; report.push(sure ? `The original has the same number of paragraphs (${b.length}); they are paired one to one.` : `! The text has ${a.length} paragraphs, the original ${b.length}. They were paired by length. Look through a chapter before you send the link.`); }
      }
      if (!list.length) throw new Error("There is no text in the file."); const before = old && old.chapters ? old.chapters.flatMap((c) => c.blocks) : null; if (before) carry(before, list); else list.forEach((b, i) => { b.id = "b" + String(i + 1).padStart(4, "0"); }); chs = chapters(list); report.push(`${list.length} paragraphs in ${chs.length} chapter${chs.length > 1 ? "s" : ""}`);
    }
    const all = chs.flatMap((c) => c.blocks), byId = new Map(all.map((b) => [b.id, b])); let locked = 0, missing = 0;
    for (const x of scripture || []) for (const r of table(typeof x.data === "string" ? x.data : new TextDecoder().decode(x.data))) {
      const b = byId.get(r.find((c) => byId.has(c))), quotes = new Set(r.flatMap((c) => [...c.matchAll(/「([^「」]{6,})」|“([^“”]{12,})”/g)].map((m) => m[1] || m[2])));
      if (b) for (const s of quotes) if (b.text.includes(s)) { b.lock = b.lock || []; if (!b.lock.includes(s)) { b.lock.push(s); locked++; } } else { missing++; report.push(`! ${b.id}: this Bible text is not word for word in the paragraph: ${s.slice(0, 30)}…`); }
    }
    if ((scripture || []).length) report.push(`Bible quotations: ${locked} protected, ${missing} not found word for word`); for (const b of all) for (const k of ["src", "p"]) if (!b[k]) delete b[k];
    return { book: { format: 2, lang: lang || "ja", src_lang: src_lang || "en", chapters: chs }, report };
  }

  // ---------- out: spreadsheet ----------
  const WHAT = { edit: "edit", fix: "edit", comment: "comment", answer: "answer", "chapter done": "chapter finished", "book done": "book finished" }, ANS = { ok: "fine as it is", use: "use the suggestion", edit: "edited the text", own: "own wording", choice: "chose", write: "written answer", skip: "not sure" };
  function csv(items) {
    const cell = (s) => { s = String(s ?? ""); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };   // never let a sheet run a comment as a formula
    const rows = [["place", "chapter", "reviewer", "what", "question", "answer", "before", "after", "note", "wants a reply", "reply", "status", "date"]];
    for (const i of items) rows.push([i.label || i.block, i.where || i.chapter || "", i.reviewer, WHAT[i.what] || i.what, i.question, ANS[i.answer] || i.answer, i.base || i.quote, i.text, [i.note, i.whole ? `the same in the whole book: ${i.whole.from} → ${i.whole.to}` : ""].filter(Boolean).join("\n"), i.wants ? "yes" : "", i.reply, i.status, new Date(i.at).toISOString().slice(0, 16).replace("T", " ")]);
    return "\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
  }

  // ---------- out: Word with tracked changes ----------
  function zip(files) {
    const enc = new TextEncoder(), T = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; }), crc = (b) => { let c = ~0; for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; }, parts = [], dir = []; let at = 0;
    for (const [name, s] of Object.entries(files)) { const n = enc.encode(name), d = enc.encode(s), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), sum = crc(d); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x21, true); h.setUint32(14, sum, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 0x21, true); c.setUint32(16, sum, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true); c.setUint32(42, at, true); parts.push(new Uint8Array(h.buffer), n, d); dir.push(new Uint8Array(c.buffer), n); at += 30 + n.length + d.length; }
    const e = new DataView(new ArrayBuffer(22)), size = dir.reduce((n, x) => n + x.length, 0), k = Object.keys(files).length; e.setUint32(0, 0x06054b50, true); e.setUint16(8, k, true); e.setUint16(10, k, true); e.setUint32(12, size, true); e.setUint32(16, at, true); const all = parts.concat(dir, [new Uint8Array(e.buffer)]), out = new Uint8Array(at + size + 22); let p = 0; for (const x of all) { out.set(x, p); p += x.length; } return out;
  }
  // book: format 2; items: everybody's; diff: MSN.store.diff. When two people changed one paragraph, the first is tracked and the others stand in comments.
  function word(book, items, title, diff) {
    const x = (s) => String(s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), iso = (n) => new Date(n || 0).toISOString().slice(0, 19) + "Z", comments = []; let rev = 1;
    // the small marks become formatting; state runs on across tracked pieces
    const runs = (s, st, del) => { let out = ""; for (const t of s.split(/(《\/?(?:傍|小見)》|\*|\[\^[^\]\s]+\]|\n|\t)/)) { if (!t) continue; if (/^《/.test(t)) { st[t[1] === "/" ? t[2] : t[1]] = t[1] !== "/"; continue; } if (t === "*") { st.i = !st.i; continue; } const pr = (st.小 ? "<w:b/>" : "") + (st.i ? "<w:i/>" : "") + (st.傍 ? '<w:em w:val="dot"/>' : "") + (/^\[\^/.test(t) ? '<w:vertAlign w:val="superscript"/>' : ""), tag = del ? "w:delText" : "w:t"; out += `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ""}${t === "\n" ? "<w:br/>" : t === "\t" ? "<w:tab/>" : `<${tag} xml:space="preserve">${x(/^\[\^/.test(t) ? t.slice(2, -1) : t)}</${tag}>`}</w:r>`; } return out; };
    const note = (who, at, text) => { comments.push(`<w:comment w:id="${comments.length}" w:author="${x(who)}" w:date="${iso(at)}" w:initials="${x([...who][0])}">${text.split("\n").map((l) => `<w:p><w:r><w:t xml:space="preserve">${x(l)}</w:t></w:r></w:p>`).join("")}</w:comment>`); return comments.length - 1; };
    const live = items.filter((i) => !i.gone), style = (r) => (/^(chap|chapter|title|h1|part)$/.test(r) ? "Heading1" : /^(h2|chapsub|sub|section)$/.test(r) ? "Heading2" : /^h[3-6]$/.test(r) ? "Heading3" : /quote|poem|verse|^bq/.test(r) ? "Quote" : ""); let body = "";
    const used = new Set(); for (const c of book.chapters) for (const b of c.blocks) {
      const mine = live.filter((i) => i.block === b.id && !/done$/.test(i.what)), eds = mine.filter((i) => i.what === "edit" && i.base === b.text && i.status !== "declined").sort((p, q) => (q.status === "accepted") - (p.status === "accepted") || p.at - q.at), e = eds[0], ids = []; mine.forEach((i) => used.add(i)); let inner = "";
      if (e) { const a = {}, z = {}, w = `w:author="${x(e.reviewer)}" w:date="${iso(e.at)}"`; for (const d of diff(b.text, e.text, book.lang, /(《\/?(?:傍|小見)》|\[\^[^\]\s]+\])/)) { if (d.t === "=") { inner += runs(d.s, z); runs(d.s, a); } else if (d.t === "-") { const r = runs(d.s, a, true); if (r) inner += `<w:del w:id="${rev++}" ${w}>${r}</w:del>`; } else { const r = runs(d.s, z); if (r) inner += `<w:ins w:id="${rev++}" ${w}>${r}</w:ins>`; } } } else inner = runs(b.text, {});
      for (const i of mine) if (i !== e || i.note || i.whole) { const s = [i.what === "answer" ? `Question: ${i.question}\nAnswer: ${ANS[i.answer] || i.answer}` : i.what === "edit" && i !== e ? (i.base === b.text ? (i.status === "declined" ? "Not used: " : "Also suggests: ") : "Edit to an earlier version: ") + i.text : "", i.quote ? `“${i.quote}”` : "", i.what === "answer" && i.text ? i.text : "", i.note, i.whole ? `The same in the whole book: ${i.whole.from} → ${i.whole.to}` : "", i.wants && !i.reply ? "(would like a reply)" : "", i.reply ? "Reply: " + i.reply : ""].filter(Boolean).join("\n"); if (s) ids.push(note(i.reviewer, i.at, s)); }
      const st = style(b.role); body += `<w:p>${st ? `<w:pPr><w:pStyle w:val="${st}"/></w:pPr>` : ""}${ids.map((i) => `<w:commentRangeStart w:id="${i}"/>`).join("")}${b.n && NOTE.test(b.role) ? runs(`[^${b.n}] `, {}) : ""}${inner}${ids.map((i) => `<w:commentRangeEnd w:id="${i}"/><w:r><w:commentReference w:id="${i}"/></w:r>`).join("")}</w:p>`;
    }
    const lost = live.filter((i) => !used.has(i) && !/done$/.test(i.what)); if (lost.length) body += `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${runs("Not tied to a paragraph", {})}</w:p>` + lost.map((i) => `<w:p>${runs([i.reviewer, i.question, ANS[i.answer] || i.answer, i.text, i.note].filter(Boolean).join(" — ").replace(/\*/g, "＊"), {})}</w:p>`).join("");
    const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", ct = "application/vnd.openxmlformats-officedocument.wordprocessingml.", hs = (n, sz) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${sz}"/></w:rPr></w:style>`;
    return zip({
      "[Content_Types].xml": `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${ct}document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${ct}styles+xml"/><Override PartName="/word/comments.xml" ContentType="${ct}comments+xml"/></Types>`,
      "_rels/.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
      "word/_rels/document.xml.rels": `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="r2" Type="${rel}/comments" Target="comments.xml"/></Relationships>`,
      "word/document.xml": `${H}<w:document ${ns}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
      "word/comments.xml": `${H}<w:comments ${ns}>${comments.join("")}</w:comments>`,
      "word/styles.xml": `${H}<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/><w:lang w:val="en-US" w:eastAsia="${{ ja: "ja-JP", zh: "zh-CN", ko: "ko-KR" }[book.lang] || "ja-JP"}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${hs(1, 32)}${hs(2, 26)}${hs(3, 23)}<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="567"/></w:pPr></w:style></w:styles>`,
    });
  }
  // where each item belongs, for people: chapter and printed page, or PDF page
  function label(items, book, tags) { const at = new Map(), l = book ? book.chapters.flatMap((c) => c.blocks.map((b) => [b, c])) : []; l.forEach(([b, c], n) => at.set(b.id, { n, where: c.title, label: b.p ? "p. " + b.p : b.id })); return items.map((i) => { const x = at.get(i.block), p = i.page || +(/^p\.(\d+)/.exec(i.block || "") || [])[1]; return Object.assign({}, i, x || (p ? { n: p, label: "p. " + ((tags && tags[p - 1]) || p) } : { n: 1e9 })); }).sort((a, b) => a.n - b.n || a.at - b.at); }

  return { blocks, isBlocks, plain, docx, table, questions, book, pair, carry, csv, word, label, unzip, hash, ANS };
});
