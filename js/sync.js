/* ==========================================================================
   Base partagée : Firebase (Firestore + Authentification e-mail / mot de passe).
   Principe : la base locale de l'appareil (IndexedDB) reste la référence pour l'affichage (rapide, marche hors connexion).
   Chaque enregistrement local est aussi envoyé à Firestore ; les changements des autres appareils arrivent en direct
   et sont recopiés en local. Firestore garde lui-même la file des envois tant qu'il n'y a pas de réseau.
   Règle de fusion : la modification la plus récente gagne (champ « updated »).
   Les octets des photos ne passent PAS par Firebase : ils vont sur Google Drive (js/drive.js).
   ========================================================================== */
const Sync = (() => {
  const cfg = CONFIG.firebase || {};
  const enabled = !!(cfg.apiKey && cfg.projectId) && typeof firebase !== "undefined";
  const COLLS = ["chantiers", "poles", "pmeta", "reserves"];
  let auth = null, db = null, user = null, skipped = false, pendingN = 0, errMsg = "", started = false, chain = Promise.resolve();
  const clean = (o) => JSON.parse(JSON.stringify(o));

  /* Où ranger un document reçu, selon sa collection */
  const KIND = {
    chantiers: { store: "chantiers", list: () => chantiers, set: (a) => { chantiers = a; } },
    poles: { store: "poles", list: () => poles, set: (a) => { poles = a; } },
    pmeta: { store: "pmeta", list: () => pmetas, set: (a) => { pmetas = a; } },
    reserves: { store: "reserves", list: () => reserves, set: (a) => { reserves = a; } },
  };

  /* ---------- Pastille d'état dans l'en-tête ---------- */
  function status() {
    if (!enabled) return { ico: "", txt: "", cls: "off" };
    if (!user) return { ico: "🔒", txt: "Se connecter", cls: "warn" };
    if (errMsg) return { ico: "⚠️", txt: "Erreur de synchro", cls: "bad" };
    if (!navigator.onLine) return { ico: "📴", txt: pendingN ? `Hors ligne · ${pendingN} en attente` : "Hors ligne", cls: "warn" };
    if (pendingN) return { ico: "⏳", txt: `Envoi… (${pendingN})`, cls: "warn" };
    return { ico: "✅", txt: "Synchronisé", cls: "ok" };
  }
  function badge() {
    const b = $("#syncState"); if (!b) return;
    const s = status(); b.hidden = !enabled; b.className = "sync " + s.cls; b.textContent = `${s.ico} ${s.txt}`;
  }
  const track = (p) => {
    pendingN++; badge();
    return Promise.resolve(p).then(() => { errMsg = ""; }).catch((e) => { console.warn("Synchro", e); errMsg = (e && e.code) || "erreur"; })
      .finally(() => { pendingN = Math.max(0, pendingN - 1); badge(); });
  };
  const ok = () => enabled && db && user;

  /* ---------- Envoi vers Firestore ---------- */
  function push(coll, obj) { if (ok() && obj && obj.id) track(db.collection(coll).doc(obj.id).set(clean(obj), { merge: true })); }
  function remove(coll, id) { if (ok() && id) track(db.collection(coll).doc(id).delete()); }
  function removeMany(list) { // [[coll,id], …] par paquets
    if (!ok()) return;
    for (let i = 0; i < list.length; i += 400) {
      const b = db.batch();
      for (const [coll, id] of list.slice(i, i + 400)) b.delete(db.collection(coll).doc(id));
      track(b.commit());
    }
  }
  /* Renvoie ce qui a été modifié sur cet appareil depuis la dernière connexion (ou tout, si force) */
  function catchUp(force) {
    if (!ok()) return;
    const key = "sc-sync-mark-" + user.uid;
    let mark = 0; try { mark = force ? 0 : Number(localStorage.getItem(key) || 0); } catch {}
    const t0 = Date.now(), items = [];
    for (const name of COLLS) for (const x of KIND[name].list()) if ((x.updated || 0) > mark) items.push([name, x]);
    for (let i = 0; i < items.length; i += 400) {
      const b = db.batch();
      for (const [name, x] of items.slice(i, i + 400)) b.set(db.collection(name).doc(x.id), clean(x), { merge: true });
      track(b.commit());
    }
    try { localStorage.setItem(key, String(t0)); } catch {}
    return items.length;
  }

  /* ---------- Réception depuis Firestore ---------- */
  async function upsertLocal(name, d) {
    const K = KIND[name], list = K.list(), i = list.findIndex((x) => x.id === d.id);
    if (i >= 0 && (list[i].updated || 0) >= (d.updated || 0)) return false; // on a déjà aussi récent
    let obj = d;
    if (i >= 0) { obj = list[i]; for (const k of Object.keys(obj)) delete obj[k]; Object.assign(obj, d); } // même objet : les écrans ouverts le gardent
    else list.push(d);
    await DB.put(K.store, obj);
    return true;
  }
  async function dropPhotoData(m) { await DB.del("photos", m.id); await DB.del("outbox", m.chantierId + "|" + m.id); }
  async function removeLocal(name, id) {
    if (name === "chantiers") {
      if (!chantierById(id)) return false;
      for (const p of polesOf(id)) await DB.del("poles", p.id);
      for (const m of pmetas.filter((x) => x.chantierId === id)) { await dropPhotoData(m); await DB.del("pmeta", m.id); }
      for (const r of reserves.filter((x) => x.chantierId === id)) await DB.del("reserves", r.id);
      for (const o of await DB.all("outbox")) if (o.chantierId === id) await DB.del("outbox", o.id);
      poles = poles.filter((p) => p.chantierId !== id); pmetas = pmetas.filter((m) => m.chantierId !== id);
      reserves = reserves.filter((r) => r.chantierId !== id); chantiers = chantiers.filter((c) => c.id !== id);
      return true;
    }
    const K = KIND[name], list = K.list(), x = list.find((y) => y.id === id);
    if (!x) return false;
    if (name === "pmeta") await dropPhotoData(x);
    await DB.del(K.store, id); K.set(list.filter((y) => y.id !== id));
    return true;
  }
  async function handle(name, snap) {
    let changed = false;
    for (const ch of snap.docChanges()) {
      const id = ch.doc.id;
      if (ch.type === "removed") { if (await removeLocal(name, id)) changed = true; continue; }
      if (ch.doc.metadata && ch.doc.metadata.hasPendingWrites) continue; // c'est notre propre envoi, déjà en local
      const d = ch.doc.data(); d.id = id;
      if (await upsertLocal(name, d)) changed = true;
    }
    if (changed) { reconcileAll(); if (typeof onRemoteChange === "function") onRemoteChange(name); }
    badge();
  }
  function listen() {
    for (const name of COLLS) {
      db.collection(name).onSnapshot(
        (snap) => { chain = chain.then(() => handle(name, snap)).catch((e) => console.error("Synchro", e)); },
        (err) => { console.warn("Écoute", name, err); errMsg = err && err.code || "erreur"; badge();
          if (err && err.code === "permission-denied") toast("⚠️ Accès refusé par la base : vérifie les règles Firebase et l’adresse e-mail autorisée", 6000); });
    }
  }

  /* ---------- Connexion ---------- */
  function frError(e) {
    const c = e && e.code || "";
    if (/network/.test(c)) return "Pas de connexion Internet : réessaie avec du réseau.";
    if (/too-many/.test(c)) return "Trop d’essais : patiente quelques minutes.";
    if (/invalid-email/.test(c)) return "Adresse e-mail invalide.";
    if (/user-disabled/.test(c)) return "Ce compte est désactivé.";
    if (/credential|password|user-not-found/.test(c)) return "E-mail ou mot de passe incorrect.";
    return "Connexion impossible (" + (c || (e && e.message) || "erreur") + ").";
  }
  function hideLogin() { const l = $("#login"); if (l) l.remove(); }
  function showLogin(msg) {
    hideLogin();
    const email = el("input", { type: "email", placeholder: "adresse e-mail du service", autocomplete: "username", inputmode: "email", autocapitalize: "none" });
    const pass = el("input", { type: "password", placeholder: "mot de passe", autocomplete: "current-password" });
    const err = el("p", { class: "login-err" }, msg || "");
    try { email.value = localStorage.getItem("sc-sync-email") || ""; } catch {}
    const submit = async () => {
      err.textContent = "";
      if (!email.value.trim() || !pass.value) { err.textContent = "Saisis l’e-mail et le mot de passe."; return; }
      try {
        await auth.signInWithEmailAndPassword(email.value.trim(), pass.value);
        try { localStorage.setItem("sc-sync-email", email.value.trim()); } catch {}
        hideLogin();
      } catch (e) { err.textContent = frError(e); }
    };
    pass.addEventListener("keydown", (e) => { if (e.key === "Enter") submit(); });
    document.body.append(el("div", { id: "login" }, el("div", { class: "login-box" },
      el("img", { src: "img/logo-white.png", alt: "", class: "login-logo" }),
      el("h2", {}, "Base partagée"),
      el("p", { class: "hint" }, "Connecte-toi avec le compte du service pour voir et mettre à jour les chantiers sur tous les téléphones."),
      el("label", {}, "E-mail", email), el("label", {}, "Mot de passe", pass), err,
      el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: submit }, "Se connecter"),
        el("button", { type: "button", onclick: () => { skipped = true; hideLogin(); toast("Mode local : les modifications seront envoyées à ta prochaine connexion"); } }, "Continuer sans connexion")))));
  }

  /* ---------- Démarrage ---------- */
  function init() {
    const b = $("#syncState");
    if (b) b.addEventListener("click", () => { if (!enabled) return toast("Base partagée non configurée (voir README)"); if (!user) return showLogin(); toast(`${status().txt} · ${user.email || ""}`, 3500); });
    if (!enabled) { badge(); return; }
    try {
      firebase.initializeApp(cfg);
      auth = firebase.auth(); db = firebase.firestore();
      try { db.enablePersistence({ synchronizeTabs: true }).catch((e) => console.info("Persistance Firestore :", e && e.code)); } catch {}
    } catch (e) { console.error("Firebase", e); toast("⚠️ Base partagée : configuration Firebase invalide"); badge(); return; }
    hooks.push = push; hooks.remove = remove; hooks.removeMany = removeMany;
    window.addEventListener("online", badge); window.addEventListener("offline", badge);
    badge();
    let firstState = true;
    auth.onAuthStateChanged((u) => {
      user = u || null;
      if (user) {
        hideLogin();
        if (!started) { started = true; listen(); }
        catchUp(false);
        track(db.waitForPendingWrites());
        const w = $("#syncUser"); if (w) w.textContent = user.email || "";
      } else if (!skipped) showLogin(firstState ? "" : "Session terminée : reconnecte-toi.");
      firstState = false; badge();
    });
  }
  return {
    enabled, init, status, badge, showLogin,
    get user() { return user; },
    resend: () => { const n = catchUp(true); toast(`${n || 0} élément(s) renvoyé(s) à la base partagée`); },
    logout: async () => { if (auth) { await auth.signOut(); } },
  };
})();
