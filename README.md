# MSN proof review

A web page where a reviewer marks up a book proof (highlight + comment) on a computer, tablet or phone. No app, no account. Every note saves to the publisher's Google account a few seconds after it is made; the 「完了 Done」 button only tells the publisher the review is finished (email).

- **Page** (`docs/`): Mozilla's pdf.js viewer v6.5.438 (Apache-2.0, `docs/LICENSE`) plus `web/review.js`, `web/review.css`, `web/config.js`, and a Done button and help in `web/viewer.html`. Japanese menus by default (`&lang=en` for English).
- **Server** (`apps-script/`): a Google Apps Script web app in the publisher's account. It serves the proof from Drive only to links with the book's key, and writes:
  - Sheet "MSN proof review (notes)": tab **Notes** (one row per note: page, marked words, line, note), tab **Reviewers** (last save, count, done time, latest PDF), tab **Books** (one row per book).
  - Drive folder "MSN proof review (returned PDFs)/<book>": each reviewer's latest annotated PDF (overwritten in place).
- **Results are read** from the Notes tab (Sheets connector), or from the PDF with `extract_pdf_comments.py <pdf> --folio-offset N` (kept with the publisher's book tools).

## Single page / spread
A 「見開き Spreads」 button shows two facing pages as in the printed book (page 1 alone as a right-hand page, then 2|3, 4|5 …; pdf.js SpreadMode.EVEN); pressed again (「単ページ Single」) it goes back to one page at a time. Each computer or tablet remembers the last choice. Narrower than 700 px (phones) the button is hidden and pages are always single. Notes are made and saved the same way in both views. Tested 2026-12-15 on the 114-page WIBT proof: a highlight + comment made on the right page of the 16|17 spread saved to PDF page 27 (folio 17) with its text, came back after a reload with the spread choice, and the button hid at 375 px.

## How it saves
1. Every 4 s the page checks for changes. A change is saved at once on the device (IndexedDB), then sent to the server: all the reviewer's notes each time (they replace that reviewer's rows), and the full annotated PDF at most every 90 s and on Done.
2. If the server cannot be reached, the device copy is kept and sent on the next try or the next visit (status line: 「未保存（この端末には保存済み）」).
3. Opening the link again on the same device continues from the device copy; on another device, from the server copy (same name, same proof file).
4. A new proof (the Drive file replaced or changed) starts a fresh round; old notes stay in the Sheet.

## Setup (once, in the publisher's Google account)
1. script.google.com → New project → name it "MSN proof review". Paste `apps-script/Code.gs` into Code.gs. Project Settings → tick "Show appsscript.json", paste `apps-script/appsscript.json`.
2. Run `setup` (choose it in the toolbar, Run, allow access). The log prints the Sheet link.
3. Deploy → New deployment → Web app; Execute as **Me**, Who has access **Anyone**. Copy the web-app URL into `docs/web/config.js` (`endpoint`).
4. The page is hosted on MSN's own domain: **https://review.mustardseednetwork.jp/web/viewer** (Cloudflare Workers static assets serving `docs/`, Worker `msn-proof-review` in the media@mustardseed.network Cloudflare account; config `wrangler.jsonc`; `docs/.assetsignore` keeps local test files out). Static files only; no book content. Put that address in Project Settings → Script properties → `PAGE_URL` (used only by `makeLinks`). The old GitHub Pages address (kylemccarthy-msn.github.io/proof-review) still serves `docs/` from `main`, but `config.js` forwards it to the MSN address, so links sent before 2026-12-16 keep working. Reviewer-facing addresses must not show a personal name.

## Per book
1. Upload the proof PDF to Drive (the same account as the script); copy its file ID.
2. Books tab: fill `book` (short id, e.g. `book1`), `title`, `proof_file_id`.
3. Either run `makeLinks` in the script editor, or fill the rest by hand: `key` (any long random string), `folder_id` (a new folder inside "MSN proof review (returned PDFs)"), `review_link` (page address + `?b=<book>&k=<key>`).
4. Send the review link. Notes appear in the Notes tab as the reviewer works; Done sends an email.
5. Next round: replace the proof file's content in Drive (same file ID) — reviewers then start on the new proof. To stop a review, write `closed` in `status`.

## Local test
`python3 -m http.server 8765 -d docs`, then `http://localhost:8765/web/viewer.html?pdf=<file in docs/web>` (device-only), or with a local stand-in server `…?api=http://127.0.0.1:8767&b=…&k=…`. Tested 2026-12-09 on a 114-page Japanese proof (desktop and 375 px phone width): highlight + comment, margin note, device restore, live save (comment on the server ~8 s after adding), Done, and the server's PDF read back by the extractor with the same 3 notes. **Not yet tested:** the real Apps Script deployment, touch selection on a real phone or iPad.

## Later
- Questions mode for targeted reviews (translator decisions): a panel of numbered questions that jump to the spot, with option buttons; answers saved by question id.

## Releasing a change
1. Bump the `?v=` on the script and style tags in `docs/web/viewer.html` (browsers may cache files for 10 minutes), so reviewers get the new files at once.
2. `wrangler deploy` from this folder (the copy reviewers use; any recent wrangler logged in to the media@mustardseed.network account, e.g. `~/Projects/mustardseednetwork.jp/node_modules/.bin/wrangler`).
3. Commit and push to `main` (keeps the repo and the forwarding GitHub Pages copy in step).

## English panel (optional, per book and round)
An 「英語 English」 button opens a panel with the English original: the reviewer selects words (or just reads) and the matching English paragraph is marked. It appears only when the book's Books row has an `english_file_id`; leave it empty for a plain Japanese read.

Make the data with `tools/build_english_panel.py` (needs `pdfplumber`):

```
python3 tools/build_english_panel.py --ja ja.json --en-dir english/ --proof proof.pdf --out english_panel.json --report alignment.tsv
```

- `ja.json`: the Japanese paragraphs in book order, `[{"ch": "ch03", "text": "…"}]`.
- `english/<ch>.txt`: `pdftotext -layout` of each English chapter, pages marked `===== English book p.N =====`.
- Check `alignment.tsv` (each Japanese paragraph with its English) before using it.

Upload the JSON to Drive (not to this repo: it is the publisher's text) and put its file ID in `english_file_id`. Rebuild it whenever the proof's pages change.
