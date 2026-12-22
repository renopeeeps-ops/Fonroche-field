/* ==========================================================================
   Interface : accueil, chantier (carte / liste / infos), fiche candélabre, réglages.
   Navigation par adresse (#/ , #/c/<id>/map|list|infos , #/p/<id> , #/me) : le bouton « retour » du téléphone fonctionne.
   ========================================================================== */
let map = null, objectUrls = [], lastTab = {}, listFilter = "all", listQuery = "", listField = "", listValue = "", mapRefresh = null, holdRender = false, renderTimer = null;
const hasPos = (p) => p.lat !== "" && p.lng !== "" && !isNaN(+p.lat) && !isNaN(+p.lng);

function cleanup() {
  if (mapOff) { mapOff(); mapOff = null; } panelHook = null; panelSub = null;
  if (map) { map.remove(); map = null; }
  mapRefresh = null; holdRender = false;
  objectUrls.forEach((u) => URL.revokeObjectURL(u)); objectUrls = [];
  const v = $("#viewer"); if (v) v.remove();
}
function setHeader(title, sub, back) {
  $("#title").textContent = title; $("#subtitle").textContent = sub || "";
  const b = $("#btnBack"); b.hidden = !back; b.onclick = () => { location.hash = back; };
}
const go = (h) => { location.hash = h; };
async function rerender() { const y = window.scrollY; await route(); window.scrollTo(0, y); }

async function route() {
  cleanup(); refreshMe();
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const app = $("#app"); app.replaceChildren();
  try {
    if (parts[0] === "users") return Auth.canCreate && Auth.on ? viewUsers() : viewHome();
    if (parts[0] === "c" && chantierById(parts[1])) return roleOf(chantierById(parts[1])) ? viewChantier(chantierById(parts[1]), parts[2] || "map") : viewHome();
    if (parts[0] === "p" && poleById(parts[1])) return polesOf(poleById(parts[1]).chantierId).some((x) => x.id === parts[1]) ? await viewPole(poleById(parts[1])) : viewHome();
    if (parts[0] === "r" && reserveById(parts[1])) return viewReserve(reserveById(parts[1]));
    if (parts[0] === "rn" && chantierById(parts[1])) return await viewReserveNew(chantierById(parts[1]), parts[2] || "", parts[3], parts[4]);
    if (parts[0] === "me") return viewMe();
    return viewHome();
  } catch (e) { console.error(e); app.append(el("div", { class: "card" }, "Erreur d’affichage : " + e.message)); }
}
window.addEventListener("hashchange", route);

/* ---- Utilitaires partagés ---- */
function askAuteur() {
  let a = getAuteur();
  if (!a && !Auth.on) { a = (prompt("Ton nom (il sera inscrit sur chaque photo et chaque action) :") || "").trim(); if (a) setAuteur(a); }
  return a;
}
function photoThumb(m, caption, onDelete, replaceM) { // vignette : photo locale, sinon téléchargée depuis Drive (prise sur un autre téléphone)
  const img = el("img", { alt: "" });
  const box = el("div", { class: "photo" }, img, m.lat !== "" && m.lat != null ? el("span", { class: "gps" }, "📍") : null,
    onDelete ? el("button", { class: "x", type: "button", "aria-label": "Supprimer la photo", onclick: (ev) => { ev.stopPropagation(); onDelete(); } }, "✕") : null,
    replaceM ? el("button", { class: "x ann", type: "button", "aria-label": "Annoter la photo", title: "Dessiner ou écrire sur la photo", onclick: (ev) => { ev.stopPropagation(); annotatePhoto(replaceM).catch((e) => toast("⚠️ " + (e.message || e))); } }, "✏️") : null,
    replaceM ? el("button", { class: "x rep", type: "button", "aria-label": "Remplacer la photo", title: "Remplacer la photo (le fichier Drive est remplacé)", onclick: (ev) => { ev.stopPropagation(); const f = el("input", { type: "file", accept: "image/*" });
      f.onchange = async () => { if (!f.files[0]) return; try { await withBusy(() => replacePhoto(replaceM, f.files[0]), "Remplacement…"); toast("Photo remplacée"); await rerender(); autoFlush(); } catch (e) { toast("⚠️ " + e.message); } }; f.click(); } }, "↻") : null);
  let url = null;
  const fill = async (interactive) => {
    try {
      const b = await getPhotoBlob(m, interactive);
      if (b) { url = URL.createObjectURL(b); objectUrls.push(url); img.src = url; box.classList.remove("remote"); return; }
    } catch (e) { /* pas de réseau ou autorisation Google à confirmer */ }
    box.classList.add("remote"); box.dataset.msg = m.driveId ? "☁️ Toucher pour charger" : "⏳ Envoi en cours";
  };
  box.addEventListener("click", async () => { if (!url && m.driveId) await fill(true); if (url) openViewer(url, caption); });
  fill(false);
  return box;
}
/* Changement reçu d'un autre téléphone : on rafraîchit l'écran dès que la personne n'est pas en train de saisir */
function onRemoteChange() {
  if (renderTimer) return;
  renderTimer = setTimeout(function tick() {
    renderTimer = null;
    if (holdRender) return;
    const a = document.activeElement;
    if ((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) || $("#viewer") || !$("#busy").hidden) { renderTimer = setTimeout(tick, 1500); return; }
    if (mapRefresh) mapRefresh(); else rerender();
  }, 500);
}

const bar = (pct) => el("div", { class: "bar" + (pct === 100 ? " done" : "") }, el("i", { style: `width:${pct}%` }));

/* =============================== ACCUEIL =============================== */
const kpiRow = (items, cls = "") => el("div", { class: "kpis " + cls }, ...items.map((k) => el("div", { class: "kpi " + (k.cls || "") }, el("div", { class: "kpi-n" }, String(k.n)), el("div", { class: "kpi-l" }, k.label))));
const dashOff = () => { try { return JSON.parse(localStorage.getItem("sc-dash-off") || "[]"); } catch { return []; } }; // chantiers décochés du tableau de bord
const setDashOff = (a) => { try { localStorage.setItem("sc-dash-off", JSON.stringify(a)); } catch {} };
let dashOpen = false;
function allStats(list) {
  const t = { chantiers: list.length, finis: 0, total: 0, done: 0, started: 0, todo: 0, resOpen: 0, resTodo: 0 };
  for (const c of list) {
    const ps = polesOf(c.id), pr = ps.map((p) => progress(c, p));
    if (ps.length && pr.every((x) => x.status === 2) && ps.length >= (c.prevu || 0)) t.finis++;
    t.total += ps.length; t.done += pr.filter((x) => x.status === 2).length; t.started += pr.filter((x) => x.status === 1).length; t.todo += pr.filter((x) => x.status === 0).length;
    t.resOpen += reservesOf(c.id).filter((r) => r.statut === "ouverte").length; t.resTodo += reservesOf(c.id).filter((r) => r.statut === "traitee").length;
  }
  return t;
}
/* Assistant de création : 1 informations · 2 équipe (personnes / entreprises) · 3 récapitulatif */
function chantierWizard() {
  const d = { nom: "", codeAffaire: "", client: "", commune: "", poseur: "", debut: "", fin: "", prevu: 0 }, team = { co: new Set(), us: new Map() };
  let step = 1; const body = el("div"), ov = el("div", { class: "modal-ov" }, el("div", { class: "modal wiz" }, body)); document.body.append(ov);
  const inp = (label, k, type = "text", ph = "") => el("label", {}, label, el("input", { type, value: d[k] || "", placeholder: ph, oninput: (e) => { d[k] = type === "number" ? Math.max(0, parseInt(e.target.value) || 0) : e.target.value; } }));
  const draw = () => {
    const nav = (next) => el("div", { class: "btns" }, step > 1 ? el("button", { type: "button", onclick: () => { step--; draw(); } }, "← Retour") : el("button", { type: "button", onclick: () => ov.remove() }, "Annuler"), next);
    const head = el("h2", {}, `Nouveau chantier — étape ${step}/3`);
    if (step === 1) body.replaceChildren(head, el("div", { class: "grid" }, inp("Nom de l’opération *", "nom", "text", "ex. Opération 2026 – Pont-du-Casse"), inp("Code affaire du projet", "codeAffaire", "text", "ex. FR-ET1-260001047"),
      inp("Client", "client"), inp("Commune", "commune"), inp("Installateur / entreprise titulaire", "poseur"), inp("Nombre de candélabres à installer", "prevu", "number"), inp("Début prévisionnel", "debut", "date"), inp("Fin prévisionnelle", "fin", "date")),
      nav(el("button", { type: "button", class: "primary", onclick: () => { if (!d.nom.trim()) return toast("Le nom de l’opération est obligatoire"); step = 2; draw(); } }, "Suivant →")));
    else if (step === 2) {
      const rows = [el("h3", { style: "margin:8px 0 4px" }, "🏢 Entreprises (tous leurs comptes ont accès)"), ...companies.map((k) => el("label", { class: "check" }, el("input", { type: "checkbox", checked: team.co.has(k.id), onchange: (e) => { e.target.checked ? team.co.add(k.id) : team.co.delete(k.id); } }), `${k.nom} (${accountsOfCompany(k.id).length} compte(s))`)),
        companies.length ? null : el("p", { class: "hint" }, "Aucune entreprise : crée-les dans 👥 Utilisateurs."),
        el("h3", { style: "margin:12px 0 4px" }, "👤 Personnes"), ...users.filter((u) => u.role !== "super" && u.id !== Auth.uid).map((u) => {
          const sel = el("select", {}, el("option", { value: "poseur" }, "Installateur"), el("option", { value: "client" }, "Client (lecture seule)"), ...(Auth.canCreate ? [el("option", { value: "admin" }, "Administrateur")] : []));
          sel.value = team.us.get(u.id) || "poseur"; sel.onchange = () => { if (team.us.has(u.id)) team.us.set(u.id, sel.value); };
          return el("div", { class: "row" }, el("label", { class: "check", style: "flex:1" }, el("input", { type: "checkbox", checked: team.us.has(u.id), onchange: (e) => { e.target.checked ? team.us.set(u.id, sel.value) : team.us.delete(u.id); } }), (u.nom || u.email) + (u.company ? " · " + companyName(u.company) : "")), sel);
        })];
      body.replaceChildren(head, el("div", { class: "wizlist" }, ...rows), nav(el("button", { type: "button", class: "primary", onclick: () => { step = 3; draw(); } }, "Suivant →")));
    } else body.replaceChildren(head, el("div", { class: "card" }, el("b", {}, d.nom), el("div", { class: "hint" }, [d.codeAffaire && "Affaire " + d.codeAffaire, d.client, d.commune].filter(Boolean).join(" · ")),
      el("div", { class: "hint" }, `${d.prevu || 0} candélabre(s) prévus${d.debut ? " · du " + d.debut : ""}${d.fin ? " au " + d.fin : ""}`),
      el("div", {}, "🏢 " + ([...team.co].map(companyName).join(", ") || "aucune entreprise")), el("div", {}, "👤 " + ([...team.us.keys()].map(userName).join(", ") || "aucune personne"))),
      nav(el("button", { type: "button", class: "primary", onclick: async () => {
        const c = claimChantier(newChantier()); Object.assign(c, d, { nom: d.nom.trim() }); c.companyIds = [...team.co];
        c.members = { ...(c.members || {}) }; for (const [id, r] of team.us) c.members[id] = r; c.memberIds = Object.keys(c.members);
        await saveChantier(c); chantiers.push(c); ov.remove(); toast("Chantier créé"); go(`#/c/${c.id}/list`);
      } }, "✅ Créer le chantier")));
  };
  draw();
}
function viewHome() {
  setHeader("Fonroche Field", "Mes chantiers", "");
  const app = $("#app");
  const fileIn = el("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { const c = await importStructure(f); toast("Chantier importé ✔"); go(`#/c/${c.id}/list`); } catch (err) { console.error(err); toast("⚠️ Fichier non reconnu"); }
  } });
  const dash = el("div"), panel = el("div", { class: "dd-panel" }), cards = el("div");
  const selected = () => { const off = dashOff(); return myChantiers().filter((c) => !off.includes(c.id)); };
  const drawDash = () => { // le tableau de bord se recalcule dès qu'on coche / décoche un chantier
    const sel = selected(), t = allStats(sel);
    trigger.textContent = `Sélection des chantiers (${sel.length}/${myChantiers().length}) ${dashOpen ? "▴" : "▾"}`;
    dash.replaceChildren(!sel.length ? el("div", { class: "card empty" }, "Aucun chantier sélectionné : coche au moins un chantier ci-dessus.") :
      el("div", { class: "card dash" },
        el("div", { class: "bigs" },
          el("div", {}, el("div", { class: "dash-title" }, "Chantiers suivis"), el("div", { class: "big" }, String(t.chantiers))),
          el("div", {}, el("div", { class: "dash-title" }, "Candélabres suivis"), el("div", { class: "big" }, String(t.total))),
          el("div", { class: "fin" + (t.finis ? "" : " zero") }, el("div", { class: "dash-title" }, "Chantiers terminés"), el("div", { class: "big" }, String(t.finis)))),
        el("div", { class: "dash-title" }, "Avancement de la pose"),
        kpiRow([{ n: t.done, label: "Terminés", cls: "ok" }, { n: t.started, label: "En cours", cls: "mid" }, { n: t.todo, label: "À faire", cls: "grey" }]),
        el("div", { class: "dash-title small" }, "Réserves à lever"),
        kpiRow([{ n: t.resOpen, label: "Ouvertes", cls: "red" }, { n: t.resTodo, label: "À valider", cls: "red" }], "small")));
    cards.querySelectorAll(".ch-card").forEach((a) => a.classList.toggle("dim", dashOff().includes(a.dataset.id)));
  };
  const trigger = el("button", { type: "button", class: "section-title dd", onclick: () => { dashOpen = !dashOpen; panel.hidden = !dashOpen; drawDash(); } });
  const drawPanel = () => {
    panel.replaceChildren(
      el("div", { class: "btns" },
        el("button", { type: "button", class: "small", onclick: () => { setDashOff([]); drawPanel(); drawDash(); } }, "Tout cocher"),
        el("button", { type: "button", class: "small", onclick: () => { setDashOff(myChantiers().map((c) => c.id)); drawPanel(); drawDash(); } }, "Tout décocher")),
      ...myChantiers().map((c) => el("label", { class: "check dd-item" },
        el("input", { type: "checkbox", checked: !dashOff().includes(c.id), onchange: (e) => {
          const off = dashOff().filter((i) => i !== c.id); if (!e.target.checked) off.push(c.id); setDashOff(off); drawDash();
        } }), c.nom || "Chantier sans nom", el("span", { class: "hint" }, c.commune ? " · " + c.commune : ""))));
  };
  panel.hidden = !dashOpen;
  if (myChantiers().length) { drawPanel(); app.append(trigger, panel, dash); drawDash(); }
  else app.append(el("div", { class: "section-title" }, "Sélection des chantiers / Tableau de bord"));
  app.append(el("div", { class: "btns" }, ...(Auth.canCreate ? [
    el("button", { class: "primary", type: "button", onclick: async () => {
      chantierWizard();
    } }, "＋ Nouveau chantier"),
    el("button", { type: "button", onclick: () => fileIn.click() }, "⬆️ Importer une structure (JSON)"), fileIn] : []),
    null));
  if (!myChantiers().length) {
    app.append(el("div", { class: "card empty" }, el("p", {}, "Aucun chantier pour l’instant."),
      el("p", { class: "hint" }, Auth.isSuper ? "Crée un chantier, ajoute ses candélabres, puis prends les photos de chaque étape de pose." : "Aucun chantier ne t’est affecté pour l’instant : demande à ton administrateur de t’ajouter à un chantier et de t’affecter des candélabres.")));
    return;
  }
  for (const c of [...myChantiers()].sort((a, b) => b.updated - a.updated)) {
    const s = chantierStats(c), nr = reservesOf(c.id).filter((r) => r.statut !== "validee").length;
    cards.append(el("a", { class: "card ch-card", href: `#/c/${c.id}/map`, "data-id": c.id },
      el("h3", {}, c.nom || "Chantier sans nom"),
      el("div", { class: "hint" }, [c.commune, c.client, c.poseur].filter(Boolean).join(" · ") || "—"),
      bar(s.pct),
      el("div", { class: "ch-meta" }, el("span", {}, `${s.done}/${s.planned} candélabres terminés`), el("span", {}, `${s.started} en cours · ${s.pct} %`)),
      nr ? el("div", { class: "ch-res" }, `⚠️ ${nr} réserve${nr > 1 ? "s" : ""} ouverte${nr > 1 ? "s" : ""}`) : null));
  }
  app.append(cards); drawDash();
}

/* =============================== CHANTIER =============================== */
function viewChantier(c, tab) {
  lastTab[c.id] = tab === "infos" ? lastTab[c.id] || "map" : tab;
  const s = chantierStats(c), nOpen = openReserves(reservesOf(c.id)).length;
  setHeader(c.nom || "Chantier sans nom", `${c.commune ? c.commune + " · " : ""}${s.done}/${s.planned} terminés · ${s.pct} %${nOpen ? " · " + nOpen + " réserve" + (nOpen > 1 ? "s" : "") : ""}`, "#/");
  const app = $("#app");
  app.append(el("nav", { class: "tabs" },
    ...[["map", "🗺️ Carte"], ["list", "📋 Liste"], ["reserves", "⚠️ Réserves" + (nOpen ? ` (${nOpen})` : "")], ["gallery", "🖼️ Galerie"], ...(canAdmin(c) ? [["infos", "⚙️ Chantier"]] : [])].map(([k, l]) => el("a", { href: `#/c/${c.id}/${k}`, class: tab === k ? "on" : "" }, l))));
  setTimeout(() => { moveAlerts(c); datesPrompt(c); }, 400);
  if (tab === "reserves") return viewReserves(c);
  if (tab === "list") return viewList(c);
  if (tab === "gallery") return viewGallery(c);
  if (tab === "infos" && canAdmin(c)) return viewInfos(c);
  return viewMap(c);
}

/* Affecter un lot de candélabres à une personne de l'équipe */
function assignDialog(c, ids, done) {
  const team = [...Object.keys(c.members || {}), ...companies.map((k) => "co:" + k.id)]; // toute entreprise est proposée : elle rejoint le chantier à l’affectation
  const who = el("select", {}, ...team.map((id) => id.startsWith("co:") ? el("option", { value: id }, "🏢 " + companyName(id.slice(3))) : el("option", { value: id }, userName(id) + (c.members[id] === "admin" ? " (admin)" : ""))));
  const fld = (v) => v.startsWith("co:") ? "assignCo" : "assign", val = (v) => v.startsWith("co:") ? v.slice(3) : v;
  const ov = el("div", { class: "modal-ov" }, el("div", { class: "modal" }, el("h2", {}, `👷 Affecter ${ids.length} candélabre(s)`),
    team.length ? el("label", {}, "À", who) : el("p", { class: "hint" }, "Aucune personne ni entreprise : crée-les dans 👥 Utilisateurs."),
    el("div", { class: "btns" },
      team.length ? el("button", { type: "button", class: "primary", onclick: async () => { if (who.value.startsWith("co:") && !(c.companyIds || []).includes(val(who.value))) { c.companyIds = [...(c.companyIds || []), val(who.value)]; await saveChantier(c); } for (const id of ids) { const p = poleById(id); if (!p) continue; p[fld(who.value)] = [...new Set([...(p[fld(who.value)] || []), val(who.value)])]; await savePole(p); } const who2 = who.value, nm = who2.startsWith("co:") ? accountNames([], [who2.slice(3)]) : [userName(who2)], lbl = who2.startsWith("co:") ? companyName(who2.slice(3)) : userName(who2);
        ov.remove(); toast(`${ids.length} candélabre${ids.length > 1 ? "s" : ""} affecté${ids.length > 1 ? "s" : ""} à ${lbl}${who2.startsWith("co:") ? " — comptes concernés : " + (nm.join(", ") || "aucun compte rattaché pour l’instant") : ""}`, 7000); done && done(); } }, "Affecter") : null,
      team.length ? el("button", { type: "button", onclick: async () => { for (const id of ids) { const p = poleById(id); if (!p) continue; p[fld(who.value)] = (p[fld(who.value)] || []).filter((a) => a !== val(who.value)); await savePole(p); } ov.remove(); toast(`${ids.length} candélabre${ids.length > 1 ? "s" : ""} : affectation retirée`, 4000); done && done(); } }, "Retirer cette personne") : null,
      el("button", { type: "button", onclick: () => ov.remove() }, "Annuler"))));
  document.body.append(ov);
}

/* ---- Filtres (liste + carte) : recherche, état, champs du candélabre, étapes validées ou non ---- */
const FILT = {};
const filtOf = (c) => (FILT[c.id] = FILT[c.id] || { q: "", status: "all", fields: {}, steps: {}, agl: "", pos: "", res: "", gw: "", gwid: "", who: "" });
const filtCount = (f) => (f.q.trim() ? 1 : 0) + (f.status !== "all" ? 1 : 0) + Object.values(f.fields).filter(Boolean).length + Object.values(f.steps).filter(Boolean).length + (f.agl ? 1 : 0) + (f.pos ? 1 : 0) + (f.res ? 1 : 0) + (f.gw ? 1 : 0) + (f.gwid ? 1 : 0) + (f.who ? 1 : 0);
function poleMatches(c, p, f, pr) {
  pr = pr || progress(c, p);
  if (f.status !== "all" && pr.status !== +f.status) return false;
  const q = f.q.trim().toLowerCase();
  if (q && !(p.code + " " + p.agl + " " + (p.agl2 || "") + " " + (p.gwId || "") + " " + fieldDefs(c).map((d) => fieldVal(p, d.key)).join(" ")).toLowerCase().includes(q)) return false;
  for (const [k, v] of Object.entries(f.fields)) if (v && fieldVal(p, k) !== v) return false;
  for (const st of allSteps(c)) { const v = f.steps[st.id]; if (v && ((st.kind === "gw" && !p.gw) || (st.kind === "qr2" && !isVD(p)) || (v === "done") !== !!stepDone(p, st))) return false; }
  if (f.agl && (f.agl === "yes") !== !!p.agl) return false;
  if (f.who && (f.who === "none" ? (p.assign || []).length + (p.assignCo || []).length > 0 : f.who.startsWith("co:") ? !(p.assignCo || []).includes(f.who.slice(3)) : !(p.assign || []).includes(f.who))) return false;
  if (f.gw && (f.gw === "yes") !== !!p.gw) return false;
  if (f.gwid && (f.gwid === "yes") !== !!p.gwId) return false;
  if (f.pos && (f.pos === "yes") !== hasPos(p)) return false;
  if (f.res && (f.res === "yes") !== (openReserves(reservesOfPole(p.id)).length > 0)) return false;
  return true;
}
function filterPanel(c, onChange) {
  const f = filtOf(c), box = el("div", { class: "filtpanel" });
  const sel = (label, opts, get, set) => el("label", {}, label, el("select", { onchange: (e) => { set(e.target.value); onChange(); } },
    ...opts.map(([v, l]) => el("option", { value: v, selected: v === get() }, l))));
  const build = () => {
    const ps = polesOf(c.id), kids = [];
    kids.push(el("div", { class: "btns" }, el("button", { type: "button", class: "small", onclick: () => { Object.assign(f, { q: "", status: "all", fields: {}, steps: {}, agl: "", pos: "", res: "", gw: "", gwid: "", who: "" }); build(); onChange(); } }, "↺ Réinitialiser les filtres")));
    kids.push(el("input", { type: "search", placeholder: "Rechercher (ID, AGL, modèle, autres champs)…", value: f.q, oninput: (e) => { f.q = e.target.value; onChange(); } }));
    kids.push(sel("État", [["all", "Tous"], ["0", "À faire"], ["1", "En cours"], ["2", "Terminés"]], () => f.status, (v) => { f.status = v; }));
    const stepOpts = [["", ""], ["done", "✅ validée"], ["todo", "❌ non validée"]];
    kids.push(el("div", { class: "filt-h" }, "Étapes"), el("div", { class: "filtgrid" }, ...allSteps(c).map((st) => sel(st.kind === "gw" ? st.label : st.label, stepOpts, () => f.steps[st.id] || "", (v) => { f.steps[st.id] = v; }))));
    const defs = fieldDefs(c).filter((d) => ps.some((p) => fieldVal(p, d.key)));
    if (defs.length) kids.push(el("div", { class: "filt-h" }, "Champs de la fiche"), el("div", { class: "filtgrid" }, ...defs.map((d) => {
      const vals = [...new Set(ps.map((p) => fieldVal(p, d.key)).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), "fr", { numeric: true }));
      return sel(d.label, [["", "Tous"], ...vals.map((v) => [v, `${v} (${ps.filter((p) => fieldVal(p, d.key) === v).length})`])], () => f.fields[d.key] || "", (v) => { f.fields[d.key] = v; });
    })));
    kids.push(el("div", { class: "filt-h" }, "Autres"), el("div", { class: "filtgrid" },
      sel("N° AGL", [["", "Tous"], ["yes", "Renseigné"], ["no", "Manquant"]], () => f.agl, (v) => { f.agl = v; }),
      ...(Auth.on && canAdmin(c) ? [sel("Affecté à", [["", ""], ["none", "Non affecté"], ...Object.keys(c.members || {}).map((id) => [id, userName(id)]), ...(c.companyIds || []).map((k) => ["co:" + k, "🏢 " + companyName(k)])], () => f.who, (v) => { f.who = v; })] : []),
      sel("Gateway prévue", [["", ""], ["yes", "Avec GW"], ["no", "Sans GW"]], () => f.gw, (v) => { f.gw = v; }),
      sel("N° GW (EUI)", [["", ""], ["yes", "Renseigné"], ["no", "Manquant"]], () => f.gwid, (v) => { f.gwid = v; }),
      sel("Position GPS", [["", "Toutes"], ["yes", "Avec position"], ["no", "Sans position"]], () => f.pos, (v) => { f.pos = v; }),
      sel("Réserves ouvertes", [["", ""], ["yes", "Avec"], ["no", "Sans"]], () => f.res, (v) => { f.res = v; })));
    box.replaceChildren(...kids);
  };
  build(); return box;
}

/* ---- Carte ---- */
function gwSvg(size = 26, halo = true) { // antenne : disque + mât + 3 arcs de chaque côté (halo blanc pour rester lisible sur le satellite)
  const arc = (r, side) => { const a = (43 * Math.PI) / 180, cx = 256, cy = 228, x = cx + side * r * Math.cos(a), y1 = cy - r * Math.sin(a), y2 = cy + r * Math.sin(a);
    return `M${x.toFixed(0)} ${y1.toFixed(0)}A${r} ${r} 0 0 ${side < 0 ? 0 : 1} ${x.toFixed(0)} ${y2.toFixed(0)}`; };
  const d = [240, 178, 118].flatMap((r) => [arc(r, -1), arc(r, 1)]).join(""), shape = (w) => `<path d="${d}" fill="none" stroke-width="${w}"/><path d="M256 215V440" fill="none" stroke-width="${w + 8}"/><circle cx="256" cy="215" r="${w > 40 ? 78 : 55}" stroke="none"/>`;
  return `<svg viewBox="-50 0 612 512" width="${size}" height="${Math.round((size * 512) / 612)}" stroke-linecap="round">${halo ? `<g stroke="#fff" fill="#fff">${shape(78)}</g>` : ""}<g stroke="currentColor" fill="currentColor">${shape(36)}</g></svg>`;
}
const GW_SVG = gwSvg(28);
const gwIco = (size = 20) => { const e = el("span", { class: "gwico" }); e.innerHTML = gwSvg(size, false); return e; };
const resIcon = (r) => L.divIcon({ className: "", html: `<div class="rpin" style="background:${resColor[r.statut]}">⚠</div>`, iconSize: [28, 28], iconAnchor: [14, 14] });
const mapSel = {};           // candélabre sélectionné, par chantier (retrouvé en revenant sur la carte)
let panelHook = null, mapOff = null, panelSub = null; // panelHook : la fiche est affichée dans le panneau de la carte
const refreshView = async () => { if (panelHook) await panelHook.refresh(); else await rerender(); };

function viewMap(c) {
  const app = $("#app");
  let clustersOn = true, selMode = false, me = null, adding = false, draft = null, moving = false, movePos = null, full = false, selId = mapSel[c.id] && poleById(mapSel[c.id]) ? mapSel[c.id] : null, fitted = false;
  const legendCount = el("span", {});
  const legend = el("div", { class: "legend maplegend" },
    el("span", {}, el("i", { class: "dot s0" }), "À faire"), el("span", {}, el("i", { class: "dot s1" }), "En cours"), el("span", {}, el("i", { class: "dot s2" }), "Terminé"),
    el("span", {}, el("i", { class: "dot", style: "background:#c0392b" }), "Réserve"), el("span", {}, gwIco(18), "Gateway"), legendCount);
  /* Sélection multiple (lasso) */
  const picked = new Set();
  const selbar = el("div", { class: "selbar", hidden: true });
  const updSel = () => selbar.replaceChildren(el("b", {}, `${picked.size} sélectionné(s)`),
    el("button", { type: "button", class: "small", onclick: () => { for (const p of polesOf(c.id)) if (hasPos(p) && poleMatches(c, p, filtOf(c))) picked.add(p.id); updSel(); draw(); } }, "Tout (filtrés)"),
    el("button", { type: "button", class: "small", onclick: () => { picked.clear(); updSel(); draw(); } }, "Vider"),
    el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => exportCsv(c, new Set(picked)) }, "📊 CSV"),
    el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => exportPdf(c, new Set(picked)) }, "🧾 PDF"),
    el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => exportJson(c, new Set(picked)) }, "{ } JSON"),
    el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => exportPlan(c, new Set(picked)) }, "🗺 Plan PDF"),
    canAdmin(c) ? el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => identDialog(c, [...picked], () => { updSel(); draw(); }) }, "🏷️ Type") : null,
    canAdmin(c) ? el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => tagsDialog(c, [...picked], () => { updSel(); draw(); }) }, "🟢 Pastilles") : null,
    Auth.on && canAdmin(c) ? el("button", { type: "button", class: "small primary", disabled: !picked.size, onclick: () => assignDialog(c, [...picked], () => { updSel(); draw(); }) }, "👷 Affecter") : null,
    el("button", { type: "button", class: "small", onclick: () => setSelMode(false) }, "✕ Terminer"));
  const togglePick = (id) => { if (picked.has(id)) picked.delete(id); else picked.add(id); updSel(); draw(); };
  function applyGestures() {
    if (!map) return;
    if (map.gestureHandling) { if (full || selMode) map.gestureHandling.disable(); else map.gestureHandling.enable(); }
    if (selMode) map.dragging.disable(); else if (full || !map.gestureHandling) map.dragging.enable();
  }
  function setSelMode(v) {
    selMode = v; selbar.hidden = !v; btnSel.classList.toggle("on", v); mv.classList.toggle("selmode", v);
    if (v) { setAdding(false); if (moving) endMove(false); updSel(); toast("Entoure les points au doigt (ou touche-les un par un)", 3500); }
    else { picked.clear(); if (lassoLine) { lassoLine.remove(); lassoLine = null; } }
    applyGestures(); draw();
  }
  let lassoLine = null, suppressClick = false;
  const inPoly = (pt, poly) => { let ins = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) ins = !ins; } return ins; };
  let addKind = "pole";
  const setAdding = (v, kind = "pole") => { if (v && moving) endMove(false); adding = v; addKind = kind; btnAdd.classList.toggle("on", v && kind === "pole"); btnRes.classList.toggle("on", v && kind === "res"); bannerTxt.textContent = kind === "res" ? "Touche la carte à l’endroit exact de la réserve (tu pourras la déplacer)" : "Touche la carte à l’endroit exact du point (tu pourras le déplacer)"; banner.hidden = !v; try { fabSync(); } catch {} mapEl.classList.toggle("adding", v); if (!v && draft) { draft.remove(); draft = null; } };
  const bannerTxt = el("span", {}, "Touche la carte à l’endroit exact du point (tu pourras le déplacer)");
  const banner = el("div", { class: "addbanner", hidden: true }, bannerTxt, el("button", { type: "button", class: "small", onclick: () => setAdding(false) }, "Annuler"));
  const moveBanner = el("div", { class: "addbanner", hidden: true }, "Fais glisser le point (ou touche la carte) à sa bonne position",
    el("button", { type: "button", class: "small primary", onclick: () => endMove(true) }, "✅ Valider"), el("button", { type: "button", class: "small", onclick: () => endMove(false) }, "Annuler"));
  const mapEl = el("div", { id: "map" });
  const panel = el("div", { class: "mappanel", hidden: true });
  const mv = el("div", { class: "mapview" });
  /* Poignée pour régler la largeur du panneau (glisser ; double-clic = taille d'origine) */
  const split = el("div", { class: "split", title: "Glisse pour changer la largeur · double-clic : taille d’origine" });
  const setW = (w) => { if (w) panel.style.flexBasis = Math.max(280, Math.min(w, window.innerWidth - 260)) + "px"; else panel.style.flexBasis = ""; };
  try { setW(+localStorage.getItem("sc-panel-w") || 0); } catch {}
  split.addEventListener("pointerdown", (e) => {
    e.preventDefault(); split.setPointerCapture(e.pointerId);
    const move = (ev) => { setW(window.innerWidth - ev.clientX - 8); if (map) map.invalidateSize(); };
    const up = () => { split.removeEventListener("pointermove", move); split.removeEventListener("pointerup", up); try { localStorage.setItem("sc-panel-w", String(parseInt(panel.style.flexBasis) || 0)); } catch {} };
    split.addEventListener("pointermove", move); split.addEventListener("pointerup", up);
  });
  split.addEventListener("dblclick", () => { setW(0); try { localStorage.removeItem("sc-panel-w"); } catch {} if (map) map.invalidateSize(); });
  const btnAdd = { classList: { toggle() {} } }, btnRes = btnAdd; // (anciens boutons remplacés par le bouton flottant)
  try { clustersOn = localStorage.getItem("sc-clusters") !== "0"; } catch {}
  const ICO = {
    layers: '<path d="M12 3 2 8.5l10 5.5 10-5.5L12 3Z"/><path d="m2 13.5 10 5.5 10-5.5"/>',
    filter: '<path d="M3 5h18l-7 8v6l-4 2v-8L3 5Z"/>',
    lasso: '<ellipse cx="11" cy="9" rx="8" ry="5.5"/><path d="M6.8 13.2c-1.4 2-1 4.2 1.2 5.2 1.8.8 3.4.2 3.4-1.1 0-1-1-1.5-1.8-1"/>',
    full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
    exit: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
    tag: '<path d="M3 12V4h8l9 9-8 8-9-9Z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
    pal: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><circle cx="12" cy="16" r="3"/>',
    dot: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="9" stroke-dasharray="3 2.5"/>',
    hatch: '<circle cx="12" cy="12" r="9"/><clipPath id="hc"><circle cx="12" cy="12" r="9"/></clipPath><g clip-path="url(#hc)" stroke-width="1.6"><path d="M-2 14 14-2M-2 20 20-2M0 26 26 0M6 26 26 6M12 26 26 12"/></g>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${ICO[k]}</svg>`;
  const cbtn = (k, title, fn) => { const a = el("a", { href: "#", title, role: "button", "aria-label": title }); a.innerHTML = svg(k); a.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); fn(e); }); return a; };
  try { clustersOn = localStorage.getItem("sc-clusters") !== "0"; } catch {}
  const btnClu = cbtn("hatch", "", () => {
    clustersOn = !clustersOn; try { localStorage.setItem("sc-clusters", clustersOn ? "1" : "0"); } catch {}
    cluState(); draw();
  });
  let idLab = false; try { idLab = localStorage.getItem("sc-idlab") === "1"; } catch {}
  const btnLab = cbtn("tag", "", () => { idLab = !idLab; try { localStorage.setItem("sc-idlab", idLab ? "1" : "0"); } catch {} labState(); draw(); });
  let tagOn = true; try { tagOn = localStorage.getItem("sc-tags") !== "0"; } catch {}
  const btnTag = cbtn("dot", "", () => { tagOn = !tagOn; try { localStorage.setItem("sc-tags", tagOn ? "1" : "0"); } catch {} tagState(); draw(); });
  const btnTagMg = canAdmin(c) ? cbtn("pal", "Créer / gérer les pastilles de couleur", () => tagsDialog(c, [], () => draw())) : null;
  const tagState = () => { btnTag.classList.toggle("on", tagOn); btnTag.title = tagOn ? "Pastilles de couleur affichées (toucher pour masquer)" : "Afficher les pastilles de couleur"; };
  tagState();
  const labState = () => { btnLab.classList.toggle("on", idLab); btnLab.title = idLab ? "ID produit affichés sur la carte (toucher pour masquer)" : "Afficher les ID produit (SMART-4.2-FD-1…) sur la carte"; };
  labState();
  const cluState = () => { btnClu.classList.toggle("on", clustersOn); btnClu.title = clustersOn ? "Grappes activées (toucher pour dégrouper)" : "Grappes désactivées (toucher pour regrouper)"; };
  cluState();
  const btnSel = cbtn("lasso", "Sélection multiple : entoure des points au doigt/souris (pour exporter seulement ceux-là)", () => setSelMode(!selMode));
  const btnFull = cbtn("full", "Plein écran", () => setFull(!full));
  const btnFilt = cbtn("filter", "Filtres", () => { filtBox.hidden = !filtBox.hidden; layMenu.hidden = true; });
  const btnLay = cbtn("layers", "Fond de carte", () => { fillLay(); layMenu.hidden = !layMenu.hidden; filtBox.hidden = true; });
  const layMenu = el("div", { class: "layermenu", hidden: true });
  const filtBox = el("div", { class: "layermenu filtbox", hidden: true });
  const filtChanged = () => { const n = filtCount(filtOf(c)); btnFilt.classList.toggle("has", n > 0); btnFilt.title = n ? `Filtres (${n} actif${n > 1 ? "s" : ""})` : "Filtres"; draw(); };
  /* Bouton flottant « + » : ajouter un point ou une réserve (en touchant la carte, ou à ma position GPS) */
  const SV = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const IC = { plus: '<path d="M12 5v14M5 12h14"/>', touch: '<path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5a1.5 1.5 0 0 1 3 0V12m0-1a1.5 1.5 0 0 1 3 0v4.5a6 6 0 0 1-6 6h-1.2a6 6 0 0 1-4.6-2.1L4 14.5a1.6 1.6 0 0 1 2.4-2L9 15"/>', gps: '<circle cx="12" cy="12" r="3.2"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>' };
  const gpsPole = () => mastCreateDialog(c, "📍 Nouveau point à ma position", async (st) => {
    try {
      const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
      const p = newPoleM(c.id, st); p.lat = pos.lat; p.lng = pos.lng;
      await savePole(p); poles.push(p); toast(`Candélabre ${p.code} créé à ta position (±${pos.acc} m)`); select(p.id);
    } catch (e) { toast("⚠️ " + e.message, 5000); }
  });
  const gpsRes = () => { selId = null; mapSel[c.id] = null; draw(); openSub({ t: "rnew", poleId: "-" }); };
  const fabMenu = el("div", { class: "fabmenu", hidden: true });
  const fab = el("button", { type: "button", class: "fab", title: "Ajouter", "aria-label": "Ajouter un point ou une réserve" }); fab.innerHTML = SV(IC.plus) + "<span>Ajouter</span>";
  const fabSync = () => { fab.classList.toggle("open", !fabMenu.hidden || adding); fab.lastChild.textContent = adding ? "Annuler" : !fabMenu.hidden ? "Fermer" : "Ajouter"; };
  const item = (ico, txt, fn) => { const b = el("button", { type: "button", class: "fabitem" }); b.innerHTML = SV(IC[ico]) + `<span>${txt}</span>`; b.addEventListener("click", () => { fabMenu.hidden = true; fabSync(); fn(); }); return b; };
  fabMenu.append(el("div", { class: "fabgrp" }, "Candélabre"), item("touch", "Placer en touchant la carte", () => setAdding(true, "pole")), item("gps", "À ma position (GPS)", gpsPole),
    el("div", { class: "fabgrp" }, "Réserve"), item("touch", "Placer en touchant la carte", () => setAdding(true, "res")), item("gps", "À ma position (GPS)", gpsRes));
  fab.addEventListener("click", () => { if (adding) { setAdding(false); fabSync(); return; } fabMenu.hidden = !fabMenu.hidden; layMenu.hidden = true; filtBox.hidden = true; fabSync(); });
  const locBtn = el("button", { type: "button", class: "locbtn", title: "Ma position", "aria-label": "Ma position" }); locBtn.innerHTML = SV(IC.gps);
  locBtn.addEventListener("click", async () => {
    try {
      const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
      if (me) me.remove(); me = L.circleMarker([pos.lat, pos.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }).addTo(map);
      map.setView([pos.lat, pos.lng], Math.max(map.getZoom(), 19));
    } catch (e) { toast("⚠️ " + e.message, 5000); }
  });
  const fabBox = el("div", { class: "fabbox" }, canAdmin(c) ? fab : null, canAdmin(c) ? fabMenu : null, locBtn);
  L.DomEvent.disableClickPropagation(fabBox); L.DomEvent.disableScrollPropagation(fabBox);
  mv.append(el("div", { class: "mapbody" }, el("div", { class: "mapframe" }, mapEl, banner, moveBanner, selbar, legend, fabBox), split, panel));
  app.append(mv);

  /* Taille : la carte occupe tout l'écran restant (ou tout l'écran en plein écran) */
  const fit = () => {
    if (!map) return;
    if (full) mv.style.height = ""; else mv.style.height = Math.max(360, window.innerHeight - mv.getBoundingClientRect().top - 10) + "px";
    map.invalidateSize();
  };
  const setFull = (v) => { full = v; mv.classList.toggle("full", v); document.body.classList.toggle("mapfull", v); applyGestures();
    btnFull.innerHTML = svg(v ? "exit" : "full"); btnFull.title = v ? "Quitter le plein écran" : "Plein écran"; fit(); setTimeout(fit, 80); };
  window.addEventListener("resize", fit); window.addEventListener("orientationchange", fit);
  document.body.classList.add("mapwide");
  mapOff = () => { document.body.classList.remove("mapwide"); window.removeEventListener("resize", fit); window.removeEventListener("orientationchange", fit); document.body.classList.remove("mapfull"); };

  const maxZ = CONFIG.mapMaxZoom || 21;
  map = L.map(mapEl, { zoomControl: true, attributionControl: true, maxZoom: maxZ, gestureHandling: true,
    gestureHandlingOptions: { duration: 1200, text: { touch: "Utilise deux doigts pour déplacer la carte", scroll: "Ctrl + molette pour zoomer sur la carte", scrollMac: "⌘ + molette pour zoomer sur la carte" } } }).setView([46.6, 2.4], 6);
  const BASES = [
    { k: "plan", label: "Plan (OpenStreetMap)", layer: L.tileLayer(CONFIG.tilesPlan, { maxZoom: maxZ, maxNativeZoom: 19, attribution: "© OpenStreetMap" }) },
    { k: "ign", label: "Satellite IGN", layer: L.tileLayer(CONFIG.tilesSat, { maxZoom: maxZ, maxNativeZoom: CONFIG.satNativeZoom || 19, attribution: "Photos aériennes © IGN (Géoplateforme)" }) },
    { k: "ghyb", label: "Google Maps hybride (avec rues)", layer: L.tileLayer(CONFIG.tilesGoogleHybrid, { maxZoom: maxZ, maxNativeZoom: 21, subdomains: "0123", attribution: "© Google" }) },
  ];
  let curBase = "plan"; try { curBase = localStorage.getItem("sc-map-base") || "plan"; } catch {}
  if (!BASES.some((x) => x.k === curBase)) curBase = "plan";
  const setBase = (k) => { curBase = k; for (const x of BASES) { if (x.k === k) x.layer.addTo(map); else if (map.hasLayer(x.layer)) map.removeLayer(x.layer); } try { localStorage.setItem("sc-map-base", k); } catch {} };
  const fillLay = () => { layMenu.replaceChildren(...BASES.map((x) => el("button", { type: "button", class: x.k === curBase ? "on" : "", onclick: () => { setBase(x.k); layMenu.hidden = true; } }, (x.k === curBase ? "● " : "○ ") + x.label))); };
  const MapCtl = L.Control.extend({ options: { position: "topright" }, onAdd() {
    const box = el("div", { class: "leaflet-bar layerctl" }, btnLay, btnFilt, ...(canWork(c) ? [btnSel] : []), btnClu, btnLab, btnTag, ...(btnTagMg ? [btnTagMg] : []), btnFull, layMenu, filtBox);
    L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
    map.on("click", () => { layMenu.hidden = true; filtBox.hidden = true; });
    return box;
  } });
  filtBox.append(filterPanel(c, filtChanged));
  setBase(curBase); new MapCtl().addTo(map);
  mapEl.addEventListener("click", (e) => { if (suppressClick) { suppressClick = false; e.stopPropagation(); } }, true);
  mapEl.addEventListener("pointerdown", (e) => {
    if (!selMode || e.button > 0 || e.target.closest(".leaflet-control")) return;
    const r = mapEl.getBoundingClientRect(), pts = [[e.clientX - r.left, e.clientY - r.top]]; let moved = false;
    const move = (ev) => {
      pts.push([ev.clientX - r.left, ev.clientY - r.top]);
      if (!moved && Math.hypot(pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1]) < 10) return;
      moved = true;
      const ll = pts.map(([x, y]) => map.containerPointToLatLng([x, y]));
      if (!lassoLine) lassoLine = L.polygon(ll, { color: "#150058", weight: 2, dashArray: "6 5", fillColor: "#E1843A", fillOpacity: 0.18, interactive: false }).addTo(map); else lassoLine.setLatLngs(ll);
    };
    const up = (ev) => {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
      if (lassoLine) { lassoLine.remove(); lassoLine = null; }
      if (!moved || pts.length < 4 || ev.type === "pointercancel") return;
      suppressClick = true; setTimeout(() => { suppressClick = false; }, 80);
      const ff = filtOf(c); let n = 0;
      for (const p of polesOf(c.id)) if (hasPos(p) && poleMatches(c, p, ff)) { const q = map.latLngToContainerPoint([+p.lat, +p.lng]); if (inPoly([q.x, q.y], pts) && !picked.has(p.id)) { picked.add(p.id); n++; } }
      updSel(); draw(); if (!n) toast("Aucun nouveau point dans la zone", 2000);
    };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
  const layer = L.layerGroup().addTo(map);   // point sélectionné / en déplacement, toujours visible seul
  const cluster = L.markerClusterGroup({ maxClusterRadius: 40, spiderfyOnMaxZoom: true, zoomToBoundsOnClick: true, showCoverageOnHover: false, animate: false, animateAddingMarkers: false,
    iconCreateFunction: (cl) => { const n = cl.getChildCount(); return L.divIcon({ className: "", html: `<div class="clu">${n}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] }); } }).addTo(map);
  /* Taille des points selon le zoom : plus on s'éloigne, plus ils sont petits (précision) */
  const setScale = () => { const z = map.getZoom(), k = Math.max(0.3, z >= 19 ? 0.9 - (z - 19) * 0.15 : 0.9 - (19 - z) * 0.12); mapEl.style.setProperty("--k", k.toFixed(2)); };
  map.on("zoomend", setScale); setScale();

  /* Points */
  const draw = () => { // (re)dessine les points : aussi quand un collègue modifie quelque chose
    layer.clearLayers(); cluster.clearLayers();
    const ps = polesOf(c.id), ff = filtOf(c), wp = ps.filter(hasPos).filter((p) => p.id === selId || poleMatches(c, p, ff)), pts = [];
    for (const p of wp) {
      const pr = progress(c, p), m = p.code.match(/(\d+)$/), short = m ? m[1].slice(-3) : p.code.slice(0, 3), nres = openReserves(reservesOfPole(p.id)).length, sel = p.id === selId;
      const mv0 = sel && moving, ll = mv0 && movePos ? [movePos.lat, movePos.lng] : [+p.lat, +p.lng];
      const mk = L.marker(ll, { draggable: !!mv0, zIndexOffset: sel ? 1000 : 0, icon: L.divIcon({ className: "", html: `<div class="pin s${pr.status}${p.gw ? " hasgw" : ""}${picked.has(p.id) ? " chk" : ""}${nres ? " hasres" : ""}${sel ? " sel" : ""}">${short}${p.gw ? `<span class="gwbadge">${GW_SVG}</span>` : ""}${idLab ? `<span class="idlab">${p.code}</span>` : ""}${tagOn ? tagRing(c, p) : ""}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
      mk.addTo(sel || mv0 || !clustersOn ? layer : cluster).bindTooltip(`${p.gw ? `<span class="gwico">${gwSvg(14, false)}</span>` : ""}${p.code}${p.agl ? " · " + p.agl : ""}${p.gwId ? " · GW " + p.gwId : ""}${p.modele ? " · " + p.modele : ""} — ${pr.pct} %${nres ? " · ⚠️ " + nres + " réserve(s)" : ""}`).on("click", () => { if (selMode) return togglePick(p.id); if (!adding && !moving) select(p.id); });
      if (mv0) mk.on("dragend", () => { movePos = mk.getLatLng(); });
      pts.push([+p.lat, +p.lng]);
    }
    for (const r of reservesOf(c.id).filter((x) => x.kind === "autre" && x.statut !== "validee" && hasPos(x))) {
      L.marker([+r.lat, +r.lng], { icon: resIcon(r) }).addTo(clustersOn ? cluster : layer).bindTooltip(`${r.code} · ${r.titre} (${RES_STATUT[r.statut]})`).on("click", () => { if (!adding && !moving) { selId = null; mapSel[c.id] = null; draw(); openSub({ t: "res", id: r.id }); } });
      pts.push([+r.lat, +r.lng]);
    }
    if (pts.length && !fitted && !selId) { map.fitBounds(pts, { padding: [40, 40], maxZoom: 19 }); fitted = true; }
    legendCount.textContent = filtCount(ff) ? `${wp.length} affiché(s) sur ${ps.length} · filtre actif` : `${wp.length}/${ps.length} positionnés`;
  };

  /* Fiche du point sélectionné, dans le même écran que la carte (photos comprises) */
  async function renderPanel(keepScroll) {
    if (panelSub && panelSub.t === "res" && !reserveById(panelSub.id)) panelSub = null;
    const p = selId && poleById(selId);
    if (!p && !panelSub) { selId = null; mapSel[c.id] = null; panel.hidden = true; split.hidden = true; panelHook = null; holdRender = false; fit(); return; }
    const st = panel.scrollTop, wasHidden = panel.hidden, bodyEl = el("div", { class: "panelbody" });
    bodyEl._nav = {
      back: (pid) => { panelSub = null; holdRender = false; if (pid && pid !== "-" && poleById(pid)) select(pid); else select(null); },
      res: (id) => openSub({ t: "res", id }),
      rnew: (pid) => openSub({ t: "rnew", poleId: pid }),
    };
    panel.hidden = false; split.hidden = false;
    panelHook = { refresh: async () => { draw(); await renderPanel(true); }, close: () => { panelSub = null; select(null); } };
    if (panelSub) {
      const sp = panelSub.t === "res" ? reserveById(panelSub.id) : null;
      panel.replaceChildren(el("div", { class: "panelhead" },
        el("button", { type: "button", class: "small", onclick: () => bodyEl._nav.back(sp ? sp.poleId : panelSub.poleId) }, "← Retour"),
        el("b", {}, sp ? sp.code : "⚠️ Nouvelle réserve"), el("span", { style: "flex:1" }),
        el("button", { type: "button", class: "small", "aria-label": "Fermer", onclick: () => { panelSub = null; holdRender = false; select(null); } }, "✕")), bodyEl);
      if (sp) viewReserve(sp, bodyEl); else await viewReserveNew(c, panelSub.poleId, panelSub.lat, panelSub.lng, bodyEl);
      panel.scrollTop = keepScroll ? st : 0;
      if (wasHidden) fit();
      return;
    }
    const pr = progress(c, p);
    panel.replaceChildren(el("div", { class: "panelhead" }, el("b", {}, p.code), el("span", { class: `badge s${pr.status}` }, `${STATUS[pr.status]} · ${pr.pct} %`), el("span", { style: "flex:1" }),
      canWork(c) ? el("button", { type: "button", class: "small", onclick: startMove }, "✋ Déplacer") : null,
      el("button", { type: "button", class: "small", onclick: () => go(`#/p/${p.id}`) }, "Ouvrir ↗"),
      el("button", { type: "button", class: "small", "aria-label": "Fermer la fiche", onclick: () => select(null) }, "✕")), bodyEl);
    await viewPole(p, bodyEl);
    panel.scrollTop = keepScroll ? st : 0;
    if (wasHidden) fit();
  }
  async function openSub(sub) { if (moving) endMove(false); panelSub = sub; await renderPanel(false); }
  async function select(id) {
    panelSub = null; holdRender = false; selId = id; mapSel[c.id] = id; draw(); await renderPanel(false);
    const p = id && poleById(id); if (p && hasPos(p)) setTimeout(() => map && map.setView([+p.lat, +p.lng], Math.max(map.getZoom(), 18), { animate: true }), 60);
  }

  /* Déplacer un candélabre existant : on fait glisser le point (ou on touche la carte), puis on valide */
  function startMove() {
    const p = selId && poleById(selId); if (!p) return;
    setAdding(false); moving = true; movePos = hasPos(p) ? L.latLng(+p.lat, +p.lng) : map.getCenter();
    moveBanner.hidden = false; draw(); if (!hasPos(p)) toast("Ce point n’avait pas de position : place-le sur la carte");
  }
  async function endMove(ok) {
    const p = selId && poleById(selId);
    if (ok && p && movePos) {
      const old = hasPos(p) ? { lat: +p.lat, lng: +p.lng } : null;
      p.lat = +movePos.lat.toFixed(7); p.lng = +movePos.lng.toFixed(7);
      if (canAdmin(c)) delete p.move; // l'admin déplace : plus rien à valider
      else if (old) p.move = { from: p.move ? p.move.from : old, by: Auth.uid || "", byName: getAuteur() || "", date: nowIso() }; // l'installateur déplace : l'admin est prévenu
      await savePole(p); toast(`📍 ${p.code} déplacé` + (!canAdmin(c) && old ? " — l’administrateur sera prévenu" : ""));
    }
    moving = false; movePos = null; moveBanner.hidden = true; draw(); if (ok) renderPanel(true);
  }

  /* Ajouter un point en touchant la carte */
  const placeDraft = (ll) => {
    const st = { gamme: "", taille: "", variante: "", option: "", sens: "", spec: "" }, coords = el("div", { class: "hint" }), idv = el("div", { class: "hint" });
    const showId = () => idv.replaceChildren("ID : ", el("b", {}, mastId({ ...st, num: nextNum(c.id) }) || "incomplet"));
    const ident = el("div"), mkIdent = () => ident.replaceChildren(identFields(c, st, showId));
    const modeles = c.modeles || [];
    const modSel = modeles.length ? el("select", { style: "margin-bottom:6px", onchange: (e) => { const m = modeles.find((x) => x.id === e.target.value); Object.assign(st, { gamme: "", taille: "", variante: "", option: "", sens: "", spec: "" }, m ? { gamme: m.gamme, taille: m.taille, variante: m.variante, option: m.option, sens: m.sens || "", spec: m.spec || "" } : {}); mkIdent(); showId(); } },
      el("option", { value: "" }, "— Modèle du chantier —"), ...modeles.map((m) => el("option", { value: m.id }, modelLabel(m)))) : null;
    mkIdent();
    const upd = () => { const q = draft.getLatLng(); coords.textContent = `${q.lat.toFixed(6)}, ${q.lng.toFixed(6)} — déplace le point pour affiner`; };
    const create = async () => {
      if (!mastComplete(st)) return toast("Renseigne tous les champs de l’ID (gamme, taille, variante, option)");
      const q = draft.getLatLng(), p = newPoleM(c.id, st); p.lat = +q.lat.toFixed(7); p.lng = +q.lng.toFixed(7); await savePole(p); poles.push(p);
      setAdding(false); toast(`Candélabre ${p.code} ajouté`); select(p.id);
    };
    const toRes = () => { const q = draft.getLatLng(); setAdding(false); selId = null; mapSel[c.id] = null; draw(); openSub({ t: "rnew", poleId: "-", lat: q.lat.toFixed(7), lng: q.lng.toFixed(7) }); };
    const res = addKind === "res";
    const pop = res ? el("div", { class: "pop" }, el("b", {}, "Nouvelle réserve"), coords,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: toRes }, "⚠️ Créer la réserve ici"), el("button", { type: "button", class: "small", onclick: () => setAdding(false) }, "Annuler")))
    : el("div", { class: "pop" }, el("b", {}, "Nouveau point"), modSel, ident, idv, coords,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: create }, "✅ Candélabre"),
        el("button", { type: "button", class: "small", onclick: () => { const q = draft.getLatLng(); setAdding(false); selId = null; mapSel[c.id] = null; draw(); openSub({ t: "rnew", poleId: "-", lat: q.lat.toFixed(7), lng: q.lng.toFixed(7) }); } }, "⚠️ Réserve")));
    L.DomEvent.disableClickPropagation(pop);
    draft = L.marker(ll, { draggable: true, zIndexOffset: 2000, icon: L.divIcon({ className: "", html: res ? '<div class="pin draft" style="background:#c0392b">!</div>' : '<div class="pin draft">＋</div>', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(map);
    draft.bindPopup(pop, { closeOnClick: false, autoClose: false, minWidth: 230 }); draft.on("dragend", upd); upd(); draft.openPopup();
  };
  map.on("click", (e) => { if (moving) { movePos = e.latlng; draw(); return; } if (!adding) return; if (draft) { draft.setLatLng(e.latlng); draft.fire("dragend"); draft.openPopup(); } else placeDraft(e.latlng); });

  draw(); mapRefresh = () => { if (moving) return; draw(); if (selId) renderPanel(true); };
  fit(); setTimeout(fit, 120);
  if (selId) select(selId);
}

/* ---- Identification des mâts (gamme / taille / variante / option) ---- */
const tagRing = (c, p) => { // anneau de pastilles autour du point
  const cols = (p.tags || []).map((i) => ((c.tags || []).find((t) => t.id === i) || {}).color).filter(Boolean);
  if (!cols.length) return "";
  const n = cols.length, g = cols.map((col, i) => `${col} ${i * 360 / n}deg ${(i + 1) * 360 / n}deg`).join(",");
  return `<span class="tagring" style="background:conic-gradient(${g})"></span>`;
};
function identFields(c, st, onChange, editable = true) {
  const box = el("div", { class: "grid" });
  const draw = () => {
    box.replaceChildren(); fields();
    if (st.gamme) box.append(el("label", {}, "Spécificité dans l’ID (facultatif)", el("input", { value: st.spec || "", placeholder: "ex. ARCEAU, GEN3…", disabled: !editable, oninput: (e) => { st.spec = e.target.value.trim(); onChange && onChange(st); } })));
  };
  const fields = () => { const o = mastOpts(c);
    const sel = (label, value, list, set, other) => {
      const s = el("select", { disabled: !editable }, el("option", { value: "" }, "—"), ...list.map(([v, t]) => el("option", { value: v, selected: v === value }, t || v)), ...(other && editable ? [el("option", { value: "__new" }, "＋ Autre valeur…")] : []));
      s.value = value || "";
      s.addEventListener("change", async () => {
        let v = s.value;
        if (v === "__new") {
          const n = (prompt(`Nouvelle valeur pour « ${label} » :`) || "").trim(); if (!n) { s.value = value || ""; return; }
          c.idOpts = c.idOpts || {}; const k = other; c.idOpts[k] = [...new Set([...(c.idOpts[k] || []), n])]; await saveChantier(c); v = n;
        }
        set(v); draw(); onChange && onChange(st);
      });
      return el("label", {}, label, s);
    };
    box.append(sel("Gamme", st.gamme, MAST.gammes.map((g) => [g]), (v) => { const was = st.gamme; st.gamme = v; if (was !== v) { st.taille = ""; st.variante = isSky(v) ? "1" : ""; st.option = ""; st.sens = ""; } }));
    if (!st.gamme) return;
    if (isNow(st.gamme)) { box.append(sel("Modèle Now", st.taille, o.now.map((v) => [v]), (v) => { st.taille = v; }, "now")); return; }
    box.append(sel("Taille", st.taille, o.tailles.map((v) => [v]), (v) => { st.taille = v; }, "tailles"));
    if (isSky(st.gamme)) {
      box.append(sel("Produit", st.option, MAST.sky.map((v) => [v, v.replace("-", " ")]), (v) => { st.option = v; if (!skyHelia(v)) st.sens = ""; }));
      if (skyHelia(st.option)) box.append(sel("Sens", st.sens, [["UP", "UP"], ["DOWN", "DOWN"]], (v) => { st.sens = v; }));
      return;
    }
    box.append(sel("Variante", st.variante, [["1", ".1  (→ SC)"], ["2", ".2  (→ FD ou VD)"]], (v) => { st.variante = v; if (v === "1") st.option = ""; }));
    if (String(st.variante) === "2") box.append(sel("Option", st.option, MAST.options2.map((v) => [v]), (v) => { st.option = v; }));
  };
  draw(); return box;
}
function identCard(c, p, host) {
  const editable = canAdmin(c);
  const prev = el("div", { class: "hint" }), numIn = el("input", { type: "number", min: 1, value: p.num || "", inputmode: "numeric", disabled: !editable });
  const upd = () => { const id = mastId(p); prev.replaceChildren("ID du mât : ", el("b", {}, id || "incomplet (complète les champs ci-dessus)")); };
  const save = async () => {
    const id = applyMast(p); await savePole(p); upd();
    if (id && !host) $("#title").textContent = p.code;
  };
  numIn.addEventListener("change", async () => {
    const n = parseInt(numIn.value); if (!n || n < 1) { numIn.value = p.num || ""; return; }
    if (poles.some((x) => x.chantierId === c.id && x.id !== p.id && +x.num === n) && !confirm(`Le numéro ${n} est déjà utilisé sur ce chantier. Garder quand même ?`)) { numIn.value = p.num || ""; return; }
    p.num = n; await save();
  });
  upd();
  return el("div", { class: "card" }, el("h2", {}, "🏷️ Identification du mât"), identFields(c, p, save, editable),
    el("div", { class: "grid", style: "margin-top:8px" }, el("label", {}, "N° dans le chantier", numIn)), prev,
    (c.tags || []).length ? el("div", { style: "margin-top:8px" }, el("div", { class: "hint" }, "Pastilles"), el("div", { class: "btns" }, ...c.tags.map((t) => { const on = (p.tags || []).includes(t.id);
      return el("button", { type: "button", disabled: !editable, style: `flex:none;border:2px solid ${t.color};${on ? `background:${t.color};color:#fff` : ""}`, onclick: async () => { p.tags = on ? p.tags.filter((i) => i !== t.id) : [...(p.tags || []), t.id]; await savePole(p); if (host) refreshView(); else rerender(); } }, t.label || "(sans nom)"); }))) : null,
    editable ? null : el("p", { class: "hint" }, "Modifiable par un administrateur du chantier."));
}
const modelLabel = (m) => mastId({ ...m, num: "N" }) || "modèle incomplet";
function mastCreateDialog(c, title, onOk, withCount = false, preset = null, noModels = false) { // demande tout le type du mât (obligatoire) avant de créer le ou les points ; liste déroulante des modèles du chantier
  const st = { gamme: "", taille: "", variante: "", option: "", sens: "", spec: "", ...(preset || {}) }, cnt = el("input", { type: "number", min: 1, max: 500, value: 10, inputmode: "numeric" });
  const prev = el("div", { class: "hint" });
  const upd = () => { prev.replaceChildren("ID du premier point : ", el("b", {}, mastId({ ...st, num: nextNum(c.id) }) || "incomplet")); };
  const modeles = noModels ? [] : (c.modeles || []);
  const modSel = modeles.length ? el("label", {}, "Modèle du chantier", el("select", { onchange: (e) => { const m = modeles.find((x) => x.id === e.target.value); ov.remove(); mastCreateDialog(c, title, onOk, withCount, m || null, noModels); } },
    el("option", { value: "" }, "— Autre (saisie manuelle) —"), ...modeles.map((m) => el("option", { value: m.id, selected: !!preset && preset.id === m.id }, modelLabel(m))))) : null;
  if (preset && preset.id) { st.id = undefined; }
  const ov = el("div", { class: "modal-ov" }, el("div", { class: "modal" }, el("h2", {}, title), modSel, identFields(c, st, upd),
    withCount ? el("label", {}, "Nombre à créer", cnt) : null, prev,
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => {
      if (!mastComplete(st)) return toast("Renseigne tous les champs de l’ID (gamme, taille, variante, option)");
      ov.remove(); await onOk(st, Math.min(500, Math.max(1, parseInt(cnt.value) || 1)));
    } }, "Créer"), el("button", { type: "button", onclick: () => ov.remove() }, "Annuler"))));
  document.body.append(ov); upd();
}
function tagsDialog(c, ids, done) { // créer / modifier les pastilles du chantier et les appliquer à une sélection
  c.tags = c.tags || [];
  const ov = el("div", { class: "modal-ov" }), box = el("div", { class: "modal" }); ov.append(box);
  const apply = async (t, add) => {
    for (const id of ids) { const p = poleById(id); if (!p) continue; const s = new Set(p.tags || []); add ? s.add(t.id) : s.delete(t.id); p.tags = [...s]; await savePole(p); }
    toast(`${add ? "Pastille ajoutée à" : "Pastille retirée de"} ${ids.length} candélabre(s)`); done && done();
  };
  const draw = () => {
    box.replaceChildren(el("h2", {}, "🟢 Pastilles de couleur"),
      el("p", { class: "hint" }, ids.length ? `Appliquer à la sélection (${ids.length} candélabre(s)) avec ＋ / −.` : "Crée les pastilles de ce chantier. Pour les poser sur des candélabres : sélection au lasso, puis « Pastilles »."),
      ...c.tags.map((t) => el("div", { class: "btns", style: "align-items:center;margin:4px 0;flex-wrap:nowrap" },
        el("input", { type: "color", value: t.color, style: "width:44px;height:36px;padding:2px;flex:none", onchange: async (e) => { t.color = e.target.value; await saveChantier(c); done && done(); } }),
        el("input", { value: t.label, placeholder: "Signification", oninput: async (e) => { t.label = e.target.value; await saveChantier(c); } }),
        ids.length ? el("button", { type: "button", class: "small primary", style: "flex:none", title: "Ajouter à la sélection", onclick: () => apply(t, true) }, "＋") : null,
        ids.length ? el("button", { type: "button", class: "small", style: "flex:none", title: "Retirer de la sélection", onclick: () => apply(t, false) }, "−") : null,
        el("button", { type: "button", class: "small danger", style: "flex:none", onclick: async () => { if (!confirm(`Supprimer la pastille « ${t.label || "sans nom"} » de tout le chantier ?`)) return; c.tags = c.tags.filter((x) => x !== t); for (const p of poles) if (p.chantierId === c.id && (p.tags || []).includes(t.id)) { p.tags = p.tags.filter((i) => i !== t.id); await savePole(p); } await saveChantier(c); draw(); done && done(); } }, "✕"))),
      el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => { const pal = ["#2e9e44", "#e53935", "#1e88e5", "#8e24aa", "#fdd835", "#00acc1"]; c.tags.push({ id: uid(), color: pal[c.tags.length % pal.length], label: "" }); await saveChantier(c); draw(); } }, "＋ Nouvelle pastille"), el("button", { type: "button", class: "primary", onclick: () => ov.remove() }, "Fermer")));
  };
  draw(); document.body.append(ov);
}
function identDialog(c, ids, done) { // définir le type de plusieurs mâts d'un coup
  const st = { gamme: "", taille: "", variante: "", option: "", sens: "" };
  const ov = el("div", { class: "modal-ov" }, el("div", { class: "modal" }, el("h2", {}, `🏷️ Définir le type de ${ids.length} mât(s)`),
    identFields(c, st, () => {}),
    el("p", { class: "hint" }, "L’ID de chaque mât est recalculé avec son propre numéro dans le chantier."),
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => {
      if (!mastComplete(st)) return toast("Complète tous les champs du type");
      for (const id of ids) { const p = poleById(id); if (!p) continue; Object.assign(p, { gamme: st.gamme, taille: st.taille, variante: isSky(st.gamme) ? "1" : st.variante, option: st.option, sens: st.sens || "" }); applyMast(p); await savePole(p); }
      ov.remove(); toast("Type appliqué"); done && done();
    } }, "Appliquer"), el("button", { type: "button", onclick: () => ov.remove() }, "Annuler"))));
  document.body.append(ov);
}

/* ---- Liste ---- */
function fieldFilter(c, redraw) { // « Filtrer par : [champ] [valeur] » d'après les champs du chantier (modèle + colonnes importées)
  const defs = fieldDefs(c).filter((f) => polesOf(c.id).some((p) => fieldVal(p, f.key)));
  if (!defs.length) return null;
  if (!defs.some((f) => f.key === listField)) { listField = ""; listValue = ""; }
  const fs = el("select", {}, el("option", { value: "" }, "Filtrer par… (aucun)"), ...defs.map((f) => el("option", { value: f.key }, f.label)));
  const vs = el("select", {});
  const fillValues = () => {
    vs.replaceChildren(); vs.hidden = !listField; if (!listField) return;
    const vals = [...new Set(polesOf(c.id).map((p) => fieldVal(p, listField)).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr", { numeric: true }));
    for (const v of vals) vs.append(el("option", { value: v }, `${v} (${polesOf(c.id).filter((p) => fieldVal(p, listField) === v).length})`));
    if (!vals.includes(listValue)) listValue = vals[0] || ""; vs.value = listValue;
  };
  fs.value = listField; fillValues();
  fs.onchange = () => { listField = fs.value; listValue = ""; fillValues(); redraw(); };
  vs.onchange = () => { listValue = vs.value; redraw(); };
  return el("div", { class: "row", style: "margin:8px 0" }, fs, vs);
}
/* Dates réelles de chantier (début / fin) : saisies puis validées par l'installateur ; toute modification ultérieure exige un commentaire et reste dans l'historique */
function datesCard(c) {
  const box = el("div", { class: "card" }); c.dates = c.dates || {}; c.dateHisto = c.dateHisto || {};
  const can = canWork(c) && Auth.on !== false;
  const log = (champ, ancien, nouveau, comment) => { c.dateHisto[uid()] = { champ, ancien, nouveau, comment, auteur: getAuteur() || "—", date: nowIso() }; };
  const draw = () => {
    box.replaceChildren(el("h2", {}, "📅 Dates du chantier"));
    for (const [k, label, prev] of [["debut", "Début de chantier", c.debut], ["fin", "Fin de chantier", c.fin]]) {
      const cur = c.dates[k] || {}, inp = el("input", { type: "date", value: cur.val || "", disabled: !!cur.ok || !can });
      const row = el("div", { class: "grid" }, el("label", {}, label, inp));
      if (!cur.ok && can) row.append(el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: async () => {
        if (!inp.value) return toast("Choisis une date");
        askAuteur(); c.dates[k] = { val: inp.value, ok: true, by: getAuteur() || "", at: nowIso() }; log(label, "", inp.value, "Date validée"); await saveChantier(c); toast(label + " validé(e)"); draw();
      } }, "✅ Valider cette date")));
      else if (cur.ok) row.append(el("div", {}, el("div", { class: "hint" }, `✅ validée le ${frDate(cur.at)}${cur.by ? " par " + cur.by : ""}`), can ? el("button", { type: "button", class: "small", onclick: () => {
        const nd = el("input", { type: "date", value: cur.val }), cm = el("textarea", { placeholder: "Pourquoi cette date change-t-elle ? (obligatoire)" });
        const m = el("div", { class: "modal-ov" }, el("div", { class: "modal" }, el("h2", {}, "Modifier : " + label), el("label", {}, "Nouvelle date", nd), el("label", {}, "Motif", cm),
          el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => {
            if (!nd.value || nd.value === cur.val) return toast("Choisis une nouvelle date"); if (!cm.value.trim()) return toast("Le commentaire est obligatoire");
            askAuteur(); log(label, cur.val, nd.value, cm.value.trim()); c.dates[k] = { val: nd.value, ok: true, by: getAuteur() || "", at: nowIso() }; await saveChantier(c); m.remove(); toast("Date modifiée (historique conservé)"); draw();
          } }, "Enregistrer"), el("button", { type: "button", onclick: () => m.remove() }, "Annuler")))); document.body.append(m);
      } }, "✏️ Modifier (avec commentaire)") : null));
      if (prev) row.append(el("div", { class: "hint" }, "Prévisionnel : " + prev));
      box.append(row);
    }
    const h = Object.values(c.dateHisto).sort((a, b) => String(b.date).localeCompare(String(a.date)));
    if (h.length) box.append(el("details", {}, el("summary", {}, `Historique des dates (${h.length})`), ...h.map((x) => el("div", { class: "hl" }, el("b", {}, x.champ), x.ancien ? ` : ${x.ancien} → ${x.nouveau}` : ` : ${x.nouveau}`, el("span", { class: "hint" }, ` — ${frDate(x.date)} · ${x.auteur}`), el("div", {}, x.comment)))));
  };
  draw(); return box;
}
function viewList(c) {
  const app = $("#app"), holder = el("div"), f = filtOf(c), count = el("div", { class: "hint", style: "margin:6px 0" });
  const draw = () => {
    holder.replaceChildren();
    const rows = polesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))
      .map((p) => ({ p, pr: progress(c, p) })).filter(({ p, pr }) => poleMatches(c, p, f, pr));
    const n = filtCount(f); count.textContent = `${rows.length} candélabre(s) sur ${polesOf(c.id).length}${n ? ` · ${n} filtre(s) actif(s)` : ""}`; sum.textContent = `🔎 Filtres${n ? ` (${n})` : ""}`;
    if (!rows.length) holder.append(el("p", { class: "empty" }, "Aucun candélabre."));
    for (const { p, pr } of rows) {
      holder.append(el("a", { class: "pole-row", href: `#/p/${p.id}` }, el("i", { class: `dot s${pr.status}` }),
        el("div", {}, el("div", { class: "code" }, p.code, p.agl ? el("span", { class: "agl" }, "  " + p.agl) : null, p.gw ? el("span", { class: "agl" }, "  ", gwIco(14), p.gwId ? " " + p.gwId : "") : null),
          p.modele ? el("div", { class: "meta" }, p.modele) : null,
          el("div", { class: "meta" }, `${pr.D}/${pr.T} étapes${hasPos(p) ? "" : " · sans position"}`, openReserves(reservesOfPole(p.id)).length ? el("span", { class: "resflag" }, ` ⚠️ ${openReserves(reservesOfPole(p.id)).length} réserve(s)`) : null)),
        el("div", { class: "pct" }, pr.pct + " %")));
    }
  };
  const sum = el("summary", {}, "🔎 Filtres");
  const det = el("details", { class: "filtdet" }, sum, filterPanel(c, draw)); det.open = filtCount(f) > 0;
  app.append(datesCard(c));
  app.append(canAdmin(c) ? el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: async () => {
    mastCreateDialog(c, "＋ Nouveau candélabre", async (st) => { const p = newPoleM(c.id, st); await savePole(p); poles.push(p); go(`#/p/${p.id}`); });
  } }, "＋ Ajouter un candélabre")) : null, det, count, holder);
  draw();
}

/* ---- Infos / réglages du chantier ---- */
function viewInfos(c) {
  const app = $("#app");
  const field = (label, key, type = "text", extra = {}) => el("label", {}, label,
    el("input", { type, value: c[key] ?? "", ...extra, oninput: async (e) => {
      c[key] = type === "number" ? Math.max(0, parseInt(e.target.value) || 0) : e.target.value;
      await saveChantier(c); if (key === "nom") $("#title").textContent = c.nom || "Chantier sans nom";
    } }));
  app.append(el("div", { class: "card" }, el("h2", {}, "Informations du chantier"),
    el("div", { class: "grid" },
      field("Nom de l’opération", "nom", "text", { placeholder: "ex. Opération 2026 – Pont-du-Casse" }), field("Code affaire du projet", "codeAffaire", "text", { placeholder: "ex. FR-ET1-260001047" }), field("Client", "client"), field("Commune", "commune"),
      field("Installateur / entreprise titulaire", "poseur"), field("Début prévisionnel", "debut", "date"), field("Fin prévisionnelle", "fin", "date"),
      field("Nombre de candélabres à installer", "prevu", "number", { min: 0, inputmode: "numeric" }))));

  /* Logo du client : repris dans tous les rapports (dossier photo, plan) */
  const logoBox = el("div", { class: "card" });
  const drawLogo = () => {
    const fi = el("input", { type: "file", accept: "image/*,application/pdf,.pdf,.svg,.heic,.heif,.webp,.avif,.bmp,.gif,.tif,.tiff", style: "display:none", onchange: async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      try { toast("Import du logo…"); c.logoClient = await logoFromFile(f); await saveChantier(c); toast("Logo du client enregistré"); drawLogo(); }
      catch (err) { toast("Logo illisible : " + (err.message || err)); }
    } });
    logoBox.replaceChildren(el("h2", {}, "🖼️ Logo du client"),
      el("p", { class: "hint" }, "Image (PNG, JPG, SVG, WebP, HEIC…) ou PDF. Il apparaît dans tous les rapports : dossier photographique et plans."),
      c.logoClient ? el("div", { style: "background:#fff;border:1px solid #ddd;border-radius:8px;padding:8px;display:inline-block;margin:6px 0" }, el("img", { src: c.logoClient, alt: "Logo client", style: "max-height:70px;max-width:220px;display:block" })) : el("p", { class: "hint" }, "Aucun logo importé."),
      el("div", { class: "btns" }, el("button", { type: "button", onclick: () => fi.click() }, c.logoClient ? "Remplacer le logo" : "Importer le logo"),
        c.logoClient ? el("button", { type: "button", class: "danger", onclick: async () => { delete c.logoClient; await saveChantier(c); drawLogo(); } }, "Retirer") : ""), fi);
  };
  drawLogo(); app.append(logoBox);

  /* Équipe : qui travaille sur ce chantier (administrateurs de chantier et installateurs) */
  const teamBox = el("div", { class: "card" });
  const drawTeam = () => {
    teamBox.replaceChildren(el("h2", {}, "👥 Équipe du chantier"));
    if (!Auth.on) { teamBox.append(el("p", { class: "hint" }, "Disponible avec la base partagée : chaque personne a son compte (e-mail + mot de passe), créé par le super-administrateur.")); return; }
    const ids = Object.keys(c.members || {});
    if (!ids.length) teamBox.append(el("p", { class: "hint" }, "Personne n’est encore affecté à ce chantier (seuls les super-administrateurs le voient)."));
    for (const id of ids) {
      const n = poles.filter((p) => p.chantierId === c.id && assignedTo(p, id, (userById(id) || {}).company)).length;
      teamBox.append(el("div", { class: "member" }, el("div", {}, el("b", {}, userName(id)), el("div", { class: "hint" }, `${(userById(id) || {}).email || ""} · ${n} candélabre(s) affecté(s)`)),
        c.members[id] === "poseur" ? el("select", { title: "Candélabres visibles", onchange: async (e) => { c.restricted = c.restricted || {}; if (e.target.value === "own") c.restricted[id] = true; else delete c.restricted[id]; await saveChantier(c); toast("Accès modifié"); drawTeam(); } },
          el("option", { value: "all", selected: !isRestricted(c, id) }, "Voit tous les candélabres"), el("option", { value: "own", selected: isRestricted(c, id) }, "Voit seulement les siens")) : null,
        el("select", { onchange: async (e) => { await setMember(c, id, e.target.value); toast("Rôle modifié"); drawTeam(); } },
          el("option", { value: "poseur", selected: c.members[id] === "poseur" }, "Installateur"), el("option", { value: "client", selected: c.members[id] === "client" }, "Client (lecture seule)"), el("option", { value: "admin", selected: c.members[id] === "admin" }, "Administrateur du chantier")),
        el("button", { type: "button", class: "small danger", onclick: async () => { if (!confirm(`Retirer ${userName(id)} du chantier ?`)) return; await setMember(c, id, ""); drawTeam(); } }, "Retirer")));

    }
    teamBox.append(el("h3", { style: "margin:14px 0 4px;font-size:1rem" }, "🏢 Entreprises du chantier"));
    for (const k of c.companyIds || []) {
      const n = users.filter((u) => u.company === k).length;
      teamBox.append(el("div", { class: "member" }, el("div", {}, el("b", {}, companyName(k)), el("div", { class: "hint" }, `${n} utilisateur(s) · accès au chantier pour tous ses membres`), el("div", { class: "hint" }, n ? "👤 " + accountNames([], [k]).join(", ") : "Aucun compte rattaché : choisis l’entreprise dans 👥 Utilisateurs.")),
        el("select", { onchange: async (e) => { c.restrictedCo = c.restrictedCo || {}; if (e.target.value === "own") c.restrictedCo[k] = true; else delete c.restrictedCo[k]; await saveChantier(c); toast("Accès modifié"); drawTeam(); } },
          el("option", { value: "all", selected: !(c.restrictedCo || {})[k] }, "Voit tous les candélabres"), el("option", { value: "own", selected: !!(c.restrictedCo || {})[k] }, "Voit seulement ceux de l’entreprise")),
        el("button", { type: "button", class: "small danger", onclick: async () => { if (!confirm(`Retirer « ${companyName(k)} » du chantier ?`)) return; c.companyIds = c.companyIds.filter((i) => i !== k); if (c.restrictedCo) delete c.restrictedCo[k]; await saveChantier(c); drawTeam(); } }, "Retirer")));
    }
    const freeCo = companies.filter((k) => !(c.companyIds || []).includes(k.id));
    if (freeCo.length) { const cs = el("select", {}, ...freeCo.map((k) => el("option", { value: k.id }, k.nom)));
      teamBox.append(el("div", { class: "btns" }, cs, el("button", { type: "button", class: "primary small", onclick: async () => { c.companyIds = [...new Set([...(c.companyIds || []), cs.value])]; await saveChantier(c); toast("Entreprise ajoutée au chantier"); drawTeam(); } }, "＋ Ajouter l’entreprise"))); }
    else if (!companies.length) teamBox.append(el("p", { class: "hint" }, "Aucune entreprise : crée-les dans 👥 Utilisateurs."));
    const free = manageableUsers().filter((u) => !(c.members || {})[u.id] && u.role !== "super" && !(u.company && (c.companyIds || []).includes(u.company)));
    const sel = el("select", {}, el("option", { value: "" }, free.length ? "— choisir une personne —" : "(aucune autre personne : crée des comptes via 👥 Utilisateurs)"), ...free.map((u) => el("option", { value: u.id }, `${u.nom || u.email} (${u.email})`)));
    const role = el("select", {}, el("option", { value: "poseur" }, "Installateur"), el("option", { value: "client" }, "Client (lecture seule)"), ...(Auth.canCreate ? [el("option", { value: "admin" }, "Administrateur du chantier")] : []));
    teamBox.append(el("div", { class: "grid", style: "margin-top:10px" }, el("label", {}, "Ajouter", sel), el("label", {}, "Rôle", role)),
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => { if (!sel.value) return toast("Choisis une personne"); await setMember(c, sel.value, role.value); toast("Ajouté à l’équipe"); drawTeam(); } }, "＋ Ajouter à l’équipe")),
      el("p", { class: "hint" }, "Par défaut, tous les membres voient tous les candélabres et réserves. Pour limiter un installateur à certains points : choisis « Voit seulement les siens », puis affecte-lui ses candélabres (fiche du candélabre, ou sélection au lasso sur la carte › Affecter). L’installateur peut renseigner les photos et étapes mais ne peut ni créer de candélabre ni de réserve ; l’administrateur gère tout le chantier." + (Auth.isSuper ? "" : " Seul un super-administrateur peut nommer un administrateur de chantier.")));
  };
  drawTeam(); app.append(teamBox);

  /* Import CSV */
  const csvIn = el("input", { type: "file", accept: ".csv,.txt,text/csv", hidden: true, onchange: (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openImport(c, f); } });
  app.append(el("div", { class: "card" }, el("h2", {}, "Importer une liste de candélabres (CSV)"),
    el("p", { class: "hint" }, "Depuis Excel : Enregistrer sous → CSV. Les colonnes identifiant, latitude, longitude, modèle et n° AGL sont repérées automatiquement ; toutes les autres deviennent des champs supplémentaires (adresse, puissance, lot, zone…) que tu pourras afficher et filtrer."),
    el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: () => csvIn.click() }, "📥 Choisir un fichier CSV"), el("button", { type: "button", onclick: downloadCsvTemplate }, "Télécharger un modèle"), csvIn)));

  /* Modèles de candélabres : définis au début du chantier, proposés ensuite dans une liste déroulante à chaque création de point */
  const modBox = el("div", { class: "card" });
  const drawMod = () => {
    c.modeles = c.modeles || [];
    modBox.replaceChildren(el("h2", {}, "📐 Modèles de candélabres"),
      el("p", { class: "hint" }, "Les types de mâts utilisés sur ce chantier. Quand tu crées un point, tu choisis simplement un modèle dans une liste (le numéro s’incrémente tout seul)."),
      ...(c.modeles.length ? c.modeles.map((m) => el("div", { class: "row", style: "margin-bottom:6px;align-items:center" }, el("b", { style: "flex:1" }, modelLabel(m)),
        el("button", { type: "button", class: "small danger", style: "flex:none", onclick: async () => { if (!confirm("Retirer ce modèle de la liste ? (les candélabres déjà créés ne changent pas)")) return; c.modeles = c.modeles.filter((x) => x !== m); await saveChantier(c); drawMod(); } }, "✕"))) : [el("p", { class: "hint" }, "Aucun modèle pour l’instant.")]),
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: () => mastCreateDialog(c, "＋ Nouveau modèle", async (st) => {
        const { gamme, taille, variante, option, sens, spec } = st; c.modeles.push({ id: uid(), gamme, taille, variante, option, sens: sens || "", spec: spec || "" }); await saveChantier(c); drawMod();
      }, false, null, true) }, "＋ Ajouter un modèle")));
  };
  drawMod(); app.append(modBox);

  /* Champs supplémentaires */
  const champsBox = el("div");
  const drawChamps = () => {
    champsBox.replaceChildren();
    if (!(c.champs || []).length) champsBox.append(el("p", { class: "hint" }, "Aucun champ supplémentaire. Ils sont créés par l’import CSV, ou ajoute-les ici."));
    (c.champs || []).forEach((f, i) => champsBox.append(el("div", { class: "row", style: "margin-bottom:6px" },
      el("input", { value: f.label, onchange: async (e) => { f.label = e.target.value.trim() || f.label; await saveChantier(c); } }),
      el("button", { type: "button", class: "small danger", "aria-label": "Supprimer le champ", onclick: async () => {
        if (!confirm(`Supprimer le champ « ${f.label} » ? Ses valeurs restent enregistrées mais ne sont plus affichées.`)) return;
        c.champs.splice(i, 1); await saveChantier(c); drawChamps();
      } }, "🗑️"))));
  };
  drawChamps();
  app.append(el("div", { class: "card" }, el("h2", {}, "Champs supplémentaires des candélabres"),
    el("p", { class: "hint" }, "Le « Modèle » est toujours présent. Ces champs apparaissent sur chaque fiche, dans la recherche, le filtre de la liste et les exports."), champsBox,
    el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
      const l = (prompt("Nom du nouveau champ (ex. Zone, Lot, Adresse) :") || "").trim(); if (!l) return;
      c.champs = c.champs || []; let key = slugKey(l), k0 = key, n = 2; while (c.champs.some((x) => x.key === key) || key === "modele") key = k0 + "_" + n++;
      c.champs.push({ key, label: l }); await saveChantier(c); drawChamps();
    } }, "＋ Ajouter un champ"))));

  /* Étapes */
  const stepsBox = el("div");
  const drawSteps = () => {
    stepsBox.replaceChildren();
    c.etapes.forEach((st, i) => {
      const upd = (k) => async (e) => { st[k] = e.target.type === "checkbox" ? e.target.checked : e.target.value; await saveChantier(c); };
      const move = (d) => async () => { const j = i + d; if (j < 0 || j >= c.etapes.length) return; [c.etapes[i], c.etapes[j]] = [c.etapes[j], c.etapes[i]]; await saveChantier(c); drawSteps(); };
      stepsBox.append(el("div", { class: "stepcfg" },
        el("input", { value: st.label, placeholder: "Nom de l’étape", oninput: upd("label") }),
        el("div", { class: "row" }, el("button", { type: "button", class: "small", onclick: move(-1), "aria-label": "Monter" }, "↑"), el("button", { type: "button", class: "small", onclick: move(1), "aria-label": "Descendre" }, "↓"),
          el("button", { type: "button", class: "small danger", onclick: async () => {
            if (!confirm(`Supprimer l’étape « ${st.label} » ?\nLes photos déjà prises restent enregistrées mais ne comptent plus dans l’avancement.`)) return;
            c.etapes.splice(i, 1); await saveChantier(c); drawSteps();
          }, "aria-label": "Supprimer" }, "🗑️")),
        el("input", { class: "full", value: st.hint || "", placeholder: "Photo attendue (aide pour l’installateur)", oninput: upd("hint") }),
        el("label", { class: "check full" }, el("input", { type: "checkbox", checked: st.photoRequired !== false, onchange: upd("photoRequired") }), "Photo obligatoire pour valider l’étape"),
        st.kind === "qr" ? el("div", { class: "hint full" }, "🔳 Étape QR code : la photo est lue automatiquement pour récupérer le n° AGL.") : null));
    });
  };
  drawSteps();
  /* Pastilles de couleur : repères propres à ce chantier (ex. vert = arceau de sécurité) */
  if (canAdmin(c)) {
    const tagBox = el("div", { class: "card" });
    const drawTags = () => {
      c.tags = c.tags || [];
      tagBox.replaceChildren(el("h2", {}, "🟢 Pastilles de couleur"), el("p", { class: "hint" }, "Repères spécifiques à ce chantier (ex. arceau de sécurité, lentille GEN3…). Chaque candélabre peut en recevoir une ou plusieurs ; elles s’affichent autour du point sur la carte (bouton pastilles pour les masquer)."),
        ...c.tags.map((t) => el("div", { class: "btns", style: "align-items:center;margin:4px 0" },
          el("input", { type: "color", value: t.color, style: "width:44px;height:36px;padding:2px;flex:none", onchange: async (e) => { t.color = e.target.value; await saveChantier(c); } }),
          el("input", { value: t.label, placeholder: "Signification", oninput: async (e) => { t.label = e.target.value; await saveChantier(c); } }),
          el("button", { type: "button", class: "danger", style: "flex:none", onclick: async () => { if (!confirm(`Supprimer la pastille « ${t.label || "sans nom"} » ?`)) return; c.tags = c.tags.filter((x) => x !== t); for (const p of poles) if (p.chantierId === c.id && (p.tags || []).includes(t.id)) { p.tags = p.tags.filter((i) => i !== t.id); await savePole(p); } await saveChantier(c); drawTags(); } }, "✕"))),
        el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => { const pal = ["#2e9e44", "#e53935", "#1e88e5", "#8e24aa", "#fdd835", "#00acc1"]; c.tags.push({ id: uid(), color: pal[c.tags.length % pal.length], label: "" }); await saveChantier(c); drawTags(); } }, "＋ Ajouter une pastille")));
    };
    drawTags(); app.append(tagBox);
  }

  app.append(el("div", { class: "card" }, el("h2", {}, "Étapes de pose"),
    el("p", { class: "hint" }, "Ces étapes s’appliquent à tous les candélabres du chantier."), stepsBox,
    el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
      c.etapes.push({ id: uid(), label: "Nouvelle étape", hint: "", photoRequired: true }); await saveChantier(c); drawSteps();
    } }, "＋ Ajouter une étape"))));

  /* Exports */
  const sFile = el("input", { type: "file", hidden: true, accept: "application/json" });
  app.append(pvCard(c));
  app.append(el("div", { class: "card" }, el("h2", {}, "Exports"),
    el("div", { class: "btns" },
      el("button", { class: "primary", type: "button", onclick: () => exportCsv(c) }, "📊 Export CSV (avec n° AGL)"),
      el("button", { class: "primary", type: "button", onclick: () => exportPdf(c) }, "🧾 Dossier photo PDF"),
      el("button", { class: "primary", type: "button", onclick: () => exportReservesCsv(c) }, "⚠️ Export CSV des réserves"),
      el("button", { class: "primary", type: "button", onclick: () => exportJson(c) }, "{ } Export JSON (toutes les données)"),
      el("button", { type: "button", onclick: () => exportStructure(c) }, "📤 Structure seule (JSON, pour recopier)")),
    el("p", { class: "hint" }, "Le CSV s’ouvre dans Excel (séparateur « ; »). Le dossier PDF contient une page par candélabre (avec ses photos) puis une page par réserve. L’export JSON contient tout : candélabres, n° AGL, étapes, positions, liens des photos sur Drive et réserves avec leur historique. « Structure seule » permet de recopier ce chantier vers un autre chantier via « Importer une structure » sur l’accueil.")));

  /* Drive */
  app.append(el("div", { class: "card" }, el("h2", {}, "☁️ Google Drive"),
    driveEnabled() ? el("div", {},
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: driveWanted(), onchange: (e) => setDriveWanted(e.target.checked) }), "Envoyer automatiquement les photos et exports sur Drive"),
      el("div", { class: "btns" },
        el("button", { type: "button", onclick: async () => {
          const n = await withBusy(() => enqueueUnsentPhotos(c), "Préparation…");
          toast(n ? `${n} photo(s) ajoutée(s) à la file d’envoi` : "Aucune photo sans lien Drive (utilise « Comparer avec Drive » pour vérifier que les fichiers existent vraiment)");
          if (navigator.onLine) manualFlush();
        } }, "☁️ Envoyer les photos non envoyées"),
        el("button", { type: "button", class: "primary", onclick: async () => {
          if (!navigator.onLine) return toast("Pas de connexion");
          try {
            const r = await withBusy((set) => compareWithDrive(c, set), "Comparaison avec Drive…");
            const parts = [`${r.ok} déjà sur Drive`, `${r.requeued} à renvoyer`]; if (r.noLocal) parts.push(`${r.noLocal} absente(s) de cet appareil et de Drive (à renvoyer depuis l’appareil qui les a prises)`); if (r.foreign) parts.push(`${r.foreign} envoyée(s) par un autre compte (non vérifiables)`);
            toast("Comparaison : " + parts.join(" · "), 9000); if (r.requeued) manualFlush();
          } catch (e) { toast("⚠️ " + (e.message || "échec"), 6000); }
        } }, "🔍 Comparer avec Drive et renvoyer les manquantes"),
        c.drive && c.drive.folderUrl ? el("a", { href: c.drive.folderUrl, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "📂 Ouvrir le dossier Drive")) : null),
      el("p", { class: "hint" }, `Dossier : ${CONFIG.driveRootFolder} / ${chantierFolderPreview(c)} / <candélabre>`))
      : el("p", { class: "hint" }, "Envoi sur Drive non activé (voir README, étape « Google Drive »).")));

  /* Danger */
  if (canAdmin(c)) app.append(el("div", { class: "card" }, el("button", { class: "danger", type: "button", onclick: async () => {
    if (!confirm(`Supprimer définitivement le chantier « ${c.nom || "sans nom"} », ses candélabres, réserves et photos${Sync.user ? " pour TOUS les utilisateurs de la base partagée" : " (sur cet appareil)"} ?\nLes fichiers déjà envoyés sur Drive ne sont pas supprimés.`)) return;
    await withBusy(async () => {
      const del = [["chantiers", c.id]];
      for (const m of pmetas.filter((x) => x.chantierId === c.id)) { await DB.del("photos", m.id); await DB.del("pmeta", m.id); del.push(["pmeta", m.id]); }
      for (const p of polesOf(c.id)) { await DB.del("poles", p.id); del.push(["poles", p.id]); }
      for (const r of reservesOf(c.id)) { await DB.del("reserves", r.id); del.push(["reserves", r.id]); }
      for (const o of await DB.all("outbox")) if (o.chantierId === c.id) await DB.del("outbox", o.id);
      await DB.del("chantiers", c.id);
      pmetas = pmetas.filter((x) => x.chantierId !== c.id); reserves = reserves.filter((x) => x.chantierId !== c.id);
      poles = poles.filter((p) => p.chantierId !== c.id); chantiers = chantiers.filter((x) => x.id !== c.id);
      hooks.removeMany(del);
    }, "Suppression…");
    refreshOutbox(); toast("Chantier supprimé"); go("#/");
  } }, "🗑️ Supprimer ce chantier")));
}

/* =============================== CANDÉLABRE =============================== */
/* Lit le n° AGL sur la photo (QR code, puis OCR du texte en secours) et l'inscrit dans la fiche. Retourne true si trouvé. */
async function handleQr(p, c, src, set = () => {}, key = "agl") {
  set("Lecture du QR code…");
  let raw = null, ex = { code: "" }, via = "";
  try { raw = await readQr(src, 7000, (t) => !!parseAgl(t, true).code); } catch (e) { console.warn("QR", e); }
  if (raw) { ex = parseAgl(raw, true); if (ex.code) via = "QR code"; }
  if (!ex.code) {
    set("QR non lu : lecture du texte (OCR)… patiente");
    try { const o = parseAgl(await ocrText(src), false); if (o.code) { ex = o; via = "OCR du texte"; } } catch (e) { console.warn("OCR", e); }
  }
  if (!ex.code) {
    toast(raw ? `QR lu (« ${raw.slice(0, 40)} ») mais aucun n° AGL trouvé : saisis-le à la main` : "N° AGL non lu : reprends la photo plus près, bien à plat, ou saisis-le à la main", 6000);
    return false;
  }
  const dup = polesOf(c.id).find((x) => x.id !== p.id && x[key] === ex.code);
  p[key] = ex.code; p[key + "Src"] = via + (ex.status === "OK" || ex.status === "LU" ? "" : " – " + ex.status.toLowerCase()); await savePole(p);
  toast(dup ? `⚠️ N° ${ex.code} déjà attribué à ${dup.code}` : ex.status === "INCOMPLET" ? `⚠️ ${ex.code} lu partiellement : complète les « ? »` : `✅ ${via} : ${ex.code}`, 5500);
  return true;
}

async function handleGw(p, c, src, set = () => {}) {
  set("Lecture du QR code de la gateway…");
  let raw = null, ex = { code: "" }, via = "";
  try { raw = await readQr(src, 7000, (t) => extractGwEx(t, true).status === "OK"); } catch (e) { console.warn("QR GW", e); }
  if (raw) { ex = extractGwEx(raw, true); if (ex.code) via = "QR code"; }
  if (!ex.code) {
    set("QR non lu : lecture du texte (OCR)… patiente");
    try { const o = extractGwEx(await ocrText(src, 40000, (t) => extractGwEx(t, false).code), false); if (o.code) { ex = o; via = "OCR du texte"; } } catch (e) { console.warn("OCR", e); }
  }
  if (!ex.code) { toast("N° de la gateway non lu : reprends la photo plus près, bien à plat, ou saisis-le à la main", 6000); return false; }
  const dup = polesOf(c.id).find((x) => x.id !== p.id && x.gwId === ex.code);
  p.gwId = ex.code; p.gwSrc = via + (ex.status === "OK" ? "" : ex.status === "LU" ? " – contenu brut" : " – à vérifier"); await savePole(p);
  toast(dup ? `⚠️ GW ${ex.code} déjà attribuée à ${dup.code}` : `✅ GW (${via}) : ${ex.code}`, 5500);
  return true;
}

async function addPhotos(p, c, step, files) {
  if (!files.length) return;
  const auteur = askAuteur();
  await withBusy(async (set) => {
    let i = 0;
    for (const f of files) {
      set(`Traitement de la photo ${++i}/${files.length}…`);
      const posP = getPosQuick();
      let comp; try { comp = await compressPhoto(f); } catch { toast("Image illisible : " + f.name); continue; }
      const pos = await posP;
      const ph = { id: uid(), poleId: p.id, chantierId: c.id, stepId: step.id, date: nowIso(), auteur, driveId: "",
        lat: pos ? pos.lat : "", lng: pos ? pos.lng : "", acc: pos ? pos.acc : "" };
      await savePhoto(ph, await comp.blob.arrayBuffer());
      reconcilePole(p);
      const s = stepState(p, step.id); s.date = ph.date; s.auteur = auteur;
      if (!hasPos(p) && pos) { p.lat = pos.lat; p.lng = pos.lng; toast("📍 Position du candélabre prise sur la photo", 3000); }
      await savePole(p);
      await enqueuePhoto(c, p, ph);
      if (step.kind === "qr" || step.kind === "qr2") await handleQr(p, c, await loadImage(f).then(() => f, () => comp.blob), set, step.kind === "qr2" ? "agl2" : "agl"); // photo d'origine (pleine résolution)
      if (step.kind === "gw") await handleGw(p, c, await loadImage(f).then(() => f, () => comp.blob), set);
    }
  }, "Traitement de la photo…", 45000);
  await refreshView();
  autoFlush();
}

async function viewPole(p, host = null) { await viewPole0(p, host); if (!canWork(chantierById(p.chantierId))) lockRO(host || $("#app")); }
function datesPrompt(c) { // l'installateur renseigne les dates réelles à l'ouverture du chantier
  if (roleOf(c) !== "poseur" || document.querySelector(".datesprompt")) return;
  c.dates = c.dates || {}; c.dateHisto = c.dateHisto || {};
  const needDebut = !(c.dates.debut && c.dates.debut.ok), st = chantierStats(c), needFin = !needDebut && !(c.dates.fin && c.dates.fin.ok) && st.planned > 0 && st.done >= st.planned;
  if (!needDebut && !needFin) return;
  const key = "sc-dp-" + c.id + (needDebut ? "d" : "f"); try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch {}
  const dI = el("input", { type: "date" }), fI = el("input", { type: "date" });
  const ov = el("div", { class: "modal-ov datesprompt" }, el("div", { class: "modal" }, el("h2", {}, "📅 Dates du chantier"),
    el("p", { class: "hint" }, needDebut ? "Renseigne la date de début de chantier (et celle de fin si tu la connais). Tu pourras les modifier plus tard, avec un commentaire, l’historique est conservé." : "Tous les candélabres sont terminés : renseigne la date de fin de chantier."),
    needDebut ? el("label", {}, "Début de chantier", dI) : null, el("label", {}, "Fin de chantier" + (needDebut ? " (facultatif)" : ""), fI),
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => {
      const who = askAuteur() || getAuteur() || "", set = async (k, label, v) => { c.dates[k] = { val: v, ok: true, by: who, at: nowIso() }; c.dateHisto[uid()] = { champ: label, ancien: "", nouveau: v, comment: "Date validée", auteur: who || "—", date: nowIso() }; };
      if (needDebut && !dI.value) return toast("Choisis la date de début, ou « Plus tard »");
      if (needDebut) await set("debut", "Début de chantier", dI.value);
      if (fI.value) await set("fin", "Fin de chantier", fI.value);
      await saveChantier(c); ov.remove(); toast("Dates enregistrées"); rerender();
    } }, "✅ Valider"), el("button", { type: "button", onclick: () => ov.remove() }, "Plus tard"))));
  document.body.append(ov);
}
function moveAlerts(c) { // fenêtre admin : déplacements faits par les installateurs, à accepter ou annuler
  if (!canAdmin(c) || document.querySelector(".movealert")) return;
  const list = () => polesOf(c.id).filter((p) => p.move && p.move.from && hasPos(p));
  if (!list().length) return;
  const ov = el("div", { class: "modal-ov movealert" }), box = el("div", { class: "modal" }); ov.append(box);
  const draw = () => {
    const l = list(); if (!l.length) { ov.remove(); return; }
    box.replaceChildren(el("h2", {}, `✋ ${l.length} candélabre(s) déplacé(s) par un installateur`),
      ...l.map((p) => { const d = Math.round(distM(p.move.from, { lat: +p.lat, lng: +p.lng }));
        return el("div", { class: "card" }, el("b", {}, p.code), el("div", { class: "hint" }, `Déplacé d’environ ${d} m${p.move.byName ? " par " + p.move.byName : ""} le ${frDate(p.move.date)}`),
          el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: async () => { delete p.move; await savePole(p); toast("Déplacement accepté"); mapRefresh && mapRefresh(); draw(); } }, "✅ Accepter"),
            el("button", { type: "button", class: "small", onclick: async () => { p.lat = p.move.from.lat; p.lng = p.move.from.lng; delete p.move; await savePole(p); toast("Ancienne position rétablie"); mapRefresh && mapRefresh(); draw(); } }, "↩️ Remettre l’ancienne position"))); }),
      el("div", { class: "btns" }, el("button", { type: "button", onclick: () => ov.remove() }, "Plus tard")));
  };
  draw(); document.body.append(ov);
}
async function viewPole0(p, host = null) { // host : élément où dessiner la fiche (panneau de la carte) ; sinon page entière
  const c = chantierById(p.chantierId), app = host || $("#app");
  const pr = progress(c, p);
  if (!host) setHeader(p.code, `${c.nom || "Chantier"}${c.commune ? " · " + c.commune : ""}`, `#/c/${c.id}/${lastTab[c.id] || "list"}`);
  const byId = new Map(pmetas.filter((m) => m.poleId === p.id && m.stepId).map((m) => [m.id, m]));

  /* Identité + position */
  const lat = el("input", { value: p.lat, inputmode: "decimal", placeholder: "Latitude" }), lng = el("input", { value: p.lng, inputmode: "decimal", placeholder: "Longitude" });
  const savePos = async () => {
    const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", "."));
    p.lat = isNaN(a) ? "" : a; p.lng = isNaN(b) ? "" : b; await savePole(p); if (host) refreshView();
  };
  lat.addEventListener("change", savePos); lng.addEventListener("change", savePos);
  if (mastId(p) && p.code !== mastId(p)) { p.code = mastId(p); savePole(p); }
  app.append(el("div", { class: "card" },
    el("div", { class: "row" }, el("div", { style: "flex:1" }, bar(pr.pct)), el("span", { class: `badge s${pr.status}` }, `${STATUS[pr.status]} · ${pr.D}/${pr.T}`)),
    el("div", { class: "grid", style: "margin-top:12px" },
      mastId(p) ? null : el("div", { class: "full hint" }, "⚠️ ID incomplet : renseigne tous les champs de « Identification du mât » ci-dessous."),
      el("div", { class: "full" }, el("label", {}, "Position GPS"),
        el("div", { class: "row", style: "margin-top:4px" }, lat, lng),
        el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
          try {
            const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
            p.lat = pos.lat; p.lng = pos.lng; await savePole(p); lat.value = pos.lat; lng.value = pos.lng; toast(`📍 Position enregistrée (±${pos.acc} m)`); if (host) refreshView();
          } catch (e) { toast("⚠️ " + e.message, 5000); }
        } }, "📍 Position actuelle"),
          hasPos(p) ? el("a", { href: `https://www.google.com/maps?q=${p.lat},${p.lng}`, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "🧭 Ouvrir dans Maps")) : null)))));

  app.append(identCard(c, p, host));

  /* Caractéristiques : modèle + champs issus de l'import */
  const defs = fieldDefs(c);
  app.append(el("div", { class: "card" }, el("h2", {}, "Caractéristiques"), el("div", { class: "grid" },
    ...defs.map((f) => el("label", {}, f.label, el("input", { disabled: !canAdmin(c), value: fieldVal(p, f.key), placeholder: f.key === "modele" ? "ex. Fonroche Sirius 40W" : "", onchange: async (e) => {
      const v = e.target.value.trim(); if (f.key === "modele") p.modele = v; else { p.extra = p.extra || {}; p.extra[f.key] = v; } await savePole(p);
    } }))))));

  /* Réserves liées à ce candélabre */
  const rl = reservesOfPole(p.id).sort((a, b) => b.created - a.created);
  app.append(el("div", { class: "card" }, el("h2", {}, `⚠️ Réserves (${rl.filter(isOpenRes).length} à lever / ${rl.length})`),
    ...rl.map((r) => el("a", Object.assign({ class: `res-row r-${r.statut}`, href: `#/r/${r.id}` }, host ? { onclick: (e) => { e.preventDefault(); host._nav.res(r.id); } } : {}),
      el("div", { class: "res-top" }, el("b", {}, r.code), graviteBadge(r.gravite), resBadge(r)), el("div", { class: "res-desc" }, r.description || "(sans description)"))),
    canAdmin(c) ? el("div", { class: "btns" }, el("button", { type: "button", onclick: () => host ? host._nav.rnew(p.id) : go(`#/rn/${c.id}/${p.id}`) }, "＋ Signaler une réserve sur ce candélabre")) : null));

  /* Gateway : seul l'administrateur désigne les candélabres qui recevront une GW */
  if (canAdmin(c)) app.append(el("div", { class: "card gwcard" }, el("label", { class: "check" }, el("input", { type: "checkbox", checked: !!p.gw, onchange: async (e) => {
    p.gw = e.target.checked; await savePole(p); toast(p.gw ? "Gateway prévue sur ce candélabre" : "Gateway retirée de ce candélabre"); if (host) refreshView(); else rerender();
  } }), el("b", {}, gwIco(24), "Une gateway (GW) est à poser sur ce candélabre")), el("p", { class: "hint" }, "Réservé à l’administrateur. Une étape « Gateway » (entre le QR code et la Réception) apparaît alors dans la fiche, et une antenne s’ajoute au point sur la carte.")));
  else if (p.gw) app.append(el("div", { class: "card gwcard" }, el("b", {}, gwIco(24), "Une gateway (GW) est à poser sur ce candélabre")));

  /* Affectation : simple indication (qui doit intervenir) ; elle ne restreint plus la visibilité */
  if (Auth.on && canAdmin(c)) {
    const team = Object.keys(c.members || {}), cos = c.companyIds || [];
    app.append(el("div", { class: "card" }, el("b", {}, "👷 Affecté à"), team.length || cos.length
      ? el("div", { class: "assign" }, ...cos.map((k) => el("label", { class: "check" }, el("input", { type: "checkbox", checked: (p.assignCo || []).includes(k), onchange: async (e) => {
          const a = new Set(p.assignCo || []); if (e.target.checked) a.add(k); else a.delete(k); p.assignCo = [...a]; await savePole(p);
        } }), "🏢 " + companyName(k))), ...team.map((id) => el("label", { class: "check" }, el("input", { type: "checkbox", checked: (p.assign || []).includes(id), onchange: async (e) => {
          const a = new Set(p.assign || []); if (e.target.checked) a.add(id); else a.delete(id); p.assign = [...a]; await savePole(p);
        } }), userName(id) + (c.members[id] === "admin" ? " (admin)" : ""))))
      : el("p", { class: "hint" }, "Aucune personne ni entreprise : crée-les dans 👥 Utilisateurs.")));
  }

  /* Étapes */
  const stepsBox = el("div", { class: "steps" });
  stepsOf(c, p).forEach((st, i) => {
    const s = stepState(p, st.id), done = stepDone(p, st), isGw = st.kind === "gw", isQ2 = st.kind === "qr2", hasCode = st.kind === "qr" || isQ2 || isGw;
    const codeVal = isGw ? p.gwId : st.kind === "qr" ? p.agl : isQ2 ? p.agl2 : "", validFn = isGw ? gwValid : aglValid;
    const bad = hasCode && !!codeVal && !validFn(codeVal);   // numéro présent mais au mauvais format
    const goodManual = hasCode && !!codeVal && validFn(codeVal);
    const thumbs = el("div", { class: "photos" }, ...s.photoIds.map((id) => byId.get(id)).filter(Boolean).map((ph) =>
      photoThumb(ph, `${p.code} · ${st.label} · ${frDate(ph.date)}${ph.auteur ? " · " + ph.auteur : ""}${ph.lat !== "" ? " · " + ph.lat + ", " + ph.lng : ""}`, !canEditPhoto(ph) ? null : async () => {
        if (!confirm("Supprimer cette photo de l’application ? (la copie sur Drive est conservée)")) return;
        await deletePhoto(ph); reconcilePole(p);
        if (!s.photoIds.length && !(hasCode && validFn(codeVal || ""))) s.checked = false; // plus de photo : l'étape n'est plus réalisée
        await savePole(p); refreshView();
      }, canEditPhoto(ph) ? ph : null)));
    const K = isQ2 ? { key: "agl2", srcKey: "agl2Src", label: "N° AGL n°2 lu sur le QR code", ph: "AGL… (rempli automatiquement après la photo du QR)", read: (pp, cc, b, set) => handleQr(pp, cc, b, set, "agl2"), dupMsg: "N° déjà attribué à" } : isGw ? { key: "gwId", srcKey: "gwSrc", label: "N° GW (EUI) lu sur le QR code", ph: "EUI… (rempli automatiquement après la photo du QR)", read: handleGw, dupMsg: "GW déjà attribuée à" }
      : { key: "agl", srcKey: "aglSrc", label: "N° AGL lu sur le QR code", ph: "AGL… (rempli automatiquement après la photo du QR)", read: handleQr, dupMsg: "N° déjà attribué à" };
    const srcEl = el("div", { class: "agl-src" });
    const showSrc = () => { // « source : QR code / OCR du texte / manuel » : se met à jour tout de suite
      const sv = p[K.srcKey] || "", chk = /ocr|incomplet|corrigé|vérifier|brut/.test(sv); srcEl.hidden = !(p[K.key] && sv);
      srcEl.className = "agl-src" + (chk ? " check" : ""); srcEl.textContent = `source : ${sv}${chk ? " · à vérifier" : ""}`;
    };
    showSrc();
    const aglBox = st.kind === "qr" || isQ2 || isGw ? el("div", { class: "qr-box" },
      el("label", {}, K.label, el("input", { class: "agl", value: p[K.key] || "", placeholder: K.ph, autocapitalize: "characters", onchange: async (e) => {
        p[K.key] = e.target.value.trim().toUpperCase(); e.target.value = p[K.key]; p[K.srcKey] = p[K.key] ? "manuel" : ""; showSrc();
        const dup = p[K.key] && polesOf(c.id).find((x) => x.id !== p.id && x[K.key] === p[K.key]); if (dup) toast(`⚠️ ${K.dupMsg} ${dup.code}`);
        if (p[K.key] && validFn(p[K.key])) { if (!s.checked) { s.checked = true; s.date = nowIso(); s.auteur = getAuteur(); toast("✅ Format valide : étape marquée réalisée"); } }
        else if (p[K.key]) toast("⚠️ Format inattendu : vérifie le numéro", 4000);
        await savePole(p); refreshView();
      } })),
      srcEl,
      bad ? el("div", { class: "fmt-warn" }, el("span", { class: "warnico" }, "⚠"), isGw ? " Format inattendu : 16 caractères (chiffres et lettres A–F), ex. 7076FF0091010014. Vérifie le numéro (ou corrige-le)."
        : " Format inattendu : « AGL » suivi de 11 chiffres, ex. AGL00000000001. Vérifie le numéro (ou corrige-le).")
        : goodManual ? el("div", { class: "fmt-ok" }, "✓ format valide") : null,
      el("div", { class: "btns" }, s.photoIds.length ? el("button", { type: "button", class: "small", onclick: async () => {
        const m = byId.get(s.photoIds[s.photoIds.length - 1]); const b = m && await getPhotoBlob(m, true).catch(() => null);
        if (!b) return toast("Photo non disponible sur ce téléphone");
        await withBusy((set) => K.read(p, c, b, set), "Lecture…"); refreshView();
      } }, "🔳 Relire la dernière photo") : null),
      el("p", { class: "hint" }, isGw ? "Prends en photo l’étiquette de la gateway : le QR code (EUI) est lu et inscrit ici (sinon le texte imprimé est lu par OCR). Tu peux aussi le corriger à la main."
        : "Prends le QR code en photo : le numéro est lu et inscrit ici (si le QR est illisible, le texte imprimé est lu par OCR). Tu peux aussi le corriger à la main.")) : null;
    const camera = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addPhotos(p, c, st, f); } });
    const gallery = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addPhotos(p, c, st, f); } });
    stepsBox.append(el("div", { class: "step" + (bad ? " warn" : done ? " done" : "") },
      el("div", { class: "step-head" }, el("div", {}, el("b", {}, `${i + 1}. `, isGw ? gwIco(18) : null, isGw ? " " + st.label : st.label), el("div", { class: "step-hint" }, (st.hint || "") + (st.photoRequired === false ? " (photo facultative)" : ""))),
        bad ? el("span", { class: "badge warn" }, "⚠ À vérifier") : el("span", { class: `badge s${done ? 2 : 0}` }, done ? "✓ Réalisé" : "À faire")),
      aglBox, thumbs,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => camera.click() }, "📷 Prendre une photo"),
        el("button", { type: "button", class: "small", onclick: () => gallery.click() }, "🖼️ Galerie"), camera, gallery),
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: !!s.checked || s.photoIds.length > 0, disabled: s.photoIds.length > 0, onchange: async (e) => { s.checked = e.target.checked; if (s.checked && !s.date) { s.date = nowIso(); s.auteur = getAuteur(); } await savePole(p); refreshView(); } }), s.photoIds.length ? "Réalisé (coché automatiquement avec la photo)" : "Marquer comme réalisé"),
      el("textarea", { placeholder: "Commentaire (facultatif)", value: s.comment || "", onchange: async (e) => { s.comment = e.target.value; await savePole(p); } }),
      s.date ? el("div", { class: "step-meta" }, `Dernière mise à jour : ${frDate(s.date)}${s.auteur ? " par " + s.auteur : ""}`) : null));
  });
  app.append(el("h2", {}, "Étapes de pose"), stepsBox);

  /* Notes + suppression */
  app.append(el("div", { class: "card", style: "margin-top:14px" }, el("label", {}, "Notes sur ce candélabre",
    el("textarea", { value: p.notes || "", placeholder: "Remarques, particularités du site…", onchange: async (e) => { p.notes = e.target.value; await savePole(p); } })),
    canAdmin(c) ? el("div", { class: "btns" }, el("button", { class: "danger", type: "button", onclick: async () => {
      const rs = reservesOfPole(p.id);
      if (!confirm(`Supprimer le candélabre ${p.code} et ses photos${Sync.user ? " pour TOUS les utilisateurs" : ""} ?${rs.length ? `\nSes ${rs.length} réserve(s) seront conservées comme « autre point ».` : ""}`)) return;
      await withBusy(async () => {
        for (const r of rs) { r.kind = "autre"; r.titre = `Ex-${p.code}${r.titre ? " – " + r.titre : ""}`; if (!hasPos(r) && hasPos(p)) { r.lat = p.lat; r.lng = p.lng; } r.poleId = ""; addHisto(r, `Candélabre ${p.code} supprimé`); await saveReserve(r); }
        for (const m of pmetas.filter((x) => x.poleId === p.id && !x.reserveId)) await deletePhoto(m);
        await DB.del("poles", p.id); hooks.remove("poles", p.id); poles = poles.filter((x) => x.id !== p.id);
      }, "Suppression…");
      refreshOutbox(); toast("Candélabre supprimé"); if (panelHook) panelHook.close(); else go(`#/c/${c.id}/${lastTab[c.id] || "list"}`);
    } }, "🗑️ Supprimer ce candélabre")) : null));
}

function openViewer(url, caption) {
  const v = el("div", { id: "viewer", onclick: () => v.remove() }, el("button", { type: "button", "aria-label": "Fermer" }, "✕"), el("img", { src: url, alt: "" }), el("p", {}, caption));
  document.body.append(v);
}

/* =============================== UTILISATEURS (super-administrateur) =============================== */
function viewUsers() {
  setHeader("Utilisateurs", Auth.canCreate ? "Comptes et accès" : "Comptes installateurs", "#/");
  const app = $("#app");
  const email = el("input", { type: "email", placeholder: "adresse e-mail", autocapitalize: "none", autocomplete: "off" });
  const nom = el("input", { placeholder: "Prénom Nom" });
  const pass = el("input", { type: "text", placeholder: "mot de passe provisoire (6 caractères min.)", autocomplete: "off", value: Math.random().toString(36).slice(2, 6) + Math.random().toString(36).slice(2, 6).toUpperCase() + "7" });
  const coSel = el("select", {}); const fillCo = () => coSel.replaceChildren(el("option", { value: "" }, "— aucune —"), ...companies.map((k) => el("option", { value: k.id }, k.nom)));
  const list = el("div"), coBox = el("div", { class: "card" });
  const drawCo = () => {
    fillCo(); coBox.replaceChildren(el("h2", {}, "🏢 Entreprises"));
    for (const k of [...companies].sort((a, b) => a.nom.localeCompare(b.nom, "fr"))) {
      const n = users.filter((u) => u.company === k.id).length;
      coBox.append(el("div", { class: "member" }, el("div", {}, el("b", {}, k.nom), el("div", { class: "hint" }, `${n} utilisateur(s)`)),
        el("button", { type: "button", class: "small", onclick: async () => { const v = prompt("Nom de l’entreprise :", k.nom); if (!v || !v.trim()) return; k.nom = v.trim(); await Sync.saveCompany(k); drawCo(); draw(); } }, "✏️"),
        Auth.canCreate ? el("button", { type: "button", class: "small danger", onclick: async () => {
          if (!confirm(`Supprimer l’entreprise « ${k.nom} » ? Ses ${n} utilisateur(s) n’auront plus d’entreprise et elle sera retirée des chantiers.`)) return;
          for (const u of users.filter((x) => x.company === k.id)) { u.company = ""; await Sync.saveUser(u); }
          for (const c of chantiers.filter((x) => (x.companyIds || []).includes(k.id))) { c.companyIds = c.companyIds.filter((i) => i !== k.id); await saveChantier(c); }
          await Sync.deleteCompany(k.id); drawCo(); draw();
        } }, "🗑") : null));
    }
    if (!companies.length) coBox.append(el("p", { class: "hint" }, "Aucune entreprise pour l’instant."));
    const nm = el("input", { placeholder: "Nom de la nouvelle entreprise" });
    coBox.append(el("div", { class: "btns" }, nm, el("button", { type: "button", class: "primary small", onclick: async () => {
      const v = nm.value.trim(); if (!v) return; if (companies.some((k) => k.nom.toLowerCase() === v.toLowerCase())) return toast("Cette entreprise existe déjà");
      await Sync.saveCompany({ id: uid(), nom: v, createdBy: Auth.uid }); nm.value = ""; toast("Entreprise ajoutée"); drawCo(); draw();
    } }, "Ajouter")), el("p", { class: "hint" }, "Chaque utilisateur peut appartenir à une entreprise (champ « Entreprise » de sa fiche). Affecter une entreprise à un chantier ou à des candélabres vaut pour tous ses membres."));
  };
  /* Liste compacte : recherche, filtres, sélection multiple, fiche détaillée à la demande */
  const F = { q: "", co: "", role: "", ch: "", flag: "" }, sel = new Set(); let shown = 25;
  const roleOfU = (u) => u.role === "super" ? "super" : chantiers.some((c) => c.members && c.members[u.id] === "admin") ? "admin" : (chantiers.some((c) => c.members && c.members[u.id] === "client") && !chantiers.some((c) => c.members && c.members[u.id] === "poseur")) ? "client" : "poseur";
  const ROLE = { super: "Super-admin", admin: "Admin chantier", poseur: "Installateur", client: "Client" };
  const chOf = (u) => chantiers.filter((c) => (c.members && c.members[u.id]) || (u.company && (c.companyIds || []).includes(u.company)));
  const flags = (u) => [...(u.role !== "super" && !chOf(u).length ? ["nochantier"] : []), ...(u.role !== "super" && !companyById(u.company) ? ["noco"] : []), ...(!u.lastLogin ? ["never"] : [])];
  const FLAGL = { nochantier: "sans chantier", noco: "sans entreprise", never: "jamais connecté" };
  const myAdmin = () => chantiers.filter((c) => canAdmin(c));
  const stats = el("div", { class: "hint" }), bulk = el("div", { class: "card bulk", hidden: true }), tbl = el("div", { class: "utable" });
  const matches = (u) => {
    const q = F.q.trim().toLowerCase();
    if (q && !((u.nom || "") + " " + (u.email || "")).toLowerCase().includes(q)) return false;
    if (F.co && (F.co === "none" ? !!companyById(u.company) : u.company !== F.co)) return false;
    if (F.role && roleOfU(u) !== F.role) return false;
    if (F.ch && !chOf(u).some((c) => c.id === F.ch)) return false;
    if (F.flag && !flags(u).includes(F.flag)) return false;
    return true;
  };
  const canTouch = (u, c) => { const cur = (c.members && c.members[u.id]) || ""; return u.role !== "super"; };
  const detail = (u) => {
    const self = u.id === Auth.uid, mine = chantiers.filter((c) => c.members && c.members[u.id]);
    const roleSel = Auth.isSuper && !self ? el("select", { onchange: async (e) => {
      const toSuper = e.target.value === "super";
      if (!confirm(toSuper ? `Donner TOUS les droits (super-administrateur) à ${u.nom || u.email} ?` : `Retirer les droits de super-administrateur à ${u.nom || u.email} ?`)) { e.target.value = u.role === "super" ? "super" : "user"; return; }
      u.role = toSuper ? "super" : "user"; await Sync.saveUser(u); toast("Rôle modifié"); draw(); ov.remove(); detail(u);
    } }, el("option", { value: "user", selected: u.role !== "super" }, "Utilisateur (selon ses chantiers)"), el("option", { value: "super", selected: u.role === "super" }, "Super-administrateur")) : null;
    const rows = u.role === "super" ? [el("p", { class: "hint" }, "Accès à tous les chantiers.")] : myAdmin().map((c) => {
      const cur = (c.members && c.members[u.id]) || "", viaCo = !cur && u.company && (c.companyIds || []).includes(u.company);
      return el("label", {}, (c.nom || "Chantier sans nom") + (viaCo ? " (via l’entreprise)" : ""), el("select", { disabled: false, onchange: async (e) => { await setMember(c, u.id, e.target.value); toast("Rôle modifié"); draw(); } },
        el("option", { value: "", selected: !cur }, viaCo ? "— via son entreprise —" : "— aucun accès —"), el("option", { value: "poseur", selected: cur === "poseur" }, "Installateur"), el("option", { value: "client", selected: cur === "client" }, "Client (lecture seule)"),
        ...(true ? [el("option", { value: "admin", selected: cur === "admin" }, "Administrateur du chantier")] : (cur === "admin" ? [el("option", { value: "admin", selected: true }, "Administrateur du chantier")] : []))));
    });
    const ov = el("div", { class: "modal-ov" }, el("div", { class: "modal wiz" },
      el("h2", {}, u.nom || "(sans nom)"), el("div", { class: "hint" }, u.email || ""),
      roleSel ? el("label", {}, "Rôle général", roleSel) : null,
      u.role === "super" ? null : el("label", {}, "Entreprise", el("select", { onchange: async (e) => { u.company = e.target.value; await Sync.saveUser(u); toast("Entreprise enregistrée"); draw(); } },
        el("option", { value: "", selected: !companyById(u.company) }, "— aucune —"), ...companies.map((k) => el("option", { value: k.id, selected: k.id === u.company }, k.nom)))),
      rows.length ? el("div", { class: "hint", style: "margin-top:8px;font-weight:700" }, "Accès par chantier") : null, ...rows,
      el("div", { class: "btns" },
        el("button", { type: "button", class: "small", onclick: async () => { const n = prompt("Nom affiché :", u.nom || ""); if (n === null) return; u.nom = n.trim(); await Sync.saveUser(u); draw(); ov.remove(); detail(u); } }, "✏️ Nom"),
        el("button", { type: "button", class: "small", onclick: async () => { try { await Sync.resetPassword(u.email); toast("E-mail de réinitialisation envoyé à " + u.email, 4000); } catch (e) { toast("⚠️ " + (e.code || e.message), 4000); } } }, "🔑 Mot de passe"),
        Auth.canCreate && u.role !== "super" && !self ? el("button", { type: "button", class: "small danger", onclick: async () => {
          if (!confirm(`Supprimer l’accès de ${u.nom || u.email} ? Il sera retiré de tous les chantiers.\n(Pour effacer aussi son compte de connexion, supprime-le dans la console Firebase › Authentication.)`)) return;
          for (const c of mine) await setMember(c, u.id, ""); await Sync.deleteUser(u.id); toast("Utilisateur supprimé"); ov.remove(); draw();
        } }, "Supprimer") : null, el("button", { type: "button", class: "small", onclick: () => ov.remove() }, "Fermer"))));
    document.body.append(ov);
  };
  const drawBulk = () => {
    bulk.hidden = !sel.size; if (!sel.size) return;
    const targets = () => users.filter((u) => sel.has(u.id) && u.role !== "super");
    const coS = el("select", {}, el("option", { value: "" }, "— aucune —"), ...companies.map((k) => el("option", { value: k.id }, k.nom)));
    const chS = el("select", {}, ...myAdmin().map((c) => el("option", { value: c.id }, c.nom || "Chantier sans nom"))), rS = el("select", {}, el("option", { value: "poseur" }, "Installateur"), el("option", { value: "client" }, "Client (lecture seule)"), ...(Auth.canCreate ? [el("option", { value: "admin" }, "Administrateur")] : []));
    bulk.replaceChildren(el("b", {}, `${sel.size} sélectionné(s)`),
      el("div", { class: "row" }, el("span", { class: "hint" }, "Entreprise :"), coS, el("button", { type: "button", class: "small", onclick: async () => { for (const u of targets()) { u.company = coS.value; await Sync.saveUser(u); } toast("Entreprise appliquée"); draw(); } }, "Appliquer")),
      el("div", { class: "row" }, el("span", { class: "hint" }, "Chantier :"), chS, rS,
        el("button", { type: "button", class: "small", onclick: async () => { const c = chantierById(chS.value); if (!c) return; let n = 0; for (const u of targets()) if (canTouch(u, c)) { await setMember(c, u.id, rS.value); n++; } toast(`${n} accès donné(s)`); draw(); } }, "Donner l’accès"),
        el("button", { type: "button", class: "small danger", onclick: async () => { const c = chantierById(chS.value); if (!c || !confirm("Retirer les personnes sélectionnées de ce chantier ?")) return; let n = 0; for (const u of targets()) if (c.members && c.members[u.id] && canTouch(u, c)) { await setMember(c, u.id, ""); n++; } toast(`${n} accès retiré(s)`); draw(); } }, "Retirer")),
      el("div", { class: "btns" }, el("button", { type: "button", class: "small", onclick: async () => { let n = 0; for (const u of targets()) { try { await Sync.resetPassword(u.email); n++; } catch {} } toast(`${n} e-mail(s) de réinitialisation envoyé(s)`, 4000); } }, "🔑 Envoyer le lien de mot de passe"),
        el("button", { type: "button", class: "small", onclick: () => { sel.clear(); draw(); } }, "Tout désélectionner")));
  };
  const rowEl = (u) => { const co = companyById(u.company), n = chOf(u).length; return el("div", { class: "urow" },
        el("input", { type: "checkbox", checked: sel.has(u.id), "aria-label": "Sélectionner", onchange: (e) => { e.target.checked ? sel.add(u.id) : sel.delete(u.id); drawBulk(); } }),
        el("div", { class: "uinfo", onclick: () => detail(u) }, el("b", {}, u.nom || "(sans nom)"), el("div", { class: "hint" }, u.email || ""),
          el("div", { class: "upills" }, el("span", { class: "badge " + (u.role === "super" ? "s2" : "s1") }, ROLE[roleOfU(u)]), co ? el("span", { class: "badge s0" }, "🏢 " + co.nom) : null,
            el("span", { class: "hint" }, `${n} chantier(s)`), ...flags(u).map((f) => el("span", { class: "upill warn" }, FLAGL[f])))),
        el("button", { type: "button", class: "small", onclick: () => detail(u) }, "Ouvrir")); };
  let view = "list";
  const draw = () => {
    const all = [...manageableUsers()].sort((a, b) => (a.nom || a.email || "").localeCompare(b.nom || b.email || "", "fr")), rows = all.filter(matches);
    stats.textContent = `${all.length} compte(s) · ${companies.length} entreprise(s) · ${all.filter((u) => flags(u).includes("nochantier")).length} sans chantier · ${rows.length} affiché(s)`;
    tbl.replaceChildren();
    if (view === "co") { // vue par entreprise : un bloc repliable par entreprise
      const groups = new Map(); for (const u of rows) { const k = companyById(u.company) ? u.company : ""; (groups.get(k) || groups.set(k, []).get(k)).push(u); }
      for (const [k, list] of [...groups].sort((x, y) => (x[0] ? companyName(x[0]) : "zz").localeCompare(y[0] ? companyName(y[0]) : "zz", "fr"))) {
        const d = el("details", { class: "ugroup" }, el("summary", {}, el("b", {}, k ? "🏢 " + companyName(k) : "Sans entreprise"), el("span", { class: "hint" }, ` · ${list.length} compte(s)`),
          el("button", { type: "button", class: "small", style: "margin-left:8px", onclick: (ev) => { ev.preventDefault(); list.forEach((u) => sel.add(u.id)); draw(); } }, "Tout sélectionner")), ...list.map(rowEl));
        d.open = !!(F.q || F.co || list.length <= 8); tbl.append(d);
      }
    } else for (const u of rows.slice(0, shown)) tbl.append(rowEl(u));
    if (!rows.length) tbl.append(el("p", { class: "hint" }, all.length ? "Aucun compte ne correspond aux filtres." : "Aucun utilisateur pour l’instant."));
    if (view !== "co" && rows.length > shown) tbl.append(el("div", { class: "btns" }, el("button", { type: "button", onclick: () => { shown += 25; draw(); } }, `Afficher plus (${rows.length - shown} restants)`)));
    drawBulk();
  };
  const fsel = (label, opts, k) => el("select", { "aria-label": label, onchange: (e) => { F[k] = e.target.value; shown = 25; draw(); } }, ...opts.map(([v, l]) => el("option", { value: v }, l)));
  const filt = el("div", { class: "card ufilt" }, el("input", { type: "search", placeholder: "Rechercher un nom, un e-mail…", oninput: (e) => { F.q = e.target.value; shown = 25; draw(); } }),
    el("div", { class: "btns" }, el("button", { type: "button", class: "small", onclick: (e) => { view = view === "co" ? "list" : "co"; e.target.textContent = view === "co" ? "☰ Voir en liste" : "🏢 Grouper par entreprise"; draw(); } }, "🏢 Grouper par entreprise")),
    el("div", { class: "row wrap" },
      fsel("Entreprise", [["", "Toutes entreprises"], ["none", "Sans entreprise"], ...companies.map((k) => [k.id, k.nom])], "co"),
      fsel("Rôle", [["", "Tous rôles"], ["super", "Super-admin"], ["admin", "Admin chantier"], ["poseur", "Installateur"], ["client", "Client"]], "role"),
      fsel("Chantier", [["", "Tous chantiers"], ...chantiers.map((c) => [c.id, c.nom || "Chantier sans nom"])], "ch"),
      fsel("État", [["", "Tous états"], ["nochantier", "Sans chantier"], ["noco", "Sans entreprise"], ["never", "Jamais connecté"]], "flag")), stats);
  const nRole = el("select", {}, el("option", { value: "poseur" }, "Installateur"), el("option", { value: "client" }, "Client (lecture seule)"),
    ...(Auth.canCreate ? [el("option", { value: "admin" }, "Admin de chantier")] : []), ...(Auth.isSuper ? [el("option", { value: "super" }, "Super-admin")] : []));
  const nCh = el("select", {}, el("option", { value: "" }, "— aucun chantier pour l’instant —"), ...myAdmin().map((c) => el("option", { value: c.id }, c.nom || "Chantier sans nom")));
  const syncRole = () => { nCh.parentElement.hidden = nRole.value === "super"; }; nRole.addEventListener("change", syncRole);
  const applyRole = async (nid) => { // rôle choisi à la création : super-admin, ou rôle sur le chantier choisi
    if (nRole.value === "super") { await Sync.saveUser({ id: nid, role: "super" }); return; }
    const ch = chantierById(nCh.value); if (ch) await setMember(ch, nid, nRole.value);
  };
  const csvUsers = el("input", { type: "file", accept: ".csv,.txt,text/csv", hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    const { headers, rows } = parseCsv(decodeText(await f.arrayBuffer())), H = headers.map((h) => h.toLowerCase());
    const ci = (re) => H.findIndex((h) => re.test(h)), iM = ci(/mail/), iN = ci(/nom|name/), iC = ci(/entreprise|soci|company/);
    if (iM < 0) return toast("Colonne e-mail introuvable (titres attendus : e-mail ; nom ; entreprise)", 6000);
    const todo = rows.map((r) => ({ em: (r[iM] || "").trim().toLowerCase(), nom: iN >= 0 ? (r[iN] || "").trim() : "", co: iC >= 0 ? (r[iC] || "").trim() : "" })).filter((x) => /^\S+@\S+\.\S+$/.test(x.em));
    if (!todo.length) return toast("Aucune adresse valide dans ce fichier");
    if (!confirm(`Créer ${todo.length} compte(s) ? (les adresses déjà existantes seront ignorées)`)) return;
    const out = [["E-mail", "Nom", "Entreprise", "Mot de passe provisoire", "Résultat"]]; let ok = 0;
    await withBusy(async (set) => {
      for (const [i, x] of todo.entries()) {
        set(`Création ${i + 1}/${todo.length}…`); const pw = Math.random().toString(36).slice(2, 6) + Math.random().toString(36).slice(2, 6).toUpperCase() + "7";
        let co = x.co && companies.find((k) => k.nom.toLowerCase() === x.co.toLowerCase());
        try {
          if (x.co && !co) { co = { id: uid(), nom: x.co, createdBy: Auth.uid }; await Sync.saveCompany(co); }
          const nid = await Sync.createUser(x.em, x.nom, pw); if (co) await Sync.saveUser({ id: nid, company: co.id }); await applyRole(nid); out.push([x.em, x.nom, x.co, pw, "créé"]); ok++;
        } catch (err) { out.push([x.em, x.nom, x.co, "", /already/.test(err.code || "") ? "existe déjà" : "échec : " + (err.code || err.message)]); }
      }
    }, "Création des comptes…");
    download(new Blob(["\ufeff" + out.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n")], { type: "text/csv" }), "comptes-crees.csv");
    toast(`${ok} compte(s) créé(s) — le fichier des identifiants a été téléchargé`, 7000); drawCo(); draw();
  } });
  const make = el("details", { class: "card" }, el("summary", {}, el("b", {}, "＋ Créer un utilisateur")),
    el("div", { class: "btns" }, el("button", { type: "button", onclick: () => csvUsers.click() }, "📥 Créer plusieurs comptes (CSV : e-mail ; nom ; entreprise — rôle et chantier choisis ci-dessous)"), csvUsers),

    el("div", { class: "grid" }, el("label", {}, "E-mail", email), el("label", {}, "Nom", nom), el("label", {}, "Mot de passe provisoire", pass), el("label", {}, "Entreprise", coSel), el("label", {}, "Rôle", nRole), el("label", {}, "Sur le chantier", nCh)),
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async (e) => {
      const em = email.value.trim(), pw = pass.value;
      if (!/^\S+@\S+\.\S+$/.test(em) || pw.length < 6) return toast("E-mail valide et mot de passe de 6 caractères minimum");
      e.target.disabled = true;
      try { const nid = await Sync.createUser(em, nom.value.trim(), pw); if (coSel.value) await Sync.saveUser({ id: nid, company: coSel.value }); await applyRole(nid); toast(`Compte créé. Transmets-lui : ${em} / ${pw}`, 9000); email.value = ""; nom.value = ""; draw(); }
      catch (err) { toast("⚠️ " + (/already/.test(err.code) ? "Cette adresse a déjà un compte" : /weak/.test(err.code) ? "Mot de passe trop faible" : err.code || err.message), 5000); }
      e.target.disabled = false;
    } }, "Créer le compte")),
    el("p", { class: "hint" }, "Communique-lui son e-mail et ce mot de passe provisoire ; il pourra le changer via « Mot de passe oublié » (bouton 🔑). Le rôle choisi s’applique sur le chantier sélectionné (modifiable ensuite dans sa fiche).")
  );
  app.append(make, filt, bulk, tbl); syncRole();
  app.insertBefore(coBox, app.firstChild); drawCo(); draw();
}

/* =============================== PROFIL / RÉGLAGES =============================== */
function pwForm() { // changer son mot de passe (ancien + nouveau), ou recevoir un lien par e-mail
  const box = el("div", { class: "pwbox", hidden: true }), oldp = el("input", { type: "password", autocomplete: "current-password", placeholder: "mot de passe actuel" }),
    newp = el("input", { type: "password", autocomplete: "new-password", placeholder: "nouveau mot de passe (6 caractères min.)" }), msg = el("p", { class: "hint" });
  box.append(el("label", {}, "Mot de passe actuel", oldp), el("label", {}, "Nouveau mot de passe", newp), msg,
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: async () => {
      msg.style.color = ""; if (!oldp.value || newp.value.length < 6) { msg.textContent = "Saisis l’ancien mot de passe et un nouveau de 6 caractères minimum."; return; }
      try { await Sync.changePassword(oldp.value, newp.value); oldp.value = newp.value = ""; box.hidden = true; toast("✅ Mot de passe modifié", 4000); }
      catch (e) { msg.style.color = "var(--red)"; msg.textContent = /credential|password|invalid/.test(e.code || "") ? "Mot de passe actuel incorrect, ou nouveau mot de passe trop faible." : "Échec (" + (e.code || e.message) + ")."; }
    } }, "Enregistrer"),
    el("button", { type: "button", class: "small", onclick: async () => { try { await Sync.resetPassword(Sync.user.email); msg.style.color = "var(--green)"; msg.textContent = "E-mail de réinitialisation envoyé à " + Sync.user.email; } catch (e) { msg.style.color = "var(--red)"; msg.textContent = "Envoi impossible (" + (e.code || "erreur") + ")."; } } }, "J’ai oublié l’actuel : m’envoyer un e-mail"),
    el("button", { type: "button", class: "small", onclick: () => { box.hidden = true; } }, "Annuler")));
  return el("div", {}, el("div", { class: "btns" }, el("button", { type: "button", onclick: () => { box.hidden = !box.hidden; } }, "🔑 Changer mon mot de passe")), box);
}
function driveCon() { // connexion / test du Drive
  const msg = el("p", { class: "hint" }, tokenValid() ? "✅ Connecté à Google Drive pour cette session." : "Pas encore connecté : la fenêtre Google s’ouvre au premier envoi, ou avec ce bouton.");
  return el("div", {}, el("div", { class: "btns" }, el("button", { type: "button", onclick: async (e) => {
    e.target.disabled = true; msg.style.color = "";
    try { const t = await getDriveToken(true); const f = await ensurePath(t, [CONFIG.driveRootFolder]); msg.style.color = "var(--green)"; msg.textContent = `✅ Connecté. Dossier « ${CONFIG.driveRootFolder} » prêt dans ton Drive.`;
      msg.append(" ", el("a", { href: f.url, target: "_blank", rel: "noopener" }, "Ouvrir")); }
    catch (x) { msg.style.color = "var(--red)"; msg.textContent = "⚠️ " + (x.message || "échec de la connexion Google"); }
    e.target.disabled = false;
  } }, "🔗 Connecter / tester mon Drive")), msg);
}
async function viewMe() {
  setHeader("Mon profil", "Réglages de l’application", "#/");
  const app = $("#app"), cards = {}, put = (k, n) => { cards[k] = n; };
  if (!Auth.on) put("nom", el("div", { class: "card" }, el("h2", {}, "Qui prend les photos ?"),
    el("label", {}, "Ton nom (inscrit sur chaque photo)", el("input", { value: getAuteur(), placeholder: "ex. Jean Dupont", oninput: (e) => setAuteur(e.target.value.trim()) }))));
  put("drive", el("div", { class: "card" }, el("h2", {}, "☁️ Google Drive"),
    driveEnabled() ? el("div", {}, el("label", { class: "check" }, el("input", { type: "checkbox", checked: driveWanted(), onchange: (e) => setDriveWanted(e.target.checked) }), "Envoyer automatiquement les photos et exports sur Drive"),
      driveCon())
      : el("p", { class: "hint" }, "Non activé : renseigne googleClientId dans js/core.js (voir README).")));
  if (Auth.on) {
    const mine = chantiers.filter((c) => c.members && c.members[Auth.uid]);
    put("compte", el("div", { class: "card" }, el("h2", {}, "🪪 Mon compte"),
      pwForm(),
      el("p", {}, el("b", {}, userName(Auth.uid)), ` · ${Sync.user.email || ""}`),
      el("p", { class: "hint" }, Auth.isSuper ? "Super-administrateur : accès à tous les chantiers et aux utilisateurs."
        : mine.length ? "Mes chantiers : " + mine.map((c) => `${c.nom || "Chantier"} (${c.members[Auth.uid] === "admin" ? "administrateur" : "installateur"})`).join(", ") : "Aucun chantier affecté pour l’instant.")));
  }
  put("base", el("div", { class: "card" }, el("h2", {}, "🔄 Base partagée"),
    !Sync.enabled ? el("p", { class: "hint" }, "Non activée : renseigne la configuration Firebase dans js/core.js (voir README, étape « Base partagée »). Les données restent sur ce téléphone.")
      : Sync.user ? el("div", {}, el("p", {}, `Connecté : ${Sync.user.email || ""}`), el("p", { class: "hint" }, Sync.status().txt + ". Les chantiers, candélabres, réserves et photos sont partagés en direct entre tous les téléphones connectés."),
        el("div", { class: "btns" }, el("button", { type: "button", onclick: () => Sync.resend() }, "⬆️ Renvoyer toutes les données de ce téléphone"), el("button", { type: "button", onclick: () => Sync.logout() }, "Se déconnecter")))
      : el("div", {}, el("p", { class: "hint" }, "Non connecté : les données restent sur ce téléphone et seront envoyées à la connexion."), el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: () => Sync.showLogin() }, "Se connecter")))));
  const info = el("p", { class: "hint" }, "Calcul de l’espace utilisé…");
  put("stock", el("div", { class: "card" }, el("h2", {}, "Stockage sur cet appareil"), info,
    el("p", { class: "hint" }, "Les chantiers et photos sont enregistrés sur ce téléphone. Ne vide pas les données du site tant que des fichiers sont en attente d’envoi vers Drive. Installe l’appli sur l’écran d’accueil pour un stockage plus durable."),
    el("div", { class: "btns" },
      el("button", { type: "button", onclick: async () => { // vide les fichiers de l'appli mis en cache (pas les données) et recharge la dernière version
        if (!confirm("Mettre à jour l’appli ? Le cache des fichiers est vidé puis l’appli se recharge. Tes chantiers, photos et réglages ne sont pas touchés.")) return;
        try { for (const k of await caches.keys()) await caches.delete(k); const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.unregister(); } catch {}
        location.reload();
      } }, "🔄 Vider le cache et mettre à jour l’appli"),
      el("button", { type: "button", onclick: async () => { // supprime l'exemplaire local des photos déjà envoyées sur Drive (re-téléchargeables)
        const queued = new Set((await DB.all("outbox")).map((x) => x.photoId));
        const cand = []; let bytes = 0;
        for (const m of pmetas) if (m.driveId && !queued.has(m.id)) { const ph = await DB.get("photos", m.id); if (ph && ph.buf) { cand.push(m.id); bytes += ph.buf.byteLength || 0; } }
        if (!cand.length) return toast("Aucune photo à libérer : seules les photos déjà envoyées sur Drive peuvent l’être");
        if (!confirm(`Libérer environ ${(bytes / 1048576).toFixed(1)} Mo en supprimant la copie locale de ${cand.length} photo(s) déjà sur Drive ?\nElles resteront visibles en ligne (rechargées depuis Drive, connexion Google nécessaire). Rien n’est supprimé du Drive.`)) return;
        for (const id of cand) await DB.del("photos", id);
        toast(`✅ ${cand.length} photo(s) libérée(s) sur cet appareil`, 5000); viewMe();
      } }, "🧹 Libérer l’espace (photos déjà sur Drive)"))));
  app.append(...["nom", "compte", "base", "drive", "stock"].map((k) => cards[k]).filter(Boolean));
  try {
    const e = await navigator.storage.estimate();
    info.textContent = `Utilisé : ${(e.usage / 1048576).toFixed(1)} Mo sur ${(e.quota / 1048576).toFixed(0)} Mo disponibles.`;
  } catch { info.textContent = "Espace utilisé non disponible sur ce navigateur."; }
}

/* =============================== DÉMARRAGE =============================== */
(async function init() {
  try { await loadAll(); } catch (e) { console.error(e); toast("⚠️ Stockage local indisponible : les données ne seront pas conservées"); }
  const bo = $("#btnOut"); if (bo) bo.addEventListener("click", () => { if (confirm("Se déconnecter ?")) Sync.logout(); });
  refreshMe();
  Sync.init();
  initOffline();
  await route();
  refreshOutbox();
  autoFlush();
})();
