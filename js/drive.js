/* ==========================================================================
   Google Drive : photos, CSV et dossier PDF, avec file d'attente hors connexion.
   Chaque photo prise est mise en file d'attente sur l'appareil (table « outbox »),
   puis envoyée dès que le réseau et l'autorisation Google le permettent.
   Portée « drive.file » : l'appli ne voit et ne modifie QUE les fichiers qu'elle a créés.
   Arborescence : <Dossier racine> / <commune - chantier> / <candélabre> / photos…
   ========================================================================== */
const driveEnabled = () => !!CONFIG.googleClientId;
const driveWanted = () => { if (!driveEnabled()) return false; try { return localStorage.getItem("sc-drive") !== "0"; } catch { return true; } };
const setDriveWanted = (v) => { try { localStorage.setItem("sc-drive", v ? "1" : "0"); } catch {} };

let gisPromise = null, driveToken = null, driveTokenExp = 0, flushing = false, lastFail = 0, again = false;
const folderCache = {};
try {
  const t = JSON.parse(sessionStorage.getItem("sc-drive-token") || "null");
  if (t && t.exp > Date.now() + 60000) { driveToken = t.v; driveTokenExp = t.exp; }
} catch {}
const tokenValid = () => !!driveToken && Date.now() < driveTokenExp - 60000;
function dropToken() { driveToken = null; driveTokenExp = 0; try { sessionStorage.removeItem("sc-drive-token"); } catch {} }

function loadGis() {
  if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((res, rej) => {
    const s = el("script", { src: "https://accounts.google.com/gsi/client", async: true });
    s.onload = res;
    s.onerror = () => { gisPromise = null; rej(new Error("connexion à Google impossible (réseau ?)")); };
    document.head.append(s);
  });
  return gisPromise;
}
/* interactive = true : peut ouvrir la fenêtre Google (à appeler depuis un clic). false : tentative silencieuse. */
let tokenInflight = null;
function getDriveToken(interactive = true) {
  if (tokenValid()) return Promise.resolve(driveToken);
  if (!navigator.onLine) return Promise.reject(new Error("pas de connexion"));
  if (tokenInflight) return tokenInflight; // plusieurs vignettes à la fois : une seule demande à Google
  return (tokenInflight = requestToken(interactive).finally(() => { tokenInflight = null; }));
}
function requestToken(interactive) {
  return loadGis().then(() => new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: "https://www.googleapis.com/auth/drive.file",
      callback: (r) => {
        if (r.error) return reject(new Error(r.error_description || r.error));
        driveToken = r.access_token;
        driveTokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        try { sessionStorage.setItem("sc-drive-token", JSON.stringify({ v: driveToken, exp: driveTokenExp })); } catch {}
        resolve(driveToken);
      },
      error_callback: (e) => reject(new Error(e && e.type === "popup_closed" ? "connexion Google annulée" : "connexion Google à confirmer")),
    });
    client.requestAccessToken({ prompt: interactive ? "" : "none" });
  }));
}
async function driveApi(path, token, init = {}) {
  const r = await fetch("https://www.googleapis.com" + path, { ...init, headers: { Authorization: "Bearer " + token, ...(init.headers || {}) } });
  if (!r.ok) {
    let why = ""; try { const j = await r.json(); why = (j.error && (j.error.message || j.error.status)) || ""; } catch {}
    const e = new Error("erreur Google Drive " + r.status + (why ? " – " + why.slice(0, 160) : "")); e.status = r.status; if (r.status === 401) dropToken(); throw e;
  }
  return r.json();
}
const qEsc = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function driveFolder(token, name, parentId) {
  const q = `mimeType='application/vnd.google-apps.folder' and trashed=false and name='${qEsc(name)}'` + (parentId ? ` and '${parentId}' in parents` : "");
  const found = await driveApi(`/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id)&pageSize=1`, token);
  if (found.files && found.files.length) return found.files[0].id;
  const made = await driveApi("/drive/v3/files?fields=id", token, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", ...(parentId ? { parents: [parentId] } : {}) }),
  });
  return made.id;
}
async function ensurePath(token, path) { // path = ["racine", "chantier", "PC-001"]
  let parent = null, key = "";
  for (const name of path) {
    key += "/" + name;
    if (!folderCache[key]) folderCache[key] = await driveFolder(token, name, parent);
    parent = folderCache[key];
  }
  return { id: parent, url: "https://drive.google.com/drive/folders/" + parent };
}
const resetFolderCache = () => { for (const k of Object.keys(folderCache)) delete folderCache[k]; };

async function driveCreate(token, folderId, name, blob, mime) {
  const b = "sc" + uid();
  const meta = JSON.stringify({ name, parents: [folderId], mimeType: mime });
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`, blob, `\r\n--${b}--`]);
  return driveApi("/upload/drive/v3/files?uploadType=multipart&fields=id", token, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${b}` }, body });
}
async function driveSend(token, folderId, name, blob, mime, existingId) {
  if (existingId) { // fichier déjà envoyé (CSV, PDF) : on le remplace au lieu de créer un doublon
    try { return await driveApi(`/upload/drive/v3/files/${existingId}?uploadType=media&fields=id`, token, { method: "PATCH", headers: { "Content-Type": mime }, body: blob }); }
    catch (e) { if (e.status !== 404) throw e; }
  }
  return driveCreate(token, folderId, name, blob, mime);
}

/* ---------- File d'attente ---------- */
const chantierFolderPreview = (c) => (c.drive && c.drive.folderName) || fileSafe([c.commune, c.nom].filter(Boolean).join(" - ")) || "Chantier";
const chantierFolderName = (c) => { // figé à la première mise en file d'attente, pour que le dossier Drive reste le même ensuite
  if (!c.drive) c.drive = { folderName: "", files: {} };
  if (!c.drive.folderName) c.drive.folderName = fileSafe([c.commune, c.nom].filter(Boolean).join(" - ")) || "Chantier " + c.id;
  return c.drive.folderName;
};
async function enqueuePhoto(c, p, photo, force = false, replaceId = "") {
  if (!force && !driveWanted()) return;
  const si = c.etapes.findIndex((s) => s.id === photo.stepId);
  const st = c.etapes[si];
  const n = stepState(p, photo.stepId).photoIds.indexOf(photo.id) + 1;
  const name = fileSafe(photo.stepId === "gw" ? `${p.code} - GW Gateway - ${n}` : `${p.code} - ${String(si + 1).padStart(2, "0")} ${st ? st.label : "photo"} - ${n}`) + ".jpg";
  await DB.put("outbox", { id: c.id + "|" + photo.id, chantierId: c.id, key: photo.id, kind: "photo", photoId: photo.id, name, mime: "image/jpeg", replaceId,
    path: [CONFIG.driveRootFolder, chantierFolderName(c), fileSafe(p.code) || "sans-code"], created: Date.now() });
  await saveChantier(c);
  refreshOutbox();
}
async function enqueueReservePhoto(c, r, photo, force = false, replaceId = "") { // dossier « Réserves / R-001 »
  if (!force && !driveWanted()) return;
  const n = metasOfReserve(r.id, photo.phase).findIndex((x) => x.id === photo.id) + 1;
  const name = fileSafe(`${r.code} (${resPlace(r)}) - ${photo.phase} - ${n}`) + ".jpg";
  await DB.put("outbox", { id: c.id + "|" + photo.id, chantierId: c.id, key: photo.id, kind: "photo", photoId: photo.id, name, mime: "image/jpeg", replaceId,
    path: [CONFIG.driveRootFolder, chantierFolderName(c), "Réserves", fileSafe(r.code)], created: Date.now() });
  await saveChantier(c);
  refreshOutbox();
}
async function enqueueFile(c, kind, name, blob, mime) { // CSV ou PDF : le dernier remplace le précédent
  if (!driveWanted()) return false;
  await DB.put("outbox", { id: c.id + "|" + kind, chantierId: c.id, key: kind, kind, name, mime, data: await blob.arrayBuffer(),
    path: [CONFIG.driveRootFolder, chantierFolderName(c)], created: Date.now() });
  await saveChantier(c);
  refreshOutbox();
  return true;
}
async function enqueueUnsentPhotos(c) { // photos prises avant l'activation de Drive (uniquement celles qui sont sur cet appareil)
  let n = 0;
  const queued = new Set((await DB.all("outbox")).map((o) => o.id));
  for (const m of pmetas.filter((x) => x.chantierId === c.id && !x.driveId && !queued.has(c.id + "|" + x.id))) {
    const rec = await DB.get("photos", m.id); if (!rec || !rec.buf) continue;
    if (m.reserveId) { const r = reserveById(m.reserveId); if (r) { await enqueueReservePhoto(c, r, m, true); n++; } }
    else { const p = poleById(m.poleId); if (p) { await enqueuePhoto(c, p, m, true); n++; } }
  }
  return n;
}
/* Remplacer une photo : même identifiant, nouveau contenu ; le fichier Drive est écrasé (pas de doublon) */
async function replacePhoto(m, file) {
  const comp = await compressPhoto(file); m.rev = (m.rev || 0) + 1;
  await DB.put("photos", { id: m.id, buf: await comp.blob.arrayBuffer(), type: "image/jpeg", rev: m.rev });
  m.replacedAt = nowIso(); m.replacedBy = getAuteur() || ""; await savePmeta(m);
  const c = chantierById(m.chantierId); if (!c) return;
  const old = m.driveId || "";
  if (m.reserveId) { const r = reserveById(m.reserveId); if (r) await enqueueReservePhoto(c, r, m, !!old, old); }
  else { const p = poleById(m.poleId); if (p) await enqueuePhoto(c, p, m, !!old, old); }
  if (old && !(await DB.get("outbox", c.id + "|" + m.id))) toast("Photo remplacée (Drive non activé : pas d’envoi)");
}
/* Compare les photos de l'appareil avec ce qui existe réellement sur Drive et renvoie les manquantes (ou remplace les liens cassés) */
async function compareWithDrive(c, onProgress) {
  const token = await getDriveToken(true), ids = new Set(); let page = "";
  do {
    const j = await driveApi(`/drive/v3/files?q=${encodeURIComponent("trashed=false")}&fields=nextPageToken,files(id)&pageSize=1000${page ? "&pageToken=" + page : ""}`, token);
    (j.files || []).forEach((f) => ids.add(f.id)); page = j.nextPageToken || "";
    if (onProgress) onProgress(`${ids.size} fichier(s) trouvé(s) sur Drive…`);
  } while (page);
  resetFolderCache();
  const res = { ok: 0, requeued: 0, noLocal: 0, foreign: 0, total: 0 };
  const queued = new Set((await DB.all("outbox")).map((o) => o.id));
  for (const m of pmetas.filter((x) => x.chantierId === c.id)) {
    res.total++;
    if (m.driveId && ids.has(m.driveId)) { res.ok++; continue; }
    if (m.driveId && m.uid && m.uid !== Auth.uid) { res.foreign++; continue; } // envoyée par le Drive d'un collègue : non vérifiable d'ici
    const rec = await DB.get("photos", m.id);
    if (!rec || !rec.buf) { res.noLocal++; continue; }
    if (m.driveId) { m.driveId = ""; await savePmeta(m); }
    if (queued.has(c.id + "|" + m.id)) { res.requeued++; continue; }
    if (m.reserveId) { const r = reserveById(m.reserveId); if (r) await enqueueReservePhoto(c, r, m, true); else continue; }
    else { const p = poleById(m.poleId); if (p) await enqueuePhoto(c, p, m, true); else continue; }
    res.requeued++;
  }
  for (const k of Object.keys((c.drive && c.drive.files) || {})) if (!ids.has(c.drive.files[k])) delete c.drive.files[k]; // exports (PDF/CSV) disparus : seront recréés
  await saveChantier(c);
  return res;
}
/* Envoie tout ce qui est en attente. Ne lève jamais d'erreur : en cas d'échec, les fichiers restent dans la file. */
async function flushOutbox(token, onProgress) {
  if (flushing) return { sent: 0, left: -1, busy: true };
  flushing = true;
  let sent = 0, err = null;
  try {
    const items = (await DB.all("outbox")).sort((a, b) => (a.kind !== "photo") - (b.kind !== "photo") || a.created - b.created); // photos d'abord
    for (let n = 0; n < items.length; n++) {
      const it = items[n];
      const msg = `☁️ Envoi sur Google Drive… ${n + 1}/${items.length}`;
      setOutboxText(msg); if (onProgress) onProgress(msg);
      const c = chantierById(it.chantierId);
      if (!c) { await DB.del("outbox", it.id); continue; } // chantier supprimé
      if (!c.drive) c.drive = { folderName: "", files: {} };
      const known = c.drive.files[it.key];
      let blob, meta = null;
      if (it.kind === "photo") {
        meta = pmetas.find((x) => x.id === it.photoId);
        if (!meta || (meta.driveId && !it.replaceId)) { await DB.del("outbox", it.id); continue; } // photo supprimée ou déjà sur Drive
        const ph = await DB.get("photos", it.photoId);
        if (!ph || !ph.buf) { await DB.del("outbox", it.id); continue; }
        blob = new Blob([ph.buf], { type: ph.type || "image/jpeg" });
      } else blob = new Blob([it.data], { type: it.mime });
      let folder = await ensurePath(token, it.path), r;
      let existing = it.kind === "photo" ? it.replaceId || null : known || null; // remplacement : on écrase le fichier Drive au lieu d'en créer un second
      if (existing) { try { const f = await driveApi(`/drive/v3/files/${existing}?fields=id,trashed`, token); if (f.trashed) existing = null; } catch (e) { if (e.status === 404) existing = null; else throw e; } }
      try { r = await driveSend(token, folder.id, it.name, blob, it.mime, existing); }
      catch (e) { // dossier supprimé depuis : on le recrée et on réessaie une fois
        if (e.status !== 404) throw e;
        resetFolderCache(); folder = await ensurePath(token, it.path);
        r = await driveSend(token, folder.id, it.name, blob, it.mime, null);
      }
      if (meta) { meta.driveId = r.id; if (it.replaceId) meta.syncRev = meta.rev || 0; await savePmeta(meta); } // l'identifiant Drive est partagé avec les collègues
      else {
        c.drive.files[it.key] = r.id;
        c.drive.folderUrl = "https://drive.google.com/drive/folders/" + (await ensurePath(token, [CONFIG.driveRootFolder, c.drive.folderName])).id;
        await saveChantier(c);
      }
      await DB.del("outbox", it.id);
      sent++;
    }
  } catch (e) { err = e; console.error("Drive", e); }
  finally { flushing = false; refreshOutbox(); }
  const left = (await DB.all("outbox").catch(() => [])).length;
  return { sent, left, err };
}

/* ---------- Bandeau « en attente d'envoi » ---------- */
function setOutboxText(t) { const x = $("#outboxTxt"); if (x) x.textContent = t; }
async function refreshOutbox() {
  const box = $("#outbox");
  if (!box) return 0;
  if (!driveEnabled()) { box.hidden = true; return 0; }
  let n = 0;
  try { n = (await DB.all("outbox")).length; } catch {}
  box.hidden = n === 0;
  if (n) {
    const on = navigator.onLine;
    setOutboxText(`${on ? "☁️" : "📴"} ${n} fichier${n > 1 ? "s" : ""} en attente d’envoi vers Google Drive${on ? "" : " (hors connexion : envoi automatique au retour du réseau)"}`);
    $("#outboxBtn").disabled = !on;
  }
  return n;
}
function reportFlush(r) {
  if (r.busy) return;
  if (r.err && r.left) toast(`⚠️ Google Drive : envoi interrompu, ${r.left} fichier(s) restent en attente — ${r.err.message || "erreur"}`, 12000);
  else if (r.sent) toast(`📁 ${r.sent} fichier${r.sent > 1 ? "s" : ""} envoyé${r.sent > 1 ? "s" : ""} sur Google Drive`);
}
async function manualFlush() { // clic = fenêtre Google autorisée
  try {
    const token = await getDriveToken(true);
    reportFlush(await withBusy((set) => flushOutbox(token, set), "Envoi sur Google Drive…"));
  } catch (e) { toast("⚠️ Google Drive : " + (e.message || "échec")); }
}
async function autoFlush(force = false) { // au démarrage, après chaque photo, au retour du réseau, au retour sur l'appli
  if (!driveEnabled() || !navigator.onLine) return;
  if (flushing) { again = true; return; }                       // un envoi est en cours : on relancera juste après
  if (!force && Date.now() - lastFail < 20000) return;          // après un échec (ex. Google demande une action), on ne harcèle pas
  if (!(await refreshOutbox())) return;
  try {
    const r = await flushOutbox(await getDriveToken(false));    // silencieux ; sinon le bandeau garde son bouton
    reportFlush(r);
    if (r.err) lastFail = Date.now(); else lastFail = 0;
  } catch (e) { lastFail = Date.now(); console.info("Envoi automatique différé :", e.message); return; }
  if (again) { again = false; autoFlush(); }
}
function initOffline() {
  const btn = $("#outboxBtn"); if (btn) btn.addEventListener("click", manualFlush);
  window.addEventListener("online", () => { toast("🌐 Connexion rétablie"); refreshOutbox(); autoFlush(true); });
  window.addEventListener("offline", () => { toast("📴 Hors connexion : tout reste enregistré sur l’appareil"); refreshOutbox(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) autoFlush(true); });
  if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW", e)));
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch {}
}

/* ---------- Lire une photo : copie locale, sinon téléchargement depuis Drive (photo prise sur un autre téléphone) ---------- */
let silentBlockUntil = 0;
async function getPhotoBlob(m, interactive = false) {
  const rec = await DB.get("photos", m.id);
  if (rec && rec.buf && (rec.rev || 0) >= (m.rev || 0)) return new Blob([rec.buf], { type: rec.type || "image/jpeg" });
  const stale = rec && rec.buf ? new Blob([rec.buf], { type: rec.type || "image/jpeg" }) : null; // copie locale plus ancienne que la version remplacée ailleurs
  if (!m.driveId || !driveEnabled() || !navigator.onLine) return stale;
  if (!interactive && Date.now() < silentBlockUntil) return stale;
  let token;
  try { token = await getDriveToken(interactive); } catch (e) { if (!interactive) silentBlockUntil = Date.now() + 30000; throw e; }
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${m.driveId}?alt=media`, { headers: { Authorization: "Bearer " + token } });
  if (!r.ok) { if (r.status === 401) dropToken(); return stale; }
  const buf = await r.arrayBuffer();
  await DB.put("photos", { id: m.id, buf, type: "image/jpeg", rev: m.rev || 0 }); // gardée sur cet appareil ensuite
  return new Blob([buf], { type: "image/jpeg" });
}
