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
  let rootMode = "", rootUnsubs = [], scoped = new Map(), auth = null, db = null, user = null, pendingN = 0, errMsg = "", started = false, chain = Promise.resolve();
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
  function canWrite(coll, obj) { // même logique que les règles Firestore : on n'envoie que ce qu'on a le droit d'écrire
    if (!Auth.on || Auth.isSuper) return true;
    const r = roleOf(chantierById(coll === "chantiers" ? obj.id : obj.chantierId));
    if (coll === "chantiers") return r === "admin" || r === "poseur"; // l'installateur enregistre les dates de chantier
    return !!r && r !== "client";
  }
  function push(coll, obj) { if (ok() && obj && obj.id && canWrite(coll, obj)) track(db.collection(coll).doc(obj.id).set(clean(obj), { merge: true })); }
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
    for (const name of COLLS) for (const x of KIND[name].list()) if ((x.updated || 0) > mark && canWrite(name, x)) items.push([name, x]);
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
    if (i >= 0 && (list[i].updated || 0) >= (d.updated || 0)) { // copie locale plus récente : un non-admin reprend quand même les pastilles (qu'il ne peut pas modifier)
      const ch = chantierById(name === "chantiers" ? d.id : d.chantierId);
      if ((name === "chantiers" || name === "poles") && ch && !canAdmin(ch) && JSON.stringify(list[i].tags || []) !== JSON.stringify(d.tags || [])) { list[i].tags = d.tags || []; await DB.put(K.store, list[i]); return true; }
      return false; // on a déjà aussi récent
    }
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
  async function handle(name, snap, soft) {
    let changed = false;
    for (const ch of snap.docChanges()) {
      const id = ch.doc.id;
      if (ch.type === "removed") {
        if (name === "chantiers" && !Auth.isSuper) { // sorti d'une des deux requêtes (membre / entreprise) : on revérifie avec la version à jour
          try { const f = await db.collection("chantiers").doc(id).get(); if (f.exists) { const d = f.data(); d.id = id; await upsertLocal("chantiers", d); if (roleOf(chantierById(id))) { changed = true; continue; } } } catch {}
        }
        if (soft && name === "poles") { const x = poles.find((q) => q.id === id); if (x && roleOf(chantierById(x.chantierId)) !== "poseur") continue; } // vue « affectés » : ne pas effacer ce qu'un admin voit déjà
        if (await removeLocal(name, id)) changed = true; continue;
      }
      if (ch.doc.metadata && ch.doc.metadata.hasPendingWrites) continue; // c'est notre propre envoi, déjà en local
      const d = ch.doc.data(); d.id = id;
      if (await upsertLocal(name, d)) changed = true;
    }
    if (changed) { reconcileAll(); if (name === "chantiers") rescope(); if (typeof onRemoteChange === "function") onRemoteChange(name); }
    badge();
  }
  const sub = (name, q, soft) => q.onSnapshot(
    (snap) => { chain = chain.then(() => handle(name, snap, soft)).catch((e) => console.error("Synchro", e)); },
    (err) => { console.warn("Écoute", name, err); errMsg = err && err.code || "erreur"; badge();
      if (err && err.code === "permission-denied") toast("⚠️ Accès refusé sur « " + name + " » : les règles Firestore refusent la lecture à ce compte (voir README : règles à jour, accès par entreprise compris)", 9000); });
  /* Fiche personnelle ; le tout premier compte devient super-administrateur */
  async function ensureProfile() {
    try {
      const all = await db.collection("users").get({ source: "server" });
      if (all.docs.some((d) => d.id === user.uid)) { db.collection("users").doc(user.uid).set({ lastLogin: Date.now() }, { merge: true }).catch(() => {}); return; }
      const first = !all.docs.some((d) => d.data().role === "super");
      await db.collection("users").doc(user.uid).set({ email: user.email || "", nom: prettyName(user.email), role: first ? "super" : "user", lastLogin: Date.now() });
      toast(first ? "✅ Compte super-administrateur créé" : "✅ Compte enregistré", 3500);
    } catch (e) { console.warn("Fiche utilisateur", e); toast("⚠️ Profil non créé (" + ((e && e.code) || "erreur") + ") : vérifie les règles Firestore et ta connexion", 8000); }
  }
  /* Annuaire des utilisateurs (lisible par tout compte connecté) */
  function listenUsers() {
    db.collection("users").onSnapshot((snap) => {
      for (const ch of snap.docChanges()) {
        if (ch.type === "removed") users = users.filter((u) => u.id !== ch.doc.id);
        else { const d = ch.doc.data(); d.id = ch.doc.id; const i = users.findIndex((u) => u.id === d.id); if (i >= 0) users[i] = d; else users.push(d); }
      }
      try { localStorage.setItem("sc-users", JSON.stringify(users)); } catch {}
      refreshMe();
      rescope(); badge(); if (typeof onRemoteChange === "function") onRemoteChange("users");
    }, (err) => console.warn("Écoute users", err && err.code));
  }
  /* Écoutes selon les droits : un super-admin reçoit tout ; les autres reçoivent leurs chantiers, les candélabres qui leur sont affectés
     (ou tous ceux de leurs chantiers s'ils en sont administrateurs), et les photos / réserves de leurs chantiers. */
  function stopScopes() { rootUnsubs.forEach((f) => f()); rootUnsubs = []; scoped.forEach((l) => l.forEach((f) => f())); scoped.clear(); rootMode = ""; }
  function rescope() {
    if (!ok()) return;
    const mode = Auth.isSuper ? "S" : "M" + Auth.company;
    if (rootMode !== mode) {
      stopScopes(); rootMode = mode;
      if (mode === "S") for (const n of COLLS) rootUnsubs.push(sub(n, db.collection(n)));
      else {
        rootUnsubs.push(sub("chantiers", db.collection("chantiers").where("memberIds", "array-contains", user.uid)));
        if (Auth.company) rootUnsubs.push(sub("chantiers", db.collection("chantiers").where("companyIds", "array-contains", Auth.company)));
      }
    }
    if (mode !== "S") {
      const want = new Map(); for (const c of chantiers) { const r = roleOf(c); if (r) want.set(c.id, r === "poseur" && isRestricted(c, Auth.uid) ? "poseurR" : r); }
      for (const [cid, l] of [...scoped]) if (want.get(cid) !== l._role) { l.forEach((f) => f()); scoped.delete(cid); }
      for (const [cid, r] of want) {
        if (scoped.has(cid)) continue;
        const l = [sub("pmeta", db.collection("pmeta").where("chantierId", "==", cid)), sub("reserves", db.collection("reserves").where("chantierId", "==", cid))];
        l.push(r === "poseurR" ? sub("poles", db.collection("poles").where("assign", "array-contains", user.uid), true) : sub("poles", db.collection("poles").where("chantierId", "==", cid)));
        if (r === "poseurR" && Auth.company) l.push(sub("poles", db.collection("poles").where("assignCo", "array-contains", Auth.company), true));
        l._role = r; scoped.set(cid, l);
      }
    }
  }
  /* Création d'un compte par le super-admin : une 2e instance Firebase évite de le déconnecter lui-même */
  async function createUser(email, nom, password) {
    const sec = firebase.apps.find((a) => a.name === "creator") || firebase.initializeApp(cfg, "creator");
    const a2 = sec.auth();
    const cred = await a2.createUserWithEmailAndPassword(email, password);
    const uid = cred.user.uid; await a2.signOut();
    await db.collection("users").doc(uid).set({ id: uid, email, nom, role: "user", createdBy: user.uid, updated: Date.now() }); // un compte créé ici est toujours un simple utilisateur
    return uid;
  }
  const saveCompany = (k) => db.collection("companies").doc(k.id).set({ ...k, updated: Date.now() }, { merge: true });
  const deleteCompany = (id) => db.collection("companies").doc(id).delete();
  function listenCompanies() {
    db.collection("companies").onSnapshot((snap) => {
      for (const ch of snap.docChanges()) {
        if (ch.type === "removed") companies = companies.filter((k) => k.id !== ch.doc.id);
        else { const d = ch.doc.data(); d.id = ch.doc.id; const i = companies.findIndex((k) => k.id === d.id); if (i >= 0) companies[i] = d; else companies.push(d); }
      }
      try { localStorage.setItem("sc-companies", JSON.stringify(companies)); } catch {}
      if (typeof onRemoteChange === "function") onRemoteChange("companies");
    }, (err) => console.warn("Écoute companies", err && err.code));
  }
  const saveUser = (u) => db.collection("users").doc(u.id).set({ ...u, updated: Date.now() }, { merge: true });
  const deleteUser = (id) => db.collection("users").doc(id).delete();
  const resetPassword = (email) => auth.sendPasswordResetEmail(email);
  async function changePassword(oldPw, newPw) { // ré-authentification puis nouveau mot de passe
    const cred = firebase.auth.EmailAuthProvider.credential(user.email, oldPw);
    await user.reauthenticateWithCredential(cred); await user.updatePassword(newPw);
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
    const email = el("input", { type: "email", placeholder: "adresse e-mail", autocomplete: "username", inputmode: "email", autocapitalize: "none" });
    const pass = el("input", { type: "text", placeholder: "mot de passe", autocomplete: "current-password", autocapitalize: "none", autocorrect: "off", spellcheck: "false" });
    const IC_ON = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const IC_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/></svg>';
    const eye = el("button", { type: "button", class: "eye", title: "Masquer le mot de passe", "aria-label": "Masquer le mot de passe" }); eye.innerHTML = IC_ON;
    let shown = true;
    eye.addEventListener("click", () => { shown = !shown; pass.type = shown ? "text" : "password"; eye.innerHTML = shown ? IC_ON : IC_OFF; eye.title = shown ? "Masquer le mot de passe" : "Afficher le mot de passe"; });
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
      el("h2", {}, "Connexion"),
      el("label", {}, "E-mail", email), el("label", {}, "Mot de passe", el("div", { class: "passrow" }, pass, eye)), err,
      el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: submit }, "Se connecter")),
      el("p", { class: "forgot" }, el("a", { href: "#", onclick: async (e) => {
        e.preventDefault(); err.style.color = "";
        const em = email.value.trim();
        if (!/^\S+@\S+\.\S+$/.test(em)) { err.textContent = "Saisis d’abord ton adresse e-mail ci-dessus."; return; }
        try { await auth.sendPasswordResetEmail(em); err.textContent = `Si un compte existe pour ${em}, un e-mail de réinitialisation vient d’être envoyé (pense à vérifier les courriers indésirables).`; err.style.color = "var(--green)"; }
        catch (x) { err.textContent = /invalid-email/.test(x.code || "") ? "Adresse e-mail invalide." : /too-many/.test(x.code || "") ? "Trop de demandes, réessaie dans quelques minutes." : "Envoi impossible (" + (x.code || "erreur") + ")."; }
      } }, "Mot de passe oublié ?")))));
  }

  /* Si un autre compte se connecte sur ce téléphone, on efface les données locales du précédent (sauf s'il reste des envois en attente) */
  async function purgeIfOtherUser() {
    let last = ""; try { last = localStorage.getItem("sc-last-uid") || ""; localStorage.setItem("sc-last-uid", user.uid); } catch {}
    if (!last || last === user.uid) return;
    if ((await DB.all("outbox")).length) return;
    for (const st of ["chantiers", "poles", "pmeta", "reserves", "photos"]) for (const x of await DB.all(st)) await DB.del(st, x.id);
    chantiers = []; poles = []; pmetas = []; reserves = [];
    try { localStorage.removeItem("sc-sync-mark-" + user.uid); } catch {}
    if (typeof onRemoteChange === "function") onRemoteChange("chantiers");
  }

  /* ---------- Démarrage ---------- */
  function init() {
    const b = $("#syncState");
    if (b) b.addEventListener("click", () => { if (!enabled) return toast("Base partagée non configurée (voir README)"); if (!user) return showLogin(); toast(`${status().txt} · ${user.email || ""}`, 3500); });
    if (!enabled) { badge(); return; }
    document.body.classList.add("gate"); // rien n'est visible tant que la connexion n'est pas vérifiée
    try {
      firebase.initializeApp(cfg);
      auth = firebase.auth(); db = firebase.firestore();
      try { db.enablePersistence({ synchronizeTabs: true }).catch((e) => console.info("Persistance Firestore :", e && e.code)); } catch {}
    } catch (e) { console.error("Firebase", e); document.body.classList.remove("gate"); toast("⚠️ Base partagée : configuration Firebase invalide"); badge(); return; }
    hooks.push = push; hooks.remove = remove; hooks.removeMany = removeMany;
    window.addEventListener("online", badge); window.addEventListener("offline", badge);
    badge();
    let firstState = true;
    auth.onAuthStateChanged((u) => {
      user = u || null;
      if (user) {
        hideLogin(); document.body.classList.remove("gate");
        if (!started) { started = true; listenUsers(); listenCompanies(); }
        ensureProfile();
        purgeIfOtherUser().then(() => { rescope(); catchUp(false); });
        track(db.waitForPendingWrites());
        const w = $("#syncUser"); if (w) w.textContent = user.email || "";
        refreshMe();
      } else { refreshMe(); stopScopes(); showLogin(firstState ? "" : "Session terminée : reconnecte-toi."); }
      firstState = false; badge();
    });
  }
  return {
    enabled, init, status, badge, showLogin, createUser, saveUser, deleteUser, saveCompany, deleteCompany, resetPassword, changePassword,
    get user() { return user; },
    resend: () => { const n = catchUp(true); toast(`${n || 0} élément(s) renvoyé(s) à la base partagée`); },
    logout: async () => { if (auth) { await auth.signOut(); } },
  };
})();
