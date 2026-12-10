/**
 * MSN proof review: server (Google Apps Script web app).
 * Serves a book's proof PDF to the review page, keeps each reviewer's notes live in the
 * "Notes" tab, keeps their latest annotated PDF in the book's review folder, and emails
 * the owner when a reviewer presses Done.
 *
 * Setup once (README.md): paste this file, add the Drive API service, run setup(),
 * deploy as a web app (Execute as: Me; Who has access: Anyone).
 * Per book: add a row to the "Books" tab and run makeLinks().
 */

const PROP = PropertiesService.getScriptProperties();
const HEAD = {
  Books: ['book', 'title', 'proof_file_id', 'key', 'folder_id', 'review_link', 'status', 'help', 'english_file_id'],
  Notes: ['saved_at', 'book', 'reviewer', 'pdf_page', 'page', 'type', 'marked', 'line', 'note'],
  Reviewers: ['book', 'reviewer', 'last_saved', 'notes', 'done_at', 'latest_pdf'],
};

function setup() {
  let id = PROP.getProperty('SHEET_ID');
  if (!id) {
    const ss = SpreadsheetApp.create('MSN proof review (notes)');
    Object.keys(HEAD).forEach((name, i) => {
      const sh = i === 0 ? ss.getSheets()[0].setName(name) : ss.insertSheet(name);
      sh.getRange(1, 1, 1, HEAD[name].length).setValues([HEAD[name]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    });
    id = ss.getId();
    PROP.setProperty('SHEET_ID', id);
  }
  if (!PROP.getProperty('ROOT_FOLDER_ID')) {
    PROP.setProperty('ROOT_FOLDER_ID', DriveApp.createFolder('MSN proof review (returned PDFs)').getId());
  }
  if (!PROP.getProperty('NOTIFY_EMAIL')) PROP.setProperty('NOTIFY_EMAIL', Session.getEffectiveUser().getEmail());
  Logger.log('Sheet: https://docs.google.com/spreadsheets/d/' + id);
}

/** Fill key, folder and review link for every Books row that has a proof but no key yet. */
function makeLinks() {
  const base = PROP.getProperty('PAGE_URL');   // the hosted review page, e.g. https://…/web/viewer.html
  if (!base) throw new Error('Set the script property PAGE_URL to the review page address first.');
  const sh = sheet_('Books'), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    const [book, title, proof, key] = rows[i];
    if (!book || !proof || key) continue;
    const k = Utilities.getUuid().replace(/-/g, '');
    const folder = DriveApp.getFolderById(PROP.getProperty('ROOT_FOLDER_ID')).createFolder(book + ' – ' + title);
    sh.getRange(i + 1, 4, 1, 3).setValues([[k, folder.getId(),
      base + '?b=' + encodeURIComponent(book) + '&k=' + k]]);
  }
}

// ---------- web app ----------

function doGet(e) {
  const p = e.parameter || {};
  const bk = book_(p.b, p.k);
  if (!bk) return json_({ ok: false, error: 'このリンクは無効です。 / This link is not valid.' });
  if (p.part === 'english') {   // the English panel's data (only when the book's row names a file)
    if (!bk.english_file_id) return json_({ ok: false, error: 'no English for this review' });
    return json_({ ok: true, data: DriveApp.getFileById(String(bk.english_file_id)).getBlob().getDataAsString('UTF-8') });
  }
  const proof = DriveApp.getFileById(bk.proof_file_id);
  const version = String(proof.getLastUpdated().getTime());
  if (p.snap) {   // the reviewer's own latest copy, for continuing on another device
    const f = snapshot_(bk, clean_(p.snap));
    if (!f || f.getDescription() !== version) return json_({ ok: true, none: true });
    return json_({ ok: true, version, pdf: Utilities.base64Encode(f.getBlob().getBytes()) });
  }
  return json_({ ok: true, title: bk.title, help: String(bk.help || ''), english: !!bk.english_file_id, version, pdf: Utilities.base64Encode(proof.getBlob().getBytes()) });
}

function doPost(e) {
  let d;
  try { d = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'bad request' }); }
  const bk = book_(d.b, d.k);
  if (!bk) return json_({ ok: false, error: 'このリンクは無効です。 / This link is not valid.' });
  const name = clean_(d.name);
  if (!name) return json_({ ok: false, error: 'no name' });
  const notes = Array.isArray(d.notes) ? d.notes.slice(0, 5000) : [];
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const now = new Date();
    // Notes: this reviewer's rows for this book are replaced by the current set.
    const sh = sheet_('Notes'), all = sh.getDataRange().getValues();
    const keep = all.slice(1).filter((r) => !(r[1] === bk.book && r[2] === name));
    const add = notes.map((n) => [now, bk.book, name, Number(n.pdfPage) || '', cell_(n.folio), cell_(n.type),
      cell_(n.marked), cell_(n.line), cell_(n.note)]);
    const rows = keep.concat(add);
    if (all.length > 1) sh.getRange(2, 1, all.length - 1, HEAD.Notes.length).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, HEAD.Notes.length).setValues(rows);

    let pdfUrl = '';
    if (d.pdf) {
      const blob = Utilities.newBlob(Utilities.base64Decode(d.pdf), 'application/pdf', bk.book + '_review_' + name + '.pdf');
      let f = snapshot_(bk, name);
      if (f) Drive.Files.update({}, f.getId(), blob);
      else f = DriveApp.getFolderById(bk.folder_id).createFile(blob);
      f.setDescription(String(d.version || ''));
      pdfUrl = f.getUrl();
    }
    const done = d.action === 'done';
    upsertReviewer_(bk.book, name, now, notes.length, done ? now : null, pdfUrl);
    if (done) {
      MailApp.sendEmail(PROP.getProperty('NOTIFY_EMAIL'),
        '校正完了 / Review finished: ' + bk.title + ' (' + name + ')',
        name + ' has finished reviewing ' + bk.title + '.\n' + notes.length + ' notes.\n\n' +
        'Notes: https://docs.google.com/spreadsheets/d/' + PROP.getProperty('SHEET_ID') + '\n' +
        (pdfUrl ? 'Annotated PDF: ' + pdfUrl + '\n' : ''));
    }
    return json_({ ok: true, notes: notes.length });
  } finally {
    lock.releaseLock();
  }
}

// ---------- helpers ----------

function sheet_(name) { return SpreadsheetApp.openById(PROP.getProperty('SHEET_ID')).getSheetByName(name); }

function book_(b, k) {
  if (!b || !k) return null;
  const rows = sheet_('Books').getDataRange().getValues();
  const head = rows[0].map(String);   // read columns by their header, so columns can be added
  for (let i = 1; i < rows.length; i++) {
    const o = {}; head.forEach((h, j) => { o[h] = rows[i][j]; });
    if (String(o.book) === String(b) && o.key && String(o.key) === String(k) && String(o.status).toLowerCase() !== 'closed') return o;
  }
  return null;
}

function snapshot_(bk, name) {
  const it = DriveApp.getFolderById(bk.folder_id).getFilesByName(bk.book + '_review_' + name + '.pdf');
  return it.hasNext() ? it.next() : null;
}

function upsertReviewer_(book, name, at, n, doneAt, pdfUrl) {
  const sh = sheet_('Reviewers'), rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === book && rows[i][1] === name) {
      sh.getRange(i + 1, 3, 1, 2).setValues([[at, n]]);
      if (doneAt) sh.getRange(i + 1, 5).setValue(doneAt);
      if (pdfUrl) sh.getRange(i + 1, 6).setValue(pdfUrl);
      return;
    }
  }
  sh.appendRow([book, name, at, n, doneAt || '', pdfUrl]);
}

// Names become file names and Sheet cells: keep them short and plain.
function clean_(s) { return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').trim().slice(0, 60); }
// Never let reviewer text become a formula.
function cell_(s) { s = String(s == null ? '' : s).slice(0, 2000); return /^[=+\-@]/.test(s) ? "'" + s : s; }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
