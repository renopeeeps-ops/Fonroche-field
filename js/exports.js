const trCsv = (v) => (typeof v === "string" && I18N.lang !== "fr" && DICT[v] ? t(v) : v);
/* ==========================================================================
   Exports : CSV (avec n° AGL), dossier photographique PDF, structure JSON.
   ========================================================================== */
const baseName = (c) => fileSafe([c.commune, c.nom].filter(Boolean).join(" - ")) || "Chantier";
const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const photoBlob = (ph) => new Blob([ph.buf], { type: ph.type || "image/jpeg" });

/* ---------- CSV ---------- */
const polesSel = (c, ids) => polesOf(c.id).filter((p) => !ids || ids.has(p.id));
const resSel = (c, ids) => reservesOf(c.id).filter((r) => !ids || (r.poleId && ids.has(r.poleId)));
const selTag = (ids) => (ids ? ` - sélection ${ids.size} points` : "");
function buildCsv(c, ids) {
  const esc = (v) => { v = v == null ? "" : String(v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const head = ["Chantier", "Commune", "Client", "Installateur", "Candélabre", "Gamme", "Taille / modèle", "Variante", "Option", "N° chantier", "N° AGL", "Source AGL", "N° AGL 2 (VD)", "Gateway prévue", "N° GW (EUI)", "Source GW", "Affecté à", ...fieldDefs(c).map((f) => f.label), "Latitude", "Longitude", "Avancement (%)", "Statut",
    ...allSteps(c).flatMap((st) => [`${st.label} - date`, `${st.label} - photos`]), "Réserves ouvertes", "Réserves (total)", "Notes"];
  const rows = [head];
  for (const p of polesSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))) {
    const pr = progress(c, p);
    rows.push([c.nom, c.commune, c.client, c.poseur, p.code, p.gamme || "", p.taille || "", p.variante ? "." + p.variante : "", String(p.variante) === "1" && !isSky(p.gamme) ? "SC" : [p.option, p.sens].filter(Boolean).join(" "), p.num || "", p.agl, p.agl ? p.aglSrc || "" : "", p.agl2 || "", p.gw ? "Oui" : "Non", p.gwId || "", p.gwId ? p.gwSrc || "" : "", (p.assign || []).map(userName).concat((p.assignCo || []).map((k) => companyName(k))).join(" + "), ...fieldDefs(c).map((f) => fieldVal(p, f.key)), p.lat, p.lng, pr.pct, STATUS[pr.status],
      ...allSteps(c).flatMap((st) => { if ((st.kind === "gw" && !p.gw) || (st.kind === "qr2" && !isVD(p))) return ["", ""]; const s = p.steps[st.id]; return [s && s.date ? frDate(s.date) : "", s ? s.photoIds.length : 0]; }),
      reservesOfPole(p.id).filter(isOpenRes).length, reservesOfPole(p.id).length, p.notes]);
  }
  return "﻿" + rows.map((r) => r.map((v) => esc(trCsv(v))).join(";")).join("\r\n");
}
async function exportCsv(c, ids) {
  const blob = new Blob([buildCsv(c, ids)], { type: "text/csv;charset=utf-8" });
  const name = `Suivi - ${baseName(c)}${selTag(ids)}.csv`;
  download(blob, name);
  if (await enqueueFile(c, "csv", name, blob, "text/csv")) toast(navigator.onLine ? "☁️ CSV mis en file d’envoi vers Drive" : "📴 CSV gardé, envoi au retour du réseau");
  else toast("CSV téléchargé");
  autoFlush();
}

const csvEsc = (v) => { v = v == null ? "" : String(v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
function buildReservesCsv(c) {
  const rows = [["Chantier", "Réserve", "Type", "Candélabre / point", "N° AGL", "Gravité", "Statut", "Description", "À reprendre par", "Créée le", "Créée par",
    "Dernière action", "Latitude", "Longitude", "Photos constat", "Photos correction"]];
  for (const r of reservesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))) {
    const pole = r.kind === "candelabre" ? poleById(r.poleId) : null, pos = resPos(r);
    const last = Object.values(r.histo || {}).sort((a, b) => String(b.date).localeCompare(String(a.date)))[0];
    rows.push([c.nom, r.code, r.kind === "candelabre" ? "Candélabre" : "Autre point", resPlace(r), pole ? pole.agl : "", r.gravite, RES_LABEL[r.statut], r.description, resAssignNames(r),
      frDate(r.created), r.createdBy, last ? `${last.action} (${frDate(last.date)}${last.auteur ? ", " + last.auteur : ""})` : "", pos ? pos.lat : "", pos ? pos.lng : "",
      metasOfReserve(r.id, "constat").length, metasOfReserve(r.id, "correction").length]);
  }
  return "\ufeff" + rows.map((r) => r.map((v) => csvEsc(trCsv(v))).join(";")).join("\r\n");
}
async function exportReservesCsv(c) {
  const blob = new Blob([buildReservesCsv(c)], { type: "text/csv;charset=utf-8" });
  const name = `Réserves - ${baseName(c)}.csv`;
  download(blob, name);
  if (await enqueueFile(c, "csv-reserves", name, blob, "text/csv")) toast(navigator.onLine ? "☁️ CSV mis en file d’envoi vers Drive" : "📴 CSV gardé, envoi au retour du réseau"); else toast("CSV des réserves téléchargé");
  autoFlush();
}

/* Export JSON complet : toutes les données du chantier, pour les réutiliser ailleurs (SIG, base de données, autre outil) */
function buildJson(c, ids) {
  const driveUrl = (m) => (m.driveId ? "https://drive.google.com/file/d/" + m.driveId + "/view" : "");
  const photo = (m) => ({ id: m.id, date: m.date, auteur: m.auteur, latitude: m.lat, longitude: m.lng, precision_m: m.acc, drive: driveUrl(m) });
  return {
    app: "suivi-chantier", format: "export-complet", version: 2, exporte_le: nowIso(),
    chantier: { id: c.id, nom: c.nom, client: c.client, commune: c.commune, poseur: c.poseur, debut: c.debut, fin: c.fin, prevu: c.prevu,
      champs: (c.champs || []).map((f) => f.label),
      etapes: c.etapes.map((e, i) => ({ ordre: i + 1, id: e.id, nom: e.label, aide: e.hint || "", photo_obligatoire: e.photoRequired !== false, lecture_qr: e.kind === "qr" })),
      dossier_drive: (c.drive && c.drive.folderUrl) || "" },
    candelabres: polesSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true })).map((p) => {
      const pr = progress(c, p);
      return { id: p.id, code: p.code, numero_agl: p.agl, numero_agl_2: p.agl2 || "", source_agl: p.agl ? p.aglSrc || "" : "", gateway_prevue: !!p.gw, numero_gw: p.gwId || "", source_gw: p.gwId ? p.gwSrc || "" : "", modele: p.modele || "", champs: Object.fromEntries((c.champs || []).map((f) => [f.label, fieldVal(p, f.key)])), latitude: p.lat, longitude: p.lng, avancement_pct: pr.pct, statut: STATUS[pr.status], notes: p.notes,
        etapes: stepsOf(c, p).map((e) => { const s = p.steps[e.id]; return { etape: e.label, realisee: stepDone(p, e), date: s && s.date || "", auteur: s && s.auteur || "", commentaire: s && s.comment || "",
          photos: pmetas.filter((m) => m.poleId === p.id && m.stepId === e.id && !m.reserveId).sort(byDate).map(photo) }; }),
        reserves: reservesOfPole(p.id).map((r) => r.code) };
    }),
    reserves: resSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true })).map((r) => {
      const pos = resPos(r), pole = r.kind === "candelabre" ? poleById(r.poleId) : null;
      return { id: r.id, code: r.code, type: r.kind === "candelabre" ? "candelabre" : "autre_point", candelabre: pole ? pole.code : "", numero_agl: pole ? pole.agl : "", intitule: r.titre,
        description: r.description, gravite: r.gravite, statut: r.statut, a_reprendre_par: resAssignNames(r), a_reprendre_par_ids: { personnes: r.assign || [], entreprises: r.assignCo || [] }, cree_le: new Date(r.created).toISOString(), cree_par: r.createdBy,
        latitude: pos ? pos.lat : "", longitude: pos ? pos.lng : "",
        photos_constat: metasOfReserve(r.id, "constat").map(photo), photos_correction: metasOfReserve(r.id, "correction").map(photo),
        historique: Object.values(r.histo || {}).sort((a, b) => String(a.date).localeCompare(String(b.date))) };
    }),
  };
}
async function exportJson(c, ids) {
  const blob = new Blob([JSON.stringify(buildJson(c, ids), null, 1)], { type: "application/json" });
  const name = `Export complet - ${baseName(c)}${selTag(ids)}.json`;
  download(blob, name);
  if (await enqueueFile(c, "json", name, blob, "application/json")) toast(navigator.onLine ? "☁️ JSON mis en file d’envoi vers Drive" : "📴 JSON gardé, envoi au retour du réseau"); else toast("Export JSON téléchargé");
  autoFlush();
}

/* Logo du client : n'importe quel format image ou PDF -> PNG (400 px max) */
async function logoFromFile(f) {
  let src;
  if (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) {
    if (!window.pdfjsLib) await new Promise((ok, ko) => { const s = document.createElement("script"); s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js"; s.onload = ok; s.onerror = () => ko(new Error("lecture PDF indisponible hors connexion")); document.head.append(s); });
    pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
    const pg = await pdf.getPage(1), vp0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 800 / Math.max(vp0.width, vp0.height) });
    src = document.createElement("canvas"); src.width = vp.width; src.height = vp.height;
    await pg.render({ canvasContext: src.getContext("2d"), viewport: vp }).promise;
  } else {
    const url = URL.createObjectURL(f);
    try { src = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ko(new Error("format d’image non pris en charge par ce navigateur")); i.src = url; }); }
    finally { setTimeout(() => URL.revokeObjectURL(url), 5000); }
  }
  let w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  if (!w || !h) { w = 400; h = 200; }
  const k = Math.min(1, 400 / Math.max(w, h)), cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  cv.getContext("2d").drawImage(src, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/png");
}
/* place le logo client dans la boîte (x,y,maxW,maxH), aligné à droite si right */
function drawClientLogo(doc, c, x, y, maxW, maxH, right) {
  if (!c.logoClient) return;
  try {
    const p = doc.getImageProperties(c.logoClient), r = Math.min(maxW / p.width, maxH / p.height), w = p.width * r, h = p.height * r;
    doc.addImage(c.logoClient, "PNG", right ? x + maxW - w : x, y + (maxH - h) / 2, w, h);
  } catch {}
}

/* ---------- Dossier photographique PDF ---------- */
async function buildDossierPdf(c, setMsg, ids) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const PW = 210, PH = 297, M = 12, CW = PW - 2 * M;
  const ORANGE = [232, 128, 26], INK = [31, 41, 51], GREY = [107, 114, 128];
  const ps = polesSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  const st = chantierStats(c);

  /* --- Page de garde + tableau de synthèse --- */
  let y = M;
  try { doc.addImage(window.LOGO_DATA, "PNG", M, y, 34, 34 * 434 / 600); } catch {}
  doc.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK).text("Dossier photographique", M + 42, y + 9);
  doc.setFontSize(12).setTextColor(...ORANGE).text(c.nom || "Chantier", M + 42, y + 16);
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...GREY);
  const info = [["Commune", c.commune], ["Client", c.client], ["Installateur / entreprise", c.poseur],
    ["Période", [c.debut && frDate(c.debut), c.fin && frDate(c.fin)].filter(Boolean).join(" → ")], ["Édité le", frDate(today())]];
  drawClientLogo(doc, c, PW - M - 45, y, 45, 20, true);
  let iy = y + 22;
  for (const [k, v] of info) if (v) { doc.text(`${t(k)}${I18N.lang === "fr" ? " " : ""}: ${v}`, M + 42, iy); iy += 4.8; }
  y = Math.max(y + 34 * 434 / 600, iy) + 6;
  doc.setDrawColor(...INK).setLineWidth(0.5).line(M, y, PW - M, y); y += 7;
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK)
    .text(`${st.done} candélabre(s) terminé(s) sur ${st.planned} prévu(s) – avancement global ${st.pct} %`, M, y); y += 8;

  const cols = [{ k: "Candélabre", w: 38 }, { k: "N° AGL", w: 50 }, { k: "Avancement", w: 30 }, { k: "Statut", w: 28 }, { k: "Position GPS", w: 36 }];
  const sc = CW / cols.reduce((a, x) => a + x.w, 0); cols.forEach((x) => (x.w *= sc));
  const thead = () => {
    doc.setFillColor(243, 244, 246).rect(M, y, CW, 7, "F");
    doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(...INK);
    let x = M; for (const col of cols) { doc.text(col.k, x + 2, y + 4.8); x += col.w; }
    y += 8;
  };
  thead();
  for (const p of ps) {
    if (y > PH - M - 10) { doc.addPage(); y = M; thead(); }
    const pr = progress(c, p);
    doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text(p.code, M + 2, y + 4.2);
    doc.setFont("helvetica", "normal").text((p.agl || "—") + (p.agl2 ? " / " + p.agl2 : ""), M + cols[0].w + 2, y + 4.2);
    doc.text(`${pr.D}/${pr.T} (${pr.pct} %)`, M + cols[0].w + cols[1].w + 2, y + 4.2);
    doc.setTextColor(...(pr.status === 2 ? [46, 158, 91] : pr.status === 1 ? ORANGE : GREY)).text(STATUS[pr.status], M + cols[0].w + cols[1].w + cols[2].w + 2, y + 4.2);
    doc.setTextColor(...GREY).setFontSize(8).text(p.lat !== "" && p.lng !== "" ? `${p.lat}, ${p.lng}` : "—", M + cols[0].w + cols[1].w + cols[2].w + cols[3].w + 2, y + 4.2);
    doc.setDrawColor(230, 232, 236).setLineWidth(0.2).line(M, y + 6.2, PW - M, y + 6.2);
    y += 7;
  }

  /* --- Une page (ou plus) par candélabre : grille de photos par étape --- */
  const cellW = (CW - 6) / 2, cellH = 57, perPage = 8;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i], pr = progress(c, p);
    if (setMsg) setMsg(`Dossier PDF… candélabre ${i + 1}/${ps.length}`);
    const byId = new Map(pmetas.filter((x) => x.poleId === p.id && x.stepId).map((x) => [x.id, x]));
    for (let off = 0; off < Math.max(c.etapes.length, 1); off += perPage) {
      doc.addPage(); y = M;
      doc.setFillColor(...ORANGE).rect(0, 0, PW, 3, "F");
      doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...INK).text(p.code, M, y + 7);
      doc.setFontSize(10).setTextColor(...GREY).setFont("helvetica", "normal")
        .text(`${c.nom || ""}${c.commune ? " · " + c.commune : ""}`, M, y + 12.5);
      if (p.agl) doc.setFont("courier", "bold").setFontSize(11).setTextColor(...INK).text(p.agl + (p.agl2 ? " / " + p.agl2 : ""), PW - M, y + 7, { align: "right" });
      doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY)
        .text(`${STATUS[pr.status]} – ${pr.D}/${pr.T} étapes${p.lat !== "" && p.lng !== "" ? " · " + p.lat + ", " + p.lng : ""}`, PW - M, y + 12.5, { align: "right" });
      y += 18;
      const slice = c.etapes.slice(off, off + perPage);
      for (let k = 0; k < slice.length; k++) {
        const step = slice[k], s = p.steps[step.id];
        const x = M + (k % 2) * (cellW + 6), cy = y + Math.floor(k / 2) * (cellH + 4);
        doc.setDrawColor(226, 229, 234).setLineWidth(0.2).rect(x, cy, cellW, cellH);
        doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text(`${off + k + 1}. ${step.label}`, x + 2, cy + 4.5);
        const ph = s && s.photoIds.length ? byId.get(s.photoIds[0]) : null;
        if (ph) {
          try {
            const src = await getPhotoBlob(ph, false);
            if (!src) throw new Error("photo non chargée");
            const small = await compressPhoto(src, CONFIG.pdfPhotoPx, 0.75);
            const maxW = cellW - 4, maxH = cellH - 15;
            const r = Math.min(maxW / small.w, maxH / small.h), w = small.w * r, h = small.h * r;
            doc.addImage(await blobToDataUrl(small.blob), "JPEG", x + 2 + (maxW - w) / 2, cy + 6.5 + (maxH - h) / 2, w, h);
          } catch {}
          const extra = s.photoIds.length > 1 ? ` (+${s.photoIds.length - 1} photo${s.photoIds.length > 2 ? "s" : ""})` : "";
          doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(...GREY)
            .text(`${frDate(s.date)}${s.auteur ? " · " + s.auteur : ""}${extra}`, x + 2, cy + cellH - 2.2, { maxWidth: cellW - 4 });
        } else {
          doc.setFillColor(245, 246, 248).rect(x + 2, cy + 6.5, cellW - 4, cellH - 15, "F");
          doc.setFont("helvetica", "italic").setFontSize(9).setTextColor(...GREY)
            .text(stepDone(p, step) ? "Réalisé (sans photo)" : "Pas de photo", x + cellW / 2, cy + cellH / 2 + 1, { align: "center" });
        }
      }
      if (p.notes && off === 0) {
        doc.setFont("helvetica", "italic").setFontSize(8.5).setTextColor(...GREY)
          .text(doc.splitTextToSize("Notes : " + p.notes, CW).slice(0, 2), M, PH - M - 4);
      }
    }
  }
  /* --- Réserves : tableau puis une page par réserve --- */
  const rs = resSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  if (rs.length) {
    doc.addPage(); y = M; doc.setFillColor(192, 57, 43).rect(0, 0, PW, 3, "F");
    doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...INK).text("Réserves", M, y + 7);
    doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...GREY).text(`${rs.filter(isOpenRes).length} à lever sur ${rs.length}`, M, y + 13); y += 20;
    for (const r of rs) {
      if (y > PH - M - 12) { doc.addPage(); y = M; }
      const col = r.statut === "validee" ? [46, 158, 91] : r.statut === "traitee" ? ORANGE : [192, 57, 43];
      doc.setFont("helvetica", "bold").setFontSize(9).setTextColor(...INK).text(`${r.code}  ${resPlace(r)}`.slice(0, 60), M, y + 4);
      doc.setTextColor(...col).text(RES_LABEL[r.statut], PW - M, y + 4, { align: "right" });
      doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY).text(doc.splitTextToSize(`${r.gravite} – ${r.description || ""}`, CW).slice(0, 2), M, y + 8.5);
      doc.setDrawColor(230, 232, 236).setLineWidth(0.2).line(M, y + 15, PW - M, y + 15); y += 17;
    }
    for (let i = 0; i < rs.length; i++) {
      const r = rs[i]; if (setMsg) setMsg(`Dossier PDF… réserve ${i + 1}/${rs.length}`);
      doc.addPage(); y = M; doc.setFillColor(192, 57, 43).rect(0, 0, PW, 3, "F");
      doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...INK).text(`${r.code} – ${resPlace(r)}`.slice(0, 55), M, y + 7);
      doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...GREY).text(`${c.nom || ""}${c.commune ? " · " + c.commune : ""}`, M, y + 12.5);
      doc.setFont("helvetica", "bold").text(`${RES_LABEL[r.statut]} · ${r.gravite}`, PW - M, y + 7, { align: "right" });
      y += 18; doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...INK);
      const lines = doc.splitTextToSize(r.description || "(sans description)", CW).slice(0, 6); doc.text(lines, M, y); y += lines.length * 4.6 + 3;
      if (resAssignNames(r)) { doc.setFontSize(9).setTextColor(...GREY).text(`À reprendre par : ${resAssignNames(r)}`, M, y); y += 6; }
      for (const [phase, title] of [["constat", "Constat"], ["correction", "Correction"]]) {
        const ms = metasOfReserve(r.id, phase).slice(0, 3);
        doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...INK).text(title, M, y + 4); y += 6;
        const w = (CW - 8) / 3, h = 58;
        if (!ms.length) { doc.setFont("helvetica", "italic").setFontSize(9).setTextColor(...GREY).text("Pas de photo", M, y + 4); y += 10; continue; }
        for (let k = 0; k < ms.length; k++) {
          try {
            const src = await getPhotoBlob(ms[k], false); if (!src) throw new Error("x");
            const small = await compressPhoto(src, CONFIG.pdfPhotoPx, 0.75), q = Math.min(w / small.w, h / small.h);
            doc.addImage(await blobToDataUrl(small.blob), "JPEG", M + k * (w + 4), y, small.w * q, small.h * q);
          } catch { doc.setFillColor(245, 246, 248).rect(M + k * (w + 4), y, w, h, "F"); doc.setFontSize(8).setTextColor(...GREY).text("Photo non chargée", M + k * (w + 4) + 3, y + 8); }
        }
        y += h + 6;
      }
      const hs = Object.values(r.histo || {}).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...INK).text("Historique", M, y + 4); y += 7;
      doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY);
      for (const h2 of hs.slice(-6)) { const t = doc.splitTextToSize(`${frDate(h2.date)} · ${h2.auteur} – ${h2.action}${h2.comment ? " : " + h2.comment : ""}`, CW).slice(0, 2); if (y > PH - M - 8) break; doc.text(t, M, y); y += t.length * 4 + 1; }
    }
  }
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY).text(`Page ${i} / ${n}`, PW - M, PH - 6, { align: "right" }); }
  return doc.output("blob");
}
async function exportPdf(c, ids) {
  try {
    if (driveEnabled() && navigator.onLine) { // photos prises par un collègue : on les récupère depuis Drive (une confirmation Google peut s'ouvrir)
      let miss = 0; for (const m of pmetas.filter((x) => x.chantierId === c.id && x.driveId)) { const r = await DB.get("photos", m.id); if (!r || !r.buf) miss++; }
      if (miss) { try { await getDriveToken(true); } catch (e) { toast("⚠️ Google non confirmé : les photos des collègues seront absentes du PDF", 5000); } }
    }
    const blob = await withBusy((set) => buildDossierPdf(c, set, ids), "Génération du dossier PDF…");
    const name = `Dossier photo - ${baseName(c)}${selTag(ids)}.pdf`;
    download(blob, name);
    if (await enqueueFile(c, "pdf", name, blob, "application/pdf")) toast(navigator.onLine ? "☁️ PDF mis en file d’envoi vers Drive" : "📴 PDF gardé, envoi au retour du réseau");
    else toast("PDF téléchargé");
    autoFlush();
  } catch (e) { console.error(e); toast("⚠️ Erreur lors de la génération du PDF"); }
}

/* ---------- Structure du chantier (JSON, sans les photos) ---------- */
function exportStructure(c) {
  const data = { app: "suivi-chantier", version: 1,
    chantier: { nom: c.nom, client: c.client, commune: c.commune, poseur: c.poseur, debut: c.debut, fin: c.fin, prevu: c.prevu, champs: c.champs || [], idOpts: c.idOpts || {},
      etapes: c.etapes.map(({ label, hint, photoRequired, kind }) => ({ label, hint, photoRequired, kind })) },
    candelabres: polesOf(c.id).map((p) => ({ code: p.code, gamme: p.gamme || "", taille: p.taille || "", variante: p.variante || "", option: p.option || "", sens: p.sens || "", num: p.num || "", agl: p.agl, gw: !!p.gw, gwId: p.gwId || "", modele: p.modele || "", extra: p.extra || {}, lat: p.lat, lng: p.lng, notes: p.notes })) };
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `Structure - ${baseName(c)}.json`);
}
async function importStructure(file) {
  const data = JSON.parse(await file.text());
  if (!data || data.app !== "suivi-chantier" || !data.chantier) throw new Error("fichier non reconnu");
  const c = Object.assign(newChantier(), data.chantier, { id: uid(), drive: { folderName: "", files: {} }, created: Date.now() });
  c.etapes = (data.chantier.etapes || CONFIG.etapes).map((e) => ({ id: uid(), label: e.label, hint: e.hint || "", photoRequired: e.photoRequired !== false, ...(e.kind ? { kind: e.kind } : {}) }));
  c.members = {}; c.memberIds = []; claimChantier(c);
  await saveChantier(c); chantiers.push(c);
  for (const x of data.candelabres || []) { const p = Object.assign(newPole(c.id, x.code), { gamme: x.gamme || "", taille: x.taille || "", variante: x.variante || "", option: x.option || "", sens: x.sens || "", num: x.num || nextNum(c.id), agl: x.agl || "", gw: !!x.gw, gwId: x.gwId || "", modele: x.modele || "", extra: x.extra || {}, lat: x.lat ?? "", lng: x.lng ?? "", notes: x.notes || "" }); await savePole(p); poles.push(p); }
  return c;
}
