#!/usr/bin/env python3
"""Split `pdftotext -layout` output of an English book (pages marked '===== English book p.N =====')
into paragraphs: drops running heads and folios, joins hyphenated line ends, starts a paragraph at a
first-line indent, after a blank line, or where the indent level changes (block quotes, headings)."""
import re, sys, json, collections

PAGE = re.compile(r"^===== English book p\.(\d+) =====")

def pages(text):
    cur, num = [], None
    for line in text.splitlines():
        m = PAGE.match(line)
        if m:
            if num is not None: yield num, cur
            num, cur = int(m.group(1)), []
        else:
            cur.append(line.rstrip())
    if num is not None: yield num, cur

WORDS = None
def words():
    global WORDS
    if WORDS is None:
        try: WORDS = {w.strip().upper() for w in open("/usr/share/dict/words")}
        except OSError: WORDS = set()
    return WORDS

def is_heading(s):
    letters = [c for c in s if c.isalpha()]
    return len(letters) >= 3 and all(c.isupper() for c in letters) and len(s) < 70

def fix_heading(s):
    """Letter-spaced caps ('THE NA R R ATI V E') -> 'THE NARRATIVE': fewest dictionary words."""
    toks = s.split(); W = words(); n = len(toks)
    best = [(0, [])] + [None] * n
    for i in range(1, n + 1):
        for j in range(max(0, i - 8), i):
            w = "".join(toks[j:i]); core = re.sub(r"[^A-Z’']", "", w.upper())
            ok = i - j == 1 or core in W or core.rstrip("S") in W or core.rstrip("’S") in W
            if ok and best[j] is not None and (best[i] is None or best[j][0] + 1 < best[i][0]):
                best[i] = (best[j][0] + 1, best[j][1] + [w])
    return " ".join(best[n][1]) if best[n] else s

def ind(l): return len(l) - len(l.lstrip(" "))

def paragraphs(text):
    out = []          # [{page, text}]
    cur = None; prev_kind = None
    for num, lines in pages(text):
        body = list(lines)
        # running head: first non-blank line if short and followed later by text
        nb = [i for i, l in enumerate(body) if l.strip()]
        if not nb: continue
        if len(nb) > 1 and len(body[nb[0]].strip()) < 60 and not body[nb[0]].strip().endswith("."):
            body[nb[0]] = ""
        # folio: last non-blank line that is a number
        nb = [i for i, l in enumerate(body) if l.strip()]
        if nb and re.fullmatch(r"\d+", body[nb[-1]].strip()): body[nb[-1]] = ""
        texts = [l for l in body if l.strip()]
        if not texts: continue
        base = collections.Counter(ind(l) for l in texts).most_common(1)[0][0]
        blank = False; started = False   # blank lines above the page's first text line don't break a paragraph
        for l in body:
            if not l.strip():
                blank = started; continue
            started = True
            s = l.strip()
            if is_heading(s):
                if cur: out.append(cur)
                out.append({"page": num, "text": fix_heading(s), "heading": True})
                cur = None; prev_kind = "heading"; blank = False; continue
            d = ind(l) - base
            kind = "body" if d <= 1 else ("first" if d >= 5 else "quote")
            new = (cur is None or blank or kind == "first"
                   or (kind == "quote" and prev_kind != "quote")
                   or (kind == "body" and prev_kind == "quote"))
            if kind == "first": kind = "body"
            if new:
                if cur: out.append(cur)
                cur = {"page": num, "text": s}
            else:
                t = cur["text"]
                if re.search(r"[A-Za-z]-$", t) and s[:1].islower():
                    cur["text"] = t[:-1] + s
                else:
                    cur["text"] = t + " " + s
            prev_kind = kind; blank = False
    if cur: out.append(cur)
    for p in out:
        p["text"] = re.sub(r"\s+", " ", p["text"]).replace("( ", "(").strip()
    return [p for p in out if p["text"]]

if __name__ == "__main__":
    ps = paragraphs(open(sys.argv[1], encoding="utf-8").read())
    if len(sys.argv) > 2 and sys.argv[2] == "--json": print(json.dumps(ps, ensure_ascii=False, indent=0))
    else:
        for i, p in enumerate(ps): print(i, p["page"], p["text"][:110])
