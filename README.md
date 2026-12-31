# MSN book review

One place where translators, reviewers and editors read a book, answer our questions, correct the text and leave comments. It works on a computer, a tablet or a phone. No app and no account: a link is enough. Everything is saved while they type.

| Page | Who | What it does |
|---|---|---|
| `/r/?b=<book>&k=<key>` | Reviewers | Read, answer questions, correct, comment |
| `/home/` | Publisher | Add books, invite, see progress, read and reply, download the results |

## Two kinds of book

| | **Text** (before the layout) | **PDF** (after the layout) |
|---|---|---|
| Use it for | A translation that is still being worked on | A designed book: last check, or a new edition |
| The reviewer | Edits each paragraph in place, beside the original. Changes show as tracked changes | Taps a paragraph or selects words on the page, then rewrites or comments |
| Beside it | The original text, paragraph by paragraph | The same book in another language (page 12 beside page 12), or an English panel file |
| You give it | Word (.docx), text or Markdown, a table with the columns Original and Translation, or our chapter files (`[s12-b001\|role] text`) | A PDF up to 95 MB |
| You get back | Word with tracked changes and comments, a spreadsheet, or new chapter files | The PDF with real comments, or a spreadsheet |

Review the words as **text** first and the look as a **PDF** later. Changing a sentence in a laid-out book means changing the layout too.

The book can be in any language. The menus are in Japanese, English, Chinese, Portuguese and Korean (`&lang=ja|en|zh|pt|ko`, or the choice on the first screen).

## Questions
A question list is a sheet saved as CSV or TSV. The columns are recognised by their headings; useful ones are Page (or Paragraph), Current text, Suggestion, Question (Japanese), Question (English), Choices, Note. 
**The text comes first.** The page reads like a book: a question is a yellow underline and a small "?" in the margin. It opens under its paragraph when it is tapped, one at a time, with one-tap answers: keep it, use the suggestion, change the text, write an answer, not sure. A corrected paragraph reads clean, with a green bar beside it; tapping it shows what was changed. A reader can go through a chapter first and answer afterwards with "Next question", or hide the marks altogether (**Aa** > "Hide question marks"). On a laid-out book the questions stand in the panel beside the page.

- **Every question is clear and in two languages**: see below. Adding a book says how many are not.
- Rows with the same **Group** (for example one spelling used in ten places) are one decision: after answering one, "Same answer for the other 9" answers the rest.
- Each question is for **reviewers** or for the **publisher** only. Rows that already have a decision are left out.
- A **Note** beside a question column, and any column the tool does not know, is shown to the publisher only.
- A new file replaces the questions. Answers already given stay.

### How to write a question
The reviewer has only the page in front of them, not the sheet, the house rules or the earlier discussion.

1. **One question, one sentence, on the first line.** It can be answered by choosing, and ends with a question mark (か。 in Japanese). Not "Spelling mixed, see p. 12", but "Which spelling should the whole book use: 「すべて」 or 「全て」?"
2. **Show the actual words**, the present ones and the suggested ones, instead of describing them. No grammar terms, abbreviations or row numbers.
3. **The reason on the next line, one or two short sentences**, only if it helps to decide. If the point is the meaning, give the original words.
4. **Both languages**, the reviewer's and English, each complete and saying the same. Leave one out only when nobody needs it.
5. **The same point in ten places is one question.** Name the places in the reason, or use Group.
6. **Only what this person can answer.** Bible references, titles, facts, layout and house rules go to the publisher.
7. **If "keep it" and "use the suggestion" do not answer it, give the answers** under Choices, for example `直す / Change it || このまま / Leave it`.

| Page | For | Type | Current text | Suggestion | Choices | Question (Japanese) | Question (English) | Note |
|---|---|---|---|---|---|---|---|---|
| 12 | reviewer | 表記 / Spelling | 要点 | 中心 | | 「要点」と「中心」、どちらがわかりやすいですか。 | Which is easier to understand: 「要点」 or 「中心」? | only the publisher sees this |

The reason goes in the same cell as the question, after a line break. The language of the menu comes first on the page, the other one stands under it.

## Going live
Needs Node 20 or later and the Cloudflare account that already serves review.mustardseednetwork.jp.
1. `npm install`
2. `npx wrangler login`, if this computer is not signed in yet.
3. `npx wrangler deploy`. The first time, this also creates the database `msn-review` (D1) and the file store `msn-review-files` (R2).
4. `npx wrangler secret put ADMIN_KEY`, then paste a long random string (20 characters or more; `openssl rand -hex 24` makes one). Keep it in the password manager: it opens every book.
5. Open https://review.mustardseednetwork.jp/home/ and sign in with that key.

Book text, PDFs and answers are then stored in that Cloudflare account. They are never in this repository, **which is public**: do not commit book text, question lists, links or keys.

**Email when somebody finishes (optional).** The home page always shows who has finished. For an email too, set up Email Routing in Cloudflare with a verified destination address, then add to `wrangler.jsonc`:
```
"send_email": [{ "name": "EMAIL" }],
"vars": { "NOTIFY_TO": "<verified address>", "NOTIFY_FROM": "review@<a domain with Email Routing>" }
```

## Each book
1. Home page → **Add a book**. Choose Text or PDF and the files. The page reads the files first and says what it found; nothing is sent before you press the button.
2. **Invite a reviewer** gives a message and the link to copy. The page sends nothing itself.
3. **Read and reply** opens the book with everybody's answers. Accept, decline or reply; the reviewer sees the reply at the same place.
4. **Download** when you are ready.
5. A new version: **Change** → choose the new file. In a text, paragraphs are recognised again and their answers stay with them. In a PDF, marks stay on their page.
6. **Close** stops a review. **Open again** continues it.

**Books that are already in the old review page.** Under **Add a book** → "Moving a book from the old review page", give the old short name and key. The link people already have then opens the new page. Until then, the old link opens the old page as before.

## From the command line
For the translation folders (`ja_vN.md`). Put the key in `~/.config/msn-review-key`.
```
node tools/review.mjs books
node tools/review.mjs text <book> --text translation/s*/ja_v3.md --src translation/s*/en.md
node tools/review.mjs questions <book> queries.tsv --to reviewer
node tools/review.mjs pull <book> --out answers
node tools/review.mjs apply answers/answers.json --translation translation --report report.md --dry-run
node tools/review.mjs reply <book> report.replies.json
```
`apply` never changes a file. It writes the next version (`ja_v4.md`) and a report of what a person has to decide: two reviewers who changed the same paragraph, a paragraph that has changed since, an answer in words. `reply` sends the marks and replies that `apply` prepared, and nothing else.

## How it saves
- Every change is first kept on the device (IndexedDB), then sent. Without a connection the reviewer goes on working, and it is sent when the connection is back.
- On another device, the same link and the same name continue where they stopped.
- A reviewer is shown only their own answers; the publisher sees everybody's. This is for calm reading, not secrecy: reviewers of a book share one link, and somebody who types another person's name sees and continues that person's answers.
- Earlier versions of uploaded files stay in the file store.

## Who can open what
- Without a link or key, nothing of a book can be read. Keys are long random strings and are checked by the server on every request.
- A book's link opens that book only. If it went to the wrong person: **Invite a reviewer** → **Replace the link…**. The old link stops at once and the answers stay.
- The admin key is accepted only in a request header, never in an address. To change it, run `npx wrangler secret put ADMIN_KEY` again.
- Cloudflare encrypts the database and the files. A book that somebody has opened also stays on their device, so closing a book does not take back what they have already read.

## Backups
- **Every night (03:17 in Japan)** everything people wrote is saved as `backup/<date>.sql` in the file store; the last 60 days are kept. The home page shows the last one and has "Back up now".
- **To go back to a moment** in the last 7 days (30 on the Workers Paid plan): `npx wrangler d1 time-travel restore msn-review --timestamp=2026-12-31T09:00:00+09:00`
- **To put a nightly backup back:**
```
npx wrangler r2 object get msn-review-files/backup/2026-12-31.sql --remote --file backup.sql
npx wrangler d1 execute msn-review --remote --file backup.sql
```
  Rows in the backup replace the same rows in the database; newer rows stay. Delete `backup.sql` afterwards and never commit it.

## What is where
| | |
|---|---|
| `docs/r/`, `docs/app/` | Review page: `review.js` (questions, comments, replies), `text.js`, `pdf.js`, `store.js` (saving), `i18n.js` (all words), `parse.js` (all file formats; also used by the command line) |
| `docs/home/`, `docs/app/home.js` | Publisher's page |
| `server/worker.js` | The server (Cloudflare Worker) |
| `docs/lib/pdfjs/` | Mozilla pdf.js 6.5.438, unchanged (Apache-2.0) |
| `tools/build_english_panel.py` | Makes an English panel file from the Japanese paragraphs, the English chapters and the PDF |
| `docs/web/`, `apps-script/` | The first version (Google Apps Script). Still served, for old links and as the way back |

**Going back:** the old page still works at its old links as long as the book has not been moved. If it has, delete the book's row in the database, or deploy the previous commit.

## Tests
`npm test` starts the real server on this computer and works through the pages in Chromium like a reviewer and a publisher: typing with Japanese input, no connection, two devices, a phone, Word, PDF, old links, the command line. Needs Playwright with Chromium, and LibreOffice for one check. All data in the tests is invented.
