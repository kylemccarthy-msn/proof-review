// The Google Apps Script web-app URL that serves proofs and receives reviews (see ../../README.md).
// Empty = test mode: open ?pdf=<file> and "Send" downloads the annotated PDF instead.
window.REVIEW_CONFIG = { endpoint: "https://script.google.com/macros/s/AKfycbyHdlzmYn3JKrrPkI9n4hZ4D5qdkcE5ejmA24GTAdU40agiZSVgO5_XwvOhGWQ3kCS8fg/exec" };

// The page lives on MSN's domain (Cloudflare, see ../../wrangler.jsonc). The old GitHub Pages address
// forwards there, so links already sent keep working and no personal name shows in the address.
if (/\.github\.io$/.test(location.hostname)) location.replace("https://review.mustardseednetwork.jp/web/viewer" + location.search + location.hash);
