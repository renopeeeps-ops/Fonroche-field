/* ==========================================================================
   Réserves : un point non conforme lié à un candélabre OU à un « autre point » libre
   (ex. dépose d'un ancien matériel). Statuts : ouverte → traitée (par le poseur) → validée (clôturée).
   Chaque réserve garde son historique et ses photos « constat » et « correction ».
   ========================================================================== */
const RES_LABEL = { ouverte: "Ouverte", traitee: "Traitée – à valider", validee: "Validée" };
const RES_STATUT = RES_LABEL;
const resColor = { ouverte: "#c0392b", traitee: "#E8801A", validee: "#2e9e5b" };
const openReserves = (list) => list.filter((r) => r.statut !== "validee");
const reservesOf = (cid) => reserves.filter((r) => r.chantierId === cid);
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
    description: o.description || "", gravite: o.gravite || "Majeure", statut: "ouverte", assigne: o.assigne || "", lat: o.lat ?? "", lng: o.lng ?? "",
    createdBy: getAuteur(), histo: {}, created: Date.now(), updated: Date.now() };
}
const resPos = (r) => { // position utile : celle de la réserve, sinon celle du candélabre
  if (hasPos(r)) return { lat: +r.lat, lng: +r.lng };
  const p = r.kind === "candelabre" && poleById(r.poleId); return p && hasPos(p) ? { lat: +p.lat, lng: +p.lng } : null;
};
const resBadge = (r) => el("span", { class: `badge r-${r.statut}` }, RES_LABEL[r.statut]);
const graviteBadge = (g) => el("span", { class: "grav g-" + String(g).toLowerCase() }, g);

async function storeReservePhoto(c, r, phase, comp, pos, auteur) {
  const m = { id: uid(), reserveId: r.id, poleId: r.poleId || "", chantierId: c.id, phase, date: nowIso(), auteur,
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
  }, "Traitement de la photo…");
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
        el("div", { class: "res-bot" }, resBadge(r), el("span", { class: "hint" }, `${n} photo${n > 1 ? "s" : ""}${r.assigne ? " · " + r.assigne : ""} · ${frDate(r.created)}`))));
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
  const assigne = el("input", { value: c.poseur || "", placeholder: "Installateur / entreprise qui doit reprendre" });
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
      el("div", { class: "grid" }, el("label", {}, "Gravité", grav), el("label", {}, "À reprendre par", assigne), el("label", { class: "full" }, "Description", desc))),
    el("div", { class: "card" }, el("h2", {}, "📷 Photos du constat"), thumbs,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => cam.click() }, "📷 Prendre une photo"), el("button", { type: "button", class: "small", onclick: () => gal.click() }, "🖼️ Galerie"), cam, gal)),
    el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: async () => {
      if (kind === "candelabre" && !sel.value) return toast("Choisis le candélabre concerné");
      if (kind === "autre" && !titre.value.trim()) return toast("Donne un intitulé à ce point");
      if (!desc.value.trim() && !drafts.length) return toast("Ajoute une description ou au moins une photo");
      const auteur = askAuteur();
      const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", "."));
      const r = newReserve(c, { kind, poleId: sel.value, titre: titre.value.trim(), description: desc.value.trim(), gravite: grav.value, assigne: assigne.value.trim(),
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
  if (!host) setHeader(r.code, `${resPlace(r)} · ${c.nom || "Chantier"}`, `#/c/${c.id}/reserves`);
  const pos = resPos(r);

  /* Informations */
  const info = el("div", { class: "grid" });
  if (r.kind === "autre") info.append(el("label", { class: "full" }, "Intitulé du point", el("input", { value: r.titre, onchange: async (e) => { r.titre = e.target.value.trim(); await saveReserve(r); } })));
  else info.append(el("div", { class: "full" }, el("div", { class: "hint" }, "Lié au candélabre"), pole
    ? (host ? el("button", { type: "button", onclick: () => host._nav.back(pole.id) }, "🔗 " + pole.code + (pole.agl ? " · " + pole.agl : ""))
      : el("a", { href: `#/p/${pole.id}` }, el("button", { type: "button" }, "🔗 " + pole.code + (pole.agl ? " · " + pole.agl : ""))))
    : el("p", { class: "hint" }, "(candélabre supprimé)")));
  info.append(
    el("label", {}, "Gravité", el("select", { onchange: async (e) => { r.gravite = e.target.value; await saveReserve(r); } },
      ...CONFIG.gravites.map((g) => el("option", { value: g, selected: g === r.gravite }, g)))),
    el("label", {}, "À reprendre par", el("input", { value: r.assigne || "", onchange: async (e) => { r.assigne = e.target.value.trim(); await saveReserve(r); } })),
    el("label", { class: "full" }, "Description", el("textarea", { value: r.description || "", onchange: async (e) => { r.description = e.target.value; await saveReserve(r); } })));
  if (r.kind === "autre") {
    const lat = el("input", { value: r.lat, inputmode: "decimal", placeholder: "Latitude" }), lng = el("input", { value: r.lng, inputmode: "decimal", placeholder: "Longitude" });
    const sp = async () => { const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", ".")); r.lat = isNaN(a) ? "" : a; r.lng = isNaN(b) ? "" : b; await saveReserve(r); };
    lat.addEventListener("change", sp); lng.addEventListener("change", sp);
    info.append(el("div", { class: "full" }, el("label", {}, "Position GPS"), el("div", { class: "row", style: "margin-top:4px" }, lat, lng),
      el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
        try { const p = await withBusy(() => getPosFine(), "Recherche de la position…"); r.lat = p.lat; r.lng = p.lng; await saveReserve(r); lat.value = p.lat; lng.value = p.lng; toast(`📍 Position enregistrée (±${p.acc} m)`); } catch (e) { toast("⚠️ " + e.message, 5000); }
      } }, "📍 Position actuelle"))));
  }
  app.append(el("div", { class: "card" }, el("div", { class: "row" }, resBadge(r), graviteBadge(r.gravite), el("span", { class: "hint", style: "margin-left:auto" }, `créée le ${frDate(r.created)}${r.createdBy ? " par " + r.createdBy : ""}`)),
    el("div", { style: "margin-top:12px" }, info),
    pos ? el("div", { class: "btns" }, el("a", { href: `https://www.google.com/maps?q=${pos.lat},${pos.lng}`, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "🧭 Ouvrir dans Maps"))) : null));

  /* Actions de statut */
  const acts = el("div", { class: "btns" });
  if (r.statut === "ouverte") acts.append(el("button", { class: "primary", type: "button", onclick: async () => {
    if (!metasOfReserve(r.id, "correction").length) { if (!canAdmin(chantierById(r.chantierId))) return toast("Ajoute d’abord une photo de correction"); if (!confirm("Aucune photo de correction n’a été ajoutée. Marquer quand même la réserve comme traitée ?")) return; }
    setStatut(r, "traitee", "Marquée comme traitée");
  } }, "🔧 Marquer comme traitée"));
  const adm = canAdmin(chantierById(r.chantierId));
  if (r.statut === "traitee" && adm) acts.append(el("button", { class: "primary", type: "button", onclick: () => setStatut(r, "validee", "Validée – réserve levée") }, "✅ Valider et clôturer"),
    el("button", { type: "button", onclick: () => setStatut(r, "ouverte", "Rouverte – correction insuffisante") }, "↩️ Rouvrir"));
  if (r.statut === "validee" && adm) acts.append(el("button", { type: "button", onclick: () => setStatut(r, "ouverte", "Rouverte") }, "↩️ Rouvrir la réserve"));
  app.append(el("div", { class: "card" }, el("h2", {}, "Suivi"), acts,
    el("p", { class: "hint" }, "L’installateur traite la réserve (photo de correction) ; le contrôleur la valide. Tout le monde voit l’état en direct.")));

  /* Photos */
  for (const [phase, title] of [["constat", "📷 Photos du constat"], ["correction", "🔧 Photos de la correction"]]) {
    const ms = metasOfReserve(r.id, phase);
    const cam = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addReservePhotos(r, c, phase, f); } });
    const gal = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addReservePhotos(r, c, phase, f); } });
    app.append(el("div", { class: "card" }, el("h2", {}, title),
      el("div", { class: "photos" }, ...ms.map((m) => photoThumb(m, `${r.code} · ${phase} · ${frDate(m.date)}${m.auteur ? " · " + m.auteur : ""}`, async () => {
        if (!confirm("Supprimer cette photo ?")) return; await deletePhoto(m); refreshView();
      }))),
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => cam.click() }, "📷 Prendre une photo"), el("button", { type: "button", class: "small", onclick: () => gal.click() }, "🖼️ Galerie"), cam, gal)));
  }

  /* Historique */
  const hist = Object.entries(r.histo || {}).map(([id, h]) => ({ id, ...h })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
  app.append(el("div", { class: "card" }, el("h2", {}, "Historique"),
    hist.length ? el("div", { class: "histo" }, ...hist.map((h) => el("div", { class: "hl" }, el("b", {}, h.action), el("span", { class: "hint" }, ` — ${frDate(h.date)} · ${h.auteur}`), h.comment ? el("div", {}, h.comment) : null)))
      : el("p", { class: "hint" }, "Aucun événement."),
    el("div", { class: "btns" }, el("button", { class: "danger", type: "button", onclick: async () => {
      if (!confirm(`Supprimer définitivement la réserve ${r.code} et ses photos ?`)) return;
      await withBusy(async () => { for (const m of metasOfReserve(r.id)) await deletePhoto(m); await DB.del("reserves", r.id); hooks.remove("reserves", r.id); reserves = reserves.filter((x) => x.id !== r.id); }, "Suppression…");
      refreshOutbox(); toast("Réserve supprimée"); if (host) host._nav.back(r.poleId); else go(`#/c/${c.id}/reserves`);
    } }, "🗑️ Supprimer la réserve"))));
}
