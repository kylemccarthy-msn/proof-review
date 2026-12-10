#!/usr/bin/env python3
"""Build the English-panel data for the review page.

  python3 build_english_panel.py --ja ja.json --en-dir english/ --proof proof.pdf --out english_panel.json

ja.json   : [{"ch": "ch03", "text": "…"}, …]  the Japanese paragraphs in book order (empty ones are skipped)
en-dir    : one `pdftotext -layout` file per chapter, named <ch>.txt, pages marked '===== English book p.N ====='
proof.pdf : the single-page proof the reviewers see

Output (served to the page only with the book's key; never put it in the public repo):
  {"chapters": {ch: [{"t": text, "p": English page, "h": 1 if heading}]},
   "blocks": [{"ch": ch, "p": PDF page (1-based), "y": top in PDF points from the page top, "en": [i, …]}]}
Each Japanese paragraph is matched to English paragraphs by a length + anchor alignment (verse references,
headings, Latin words); each is placed in the proof by finding its opening characters in the PDF text.
"""
import argparse, json, math, re, sys, os, unicodedata
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from en_paragraphs import paragraphs

def is_ja_heading(t):
    t = t.strip()
    return len(t) <= 30 and not re.search(r"[。．.!?！？」』]$", t)

REF = re.compile(r"(\d+)\s*[:：]\s*(\d+)")
def refs(t): return set(m.group(0).replace(" ", "").replace("：", ":") for m in REF.finditer(t))
LAT = re.compile(r"[A-Za-z]{4,}")
def latin(t): return set(w.lower() for w in LAT.findall(t))

def align(ja, en):
    """ja, en: lists of dicts with 'text' (+ 'heading'). Returns, per ja item, a list of en indices."""
    J = sum(len(x["text"]) for x in ja if not x["heading"]) or 1
    E = sum(len(x["text"]) for x in en if not x["heading"]) or 1
    r = J / E
    jr = [refs(x["text"]) for x in ja]; er = [refs(x["text"]) for x in en]
    jl = [latin(x["text"]) for x in ja]; el = [latin(x["text"]) for x in en]
    def cost(js, es):
        if not js or not es: return 4.0
        jh = any(ja[i]["heading"] for i in js); eh = any(en[k]["heading"] for k in es)
        if len(js) > 1 and jh or len(es) > 1 and eh: return 99
        a = sum(len(ja[i]["text"]) for i in js); b = sum(len(en[k]["text"]) for k in es) * r
        c = abs(math.log((a + 20) / (b + 20))) * 2.0
        if jh != eh: c += 3.0
        elif jh and eh: c -= 0.5
        R1 = set().union(*(jr[i] for i in js)); R2 = set().union(*(er[k] for k in es))
        if R1 or R2: c -= 2.0 * len(R1 & R2) / max(1, len(R1 | R2)) - (0.8 if (R1 and R2 and not R1 & R2) else 0)
        L1 = set().union(*(jl[i] for i in js)); L2 = set().union(*(el[k] for k in es))
        if L1: c -= 1.0 * len(L1 & L2) / len(L1)
        return c + 0.6 * (len(js) + len(es) - 2)
    n, m = len(ja), len(en)
    INF = float("inf")
    D = [[INF] * (m + 1) for _ in range(n + 1)]; B = [[None] * (m + 1) for _ in range(n + 1)]
    D[0][0] = 0
    moves = [(1, 1), (1, 2), (2, 1), (1, 0), (0, 1), (1, 3), (3, 1), (2, 2)]
    for i in range(n + 1):
        for k in range(m + 1):
            if D[i][k] == INF: continue
            for di, dk in moves:
                a, b = i + di, k + dk
                if a > n or b > m: continue
                c = D[i][k] + cost(list(range(i, a)), list(range(k, b)))
                if c < D[a][b]: D[a][b] = c; B[a][b] = (i, k)
    out = [[] for _ in ja]; i, k = n, m
    while (i, k) != (0, 0):
        pi, pk = B[i][k]
        for x in range(pi, i): out[x] = list(range(pk, k))
        i, k = pi, pk
    # a Japanese paragraph with no English of its own shows its nearest neighbour's
    for x in range(len(out)):
        if not out[x]:
            near = next((out[y] for d in range(1, len(out)) for y in (x - d, x + d) if 0 <= y < len(out) and out[y]), [])
            out[x] = [min(near)] if near else []
    return out

def norm(s):
    s = unicodedata.normalize("NFKC", s)
    return re.sub(r"[\s　]", "", s)

def pdf_stream(pdf):
    import pdfplumber
    chars, where = [], []
    with pdfplumber.open(pdf) as doc:
        for pno, page in enumerate(doc.pages, 1):
            for line in page.extract_text_lines(return_chars=True):
                for ch in line["chars"]:
                    t = norm(ch["text"])
                    for c in t:
                        chars.append(c); where.append((pno, round(line["top"], 1)))
    return "".join(chars), where

def locate(blocks, pdf):
    text, where = pdf_stream(pdf)
    pos = 0; res = []
    for b in blocks:
        t = norm(b["text"]); found = None
        for off in (0, 6, 14, 25, 40, 60):
            probe = t[off:off + 10]
            if len(probe) < 6: break
            k = text.find(probe, pos, pos + 20000)
            if k >= 0: found = max(pos, k - off); break
        if found is None:
            res.append(None); continue
        res.append(where[found]); pos = found + max(1, min(len(t), 10))
    # fill the misses from the previous located paragraph
    last = (1, 0)
    for i, r in enumerate(res):
        if r is None: res[i] = last
        else: last = r
    return res

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ja", required=True); ap.add_argument("--en-dir", required=True)
    ap.add_argument("--proof", required=True); ap.add_argument("--out", required=True)
    ap.add_argument("--report")
    a = ap.parse_args()
    ja = [x for x in json.load(open(a.ja, encoding="utf-8")) if x["text"].strip()]
    for x in ja: x["heading"] = is_ja_heading(x["text"])
    chapters, blocks = {}, []
    order = []
    for x in ja:
        if x["ch"] not in order: order.append(x["ch"])
    report = []
    for ch in order:
        f = os.path.join(a.en_dir, ch + ".txt")
        if not os.path.exists(f): continue
        en = [{"text": p["text"], "page": p["page"], "heading": bool(p.get("heading"))} for p in paragraphs(open(f, encoding="utf-8").read())]
        # merge consecutive English heading lines (a heading broken over two lines)
        merged = []
        for p in en:
            if p["heading"] and merged and merged[-1]["heading"] and merged[-1]["page"] == p["page"]:
                merged[-1]["text"] += " " + p["text"]
            else: merged.append(dict(p))
        en = merged
        chapters[ch] = [dict(t=p["text"], p=p["page"], **({"h": 1} if p["heading"] else {})) for p in en]
        jas = [x for x in ja if x["ch"] == ch]
        m = align(jas, en)
        for x, e in zip(jas, m):
            blocks.append({"ch": ch, "en": e, "_t": x["text"]})
            report.append(f"{ch}\t{x['text'][:40]}\t{' | '.join(en[k]['text'][:60] for k in e)}")
    locs = locate([{"text": b["_t"]} for b in blocks], a.proof)
    for b, (p, y) in zip(blocks, locs):
        b["p"], b["y"] = p, y; del b["_t"]
    json.dump({"chapters": chapters, "blocks": blocks}, open(a.out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    if a.report: open(a.report, "w", encoding="utf-8").write("\n".join(report) + "\n")
    print(f"{len(blocks)} Japanese paragraphs, {sum(len(v) for v in chapters.values())} English, {os.path.getsize(a.out)//1024} KB")

if __name__ == "__main__":
    main()
