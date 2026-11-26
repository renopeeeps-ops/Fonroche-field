/* ==========================================================================
   Exports : CSV (avec n° AGL), dossier photographique PDF, structure JSON.
   ========================================================================== */
const baseName = (c) => fileSafe([c.commune, c.nom].filter(Boolean).join(" - ")) || "Chantier";
const blobToDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const photoBlob = (ph) => new Blob([ph.buf], { type: ph.type || "image/jpeg" });

/* ---------- CSV ---------- */
function buildCsv(c) {
  const esc = (v) => { v = v == null ? "" : String(v); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const head = ["Chantier", "Commune", "Client", "Poseur", "Candélabre", "N° AGL", "Latitude", "Longitude", "Avancement (%)", "Statut",
    ...c.etapes.flatMap((st) => [`${st.label} - date`, `${st.label} - photos`]), "Notes"];
  const rows = [head];
  for (const p of polesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }))) {
    const pr = progress(c, p);
    rows.push([c.nom, c.commune, c.client, c.poseur, p.code, p.agl, p.lat, p.lng, pr.pct, STATUS[pr.status],
      ...c.etapes.flatMap((st) => { const s = p.steps[st.id]; return [s && s.date ? frDate(s.date) : "", s ? s.photoIds.length : 0]; }), p.notes]);
  }
  return "﻿" + rows.map((r) => r.map(esc).join(";")).join("\r\n");
}
async function exportCsv(c) {
  const blob = new Blob([buildCsv(c)], { type: "text/csv;charset=utf-8" });
  const name = `Suivi - ${baseName(c)}.csv`;
  download(blob, name);
  if (await enqueueFile(c, "csv", name, blob, "text/csv")) toast(navigator.onLine ? "☁️ CSV mis en file d’envoi vers Drive" : "📴 CSV gardé, envoi au retour du réseau");
  else toast("CSV téléchargé");
  autoFlush();
}

/* ---------- Dossier photographique PDF ---------- */
async function buildDossierPdf(c, setMsg) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const PW = 210, PH = 297, M = 12, CW = PW - 2 * M;
  const ORANGE = [232, 128, 26], INK = [31, 41, 51], GREY = [107, 114, 128];
  const ps = polesOf(c.id).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  const st = chantierStats(c);

  /* --- Page de garde + tableau de synthèse --- */
  let y = M;
  try { doc.addImage(window.LOGO_DATA, "PNG", M, y, 34, 34 * 345 / 480); } catch {}
  doc.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK).text("Dossier photographique", M + 42, y + 9);
  doc.setFontSize(12).setTextColor(...ORANGE).text(c.nom || "Chantier", M + 42, y + 16);
  doc.setFont("helvetica", "normal").setFontSize(9.5).setTextColor(...GREY);
  const info = [["Commune", c.commune], ["Client", c.client], ["Poseur / entreprise", c.poseur],
    ["Période", [c.debut && frDate(c.debut), c.fin && frDate(c.fin)].filter(Boolean).join(" → ")], ["Édité le", frDate(today())]];
  let iy = y + 22;
  for (const [k, v] of info) if (v) { doc.text(`${k} : ${v}`, M + 42, iy); iy += 4.8; }
  y = Math.max(y + 34 * 345 / 480, iy) + 6;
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
    doc.setFont("helvetica", "normal").text(p.agl || "—", M + cols[0].w + 2, y + 4.2);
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
    const photos = await DB.by("photos", "poleId", p.id);
    const byId = new Map(photos.map((x) => [x.id, x]));
    for (let off = 0; off < Math.max(c.etapes.length, 1); off += perPage) {
      doc.addPage(); y = M;
      doc.setFillColor(...ORANGE).rect(0, 0, PW, 3, "F");
      doc.setFont("helvetica", "bold").setFontSize(16).setTextColor(...INK).text(p.code, M, y + 7);
      doc.setFontSize(10).setTextColor(...GREY).setFont("helvetica", "normal")
        .text(`${c.nom || ""}${c.commune ? " · " + c.commune : ""}`, M, y + 12.5);
      if (p.agl) doc.setFont("courier", "bold").setFontSize(11).setTextColor(...INK).text(p.agl, PW - M, y + 7, { align: "right" });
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
            const small = await compressPhoto(photoBlob(ph), CONFIG.pdfPhotoPx, 0.75);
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
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...GREY).text(`Page ${i} / ${n}`, PW - M, PH - 6, { align: "right" }); }
  return doc.output("blob");
}
async function exportPdf(c) {
  try {
    const blob = await withBusy((set) => buildDossierPdf(c, set), "Génération du dossier PDF…");
    const name = `Dossier photo - ${baseName(c)}.pdf`;
    download(blob, name);
    if (await enqueueFile(c, "pdf", name, blob, "application/pdf")) toast(navigator.onLine ? "☁️ PDF mis en file d’envoi vers Drive" : "📴 PDF gardé, envoi au retour du réseau");
    else toast("PDF téléchargé");
    autoFlush();
  } catch (e) { console.error(e); toast("⚠️ Erreur lors de la génération du PDF"); }
}

/* ---------- Structure du chantier (JSON, sans les photos) ---------- */
function exportStructure(c) {
  const data = { app: "suivi-chantier", version: 1,
    chantier: { nom: c.nom, client: c.client, commune: c.commune, poseur: c.poseur, debut: c.debut, fin: c.fin, prevu: c.prevu,
      etapes: c.etapes.map(({ label, hint, photoRequired, kind }) => ({ label, hint, photoRequired, kind })) },
    candelabres: polesOf(c.id).map((p) => ({ code: p.code, agl: p.agl, lat: p.lat, lng: p.lng, notes: p.notes })) };
  download(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }), `Structure - ${baseName(c)}.json`);
}
async function importStructure(file) {
  const data = JSON.parse(await file.text());
  if (!data || data.app !== "suivi-chantier" || !data.chantier) throw new Error("fichier non reconnu");
  const c = Object.assign(newChantier(), data.chantier, { id: uid(), drive: { folderName: "", files: {} }, created: Date.now() });
  c.etapes = (data.chantier.etapes || CONFIG.etapes).map((e) => ({ id: uid(), label: e.label, hint: e.hint || "", photoRequired: e.photoRequired !== false, ...(e.kind ? { kind: e.kind } : {}) }));
  await saveChantier(c); chantiers.push(c);
  for (const x of data.candelabres || []) { const p = Object.assign(newPole(c.id, x.code), { agl: x.agl || "", lat: x.lat ?? "", lng: x.lng ?? "", notes: x.notes || "" }); await savePole(p); poles.push(p); }
  return c;
}
