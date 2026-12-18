/* ==========================================================================
   Réserves : un point non conforme lié à un candélabre OU à un « autre point » libre
   (ex. dépose d'un ancien matériel). Statuts : ouverte → traitée (par le poseur) → validée (clôturée).
   Chaque réserve garde son historique et ses photos « constat » et « correction ».
   ========================================================================== */
const RES_LABEL = { ouverte: "Ouverte", traitee: "Traitée – à valider", validee: "Validée" };
const RES_STATUT = RES_LABEL;
const resColor = { ouverte: "#c0392b", traitee: "#E8801A", validee: "#2e9e5b" };
const openReserves = (list) => list.filter((r) => r.statut !== "validee");
const reservesOf = (cid) => { // un installateur « restreint » ne voit que les réserves qui lui sont affectées (ou à son entreprise) ou posées sur ses candélabres
  const c = chantierById(cid), all = reserves.filter((r) => r.chantierId === cid);
  if (!(c && roleOf(c) === "poseur" && isRestricted(c, Auth.uid))) return all;
  return all.filter((r) => assignedTo(r, Auth.uid, Auth.company) || (r.kind === "candelabre" && (() => { const p = poleById(r.poleId); return p && assignedToMe(p); })()));
};
const resAssignNames = (r) => accountNames(r.assign || [], []).concat((r.assignCo || []).map((k) => "🏢 " + companyName(k))).concat(r.assigne ? [r.assigne] : []).join(", ");
const reservesOfPole = (pid) => reserves.filter((r) => r.poleId === pid && r.kind === "candelabre");
const isOpenRes = (r) => r.statut !== "validee";
const resPlace = (r) => { const p = r.kind === "candelabre" && poleById(r.poleId); return p ? p.code : (r.titre || "Autre point"); };
function nextReserveCode(cid) {
  let max = 0; for (const r of reservesOf(cid)) { const m = String(r.code).match(/(\d+)$/); if (m) max = Math.max(max, +m[1]); }
  return "R-" + String(max + 1).padStart(3, "0");
}
function addHisto(r, action, comment = "") { r.histo = r.histo || {}; r.histo[uid()] = { date: nowIso(), auteur: getAuteur() || "—", action, comment }; }
function newReserve(c, o) {
  return { id: uid(), chantierId: c.id, code: nextReserveCode(c.id), kind: o.kind, poleId: o.kind === "candelabre" ? o.poleId : "", titre: o.titre || "",
    description: o.description || "", gravite: o.gravite || "Majeure", statut: "ouverte", assign: o.assign || [], assignCo: o.assignCo || [], cycle: 1, lat: o.lat ?? "", lng: o.lng ?? "",
    createdBy: getAuteur(), histo: {}, created: Date.now(), updated: Date.now() };
}
const resPos = (r) => { // position utile : celle de la réserve, sinon celle du candélabre
  if (hasPos(r)) return { lat: +r.lat, lng: +r.lng };
  const p = r.kind === "candelabre" && poleById(r.poleId); return p && hasPos(p) ? { lat: +p.lat, lng: +p.lng } : null;
};
const resBadge = (r, c) => { // l'installateur voit « En cours de traitement par la maîtrise d'ouvrage » tant que l'admin n'a pas validé
  const cc = c || chantierById(r.chantierId), inst = cc && !canAdmin(cc);
  return el("span", { class: `badge r-${r.statut}` }, inst && r.statut === "traitee" ? "⏳ En cours de traitement par la maîtrise d’ouvrage" : RES_LABEL[r.statut]);
};
/* Sélecteur « À reprendre par » : personnes de l'équipe + entreprises du chantier (comme pour les candélabres) */
function assignPicker(c, o, onChange, readOnly = false) {
  const box = el("div", { class: "assignpick" });
  const team = [...new Set([...Object.keys(c.members || {}), ...users.filter((u) => u.company && (c.companyIds || []).includes(u.company)).map((u) => u.id)])];
  const draw = () => {
    box.replaceChildren();
    const tags = [...(o.assign || []).map((id) => ({ k: "assign", id, l: "👤 " + userName(id) })), ...(o.assignCo || []).map((id) => ({ k: "assignCo", id, l: "🏢 " + companyName(id) }))];
    box.append(tags.length ? el("div", { class: "chips" }, ...tags.map((t) => el("span", { class: "chip on" }, t.l, readOnly ? null : el("button", { type: "button", class: "x2", "aria-label": "Retirer", onclick: () => { o[t.k] = o[t.k].filter((i) => i !== t.id); draw(); onChange && onChange(); } }, " ✕"))))
      : el("p", { class: "hint" }, "Non affectée."));
    if (readOnly) return;
    const opts = [...companies.map((k) => k.id).filter((k) => !(o.assignCo || []).includes(k)).map((k) => el("option", { value: "co:" + k }, "🏢 " + companyName(k))),
      ...team.filter((id) => !(o.assign || []).includes(id)).map((id) => el("option", { value: id }, "👤 " + userName(id)))];
    if (!opts.length) { box.append(el("p", { class: "hint" }, "Aucune personne ni entreprise disponible : crée-les dans 👥 Utilisateurs, puis ajoute-les au chantier (Chantier › Équipe).")); return; }
    const sel = el("select", {}, el("option", { value: "" }, "＋ Affecter à…"), ...opts);
    sel.onchange = () => {
      const v = sel.value; if (!v) return;
      if (v.startsWith("co:") && !(c.companyIds || []).includes(v.slice(3))) { c.companyIds = [...(c.companyIds || []), v.slice(3)]; saveChantier(c); } // l'entreprise rejoint le chantier
      if (v.startsWith("co:")) { o.assignCo = [...(o.assignCo || []), v.slice(3)]; toast(`Affectée à ${companyName(v.slice(3))} — comptes : ${accountNames([], [v.slice(3)]).join(", ") || "aucun compte rattaché"}`, 6000); }
      else o.assign = [...(o.assign || []), v];
      draw(); onChange && onChange();
    };
    box.append(sel);
  };
  draw(); return box;
}
const graviteBadge = (g) => el("span", { class: "grav g-" + String(g).toLowerCase() }, g);

async function storeReservePhoto(c, r, phase, comp, pos, auteur) {
  const m = { id: uid(), reserveId: r.id, poleId: r.poleId || "", chantierId: c.id, phase, round: phase === "correction" ? (r.cycle || 1) : 0, date: nowIso(), auteur,
    lat: pos ? pos.lat : "", lng: pos ? pos.lng : "", acc: pos ? pos.acc : "", driveId: "" };
  await savePhoto(m, await comp.blob.arrayBuffer());
  await enqueueReservePhoto(c, r, m);
  if (!hasPos(r) && r.kind === "autre" && pos) { r.lat = pos.lat; r.lng = pos.lng; await saveReserve(r); }
  return m;
}
async function addReservePhotos(r, c, phase, files) {
  if (!files.length) return;
  const auteur = askAuteur();
  await withBusy(async (set) => {
    let i = 0;
    for (const f of files) {
      set(`Traitement de la photo ${++i}/${files.length}…`);
      const posP = getPosQuick(); let comp;
      try { comp = await compressPhoto(f); } catch { toast("Image illisible : " + f.name); continue; }
      await storeReservePhoto(c, r, phase, comp, await posP, auteur);
    }
  }, "Traitement de la photo…", 45000);
  await rerender(); autoFlush();
}

/* =============================== ONGLET RÉSERVES =============================== */
let resFilter = "open";
function viewReserves(c) {
  const app = $("#app"), holder = el("div"), all = reservesOf(c.id);
  const match = (r) => resFilter === "all" || (resFilter === "open" && r.statut === "ouverte") || (resFilter === "traitee" && r.statut === "traitee") || (resFilter === "validee" && r.statut === "validee");
  const draw = () => {
    holder.replaceChildren();
    const rows = all.filter(match).sort((a, b) => b.created - a.created);
    if (!rows.length) holder.append(el("p", { class: "empty" }, all.length ? "Aucune réserve dans cette catégorie." : "Aucune réserve sur ce chantier."));
    for (const r of rows) {
      const n = metasOfReserve(r.id).length;
      holder.append(el("a", { class: `res-row r-${r.statut}`, href: `#/r/${r.id}` },
        el("div", { class: "res-top" }, el("b", {}, r.code), el("span", { class: "res-where" }, (r.kind === "candelabre" ? "🔗 " : "📌 ") + resPlace(r)), graviteBadge(r.gravite)),
        el("div", { class: "res-desc" }, r.description || (r.kind === "autre" ? r.titre : "(sans description)")),
        el("div", { class: "res-bot" }, resBadge(r, c), el("span", { class: "hint" }, `${n} photo${n > 1 ? "s" : ""}${resAssignNames(r) ? " · " + resAssignNames(r) : ""} · ${frDate(r.created)}`))));
    }
  };
  const cnt = (f) => all.filter((r) => f === "open" ? r.statut === "ouverte" : r.statut === f).length;
  const chips = el("div", { class: "chips" }, ...[["open", `Ouvertes (${cnt("open")})`], ["traitee", `À valider (${cnt("traitee")})`], ["validee", `Validées (${cnt("validee")})`], ["all", "Toutes"]].map(([k, l]) =>
    el("button", { type: "button", class: "chip" + (resFilter === k ? " on" : ""), onclick: (e) => {
      resFilter = k; chips.querySelectorAll(".chip").forEach((b) => b.classList.remove("on")); e.target.classList.add("on"); draw();
    } }, l)));
  app.append(canAdmin(c) ? el("div", { class: "btns" },
    el("button", { class: "primary", type: "button", onclick: () => go(`#/rn/${c.id}`) }, "＋ Réserve sur un candélabre"),
    el("button", { type: "button", onclick: () => go(`#/rn/${c.id}/-`) }, "＋ Réserve « autre point »")) : null,
    chips, holder);
  draw();
}

/* =============================== NOUVELLE RÉSERVE =============================== */
async function viewReserveNew(c, poleId, qLat, qLng, host = null) {
  if (!canAdmin(c)) { toast("Seul un administrateur peut créer une réserve"); return go(`#/c/${c.id}/reserves`); }
  holdRender = true; // on ne rafraîchit pas ce formulaire pendant la saisie
  const back = poleId && poleId !== "-" && poleById(poleId) ? `#/p/${poleId}` : `#/c/${c.id}/reserves`;
  if (!host) setHeader("Nouvelle réserve", c.nom || "Chantier", back);
  const app = host || $("#app");
  const goBack = () => { holdRender = false; if (host) host._nav.back(poleId); else go(back); };
  let kind = poleId === "-" ? "autre" : "candelabre"; const drafts = [];
  const sel = el("select", {}, el("option", { value: "" }, "— choisir le candélabre —"),
    ...polesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true })).map((p) => el("option", { value: p.id }, p.code + (p.agl ? " · " + p.agl : ""))));
  if (poleId && poleById(poleId)) sel.value = poleId;
  const titre = el("input", { placeholder: "ex. Dépose ancien candélabre – route de Lectoure" });
  const lat = el("input", { inputmode: "decimal", placeholder: "Latitude" }), lng = el("input", { inputmode: "decimal", placeholder: "Longitude" });
  const grav = el("select", {}, ...CONFIG.gravites.map((g) => el("option", { value: g }, g))); grav.value = "Majeure";
  const desc = el("textarea", { placeholder: "Décris le défaut constaté (ce qui n’est pas conforme, ce qu’il faut reprendre…)" });
  const draftA = { assign: [], assignCo: [] }, assigne = assignPicker(c, draftA);
  const secPole = el("div", { class: "full" }, el("label", {}, "Candélabre concerné", sel));
  const secAutre = el("div", { class: "full" }, el("label", {}, "Intitulé du point", titre), el("label", { style: "margin-top:8px" }, "Position GPS", el("div", { class: "row" }, lat, lng)),
    el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
      try { const pos = await withBusy(() => getPosFine(), "Recherche de la position…"); lat.value = pos.lat; lng.value = pos.lng; toast(`📍 Position prise (±${pos.acc} m)`); } catch (e) { toast("⚠️ " + e.message, 5000); }
    } }, "📍 Position actuelle")));
  const btnC = el("button", { type: "button", class: "chip" }, "🔗 Sur un candélabre"), btnA = el("button", { type: "button", class: "chip" }, "📌 Autre point (hors candélabre)");
  const setKind = (k) => {
    kind = k; btnC.classList.toggle("on", k === "candelabre"); btnA.classList.toggle("on", k === "autre");
    secPole.hidden = k !== "candelabre"; secAutre.hidden = k !== "autre";
    if (k === "autre" && !lat.value) getPosQuick(8000).then((pos) => { if (pos && !lat.value) { lat.value = pos.lat; lng.value = pos.lng; } });
  };
  btnC.onclick = () => setKind("candelabre"); btnA.onclick = () => setKind("autre");

  const thumbs = el("div", { class: "photos" });
  const drawThumbs = () => {
    thumbs.replaceChildren();
    drafts.forEach((d, i) => {
      const u = URL.createObjectURL(d.comp.blob); objectUrls.push(u);
      thumbs.append(el("div", { class: "photo", onclick: () => openViewer(u, "Photo de la réserve") }, el("img", { src: u, alt: "" }),
        el("button", { class: "x", type: "button", "aria-label": "Retirer", onclick: (ev) => { ev.stopPropagation(); drafts.splice(i, 1); drawThumbs(); } }, "✕")));
    });
  };
  const addFiles = async (files) => {
    for (const f of files) {
      try { const posP = getPosQuick(); drafts.push({ comp: await compressPhoto(f), pos: await posP }); } catch { toast("Image illisible : " + f.name); }
    }
    drawThumbs();
  };
  const cam = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addFiles(f); } });
  const gal = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addFiles(f); } });

  app.append(el("div", { class: "card" }, el("h2", {}, "Où est le problème ?"), el("div", { class: "chips" }, btnC, btnA), el("div", { class: "grid" }, secPole, secAutre)),
    el("div", { class: "card" }, el("h2", {}, "Le défaut"),
      el("div", { class: "grid" }, el("label", {}, "Gravité", grav), el("div", { class: "full" }, el("label", {}, "À reprendre par (entreprises et/ou personnes)"), assigne), el("label", { class: "full" }, "Description", desc))),
    el("div", { class: "card" }, el("h2", {}, "📷 Photos du constat"), thumbs,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => cam.click() }, "📷 Prendre une photo"), el("button", { type: "button", class: "small", onclick: () => gal.click() }, "🖼️ Galerie"), cam, gal)),
    el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: async () => {
      if (kind === "candelabre" && !sel.value) return toast("Choisis le candélabre concerné");
      if (kind === "autre" && !titre.value.trim()) return toast("Donne un intitulé à ce point");
      if (!desc.value.trim() && !drafts.length) return toast("Ajoute une description ou au moins une photo");
      const auteur = askAuteur();
      const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", "."));
      const r = newReserve(c, { kind, poleId: sel.value, titre: titre.value.trim(), description: desc.value.trim(), gravite: grav.value, assign: draftA.assign, assignCo: draftA.assignCo,
        lat: kind === "autre" && !isNaN(a) ? a : "", lng: kind === "autre" && !isNaN(b) ? b : "" });
      addHisto(r, "Réserve créée");
      await withBusy(async () => {
        await saveReserve(r); reserves.push(r);
        for (const d of drafts) await storeReservePhoto(c, r, "constat", d.comp, d.pos, auteur);
      }, "Enregistrement…");
      holdRender = false; toast(`Réserve ${r.code} enregistrée`); if (host) host._nav.res(r.id); else go(`#/r/${r.id}`); autoFlush();
    } }, "✅ Enregistrer la réserve"), el("button", { type: "button", onclick: goBack }, "Annuler")));
  if (qLat && qLng && !isNaN(+qLat) && !isNaN(+qLng)) { lat.value = qLat; lng.value = qLng; } // point touché sur la carte
  setKind(kind);
}

/* =============================== FICHE RÉSERVE =============================== */
async function setStatut(r, statut, action) {
  const comment = prompt(`${action} — commentaire (facultatif) :`, "");
  if (comment === null) return;
  askAuteur(); r.statut = statut; addHisto(r, action, comment.trim()); await saveReserve(r); toast(`Réserve ${r.code} : ${RES_LABEL[statut].toLowerCase()}`); refreshView();
}
function viewReserve(r, host = null) {
  const c = chantierById(r.chantierId), app = host || $("#app"), pole = r.kind === "candelabre" ? poleById(r.poleId) : null;
  const adm = canAdmin(c), ro = !adm; // l'installateur est en lecture seule sur la fiche
  if (!host) setHeader(r.code, `${resPlace(r)} · ${c.nom || "Chantier"}`, `#/c/${c.id}/reserves`);
  const pos = resPos(r), cyc = r.cycle || 1;

  /* Informations */
  const info = el("div", { class: "grid" });
  if (r.kind === "autre") info.append(el("label", { class: "full" }, "Intitulé du point", el("input", { value: r.titre, disabled: ro, onchange: async (e) => { r.titre = e.target.value.trim(); await saveReserve(r); } })));
  else info.append(el("div", { class: "full" }, el("div", { class: "hint" }, "Lié au candélabre"), pole
    ? (host ? el("button", { type: "button", onclick: () => host._nav.back(pole.id) }, "🔗 " + pole.code + (pole.agl ? " · " + pole.agl : ""))
      : el("a", { href: `#/p/${pole.id}` }, el("button", { type: "button" }, "🔗 " + pole.code + (pole.agl ? " · " + pole.agl : ""))))
    : el("p", { class: "hint" }, "(candélabre supprimé)")));
  info.append(
    el("label", {}, "Gravité", el("select", { disabled: ro, onchange: async (e) => { r.gravite = e.target.value; await saveReserve(r); } },
      ...CONFIG.gravites.map((g) => el("option", { value: g, selected: g === r.gravite }, g)))),
    el("div", {}, el("label", {}, "À reprendre par"), ro ? (resAssignNames(r) ? el("p", {}, resAssignNames(r)) : el("p", { class: "hint" }, "—"))
      : assignPicker(c, r, async () => { await saveReserve(r); })),
    el("label", { class: "full" }, "Description", el("textarea", { value: r.description || "", disabled: ro, onchange: async (e) => { r.description = e.target.value; await saveReserve(r); } })));
  if (r.kind === "autre") {
    const lat = el("input", { value: r.lat, inputmode: "decimal", placeholder: "Latitude", disabled: ro }), lng = el("input", { value: r.lng, inputmode: "decimal", placeholder: "Longitude", disabled: ro });
    const sp = async () => { const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", ".")); r.lat = isNaN(a) ? "" : a; r.lng = isNaN(b) ? "" : b; await saveReserve(r); };
    lat.addEventListener("change", sp); lng.addEventListener("change", sp);
    info.append(el("div", { class: "full" }, el("label", {}, "Position GPS"), el("div", { class: "row", style: "margin-top:4px" }, lat, lng),
      ro ? null : el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
        try { const p = await withBusy(() => getPosFine(), "Recherche de la position…"); r.lat = p.lat; r.lng = p.lng; await saveReserve(r); lat.value = p.lat; lng.value = p.lng; toast(`📍 Position enregistrée (±${p.acc} m)`); } catch (e) { toast("⚠️ " + e.message, 5000); }
      } }, "📍 Position actuelle"))));
  }
  app.append(el("div", { class: "card" }, el("div", { class: "row" }, resBadge(r, c), graviteBadge(r.gravite), el("span", { class: "hint", style: "margin-left:auto" }, `créée le ${frDate(r.created)}${r.createdBy ? " par " + r.createdBy : ""}`)),
    el("div", { style: "margin-top:12px" }, info),
    pos ? el("div", { class: "btns" }, el("a", { href: `https://www.google.com/maps?q=${pos.lat},${pos.lng}`, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "🧭 Ouvrir dans Maps"))) : null));

  /* Photos : constat, puis une série de photos de correction par tour (n°1, n°2…) */
  const photoCard = (phase, title, round) => {
    const ms = metasOfReserve(r.id, phase).filter((m) => phase !== "correction" || (m.round || 1) === round);
    const locked = phase === "correction" && round !== cyc, canAdd = !canWork(c) ? false : adm ? !locked : phase === "constat" ? !ms.length : (r.statut === "ouverte" && !locked);
    const cam = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addReservePhotos(r, c, phase, f); } });
    const gal = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addReservePhotos(r, c, phase, f); } });
    return el("div", { class: "card" }, el("h2", {}, title),
      ms.length ? null : el("p", { class: "hint" }, phase === "constat" ? "Aucune photo du constat." : "Aucune photo de correction pour ce tour."),
      el("div", { class: "photos" }, ...ms.map((m) => photoThumb(m, `${r.code} · ${phase}${phase === "correction" ? " n°" + round : ""} · ${frDate(m.date)}${m.auteur ? " · " + m.auteur : ""}`,
        canEditPhoto(m) ? async () => { if (!confirm("Supprimer cette photo de l’application ? (la copie sur Drive est conservée)")) return; await deletePhoto(m); refreshView(); } : null, canEditPhoto(m) ? m : null))),
      canAdd ? el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => cam.click() }, "📷 Prendre une photo"), el("button", { type: "button", class: "small", onclick: () => gal.click() }, "🖼️ Galerie"), cam, gal) : null);
  };
  app.append(photoCard("constat", "📷 Photos du constat", 0));
  for (let k = 1; k <= cyc; k++) app.append(photoCard("correction", `🔧 Photos de la correction n°${k}` + (k < cyc ? " (tour précédent)" : ""), k));

  /* Suivi : boutons placés après les photos de correction */
  const acts = el("div", { class: "btns" });
  const hasCorr = () => metasOfReserve(r.id, "correction").some((m) => (m.round || 1) === cyc);
  const reopen = (txt) => async () => { const cm = prompt(`${txt} — commentaire (facultatif) :`, ""); if (cm === null) return; askAuteur(); r.statut = "ouverte"; r.cycle = cyc + 1; addHisto(r, `${txt} (correction n°${r.cycle} demandée)`, cm.trim()); await saveReserve(r); toast(`Réserve ${r.code} rouverte : l’installateur peut ajouter la correction n°${r.cycle}`, 5000); refreshView(); };
  const markDone = () => { if (!hasCorr()) { if (!adm) return toast("Ajoute d’abord une photo de correction"); if (!confirm("Aucune photo de correction n’a été ajoutée. Marquer quand même la réserve comme traitée ?")) return; } setStatut(r, "traitee", "Marquée comme traitée"); };
  const validate = () => setStatut(r, "validee", "Validée – réserve levée");
  let note = "";
  if (adm) {
    if (r.statut === "ouverte") acts.append(el("button", { class: "primary", type: "button", onclick: markDone }, "🔧 Marquer comme traitée"), el("button", { type: "button", onclick: validate }, "✅ Valider et clôturer"), hasCorr() ? el("button", { type: "button", onclick: reopen("Rouverte – correction insuffisante") }, "↩️ Refuser et rouvrir") : null);
    else if (r.statut === "traitee") acts.append(el("button", { class: "primary", type: "button", onclick: validate }, "✅ Valider et clôturer"), el("button", { type: "button", onclick: reopen("Rouverte – correction insuffisante") }, "↩️ Refuser et rouvrir"));
    else acts.append(el("button", { type: "button", onclick: reopen("Rouverte") }, "↩️ Rouvrir la réserve"));
    note = "L’installateur ajoute sa photo de correction et marque la réserve comme traitée ; l’administrateur la valide ou la refuse (la réserve est rouverte et un nouveau tour de correction commence).";
  } else if (r.statut === "ouverte" && canWork(c)) { acts.append(el("button", { class: "primary", type: "button", onclick: markDone }, "🔧 Marquer comme traitée")); note = `Ajoute ta photo de correction n°${cyc} ci-dessus, puis marque la réserve comme traitée.`; }
  else if (!canWork(c)) note = "Consultation seule (rôle client).";
  else if (r.statut === "traitee") note = "⏳ En cours de traitement par la maîtrise d’ouvrage.";
  else note = "✅ Réserve validée.";
  app.append(el("div", { class: "card" }, el("h2", {}, "Suivi"), acts.children.length ? acts : null, el("p", { class: "hint" }, note)));

  /* Historique (suppression de la réserve : administrateurs uniquement) */
  const hist = Object.entries(r.histo || {}).map(([id, h]) => ({ id, ...h })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  app.append(el("div", { class: "card" }, el("h2", {}, "Historique"),
    hist.length ? el("div", { class: "histo" }, ...hist.map((h) => el("div", { class: "hl" }, el("b", {}, h.action), el("span", { class: "hint" }, ` — ${frDate(h.date)} · ${h.auteur}`), h.comment ? el("div", {}, h.comment) : null)))
      : el("p", { class: "hint" }, "Aucun événement."),
    adm ? el("div", { class: "btns" }, el("button", { class: "danger", type: "button", onclick: async () => {
      if (!confirm(`Supprimer définitivement la réserve ${r.code} et ses photos ?`)) return;
      await withBusy(async () => { for (const m of metasOfReserve(r.id)) await deletePhoto(m); await DB.del("reserves", r.id); hooks.remove("reserves", r.id); reserves = reserves.filter((x) => x.id !== r.id); }, "Suppression…");
      refreshOutbox(); toast("Réserve supprimée"); if (host) host._nav.back(r.poleId); else go(`#/c/${c.id}/reserves`);
    } }, "🗑️ Supprimer la réserve")) : null));
}
