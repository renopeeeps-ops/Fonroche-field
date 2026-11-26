/* ==========================================================================
   Interface : accueil, chantier (carte / liste / infos), fiche candélabre, réglages.
   Navigation par adresse (#/ , #/c/<id>/map|list|infos , #/p/<id> , #/me) : le bouton « retour » du téléphone fonctionne.
   ========================================================================== */
let map = null, objectUrls = [], lastTab = {}, listFilter = "all", listQuery = "";
const hasPos = (p) => p.lat !== "" && p.lng !== "" && !isNaN(+p.lat) && !isNaN(+p.lng);

function cleanup() {
  if (map) { map.remove(); map = null; }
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
  cleanup();
  const parts = location.hash.replace(/^#\/?/, "").split("/");
  const app = $("#app"); app.replaceChildren();
  try {
    if (parts[0] === "c" && chantierById(parts[1])) return viewChantier(chantierById(parts[1]), parts[2] || "map");
    if (parts[0] === "p" && poleById(parts[1])) return await viewPole(poleById(parts[1]));
    if (parts[0] === "me") return viewMe();
    return viewHome();
  } catch (e) { console.error(e); app.append(el("div", { class: "card" }, "Erreur d’affichage : " + e.message)); }
}
window.addEventListener("hashchange", route);

const bar = (pct) => el("div", { class: "bar" + (pct === 100 ? " done" : "") }, el("i", { style: `width:${pct}%` }));

/* =============================== ACCUEIL =============================== */
function viewHome() {
  setHeader("Suivi chantier", "Mes chantiers", "");
  const app = $("#app");
  const fileIn = el("input", { type: "file", accept: "application/json,.json", hidden: true, onchange: async (e) => {
    const f = e.target.files[0]; e.target.value = ""; if (!f) return;
    try { const c = await importStructure(f); toast("Chantier importé ✔"); go(`#/c/${c.id}/list`); } catch (err) { console.error(err); toast("⚠️ Fichier non reconnu"); }
  } });
  app.append(el("div", { class: "btns" },
    el("button", { class: "primary", type: "button", onclick: async () => {
      const c = newChantier(); await saveChantier(c); chantiers.push(c); go(`#/c/${c.id}/infos`);
    } }, "＋ Nouveau chantier"),
    el("button", { type: "button", onclick: () => fileIn.click() }, "⬆️ Importer une structure (JSON)"), fileIn));
  if (!chantiers.length) {
    app.append(el("div", { class: "card empty" }, el("p", {}, "Aucun chantier pour l’instant."),
      el("p", { class: "hint" }, "Crée un chantier, ajoute ses candélabres, puis prends les photos de chaque étape de pose.")));
    return;
  }
  for (const c of [...chantiers].sort((a, b) => b.updated - a.updated)) {
    const s = chantierStats(c);
    app.append(el("a", { class: "card ch-card", href: `#/c/${c.id}/map` },
      el("h3", {}, c.nom || "Chantier sans nom"),
      el("div", { class: "hint" }, [c.commune, c.client, c.poseur].filter(Boolean).join(" · ") || "—"),
      bar(s.pct),
      el("div", { class: "ch-meta" }, el("span", {}, `${s.done}/${s.planned} candélabres terminés`), el("span", {}, `${s.started} en cours · ${s.pct} %`))));
  }
}

/* =============================== CHANTIER =============================== */
function viewChantier(c, tab) {
  lastTab[c.id] = tab === "infos" ? lastTab[c.id] || "map" : tab;
  const s = chantierStats(c);
  setHeader(c.nom || "Chantier sans nom", `${c.commune ? c.commune + " · " : ""}${s.done}/${s.planned} terminés · ${s.pct} %`, "#/");
  const app = $("#app");
  app.append(el("nav", { class: "tabs" },
    ...[["map", "🗺️ Carte"], ["list", "📋 Liste"], ["infos", "⚙️ Chantier"]].map(([k, l]) => el("a", { href: `#/c/${c.id}/${k}`, class: tab === k ? "on" : "" }, l))));
  if (tab === "list") return viewList(c);
  if (tab === "infos") return viewInfos(c);
  return viewMap(c);
}

/* ---- Carte ---- */
function viewMap(c) {
  const app = $("#app"), ps = polesOf(c.id), withPos = ps.filter(hasPos);
  const legend = el("div", { class: "legend" },
    el("span", {}, el("i", { class: "dot s0" }), "À faire"), el("span", {}, el("i", { class: "dot s1" }), "En cours"), el("span", {}, el("i", { class: "dot s2" }), "Terminé"),
    el("span", {}, `${withPos.length}/${ps.length} positionnés`));
  let sat = false, me = null, plan, img;
  const tools = el("div", { class: "maptools" },
    el("button", { class: "primary", type: "button", onclick: async () => {
      try {
        const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
        const p = newPole(c.id, nextCode(c.id)); p.lat = pos.lat; p.lng = pos.lng;
        await savePole(p); poles.push(p); toast(`Candélabre ${p.code} créé à ta position (±${pos.acc} m)`); go(`#/p/${p.id}`);
      } catch (e) { toast("⚠️ " + e.message, 5000); }
    } }, "＋ Candélabre ici"),
    el("button", { type: "button", onclick: async () => {
      try {
        const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
        if (me) me.remove(); me = L.circleMarker([pos.lat, pos.lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#2563eb", fillOpacity: 1 }).addTo(map);
        map.setView([pos.lat, pos.lng], Math.max(map.getZoom(), 18));
      } catch (e) { toast("⚠️ " + e.message, 5000); }
    } }, "📍 Ma position"),
    el("button", { type: "button", onclick: (e) => {
      sat = !sat; if (sat) { map.removeLayer(plan); img.addTo(map); } else { map.removeLayer(img); plan.addTo(map); }
      e.target.textContent = sat ? "🗺️ Plan" : "🛰️ Satellite";
    } }, "🛰️ Satellite"));
  app.append(el("div", { class: "card" }, tools, el("div", { class: "mapwrap" }, el("div", { id: "map" })), legend,
    ps.length - withPos.length ? el("p", { class: "hint" }, `${ps.length - withPos.length} candélabre(s) sans position : ouvre-les depuis la liste pour les positionner.`) : null));

  map = L.map("map", { zoomControl: true, attributionControl: true }).setView([46.6, 2.4], 6);
  plan = L.tileLayer(CONFIG.tilesPlan, { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map);
  img = L.tileLayer(CONFIG.tilesSat, { maxZoom: 19, attribution: "Imagerie © Esri" });
  const pts = [];
  for (const p of withPos) {
    const pr = progress(c, p), m = p.code.match(/(\d+)$/), short = m ? m[1].slice(-3) : p.code.slice(0, 3);
    L.marker([+p.lat, +p.lng], { icon: L.divIcon({ className: "", html: `<div class="pin s${pr.status}">${short}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] }) })
      .addTo(map).bindTooltip(`${p.code}${p.agl ? " · " + p.agl : ""} — ${pr.pct} %`).on("click", () => go(`#/p/${p.id}`));
    pts.push([+p.lat, +p.lng]);
  }
  if (pts.length) map.fitBounds(pts, { padding: [40, 40], maxZoom: 18 });
  setTimeout(() => map && map.invalidateSize(), 80);
}

/* ---- Liste ---- */
function viewList(c) {
  const app = $("#app"), holder = el("div");
  const draw = () => {
    holder.replaceChildren();
    const q = listQuery.trim().toLowerCase();
    const rows = polesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))
      .map((p) => ({ p, pr: progress(c, p) }))
      .filter(({ p, pr }) => (listFilter === "all" || pr.status === +listFilter) && (!q || (p.code + " " + p.agl).toLowerCase().includes(q)));
    if (!rows.length) holder.append(el("p", { class: "empty" }, "Aucun candélabre."));
    for (const { p, pr } of rows) {
      holder.append(el("a", { class: "pole-row", href: `#/p/${p.id}` }, el("i", { class: `dot s${pr.status}` }),
        el("div", {}, el("div", { class: "code" }, p.code, p.agl ? el("span", { class: "agl" }, "  " + p.agl) : null),
          el("div", { class: "meta" }, `${pr.D}/${pr.T} étapes${hasPos(p) ? "" : " · sans position"}`)),
        el("div", { class: "pct" }, pr.pct + " %")));
    }
  };
  const chips = el("div", { class: "chips" }, ...[["all", "Tous"], ["0", "À faire"], ["1", "En cours"], ["2", "Terminés"]].map(([k, l]) =>
    el("button", { type: "button", class: "chip" + (listFilter === k ? " on" : ""), onclick: (e) => {
      listFilter = k; chips.querySelectorAll(".chip").forEach((b) => b.classList.remove("on")); e.target.classList.add("on"); draw();
    } }, l)));
  app.append(el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: async () => {
    const p = newPole(c.id, nextCode(c.id)); await savePole(p); poles.push(p); go(`#/p/${p.id}`);
  } }, "＋ Ajouter un candélabre")),
    el("input", { type: "search", placeholder: "Rechercher un code ou un n° AGL…", value: listQuery, oninput: (e) => { listQuery = e.target.value; draw(); } }),
    chips, holder);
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
      field("Nom de l’opération", "nom", "text", { placeholder: "ex. Opération 2026 – Pont-du-Casse" }), field("Client", "client"), field("Commune", "commune"),
      field("Poseur / entreprise titulaire", "poseur"), field("Début prévisionnel", "debut", "date"), field("Fin prévisionnelle", "fin", "date"),
      field("Nombre de candélabres à installer", "prevu", "number", { min: 0, inputmode: "numeric" }))));

  /* Création en série */
  const pre = el("input", { type: "text", value: CONFIG.codePrefix }), cnt = el("input", { type: "number", min: 1, max: 500, value: 10, inputmode: "numeric" });
  app.append(el("div", { class: "card" }, el("h2", {}, "Créer des candélabres en série"),
    el("p", { class: "hint" }, "Ils seront créés sans position : tu les placeras sur le terrain (bouton « Position actuelle » de chaque fiche) ou les ajouteras directement depuis la carte."),
    el("div", { class: "grid" }, el("label", {}, "Préfixe du code", pre), el("label", {}, "Nombre à créer", cnt)),
    el("div", { class: "btns" }, el("button", { class: "primary", type: "button", onclick: async () => {
      const n = Math.min(500, Math.max(1, parseInt(cnt.value) || 0)), prefix = pre.value.trim() || CONFIG.codePrefix;
      for (let i = 0; i < n; i++) { const p = newPole(c.id, nextCode(c.id, prefix)); await savePole(p); poles.push(p); }
      toast(`${n} candélabre(s) créé(s)`); go(`#/c/${c.id}/list`);
    } }, "Créer"))));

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
        el("input", { class: "full", value: st.hint || "", placeholder: "Photo attendue (aide pour le poseur)", oninput: upd("hint") }),
        el("label", { class: "check full" }, el("input", { type: "checkbox", checked: st.photoRequired !== false, onchange: upd("photoRequired") }), "Photo obligatoire pour valider l’étape"),
        st.kind === "qr" ? el("div", { class: "hint full" }, "🔳 Étape QR code : la photo est lue automatiquement pour récupérer le n° AGL.") : null));
    });
  };
  drawSteps();
  app.append(el("div", { class: "card" }, el("h2", {}, "Étapes de pose"),
    el("p", { class: "hint" }, "Ces étapes s’appliquent à tous les candélabres du chantier."), stepsBox,
    el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
      c.etapes.push({ id: uid(), label: "Nouvelle étape", hint: "", photoRequired: true }); await saveChantier(c); drawSteps();
    } }, "＋ Ajouter une étape"))));

  /* Exports */
  const sFile = el("input", { type: "file", hidden: true, accept: "application/json" });
  app.append(el("div", { class: "card" }, el("h2", {}, "Exports"),
    el("div", { class: "btns" },
      el("button", { class: "primary", type: "button", onclick: () => exportCsv(c) }, "📊 Export CSV (avec n° AGL)"),
      el("button", { class: "primary", type: "button", onclick: () => exportPdf(c) }, "🧾 Dossier photo PDF"),
      el("button", { type: "button", onclick: () => exportStructure(c) }, "📤 Structure (JSON)")),
    el("p", { class: "hint" }, "Le CSV s’ouvre dans Excel (séparateur « ; »). Le dossier PDF contient une page par candélabre avec ses photos. La structure (JSON, sans photos) permet de recopier ce chantier sur un autre téléphone via « Importer une structure » sur l’accueil.")));

  /* Drive */
  app.append(el("div", { class: "card" }, el("h2", {}, "☁️ Google Drive"),
    driveEnabled() ? el("div", {},
      el("label", { class: "check" }, el("input", { type: "checkbox", checked: driveWanted(), onchange: (e) => setDriveWanted(e.target.checked) }), "Envoyer automatiquement les photos et exports sur Drive"),
      el("div", { class: "btns" },
        el("button", { type: "button", onclick: async () => {
          const n = await withBusy(() => enqueueUnsentPhotos(c), "Préparation…");
          toast(n ? `${n} photo(s) ajoutée(s) à la file d’envoi` : "Toutes les photos sont déjà sur Drive");
          if (navigator.onLine) manualFlush();
        } }, "☁️ Envoyer toutes les photos maintenant"),
        c.drive && c.drive.folderUrl ? el("a", { href: c.drive.folderUrl, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "📂 Ouvrir le dossier Drive")) : null),
      el("p", { class: "hint" }, `Dossier : ${CONFIG.driveRootFolder} / ${chantierFolderPreview(c)} / <candélabre>`))
      : el("p", { class: "hint" }, "Envoi sur Drive non activé (voir README, étape « Google Drive »).")));

  /* Danger */
  app.append(el("div", { class: "card" }, el("button", { class: "danger", type: "button", onclick: async () => {
    if (!confirm(`Supprimer définitivement le chantier « ${c.nom || "sans nom"} », ses candélabres et leurs photos (sur cet appareil) ?\nLes fichiers déjà envoyés sur Drive ne sont pas supprimés.`)) return;
    await withBusy(async () => {
      await DB.delBy("photos", "chantierId", c.id);
      for (const p of polesOf(c.id)) await DB.del("poles", p.id);
      for (const o of await DB.all("outbox")) if (o.chantierId === c.id) await DB.del("outbox", o.id);
      await DB.del("chantiers", c.id);
      poles = poles.filter((p) => p.chantierId !== c.id); chantiers = chantiers.filter((x) => x.id !== c.id);
    }, "Suppression…");
    refreshOutbox(); toast("Chantier supprimé"); go("#/");
  } }, "🗑️ Supprimer ce chantier")));
}

/* =============================== CANDÉLABRE =============================== */
async function handleQr(p, c, blob) {
  let raw = null;
  try { raw = await decodeQr(blob); } catch {}
  if (raw === null) { toast("QR non lu : saisis le n° AGL à la main (ou reprends la photo plus près, bien à plat)", 5200); return; }
  const agl = extractAgl(raw);
  if (!agl) { toast(`QR lu (« ${raw.slice(0, 40)} ») mais aucun n° AGL trouvé : saisis-le à la main`, 5500); return; }
  const dup = polesOf(c.id).find((x) => x.id !== p.id && x.agl === agl);
  p.agl = agl; await savePole(p);
  toast(dup ? `⚠️ N° ${agl} déjà attribué à ${dup.code}` : `✅ QR lu : ${agl}`, 4800);
}

async function addPhotos(p, c, step, files) {
  if (!files.length) return;
  let auteur = getAuteur();
  if (!auteur) { auteur = (prompt("Ton nom (il sera inscrit sur chaque photo) :") || "").trim(); if (auteur) setAuteur(auteur); }
  await withBusy(async (set) => {
    let i = 0;
    for (const f of files) {
      set(`Traitement de la photo ${++i}/${files.length}…`);
      const posP = getPosQuick();
      let comp; try { comp = await compressPhoto(f); } catch { toast("Image illisible : " + f.name); continue; }
      const pos = await posP;
      const ph = { id: uid(), poleId: p.id, chantierId: c.id, stepId: step.id, buf: await comp.blob.arrayBuffer(), type: "image/jpeg",
        date: nowIso(), auteur, lat: pos ? pos.lat : "", lng: pos ? pos.lng : "", acc: pos ? pos.acc : "" };
      await DB.put("photos", ph);
      const s = stepState(p, step.id); s.photoIds.push(ph.id); s.date = ph.date; s.auteur = auteur;
      if (!hasPos(p) && pos) { p.lat = pos.lat; p.lng = pos.lng; toast("📍 Position du candélabre prise sur la photo", 3000); }
      await savePole(p);
      await enqueuePhoto(c, p, ph);
      if (step.kind === "qr") { set("Lecture du QR code…"); await handleQr(p, c, comp.blob); }
    }
  }, "Traitement de la photo…");
  await rerender();
  autoFlush();
}

async function viewPole(p) {
  const c = chantierById(p.chantierId), app = $("#app");
  const pr = progress(c, p);
  setHeader(p.code, `${c.nom || "Chantier"}${c.commune ? " · " + c.commune : ""}`, `#/c/${c.id}/${lastTab[c.id] || "list"}`);
  const photos = await DB.by("photos", "poleId", p.id);
  const byId = new Map(photos.map((x) => [x.id, x]));
  const urlOf = (ph) => { const u = URL.createObjectURL(new Blob([ph.buf], { type: ph.type })); objectUrls.push(u); return u; };

  /* Identité + position */
  const lat = el("input", { value: p.lat, inputmode: "decimal", placeholder: "Latitude" }), lng = el("input", { value: p.lng, inputmode: "decimal", placeholder: "Longitude" });
  const savePos = async () => {
    const a = parseFloat(String(lat.value).replace(",", ".")), b = parseFloat(String(lng.value).replace(",", "."));
    p.lat = isNaN(a) ? "" : a; p.lng = isNaN(b) ? "" : b; await savePole(p);
  };
  lat.addEventListener("change", savePos); lng.addEventListener("change", savePos);
  app.append(el("div", { class: "card" },
    el("div", { class: "row" }, el("div", { style: "flex:1" }, bar(pr.pct)), el("span", { class: `badge s${pr.status}` }, `${STATUS[pr.status]} · ${pr.D}/${pr.T}`)),
    el("div", { class: "grid", style: "margin-top:12px" },
      el("label", {}, "Code du candélabre", el("input", { value: p.code, onchange: async (e) => {
        const v = e.target.value.trim() || p.code; const dup = polesOf(c.id).find((x) => x.id !== p.id && x.code === v);
        if (dup) toast(`⚠️ Le code ${v} existe déjà`); p.code = v; e.target.value = v; await savePole(p); $("#title").textContent = v;
      } })),
      el("label", {}, "N° AGL (lu sur le QR code)", el("input", { class: "agl", value: p.agl, placeholder: "AGL…", autocapitalize: "characters", onchange: async (e) => {
        p.agl = e.target.value.trim().toUpperCase(); e.target.value = p.agl;
        const dup = p.agl && polesOf(c.id).find((x) => x.id !== p.id && x.agl === p.agl); if (dup) toast(`⚠️ N° déjà attribué à ${dup.code}`);
        await savePole(p);
      } })),
      el("div", { class: "full" }, el("label", {}, "Position GPS"),
        el("div", { class: "row", style: "margin-top:4px" }, lat, lng),
        el("div", { class: "btns" }, el("button", { type: "button", onclick: async () => {
          try {
            const pos = await withBusy(() => getPosFine(), "Recherche de la position…");
            p.lat = pos.lat; p.lng = pos.lng; await savePole(p); lat.value = pos.lat; lng.value = pos.lng; toast(`📍 Position enregistrée (±${pos.acc} m)`);
          } catch (e) { toast("⚠️ " + e.message, 5000); }
        } }, "📍 Position actuelle"),
          hasPos(p) ? el("a", { href: `https://www.google.com/maps?q=${p.lat},${p.lng}`, target: "_blank", rel: "noopener" }, el("button", { type: "button" }, "🧭 Ouvrir dans Maps")) : null)))));

  /* Étapes */
  const stepsBox = el("div", { class: "steps" });
  c.etapes.forEach((st, i) => {
    const s = stepState(p, st.id), done = stepDone(p, st);
    const thumbs = el("div", { class: "photos" }, ...s.photoIds.map((id) => byId.get(id)).filter(Boolean).map((ph) => el("div", { class: "photo", onclick: () => openViewer(urlOf(ph), `${p.code} · ${st.label} · ${frDate(ph.date)}${ph.auteur ? " · " + ph.auteur : ""}${ph.lat !== "" ? " · " + ph.lat + ", " + ph.lng : ""}`) },
      el("img", { src: urlOf(ph), alt: st.label }), ph.lat !== "" ? el("span", { class: "gps" }, "📍") : null,
      el("button", { class: "x", type: "button", "aria-label": "Supprimer la photo", onclick: async (ev) => {
        ev.stopPropagation(); if (!confirm("Supprimer cette photo ?")) return;
        await DB.del("photos", ph.id); await DB.del("outbox", c.id + "|" + ph.id);
        s.photoIds = s.photoIds.filter((x) => x !== ph.id); await savePole(p); rerender();
      } }, "✕"))));
    const camera = el("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addPhotos(p, c, st, f); } });
    const gallery = el("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; addPhotos(p, c, st, f); } });
    stepsBox.append(el("div", { class: "step" + (done ? " done" : "") },
      el("div", { class: "step-head" }, el("div", {}, el("b", {}, `${i + 1}. ${st.label}`), el("div", { class: "step-hint" }, (st.hint || "") + (st.photoRequired === false ? " (photo facultative)" : ""))),
        el("span", { class: `badge s${done ? 2 : 0}` }, done ? "✓ Réalisé" : "À faire")),
      thumbs,
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary small", onclick: () => camera.click() }, "📷 Prendre une photo"),
        el("button", { type: "button", class: "small", onclick: () => gallery.click() }, "🖼️ Galerie"), camera, gallery),
      st.photoRequired === false ? el("label", { class: "check" }, el("input", { type: "checkbox", checked: !!s.checked, onchange: async (e) => { s.checked = e.target.checked; if (s.checked && !s.date) { s.date = nowIso(); s.auteur = getAuteur(); } await savePole(p); rerender(); } }), "Marquer comme réalisé") : null,
      el("textarea", { placeholder: "Commentaire (facultatif)", value: s.comment || "", onchange: async (e) => { s.comment = e.target.value; await savePole(p); } }),
      s.date ? el("div", { class: "step-meta" }, `Dernière mise à jour : ${frDate(s.date)}${s.auteur ? " par " + s.auteur : ""}`) : null));
  });
  app.append(el("h2", {}, "Étapes de pose"), stepsBox);

  /* Notes + suppression */
  app.append(el("div", { class: "card", style: "margin-top:14px" }, el("label", {}, "Notes sur ce candélabre",
    el("textarea", { value: p.notes || "", placeholder: "Remarques, particularités du site…", onchange: async (e) => { p.notes = e.target.value; await savePole(p); } })),
    el("div", { class: "btns" }, el("button", { class: "danger", type: "button", onclick: async () => {
      if (!confirm(`Supprimer le candélabre ${p.code} et ses photos (sur cet appareil) ?`)) return;
      await DB.delBy("photos", "poleId", p.id);
      for (const o of await DB.all("outbox")) if (o.chantierId === c.id && photos.some((x) => x.id === o.photoId)) await DB.del("outbox", o.id);
      await DB.del("poles", p.id); poles = poles.filter((x) => x.id !== p.id); refreshOutbox(); toast("Candélabre supprimé"); go(`#/c/${c.id}/${lastTab[c.id] || "list"}`);
    } }, "🗑️ Supprimer ce candélabre"))));
}

function openViewer(url, caption) {
  const v = el("div", { id: "viewer", onclick: () => v.remove() }, el("button", { type: "button", "aria-label": "Fermer" }, "✕"), el("img", { src: url, alt: "" }), el("p", {}, caption));
  document.body.append(v);
}

/* =============================== PROFIL / RÉGLAGES =============================== */
async function viewMe() {
  setHeader("Mon profil", "Réglages de l’application", "#/");
  const app = $("#app");
  app.append(el("div", { class: "card" }, el("h2", {}, "Qui prend les photos ?"),
    el("label", {}, "Ton nom (inscrit sur chaque photo)", el("input", { value: getAuteur(), placeholder: "ex. Jean Dupont", oninput: (e) => setAuteur(e.target.value.trim()) }))));
  app.append(el("div", { class: "card" }, el("h2", {}, "☁️ Google Drive"),
    driveEnabled() ? el("label", { class: "check" }, el("input", { type: "checkbox", checked: driveWanted(), onchange: (e) => setDriveWanted(e.target.checked) }), "Envoyer automatiquement les photos et exports sur Drive")
      : el("p", { class: "hint" }, "Non activé : renseigne googleClientId dans js/core.js (voir README).")));
  const info = el("p", { class: "hint" }, "Calcul de l’espace utilisé…");
  app.append(el("div", { class: "card" }, el("h2", {}, "Stockage sur cet appareil"), info,
    el("p", { class: "hint" }, "Les chantiers et photos sont enregistrés sur ce téléphone. Ne vide pas les données du site tant que des fichiers sont en attente d’envoi vers Drive. Installe l’appli sur l’écran d’accueil pour un stockage plus durable.")));
  try {
    const e = await navigator.storage.estimate();
    info.textContent = `Utilisé : ${(e.usage / 1048576).toFixed(1)} Mo sur ${(e.quota / 1048576).toFixed(0)} Mo disponibles.`;
  } catch { info.textContent = "Espace utilisé non disponible sur ce navigateur."; }
}

/* =============================== DÉMARRAGE =============================== */
(async function init() {
  try { await loadAll(); } catch (e) { console.error(e); toast("⚠️ Stockage local indisponible : les données ne seront pas conservées"); }
  setAuteur(getAuteur());
  initOffline();
  await route();
  refreshOutbox();
  autoFlush();
})();
