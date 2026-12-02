/* ==========================================================================
   Lecture du n° AGL sur une photo : QR code d'abord, puis OCR du texte imprimé en secours.
   Traitement repris du script Python (agl_qr_ocr.py) : marge blanche autour de l'image, plusieurs échelles,
   image brute puis binarisée (Otsu), rotations 0/90/180/270, extraction et correction du code (AGL + 11 chiffres).
   ========================================================================== */
const RE_AGL_STRICT = /([AF]G[LI1])(\d{6,13})/;
const RE_AGL_OCR = /([AF]G[LI1])([0-9OQDSBZIL]{6,13})/;
const DIGIT_FIX = { O: "0", Q: "0", D: "0", I: "1", L: "1", S: "5", B: "8", Z: "2" }; // confusions courantes de l'OCR dans la partie numérique

/* Retourne { code, status } : OK (AGL + 11 chiffres) / CORRIGÉ (trop de chiffres, on garde les 11 premiers) / INCOMPLET (« ? » à la place des chiffres manquants) */
function extractAglEx(text, strict) {
  const re = strict ? RE_AGL_STRICT : RE_AGL_OCR;
  const lines = String(text || "").toUpperCase().split(/\r?\n/).filter((l) => l.trim());
  for (const cand of [...lines, lines.join(" ")]) {
    const m = cand.replace(/[^A-Z0-9]/g, "").match(re);
    if (!m) continue;
    const prefix = "AGL";
    let digits = strict ? m[2] : m[2].replace(/[OQDILSBZ]/g, (ch) => DIGIT_FIX[ch]);
    digits = digits.replace(/\D/g, "");
    if (digits.length < 11) return { code: prefix + digits + "?".repeat(11 - digits.length), status: "INCOMPLET" };
    if (digits.length === 11) return { code: prefix + digits, status: "OK" };
    return { code: prefix + digits.slice(0, 11), status: "CORRIGÉ" };
  }
  return { code: "", status: "NON TROUVÉ" };
}
function parseAgl(text, strict = true) {
  const r = extractAglEx(text, strict);
  if (r.code || !strict) return r;
  const m = String(text || "").toUpperCase().match(CONFIG.aglPattern); // autre forme de numéro (ex. AGL0042-7B) : on le garde tel quel
  return m && m[0].length >= 6 ? { code: m[0], status: "LU" } : r;
}
const extractAgl = (text) => parseAgl(text, true).code;

/* Gateway : le QR de l'étiquette contient l'EUI (16 caractères hexadécimaux, ex. 7076FF0091010014) et ne commence pas par AGL */
const HEXFIX = { O: "0", Q: "0", I: "1", L: "1", S: "5", Z: "2" };
/* Formats attendus (pour valider une saisie à la main) */
const aglValid = (t) => /^AGL\d{11}$/.test(String(t || "").trim().toUpperCase());
const gwValid = (t) => /^([0-9A-F]{16}|\d{6,})$/.test(String(t || "").trim().toUpperCase());
const stripLetters = (t) => t.replace(/^[A-Z]{3}[\s\-_:]*(?=\d)/, ""); // « ABC12345 » → « 12345 » : on garde les chiffres, sans les 3 lettres devant
function extractGwEx(text, strict) {
  const raw = String(text || "").trim(); if (!raw) return { code: "", status: "NON TROUVÉ" };
  const up = raw.toUpperCase();
  const squash = (t) => t.replace(/[\s:\-_.]/g, "");
  let m = squash(up).match(/^[0-9A-F]{16}$/) || up.match(/EUI\W{0,3}([0-9A-F]{16})/) || squash(up).match(/(?:^|[^0-9A-F])([0-9A-F]{16})(?:[^0-9A-F]|$)/);
  if (m) return { code: m[1] || m[0], status: "OK" };
  if (strict) return raw.length <= 64 && !/\s{2,}/.test(raw) ? { code: stripLetters(raw.toUpperCase()), status: "LU" } : { code: "", status: "NON TROUVÉ" };
  // OCR : on cherche 16 caractères après « EUI », en corrigeant O/I/S… ; puis n'importe quelle suite de 16
  const lines = up.split(/\r?\n/), tail = lines.join(" ");
  for (const cand of [tail.slice(Math.max(0, tail.indexOf("EUI"))), tail]) {
    const fixed = cand.replace(/[^A-Z0-9]/g, "");
    const mm = fixed.match(/EUI([0-9A-FOQILSZ]{16})/) || (cand === tail ? fixed.match(/([0-9A-F]{16})/) : null);
    if (mm) return { code: mm[1].replace(/[OQILSZ]/g, (ch) => HEXFIX[ch]), status: "OCR" };
  }
  return { code: "", status: "NON TROUVÉ" };
}

/* ---------- Image → canvas ---------- */
const tick = () => new Promise((r) => setTimeout(r, 0)); // laisse l'écran respirer entre deux essais
async function toCanvas(file, maxPx) {
  const img = await loadImage(file);
  const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
function render(src, angle, scale, pad = 50) { // rotation + échelle + marge blanche
  const sw = Math.max(1, Math.round(src.width * scale)), sh = Math.max(1, Math.round(src.height * scale));
  const rot = angle === 90 || angle === 270, w = (rot ? sh : sw) + 2 * pad, h = (rot ? sw : sh) + 2 * pad;
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d", { willReadFrequently: true }); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h);
  x.save(); x.translate(w / 2, h / 2); x.rotate((angle * Math.PI) / 180); x.drawImage(src, -sw / 2, -sh / 2, sw, sh); x.restore();
  return c;
}
function otsu(imgData) { // binarisation noir/blanc (méthode d'Otsu) : aide quand la photo est ombrée ou peu contrastée
  const d = imgData.data, n = d.length / 4, hist = new Array(256).fill(0), g = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const v = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000 | 0; g[i] = v; hist[v]++; }
  let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF, v = wB * wF * (mB - mF) * (mB - mF); if (v > best) { best = v; thr = t; } }
  const out = new Uint8ClampedArray(d.length);
  for (let i = 0; i < n; i++) { const v = g[i] > thr ? 255 : 0; out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = 255; }
  return out;
}
/* Variantes de l'image (comme les « variantes » du script Python : brute / gris / Otsu), plus deux ajouts pour les photos difficiles */
function grayOf(id) { const d = id.data, n = d.length / 4, g = new Uint8Array(n); for (let i = 0; i < n; i++) g[i] = (d[i * 4] * 299 + d[i * 4 + 1] * 587 + d[i * 4 + 2] * 114) / 1000 | 0; return g; }
function fromGray(g, w, h) { const o = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < g.length; i++) { o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = g[i]; o[i * 4 + 3] = 255; } return new ImageData(o, w, h); }
function stretch(g) { // étire le contraste (2 %–98 %) : photos ternes, sombres ou voilées
  const hist = new Array(256).fill(0); for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let lo = 0, hi = 255, acc = 0; for (; lo < 255; lo++) { acc += hist[lo]; if (acc > g.length * 0.02) break; }
  acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > g.length * 0.02) break; }
  const k = 255 / Math.max(1, hi - lo), o = new Uint8Array(g.length); for (let i = 0; i < g.length; i++) o[i] = Math.max(0, Math.min(255, (g[i] - lo) * k)); return o;
}
function adaptive(g, w, h) { // seuil local (moyenne du voisinage) : ombres et reflets
  const W = w + 1, I = new Uint32Array(W * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row; } }
  const r = Math.max(8, Math.round(Math.min(w, h) / 24)), o = new Uint8Array(g.length);
  for (let y = 0; y < h; y++) { const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), n = (x1 - x0) * (y1 - y0);
      const m = (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / n; o[y * w + x] = g[y * w + x] < m - 6 ? 0 : 255; } }
  return o;
}
let zbarOk = null;
async function zbarDecode(id) { // liste de tous les codes lus (QR et DataMatrix), le QR en premier
  if (zbarOk === false || !window.zbarWasm) return [];
  try { const r = await zbarWasm.scanImageData(id); zbarOk = true; return [...r].sort((a, b) => (/QR/i.test(b.typeName || "") ? 1 : 0) - (/QR/i.test(a.typeName || "") ? 1 : 0)).map((x) => x.decode()).filter(Boolean); }
  catch (e) { zbarOk = false; console.warn("ZBar indisponible", e); return []; }
}
function jsqrData(id) { const r = jsQR(id.data, id.width, id.height, { inversionAttempts: "attemptBoth" }); return r && r.data ? [r.data] : []; }
/* ctx.accept : le texte lu est-il celui qu'on cherche ? (sur une étiquette à plusieurs codes) ; ctx.fallback : premier code lu mais non reconnu */
async function decodeCanvas(cv, ctx) {
  const x = cv.getContext("2d", { willReadFrequently: true }), id = x.getImageData(0, 0, cv.width, cv.height), w = cv.width, h = cv.height;
  const test = (list) => { for (const t of list) { if (!ctx.accept || ctx.accept(t)) return t; if (!ctx.fallback) ctx.fallback = t; } return null; };
  const both = async (im) => test(await zbarDecode(im)) || test(jsqrData(im));
  let r = await both(id); if (r) return r;
  const g = grayOf(id);
  const variants = [() => fromGray(stretch(g), w, h), () => new ImageData(otsu(id), w, h), () => fromGray(adaptive(stretch(g), w, h), w, h)];
  for (const mk of variants) { await tick(); r = await both(mk()); if (r) return r; }
  return null;
}

/* ---------- Lecture du QR code ---------- */
async function readQr(file, budgetMs = 7000, accept = null) {
  const ctx = { accept, fallback: null };
  const r = await readQrCtx(file, budgetMs, ctx);
  return r || ctx.fallback || null;
}
async function readQrCtx(file, budgetMs, ctx) {
  const base = await toCanvas(file, 3200), t0 = Date.now(), over = () => Date.now() - t0 > budgetMs;
  if ("BarcodeDetector" in window) { // détecteur natif (Chrome / Android) : le plus robuste quand il existe
    try {
      const r = await new BarcodeDetector({ formats: ["qr_code", "data_matrix"] }).detect(render(base, 0, 1)), l = r.map((x) => x.rawValue).filter(Boolean);
      const hit = l.find((t) => !ctx.accept || ctx.accept(t)); if (hit) return hit; if (l.length && !ctx.fallback) ctx.fallback = l[0];
    } catch {}
  }
  const m = Math.max(base.width, base.height);
  const scales = m > 2400 ? [0.5, 1, 0.25] : m < 1000 ? [1, 2] : [1, 0.5, 1.5];
  const tryCanvas = async (cv) => { await tick(); return decodeCanvas(cv, ctx); };
  for (const s of scales) { if (over()) return null; const r = await tryCanvas(render(base, 0, s)); if (r) return r; }       // 1. image entière
  for (const n of [2, 3]) {                                                                                                // 2. découpée en morceaux : QR petit dans une grande photo
    const tw = base.width / n, th = base.height / n, ov = 0.25;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (over()) return null;
      const x0 = Math.max(0, i * tw - tw * ov), y0 = Math.max(0, j * th - th * ov), w = Math.min(base.width - x0, tw * (1 + 2 * ov)), h = Math.min(base.height - y0, th * (1 + 2 * ov));
      const c = document.createElement("canvas"); c.width = w; c.height = h; c.getContext("2d").drawImage(base, x0, y0, w, h, 0, 0, w, h);
      const r = await tryCanvas(render(c, 0, c.width < 700 ? 2 : 1)); if (r) return r;
    }
  }
  for (const a of [90, 270, 180]) for (const s of scales) { if (over()) return null; const r = await tryCanvas(render(base, a, s)); if (r) return r; } // 3. photo tournée
  return null;
}

/* ---------- OCR de secours (Tesseract, copié en local dans lib/ocr, chargé seulement au besoin) ---------- */
let ocrWorker = null, ocrLoading = null;
function loadScriptOnce(src) { return new Promise((res, rej) => { const s = el("script", { src }); s.onload = res; s.onerror = () => rej(new Error("chargement " + src)); document.head.append(s); }); }
function getOcr() {
  if (ocrWorker) return Promise.resolve(ocrWorker);
  return ocrLoading || (ocrLoading = (async () => {
    if (!window.Tesseract) await loadScriptOnce("lib/ocr/tesseract.min.js");
    const abs = (p) => new URL(p, location.href).href;
    const w = await Tesseract.createWorker("eng", 1, { workerPath: abs("lib/ocr/worker.min.js"), corePath: abs("lib/ocr/"), langPath: abs("lib/ocr/lang/") });
    await w.setParameters({ tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789", tessedit_pageseg_mode: "6" });
    return (ocrWorker = w);
  })().catch((e) => { ocrLoading = null; throw e; }));
}
async function ocrText(file, budgetMs = 40000, found = (t) => extractAglEx(t, false).code) {
  const w = await getOcr(), base = await toCanvas(file, 1800), t0 = Date.now(); let best = "";
  for (const a of [0, 90, 270, 180]) {
    if (Date.now() - t0 > budgetMs) break;
    const { data } = await w.recognize(render(base, a, 1));
    const t = (data.text || "").trim(); if (t && !best) best = t;
    if (found(t)) return t;
  }
  return best;
}
