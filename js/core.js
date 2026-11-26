/* ==========================================================================
   Suivi chantier – cœur : configuration, base locale (IndexedDB), avancement,
   photos, GPS, lecture des QR codes.
   Tout est stocké sur l'appareil ; Google Drive (js/drive.js) sert de sauvegarde/partage.
   ========================================================================== */

/* ---------- CONFIGURATION (à modifier librement) ---------- */
const CONFIG = {
  /* Étapes proposées pour tout nouveau chantier (modifiables ensuite par chantier).
     kind: "qr" = l'étape dont la photo est lue pour récupérer le n° AGL. */
  etapes: [
    { label: "Implantation",   hint: "Emplacement avant travaux",       photoRequired: true },
    { label: "Terrassement",   hint: "Fouille réalisée",                photoRequired: true },
    { label: "Massif",         hint: "Massif coulé et fourreaux",       photoRequired: true },
    { label: "Candélabre",     hint: "Mât installé",                    photoRequired: true },
    { label: "Équipement",     hint: "Luminaire et panneau solaire",    photoRequired: true },
    { label: "QR Code",        hint: "QR code posé et lisible (n° AGL)", photoRequired: true, kind: "qr" },
    { label: "Mise en service", hint: "Candélabre fonctionnel",         photoRequired: true },
    { label: "Réception",      hint: "Installation terminée",           photoRequired: true },
  ],
  codePrefix: "PC-",          // préfixe des candélabres créés en série
  aglPattern: /AGL[A-Z0-9\-_.]*/i, // forme du numéro à extraire du QR code
  photoMaxPx: 1600,           // taille max des photos conservées (côté le plus long)
  photoQualite: 0.8,          // qualité JPEG
  pdfPhotoPx: 900,            // taille des photos dans le dossier PDF
  tilesPlan: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  tilesSat: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",

  /* Google Drive : colle ici l'ID client OAuth (le même que l'appli Réception convient). Vide = désactivé. */
  googleClientId: "",
  driveRootFolder: "Suivi chantier – Photos",
};

/* ---------- Utilitaires ---------- */
const $ = (s, r = document) => r.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => new Date().toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const clone = (o) => JSON.parse(JSON.stringify(o));
const fileSafe = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
const frDate = (d) => {
  if (!d) return "";
  const x = new Date(d); if (isNaN(x)) return String(d);
  return x.toLocaleDateString("fr-FR") + (String(d).length > 10 ? " " + x.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "");
};

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "value") n.value = v;
    else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k.nodeType ? k : document.createTextNode(k));
  return n;
}
let toastTimer;
function toast(msg, ms = 2800) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), ms);
}
async function withBusy(fn, label = "Patiente…") {
  const set = (t) => { $("#busyTxt").textContent = t; };
  set(label); $("#busy").hidden = false;
  await new Promise((r) => setTimeout(r, 30));
  try { return await fn(set); } finally { $("#busy").hidden = true; }
}
function download(blob, name) {
  const a = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- Base locale (IndexedDB) ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("suivi-chantier", 1);
    r.onupgradeneeded = () => {
      const db = r.result;
      db.createObjectStore("chantiers", { keyPath: "id" });
      db.createObjectStore("poles", { keyPath: "id" }).createIndex("chantierId", "chantierId");
      const ph = db.createObjectStore("photos", { keyPath: "id" });
      ph.createIndex("poleId", "poleId"); ph.createIndex("chantierId", "chantierId");
      db.createObjectStore("outbox", { keyPath: "id" }); // fichiers en attente d'envoi vers Drive
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const out = fn(t.objectStore(store));
      t.oncomplete = () => res(out && out.result);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error("transaction annulée"));
    });
  };
  return {
    all: (s) => tx(s, "readonly", (o) => o.getAll()),
    get: (s, id) => tx(s, "readonly", (o) => o.get(id)),
    put: (s, v) => tx(s, "readwrite", (o) => o.put(v)),
    del: (s, id) => tx(s, "readwrite", (o) => o.delete(id)),
    by: (s, index, value) => tx(s, "readonly", (o) => o.index(index).getAll(value)),
    delBy: async (s, index, value) => { for (const k of await tx(s, "readonly", (o) => o.index(index).getAllKeys(value))) await tx(s, "readwrite", (o) => o.delete(k)); },
  };
})();

/* ---------- État en mémoire ---------- */
let chantiers = [];   // tous les chantiers
let poles = [];       // tous les candélabres (légers : les photos sont à part)
const chantierById = (id) => chantiers.find((c) => c.id === id);
const poleById = (id) => poles.find((p) => p.id === id);
const polesOf = (cid) => poles.filter((p) => p.chantierId === cid);

async function loadAll() { chantiers = await DB.all("chantiers"); poles = await DB.all("poles"); }
async function saveChantier(c) { c.updated = Date.now(); await DB.put("chantiers", c); }
async function savePole(p) { p.updated = Date.now(); await DB.put("poles", p); }

function newChantier() {
  return {
    id: uid(), nom: "", client: "", commune: "", poseur: "", debut: "", fin: "", prevu: 0,
    etapes: CONFIG.etapes.map((e) => ({ id: uid(), ...e })),
    drive: { folderName: "", files: {} }, created: Date.now(), updated: Date.now(),
  };
}
function newPole(chantierId, code) {
  return { id: uid(), chantierId, code, agl: "", lat: "", lng: "", notes: "", steps: {}, created: Date.now(), updated: Date.now() };
}
function nextCode(cid, prefix = CONFIG.codePrefix) {
  let max = 0, width = 3;
  for (const p of polesOf(cid)) {
    const m = p.code.match(/^(.*?)(\d+)$/);
    if (m && m[1] === prefix) { max = Math.max(max, +m[2]); width = Math.max(width, m[2].length); }
  }
  return prefix + String(max + 1).padStart(width, "0");
}

/* ---------- Avancement ---------- */
function stepState(p, id) { return (p.steps[id] = p.steps[id] || { checked: false, comment: "", photoIds: [], date: "", auteur: "" }); }
function stepDone(p, st) {
  const s = p.steps[st.id];
  return !!s && (s.photoIds.length > 0 || (!st.photoRequired && s.checked));
}
function progress(c, p) {
  const T = c.etapes.length, D = c.etapes.filter((st) => stepDone(p, st)).length;
  return { T, D, pct: T ? Math.round((D * 100) / T) : 0, status: D === 0 ? 0 : D === T && T > 0 ? 2 : 1 };
}
const STATUS = ["À faire", "En cours", "Terminé"];
function chantierStats(c) {
  const ps = polesOf(c.id), pr = ps.map((p) => progress(c, p));
  return {
    created: ps.length, planned: Math.max(c.prevu || 0, ps.length),
    done: pr.filter((x) => x.status === 2).length, started: pr.filter((x) => x.status === 1).length,
    pct: ps.length || c.prevu ? Math.round(pr.reduce((a, x) => a + x.pct, 0) / Math.max(c.prevu || 0, ps.length)) : 0,
  };
}

/* ---------- Profil (nom de la personne qui prend les photos) ---------- */
const getAuteur = () => { try { return localStorage.getItem("sc-auteur") || ""; } catch { return ""; } };
const setAuteur = (v) => { try { localStorage.setItem("sc-auteur", v); } catch {} const n = $("#meName"); if (n) n.textContent = v; };

/* ---------- GPS ---------- */
function getPosQuick(timeout = 6000) { // pour horodater une photo, sans bloquer
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) }),
      () => res(null), { enableHighAccuracy: false, timeout, maximumAge: 30000 });
  });
}
function getPosFine() { // bouton « ma position » : essai rapide puis haute précision, avec messages précis
  return new Promise((res, rej) => {
    if (!navigator.geolocation) return rej(new Error("Géolocalisation non disponible"));
    const ok = (p) => res({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), acc: Math.round(p.coords.accuracy) });
    const fail = (e) => rej(new Error(e && e.code === 1 ? "Position refusée : autorise la localisation pour Safari/Chrome et pour ce site"
      : e && e.code === 3 ? "Position introuvable (délai dépassé) : sors à l’air libre et réessaie" : "Position indisponible : active les services de localisation"));
    navigator.geolocation.getCurrentPosition(ok, (e1) => {
      if (e1 && e1.code === 1) return fail(e1);
      navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    }, { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 });
  });
}

/* ---------- Photos ---------- */
function loadImage(blobOrFile) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blobOrFile), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("image illisible")); };
    img.src = url;
  });
}
const toBlob = (canvas, q) => new Promise((res) => canvas.toBlob(res, "image/jpeg", q));
async function compressPhoto(file, maxPx = CONFIG.photoMaxPx, q = CONFIG.photoQualite) {
  const img = await loadImage(file);
  const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return { blob: await toBlob(c, q), w: c.width, h: c.height };
}

/* ---------- Lecture du QR code (n° AGL) ---------- */
async function decodeQr(blob) {
  const img = await loadImage(blob);
  for (const maxPx of [1600, 1000, 2400, 600]) {
    const k = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const ctx = c.getContext("2d", { willReadFrequently: true }); ctx.drawImage(img, 0, 0, w, h);
    const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "attemptBoth" });
    if (r && r.data) return r.data;
  }
  return null;
}
function extractAgl(text) {
  const m = String(text || "").match(CONFIG.aglPattern);
  return m ? m[0].toUpperCase() : "";
}
