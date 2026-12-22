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
    { label: "Implantation",   hint: "Emplacement avant travaux",                         photoRequired: true },
    { label: "Massif",         hint: "Massif coulé et fourreaux",                         photoRequired: true },
    { label: "Candélabre",     hint: "Mât + luminaire + panneau + batterie installés",    photoRequired: true },
    { label: "QR Code",        hint: "QR code posé et lisible : il est lu automatiquement", photoRequired: true, kind: "qr" },
    { label: "Réception",      hint: "Installation terminée (photo facultative)",         photoRequired: false },
  ],
  codePrefix: "PC-",          // préfixe des candélabres créés en série
  superAdmins: ["q.gobbato@fonroche-lighting.com"], // e-mails des super-administrateurs (ex. ["toi@fonroche.fr"]) : mêmes adresses que dans les règles Firestore
  aglPattern: /AGL[A-Z0-9\-_.]*/i, // forme du numéro à extraire du QR code
  photoMaxPx: 1600,           // taille max des photos conservées (côté le plus long)
  photoQualite: 0.8,          // qualité JPEG
  pdfPhotoPx: 900,            // taille des photos dans le dossier PDF
  tilesPlan: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  /* Satellite IGN (Géoplateforme, gratuit, sans clé) : photos aériennes très détaillées, zoom possible jusqu'au niveau 21 */
  tilesSat: "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg",
  satNativeZoom: 19, mapMaxZoom: 21,
  /* Google Maps hybride (satellite + noms de rues) */
  tilesGoogleHybrid: "https://mt{s}.google.com/vt/lyrs=y&hl=fr&x={x}&y={y}&z={z}",

  /* Google Drive : colle ici l'ID client OAuth (le même que l'appli Réception convient). Vide = désactivé. */
  googleClientId: "734505139865-21muljot9qh753dg46f98q2caf61q4b0.apps.googleusercontent.com",
  driveRootFolder: "Fonroche Field",

  /* Base partagée (Firebase) : colle ici la configuration de ton projet Firebase (voir README, étape « Base partagée »).
     Laisse apiKey vide = l'appli reste 100 % locale (comme l'étape 1). */
  firebase: {
    apiKey: "AIzaSyCLruzH91JUSIu6xX6AXEzr9VXx0O-4HCY",
    authDomain: "fonroche-field.firebaseapp.com",
    projectId: "fonroche-field",
    storageBucket: "fonroche-field.firebasestorage.app",
    messagingSenderId: "734505139865",
    appId: "1:734505139865:web:48f26d9fb237f965fe0208",
  },

  /* Réserves */
  gravites: ["Mineure", "Majeure", "Bloquante"],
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
  return x.toLocaleDateString(locale()) + (String(d).length > 10 ? " " + x.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" }) : "");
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
async function withBusy(fn, label = "Patiente…", maxMs = 0) { // maxMs : garde-fou, la fenêtre « Patiente » ne reste jamais bloquée
  const set = (t) => { $("#busyTxt").textContent = t; };
  set(label); $("#busy").hidden = false;
  await new Promise((r) => setTimeout(r, 30));
  let done = false, wd = null;
  if (maxMs) wd = setTimeout(() => { if (!done) { $("#busy").hidden = true; toast("⚠️ Le traitement est trop long : la photo est enregistrée, elle apparaîtra dès que possible", 7000); } }, maxMs);
  try { return await fn(set); } finally { done = true; clearTimeout(wd); $("#busy").hidden = true; }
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
    const r = indexedDB.open("suivi-chantier", 2);
    r.onupgradeneeded = (ev) => {
      const db = r.result, t = r.transaction, old = ev.oldVersion;
      if (old < 1) {
        db.createObjectStore("chantiers", { keyPath: "id" });
        db.createObjectStore("poles", { keyPath: "id" }).createIndex("chantierId", "chantierId");
        const ph = db.createObjectStore("photos", { keyPath: "id" }); // octets des photos : { id, buf, type }
        ph.createIndex("poleId", "poleId"); ph.createIndex("chantierId", "chantierId");
        db.createObjectStore("outbox", { keyPath: "id" }); // fichiers en attente d'envoi vers Drive
      }
      if (old < 2) {
        const pm = db.createObjectStore("pmeta", { keyPath: "id" }); // description des photos (partagée) : à qui elle appartient, qui, quand, où, id Drive
        pm.createIndex("poleId", "poleId"); pm.createIndex("chantierId", "chantierId"); pm.createIndex("reserveId", "reserveId");
        db.createObjectStore("reserves", { keyPath: "id" }).createIndex("chantierId", "chantierId");
        if (old >= 1) { // migration étape 1 → 2 : on sépare la description des octets
          t.objectStore("photos").openCursor().onsuccess = (e) => {
            const cur = e.target.result; if (!cur) return;
            const { buf, ...meta } = cur.value; meta.updated = Date.parse(meta.date) || Date.now();
            pm.put(meta); cur.update({ id: meta.id, buf, type: meta.type }); cur.continue();
          };
        }
      }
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
let pmetas = [];      // description de toutes les photos (sans les octets)
let reserves = [];    // toutes les réserves
const chantierById = (id) => chantiers.find((c) => c.id === id);
const poleById = (id) => poles.find((p) => p.id === id);
/* ---------- Utilisateurs et droits ----------
   super-administrateur : tout ; administrateur d'un chantier : paramétrage + équipe + tous les candélabres de CE chantier ;
   poseur : seulement les candélabres qui lui sont affectés. Sans base partagée (mode local), tout est permis. */
let users = [];
try { users = JSON.parse(localStorage.getItem("sc-users") || "[]"); } catch {}
/* Entreprises : un utilisateur appartient à (au plus) une entreprise ; affecter une entreprise à un chantier ou à des points vaut pour tous ses membres */
let companies = [];
try { companies = JSON.parse(localStorage.getItem("sc-companies") || "[]"); } catch {}
const companyById = (id) => companies.find((k) => k.id === id);
const companyName = (id) => { const k = companyById(id); return k ? k.nom : "(entreprise supprimée)"; };
const userById = (id) => users.find((u) => u.id === id);
const userName = (id) => { const u = userById(id); return u ? u.nom || u.email || id : "(compte inconnu)"; };
const Auth = {
  get on() { return typeof Sync !== "undefined" && Sync.enabled && !!Sync.user; },
  get uid() { return typeof Sync !== "undefined" && Sync.user ? Sync.user.uid : ""; },
  get me() { return userById(this.uid) || null; },
  get company() { const m = this.me; return (m && m.company) || ""; },
  get canCreate() { // super-admin, ou administrateur d'au moins un chantier : peut créer des chantiers et des comptes d'installateurs
    return this.isSuper || (this.on && chantiers.some((c) => c.members && c.members[this.uid] === "admin"));
  },
  get isSuper() {
    if (typeof Sync === "undefined" || !Sync.enabled) return true;
    if (!this.on) return false;
    const mail = ((Sync.user && Sync.user.email) || "").toLowerCase();
    return (CONFIG.superAdmins || []).some((m) => String(m).toLowerCase() === mail) || (!!this.me && this.me.role === "super");
  },
};
function roleOf(c) { // "super" | "admin" | "poseur" (= installateur) | null
  if (!c) return null;
  if (typeof Sync === "undefined" || !Sync.enabled) return "super"; // mode local : tout est permis
  if (!Auth.on) return null; // pas encore connecté : on n'affiche rien (évite le clignotement des boutons)
  if (Auth.isSuper) return "super";
  if (c.members && c.members[Auth.uid]) return c.members[Auth.uid];
  return viaCompany(c) ? "poseur" : null; // accès par l'entreprise
}
const viaCompany = (c) => !!(c && Auth.company && (c.companyIds || []).includes(Auth.company));
const canAdmin = (c) => { const r = roleOf(c); return r === "super" || r === "admin"; };
const canWork = (c) => { const r = roleOf(c); return r === "super" || r === "admin" || r === "poseur"; }; // le rôle « client » est en lecture seule
function lockRO(root) { // lecture seule : champs désactivés, boutons d'action masqués
  if (!root) return;
  root.querySelectorAll("input,textarea,select").forEach((e) => { if (e.type !== "search") e.disabled = true; });
  root.querySelectorAll(".btns, .photo .x").forEach((e) => { e.hidden = true; e.style.display = "none"; });
}
const distM = (a, b) => { const R = 6371000, r = Math.PI / 180, dLa = (b.lat - a.lat) * r, dLo = (b.lng - a.lng) * r, h = Math.sin(dLa / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLo / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
/* Comptes que la personne connectée a le droit de voir / gérer : tous pour un super-admin, sinon ceux qu'elle a créés ou qui sont sur ses chantiers */
function manageableUsers() { // admins de chantier et super-admins voient tous les comptes ; les installateurs aucun
  return Auth.canCreate ? users : [];
}
/* Comptes concernés par une affectation (personnes + membres des entreprises) */
const accountsOfCompany = (k) => users.filter((u) => u.company === k);
function accountNames(personIds = [], coIds = []) {
  const set = new Map();
  for (const id of personIds) set.set(id, userName(id));
  for (const k of coIds) for (const u of accountsOfCompany(k)) set.set(u.id, u.nom || u.email);
  return [...set.values()];
}
const assignedTo = (o, id, co) => (o.assign || []).includes(id) || (!!co && (o.assignCo || []).includes(co));
function claimChantier(c) { // le créateur (non super-admin) devient administrateur de son chantier
  if (typeof Sync !== "undefined" && Sync.enabled && Auth.on && !Auth.isSuper) { c.members = { [Auth.uid]: "admin" }; c.memberIds = [Auth.uid]; }
  return c;
}
const myChantiers = () => chantiers.filter((c) => roleOf(c));
const isRestricted = (c, id) => !!(c && ((c.restricted && c.restricted[id]) || (id === Auth.uid && viaCompany(c) && !(c.members && c.members[id]) && c.restrictedCo && c.restrictedCo[Auth.company])));
const assignedToMe = (p) => (p.assign || []).includes(Auth.uid) || (!!Auth.company && (p.assignCo || []).includes(Auth.company));
const polesOf = (cid) => {
  const all = poles.filter((p) => p.chantierId === cid);
  const c = chantierById(cid); // par défaut tout membre voit tout le chantier ; un installateur « restreint » ne voit que les candélabres qui lui sont affectés
  return roleOf(c) === "poseur" && isRestricted(c, Auth.uid) ? all.filter(assignedToMe) : all;
};
/* Photos : un administrateur gère tout ; un installateur ne supprime / remplace que ses propres photos (la copie Drive n'est jamais supprimée) */
const isMine = (m) => m.uid ? m.uid === Auth.uid : (!!m.auteur && m.auteur === getAuteur());
function canEditPhoto(m) {
  const c = chantierById(m.chantierId); if (!c) return true;
  if (canAdmin(c)) return true;
  if (!canWork(c)) return false;
  if (m.phase === "constat") return false;
  if (m.phase === "correction") {
    const r = reserves.find((x) => x.id === m.reserveId); if (!r) return false;
    if (r.statut !== "ouverte" || (m.round || 1) !== (r.cycle || 1)) return false;
  }
  return isMine(m);
}
async function setMember(c, uid, role) { // role : "admin" | "poseur" | "" (retirer)
  c.members = c.members || {};
  if (role) c.members[uid] = role;
  else { delete c.members[uid]; if (c.restricted) delete c.restricted[uid]; for (const p of poles.filter((x) => x.chantierId === c.id && (x.assign || []).includes(uid))) { p.assign = p.assign.filter((a) => a !== uid); await savePole(p); } }
  c.memberIds = Object.keys(c.members); await saveChantier(c);
}
const reserveById = (id) => reserves.find((r) => r.id === id);
const byDate = (a, b) => String(a.date).localeCompare(String(b.date));

/* Branchement de la base partagée (js/sync.js) : par défaut ne fait rien (mode 100 % local). */
const hooks = { push() {}, remove() {}, removeMany() {} };

/* La liste des photos d'une étape (photoIds) est toujours reconstruite depuis pmetas : c'est ce qui permet
   à deux téléphones d'ajouter des photos à la même étape sans s'écraser. */
function reconcilePole(p) {
  const by = {};
  for (const m of pmetas) if (m.poleId === p.id && m.stepId && !m.reserveId) (by[m.stepId] = by[m.stepId] || []).push(m);
  for (const k of Object.keys(p.steps || {})) p.steps[k].photoIds = (by[k] || []).sort(byDate).map((m) => m.id);
  for (const k of Object.keys(by)) if (!p.steps[k]) stepState(p, k).photoIds = by[k].sort(byDate).map((m) => m.id);
  for (const k of Object.keys(p.steps || {})) { const s = p.steps[k]; if (s.photoIds.length && !s.checked) { s.checked = true; if (!s.date) s.date = by[k][by[k].length - 1].date; } } // photo = étape réalisée
}
const metasOfReserve = (id, phase) => pmetas.filter((m) => m.reserveId === id && (!phase || m.phase === phase)).sort(byDate);
const reconcileAll = () => poles.forEach(reconcilePole);

async function loadAll() {
  chantiers = await DB.all("chantiers"); poles = await DB.all("poles"); pmetas = await DB.all("pmeta"); reserves = await DB.all("reserves");
  reconcileAll();
  for (const p of poles) { const id = mastId(p); if (id && p.code !== id) { p.code = id; p.updated = Date.now(); await DB.put("poles", p); } } // code = ID du mât (anciens points « PC-005 »)
}
async function saveChantier(c) { c.updated = Date.now(); await DB.put("chantiers", c); hooks.push("chantiers", c); }
async function savePole(p) { p.updated = Date.now(); await DB.put("poles", p); hooks.push("poles", p); }
async function saveReserve(r) { r.updated = Date.now(); await DB.put("reserves", r); hooks.push("reserves", r); }
async function savePhoto(meta, buf, type = "image/jpeg") { // octets + description
  meta.updated = Date.now(); if (!meta.uid && Auth.uid) meta.uid = Auth.uid;
  await DB.put("photos", { id: meta.id, buf, type }); await DB.put("pmeta", meta);
  pmetas.push(meta); hooks.push("pmeta", meta);
}
async function savePmeta(m) { m.updated = Date.now(); await DB.put("pmeta", m); hooks.push("pmeta", m); }
async function deletePhoto(m) {
  await DB.del("photos", m.id); await DB.del("pmeta", m.id); await DB.del("outbox", m.chantierId + "|" + m.id);
  pmetas = pmetas.filter((x) => x.id !== m.id); hooks.remove("pmeta", m.id);
  const p = m.poleId && poleById(m.poleId); if (p) reconcilePole(p);
}

function newChantier() {
  return {
    id: uid(), nom: "", client: "", commune: "", poseur: "", debut: "", fin: "", prevu: 0,
    etapes: CONFIG.etapes.map((e) => ({ id: uid(), ...e })),
    drive: { folderName: "", files: {} }, champs: [], members: {}, memberIds: [], created: Date.now(), updated: Date.now(),
  };
}
function newPole(chantierId, code) {
  return { id: uid(), chantierId, code, gamme: "", taille: "", variante: "", option: "", sens: "", num: nextNum(chantierId), agl: "", assign: [], assignCo: [], gw: false, gwId: "", gwSrc: "", modele: "", extra: {}, lat: "", lng: "", notes: "", steps: {}, created: Date.now(), updated: Date.now() };
}
/* ---- Identification des mâts : GAMME-TAILLE.VARIANTE-OPTION-N  (ex. SMART-4.2-FD-12, SKY-8.1-SC-3)  ou  NOW-MODÈLE-N (ex. NOW-FOLLOW S-5)
   Smart / Sky : taille 4-8 (liste extensible), variante .1 (→ SC) ou .2 (→ FD ou VD). Now : Brut / Follow S / Follow L / Follow Up / Crystal.
   N = numéro propre au chantier (repart à 1 pour chaque nouveau chantier). */
const MAST = { gammes: ["Smart", "Sky", "Now"], tailles: ["4", "5", "6", "7", "8"], variantes: ["1", "2"], options2: ["FD", "VD"], sky: ["HELIA-S", "HELIA-M", "SUNSET"], now: ["Brut", "Follow S", "Follow L", "Follow Up", "Crystal"] };
const mastOpts = (c) => ({ tailles: [...MAST.tailles, ...(((c && c.idOpts) || {}).tailles || [])], now: [...MAST.now, ...(((c && c.idOpts) || {}).now || [])] });
const isNow = (g) => String(g).toLowerCase() === "now";
const isSky = (g) => String(g).toLowerCase() === "sky";
const skyHelia = (o) => /^HELIA/i.test(o || ""); // Helia S / M : sens UP ou DOWN
function mastComplete(f) {
  if (!f || !f.gamme || !f.taille) return false;
  if (isNow(f.gamme)) return true;
  if (isSky(f.gamme)) return !!f.option && (!skyHelia(f.option) || !!f.sens); // Sky : .1 (SC) imposé ; HeliaS / HeliaM (+ UP/DOWN) / Sunset
  return !!f.variante && (String(f.variante) === "1" || !!f.option);
}
function mastId(f) { // identifiant complet, ou "" s'il manque une information
  if (!mastComplete(f) || !f.num) return "";
  const sp = f.spec ? "-" + String(f.spec).trim().toUpperCase().replace(/\s+/g, "-").replace(/[\/\\]/g, "") : "";
  return mastBase(f) + sp;
}
function mastBase(f) {
  const G = String(f.gamme).toUpperCase(), T = String(f.taille).toUpperCase();
  if (isNow(f.gamme)) return `${G}-${T}-${f.num}`;
  if (isSky(f.gamme)) return `${G}-${T}.1-${String(f.option).toUpperCase()}-${skyHelia(f.option) ? String(f.sens).toUpperCase() + "-" : ""}${f.num}`;
  const opt = String(f.variante) === "1" ? "SC" : String(f.option).toUpperCase();
  return `${G}-${T}.${f.variante}-${opt}-${f.num}`;
}
function applyMast(p) { const id = mastId(p); if (id) p.code = id; return id; }
function nextNum(cid) { let m = 0; for (const p of poles) if (p.chantierId === cid && +p.num > m) m = +p.num; return m + 1; }
function newPoleM(cid, st) { // code du candélabre = ID du mât (GAMME-TAILLE.VARIANTE-OPTION-N) : toutes les informations sont obligatoires à la création
  const p = newPole(cid, ""); Object.assign(p, { gamme: st.gamme, taille: st.taille, variante: isSky(st.gamme) ? "1" : st.variante, option: st.option, sens: st.sens || "", spec: st.spec || "" }); applyMast(p); return p;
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
/* Gateway (GW) : « étape » supplémentaire, présente seulement sur les candélabres où l'administrateur a prévu une GW ; elle compte dans l'avancement, placée juste après l'étape QR code (avant la Réception) */
const GW_STEP = { id: "gw", label: "Gateway (GW)", hint: "Photo de l’étiquette de la gateway : son QR code (EUI) est lu automatiquement", photoRequired: true, kind: "gw" };
/* Mât Smart .2 VD : deux QR codes (AGL n°1 et n°2), chacun avec sa photo */
const isVD = (p) => !!p && (p.__all || (String(p.gamme).toLowerCase() === "smart" && String(p.variante) === "2" && String(p.option).toUpperCase() === "VD"));
const QR2_STEP = { id: "qr2", label: "QR Code n°2 (VD)", hint: "Second QR code du mât VD : il est lu automatiquement", photoRequired: true, kind: "qr2" };
const stepsOf = (c, p) => {
  const gw = !!(p && p.gw), vd = isVD(p);
  if (!gw && !vd) return c.etapes;
  let i = c.etapes.findIndex((s) => s.kind === "qr"); i = i >= 0 ? i + 1 : Math.max(0, c.etapes.length - 1);
  const base = vd ? c.etapes.map((s) => s.kind === "qr" ? { ...s, label: s.label + " n°1" } : s) : c.etapes;
  return [...base.slice(0, i), ...(vd ? [QR2_STEP] : []), ...(gw ? [GW_STEP] : []), ...base.slice(i)];
};
const allSteps = (c) => stepsOf(c, { gw: true, __all: true }); // toutes les étapes possibles, GW comprise (filtres, exports)
function stepDone(p, st) {
  const s = p.steps[st.id];
  return !!s && (s.checked || s.photoIds.length > 0); // la case « réalisé » est cochée automatiquement dès qu'il y a une photo
}
function progress(c, p) {
  const L = stepsOf(c, p), T = L.length, D = L.filter((st) => stepDone(p, st)).length;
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
const prettyName = (mail) => String(mail || "").split("@")[0].split(/[._\-+]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ");
const accountName = () => { if (!Auth.on) return ""; const m = Auth.me; return (m && m.nom) || prettyName(Sync.user && Sync.user.email); };
const getAuteur = () => { const a = accountName(); if (a) return a; try { return localStorage.getItem("sc-auteur") || ""; } catch { return ""; } };
const setAuteur = (v) => { if (!Auth.on) { try { localStorage.setItem("sc-auteur", v); } catch {} } refreshMe(); };
function refreshMe() {
  const a = getAuteur(), n = $("#meName"); if (n) n.textContent = (a || "").split(" ")[0];
  const o = $("#btnOut"); if (o) o.hidden = !Auth.on;
  const u = $("#btnUsers"); if (u) u.hidden = !(Auth.on && Auth.canCreate);
}

/* ---------- GPS ---------- */
function getPosQuick(timeout = 6000) { // pour horodater une photo, sans bloquer
  return new Promise((res0) => {
    let fin = false; const res = (v) => { if (!fin) { fin = true; res0(v); } };
    setTimeout(() => res(null), timeout + 1500); // certains téléphones n'appellent jamais le retour de la géolocalisation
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

/* Champs d'identification d'un candélabre : le modèle + les champs issus de l'import CSV (propres à chaque chantier) */
const fieldDefs = (c) => [{ key: "modele", label: "Modèle" }, ...((c && c.champs) || [])];
const fieldVal = (p, key) => (key === "modele" ? p.modele : (p.extra || {})[key]) || "";
