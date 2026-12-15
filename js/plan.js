/* ==========================================================================
   Plan d'implantation PDF (A3 paysage) : planches à l'échelle, fond satellite IGN, quadrillage Lambert-93 en mètres,
   repères des candélabres sélectionnés (ID), planche d'ensemble et tableau de coordonnées.
   - échelle réelle (1/250, 1/500, 1/1000…) : à imprimer à 100 % ; la barre d'échelle permet de vérifier.
   - quadrillage RGF93 / Lambert-93 (EPSG:2154) : un point se repère à 1 m près (5 m ou 10 m de pas aux échelles 1/250 et 1/500).
   ========================================================================== */

/* ---------- Géodésie ---------- */
const GEO = (() => {
  const a = 6378137, f = 1 / 298.257222101, e2 = f * (2 - f), e = Math.sqrt(e2), RAD = Math.PI / 180;
  /* Lambert-93 : parallèles d'échelle 44° et 49°, origine 46°30' N, 3° E, X0 = 700 000 m, Y0 = 6 600 000 m */
  const p1 = 44 * RAD, p2 = 49 * RAD, p0 = 46.5 * RAD, l0 = 3 * RAD, X0 = 700000, Y0 = 6600000;
  const m = (p) => Math.cos(p) / Math.sqrt(1 - e2 * Math.sin(p) ** 2);
  const t = (p) => Math.tan(Math.PI / 4 - p / 2) / Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2);
  const n = Math.log(m(p1) / m(p2)) / Math.log(t(p1) / t(p2));
  const F = m(p1) / (n * Math.pow(t(p1), n)), r0 = a * F * Math.pow(t(p0), n);
  function toL93(lat, lng) {
    const r = a * F * Math.pow(t(lat * RAD), n), th = n * (lng * RAD - l0);
    return { x: X0 + r * Math.sin(th), y: Y0 + r0 - r * Math.cos(th) };
  }
  function fromL93(x, y) {
    const dx = x - X0, dy = r0 - (y - Y0), r = Math.sign(n) * Math.sqrt(dx * dx + dy * dy), th = Math.atan2(dx, dy);
    const tt = Math.pow(r / (a * F), 1 / n);
    let p = Math.PI / 2 - 2 * Math.atan(tt);
    for (let i = 0; i < 8; i++) p = Math.PI / 2 - 2 * Math.atan(tt * Math.pow((1 - e * Math.sin(p)) / (1 + e * Math.sin(p)), e / 2));
    return { lat: p / RAD, lng: (th / n + l0) / RAD };
  }
  const R = 6378137;
  const merc = (lat, lng) => ({ x: R * lng * RAD, y: R * Math.log(Math.tan(Math.PI / 4 + lat * RAD / 2)) });
  const unmerc = (x, y) => ({ lat: (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / RAD, lng: x / R / RAD });
  return { toL93, fromL93, merc, unmerc, R };
})();

/* ---------- Mise en page (A3 paysage, en mm) ---------- */
const PLAN = { PW: 420, PH: 297, FX: 18, FY: 16, FW: 384, FH: 228, DPI: 130 };
const NAVY = [26, 0, 94], ORANGE_P = [232, 128, 26], INK_P = [31, 41, 51], GREY_P = [107, 114, 128];

/* Répartition en planches : on coupe en deux (selon la plus grande dimension) tant que les points ne tiennent pas dans un cadre */
function planSheets(items, S) { // items : [{p, x, y}] en Lambert-93 (m)
  const gw = PLAN.FW * S / 1000 * 0.86, gh = PLAN.FH * S / 1000 * 0.86, out = [];
  const bbox = (a) => ({ x0: Math.min(...a.map((i) => i.x)), x1: Math.max(...a.map((i) => i.x)), y0: Math.min(...a.map((i) => i.y)), y1: Math.max(...a.map((i) => i.y)) });
  (function split(a) {
    const b = bbox(a), w = b.x1 - b.x0, h = b.y1 - b.y0;
    if ((w <= gw && h <= gh) || a.length === 1) { out.push({ items: a, bb: b }); return; }
    const key = w / gw >= h / gh ? "x" : "y", s = [...a].sort((u, v) => u[key] - v[key]);
    let mid = Math.ceil(s.length / 2), best = -1; // coupure dans le plus grand vide entre deux amas (entre 25 % et 75 % des points)
    for (let i = Math.max(1, Math.floor(s.length * 0.25)); i <= Math.min(s.length - 1, Math.ceil(s.length * 0.75)); i++) { const g = s[i][key] - s[i - 1][key]; if (g > best) { best = g; mid = i; } }
    split(s.slice(0, mid)); split(s.slice(mid));
  })(items);
  return out;
}
const niceStep = (S, minMm) => [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find((s) => s / S * 1000 >= minMm) || 5000;
const niceBar = (S, maxMm) => { const c = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]; let best = c[0]; for (const v of c) if (v / S * 1000 <= maxMm) best = v; return best; };

/* ---------- Fond de plan : tuiles IGN assemblées dans un canvas ---------- */
async function tileCanvas(cx, cy, wM, hM, wPx, hPx) {
  const res = wM / wPx, zMax = CONFIG.satNativeZoom || 19;
  const z = Math.max(8, Math.min(zMax, Math.ceil(Math.log2(156543.03392 / res)))), n = 2 ** z, world = 2 * Math.PI * GEO.R;
  const tx = (mx) => (mx + world / 2) / world * n, ty = (my) => (world / 2 - my) / world * n;
  const x0 = tx(cx - wM / 2), x1 = tx(cx + wM / 2), y0 = ty(cy + hM / 2), y1 = ty(cy - hM / 2);
  const list = [];
  for (let X = Math.floor(x0); X <= Math.floor(x1); X++) for (let Y = Math.floor(y0); Y <= Math.floor(y1); Y++) list.push([X, Y]);
  if (list.length > 120) return null;
  const cv = document.createElement("canvas"); cv.width = wPx; cv.height = hPx;
  const g = cv.getContext("2d"); g.fillStyle = "#3a3f47"; g.fillRect(0, 0, wPx, hPx); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = "high"; // fond sombre : aucun liseré clair entre les tuiles
  let okN = 0;
  const load = async ([X, Y], tries = 2) => {
    try {
      const url = CONFIG.tilesSat.replace("{z}", z).replace("{x}", X).replace("{y}", Y);
      const r = await fetch(url, { mode: "cors" }); if (!r.ok) throw new Error(r.status);
      const bmp = await createImageBitmap(await r.blob());
      const dx = (X - x0) / (x1 - x0) * wPx, dy = (Y - y0) / (y1 - y0) * hPx, dw = wPx / (x1 - x0), dh = hPx / (y1 - y0);
      g.drawImage(bmp, 0.5, 0.5, bmp.width - 1, bmp.height - 1, Math.floor(dx), Math.floor(dy), Math.ceil(dw) + 1, Math.ceil(dh) + 1); okN++; // bords de tuile exclus (pas de fondu avec le fond)
    } catch { if (tries > 1) await load([X, Y], tries - 1); }
  };
  for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(load));
  return okN ? cv : null;
}

/* ---------- Dessin d'une planche ---------- */
function clipSeg(x1, y1, x2, y2, L, T, Rr, B) { // Liang–Barsky : segment ∩ rectangle
  let t0 = 0, t1 = 1; const dx = x2 - x1, dy = y2 - y1;
  for (const [p, q] of [[-dx, x1 - L], [dx, Rr - x1], [-dy, y1 - T], [dy, B - y1]]) {
    if (p === 0) { if (q < 0) return null; } else { const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; } }
  }
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy];
}

async function drawPlanPage(doc, c, o) {
  /* o : { center:{lat,lng}, S, poles:[{p,x,y}], sheets?:[...] (planche d'ensemble), title, num, total, withTiles, set } */
  const { FX, FY, FW, FH, DPI } = PLAN;
  const cm = GEO.merc(o.center.lat, o.center.lng), cosL = Math.cos(o.center.lat * Math.PI / 180);
  const wM = FW / 1000 * o.S / cosL, hM = wM * FH / FW, k = FW / wM; // k : mm de papier par mètre Mercator
  const toMM = (lat, lng) => { const m = GEO.merc(lat, lng); return { x: FX + FW / 2 + (m.x - cm.x) * k, y: FY + FH / 2 - (m.y - cm.y) * k }; };
  const mmToGeo = (x, y) => GEO.unmerc(cm.x + (x - FX - FW / 2) / k, cm.y - (y - FY - FH / 2) / k);
  /* fond */
  let tiled = false;
  if (o.withTiles) {
    const wPx = Math.round(FW / 25.4 * DPI), hPx = Math.round(FH / 25.4 * DPI);
    const cv = await tileCanvas(cm.x, cm.y, wM, hM, wPx, hPx);
    if (cv) { doc.addImage(cv.toDataURL("image/jpeg", 0.82), "JPEG", FX, FY, FW, FH); tiled = true; }
  }
  if (!tiled) { doc.setFillColor(238, 240, 243).rect(FX, FY, FW, FH, "F"); }
  const alpha = (a) => doc.setGState(new doc.GState({ opacity: a, "stroke-opacity": a }));
  /* quadrillage Lambert-93 */
  const step = niceStep(o.S, 15);
  const corners = [mmToGeo(FX, FY), mmToGeo(FX + FW, FY), mmToGeo(FX, FY + FH), mmToGeo(FX + FW, FY + FH)].map((g) => GEO.toL93(g.lat, g.lng));
  const xmin = Math.min(...corners.map((q) => q.x)), xmax = Math.max(...corners.map((q) => q.x)), ymin = Math.min(...corners.map((q) => q.y)), ymax = Math.max(...corners.map((q) => q.y));
  const L = FX, T = FY, Rr = FX + FW, B = FY + FH, lineCol = tiled ? [255, 255, 255] : [120, 130, 145];
  const labels = [];
  const drawLine = (pts, major, edge, val) => {
    let first = null, last = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const s = clipSeg(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, L, T, Rr, B); if (!s) continue;
      alpha(major ? 0.95 : 0.7); doc.setDrawColor(...lineCol).setLineWidth(major ? 0.28 : 0.13).line(s[0], s[1], s[2], s[3]);
      if (!first) first = [s[0], s[1]]; last = [s[2], s[3]];
    }
    if (first) labels.push({ edge, val, a: first, b: last, major });
  };
  for (let X = Math.ceil(xmin / step) * step; X <= xmax; X += step) {
    const pts = []; for (let i = 0; i <= 10; i++) { const Y = ymin - 10 + (ymax - ymin + 20) * i / 10, g = GEO.fromL93(X, Y), q = toMM(g.lat, g.lng); pts.push(q); }
    drawLine(pts, X % (step * 5) === 0, "x", X);
  }
  for (let Y = Math.ceil(ymin / step) * step; Y <= ymax; Y += step) {
    const pts = []; for (let i = 0; i <= 10; i++) { const X = xmin - 10 + (xmax - xmin + 20) * i / 10, g = GEO.fromL93(X, Y), q = toMM(g.lat, g.lng); pts.push(q); }
    drawLine(pts, Y % (step * 5) === 0, "y", Y);
  }
  alpha(1);
  doc.setFont("helvetica", "normal").setFontSize(6).setTextColor(...INK_P);
  for (const lb of labels) {
    const txt = String(Math.round(lb.val)), bold = lb.major; doc.setFont("helvetica", bold ? "bold" : "normal");
    if (lb.edge === "x") { const top = lb.a[1] < lb.b[1] ? lb.a : lb.b, bot = lb.a[1] < lb.b[1] ? lb.b : lb.a; doc.text(txt, top[0], T - 1.6, { align: "center" }); doc.text(txt, bot[0], B + 3.4, { align: "center" }); }
    else { const left = lb.a[0] < lb.b[0] ? lb.a : lb.b, right = lb.a[0] < lb.b[0] ? lb.b : lb.a; doc.text(txt, L - 1.5, left[1] + 0.8, { align: "right" }); doc.text(txt, Rr + 1.5, right[1] + 0.8); }
  }
  doc.setDrawColor(...NAVY).setLineWidth(0.5).rect(FX, FY, FW, FH);

  /* repères des candélabres */
  const placed = []; // rectangles déjà occupés (étiquettes et repères)
  const inFrame = (x, y, m = 2) => x > L + m && x < Rr - m && y > T + m && y < B - m;
  const hit = (r) => placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
  const marksAll = o.poles.map((it) => ({ it, q: toMM(it.p.lat, it.p.lng) })).filter((m) => inFrame(m.q.x, m.q.y));
  const marks = o.mode === "overview" || !o.own ? marksAll : marksAll.filter((m) => o.own.has(m.it.p.id)); // points de cette planche
  const ghosts = o.mode === "overview" || !o.own || o.ghost === false ? [] : marksAll.filter((m) => !o.own.has(m.it.p.id)); // points d'une autre planche
  for (const m of marks) placed.push({ x: m.q.x - 3.6, y: m.q.y - 3.6, w: 7.2, h: 7.2 });
  if (o.mode === "overview") {
    for (const m of marks) { doc.setFillColor(...ORANGE_P).setDrawColor(255, 255, 255).setLineWidth(0.3).circle(m.q.x, m.q.y, 1, "FD"); }
    doc.setFont("helvetica", "bold").setFontSize(10);
    for (const sh of o.sheets) { // cadres des planches
      const a = toMM(sh.center.lat, sh.center.lng), w = PLAN.FW * (sh.S / o.S), h = PLAN.FH * (sh.S / o.S);
      doc.setDrawColor(...NAVY).setLineWidth(0.5).rect(a.x - w / 2, a.y - h / 2, w, h);
      doc.setFillColor(...NAVY).rect(a.x - w / 2, a.y - h / 2, 11, 6, "F"); doc.setTextColor(255, 255, 255).text(`P${sh.n}`, a.x - w / 2 + 1.5, a.y - h / 2 + 4.4);
    }
  } else {
    for (const m of ghosts) { // voisins : pastille grise + n° de planche, sans identifiant
      const { x, y } = m.q; doc.setFillColor(150, 155, 165).setDrawColor(255, 255, 255).setLineWidth(0.3).circle(x, y, 1.1, "FD");
      const pn = o.sheetOf && o.sheetOf.get(m.it.p.id); if (pn) { doc.setFont("helvetica", "bold").setFontSize(6.5).setTextColor(255, 255, 255); doc.text(`→ P${pn}`, x + 1.8, y + 0.9); }
    }
    for (const m of marks) {
      const { x, y } = m.q; doc.setLineCap && doc.setLineCap("butt");
      for (const [col, lw] of [[[255, 255, 255], 0.9], [[220, 38, 38], 0.35]]) { // croix + cercle (halo blanc puis rouge)
        doc.setDrawColor(...col).setLineWidth(lw);
        doc.circle(x, y, 1.3, "S");
        doc.line(x - 3.6, y, x - 1.3, y); doc.line(x + 1.3, y, x + 3.6, y); doc.line(x, y - 3.6, x, y - 1.3); doc.line(x, y + 1.3, x, y + 3.6);
      }
      doc.setFillColor(220, 38, 38).circle(x, y, 0.3, "F");
    }
    for (const m of marks) { // étiquettes
      const p = m.it.p, t1 = p.code || "", t2 = p.gw ? "GW" : "";
      doc.setFont("helvetica", "bold").setFontSize(7.5); const w = Math.max(doc.getTextWidth(t1), t2 ? 8 : 0) + 2.2, h = t2 ? 8 : 4.6;
      const { x, y } = m.q, cands = [[x + 3.4, y - 3.4 - h], [x + 3.4, y + 3.4], [x - 3.4 - w, y - 3.4 - h], [x - 3.4 - w, y + 3.4], [x - w / 2, y - 4.2 - h], [x - w / 2, y + 4.2]];
      let pos = cands.find(([cx, cy]) => cx > L + 0.5 && cx + w < Rr - 0.5 && cy > T + 0.5 && cy + h < B - 0.5 && !hit({ x: cx, y: cy, w, h })) || cands[0];
      placed.push({ x: pos[0], y: pos[1], w, h });
      alpha(0.88); doc.setFillColor(255, 255, 255).rect(pos[0], pos[1], w, h, "F"); alpha(1);
      doc.setDrawColor(...ORANGE_P).setLineWidth(0.25).rect(pos[0], pos[1], w, h);
      doc.setFont("helvetica", "bold").setFontSize(7.5).setTextColor(...INK_P).text(t1, pos[0] + 1.1, pos[1] + 3.4);
      if (t2) doc.setFontSize(6.5).setTextColor(...ORANGE_P).text(t2, pos[0] + 1.1, pos[1] + 6.8);
    }
  }

  /* cartouche */
  const BY = FY + FH + 8; // 252
  doc.setDrawColor(...INK_P).setLineWidth(0.4).line(FX, BY - 1, FX + FW, BY - 1);
  try { doc.addImage(window.LOGO_DATA, "PNG", FX, BY + 1, 30, 30 * 434 / 600); } catch {}
  drawClientLogo(doc, c, FX + FW - 40, BY + 1, 40, 18, true);
  doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(...INK_P).text("PLAN D’IMPLANTATION", FX + 36, BY + 7);
  doc.setFontSize(11).setTextColor(...ORANGE_P).text(c.nom || "Chantier", FX + 36, BY + 13.5);
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY_P);
  let ty2 = BY + 18.5; for (const line of [[c.commune, c.client].filter(Boolean).join(" · "), c.poseur ? "Installateur : " + c.poseur : ""]) if (line) { doc.text(line, FX + 36, ty2); ty2 += 4.4; }
  doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(...INK_P).text(o.mode === "overview" ? `Planche d’ensemble · ${o.total} planches` : `Planche ${o.num} / ${o.total}`, 150, BY + 7);
  doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...INK_P);
  doc.text(`Échelle 1 / ${o.S}  (A3 – imprimer à 100 %, sans « ajuster à la page »)`, 150, BY + 12.5);
  doc.text(`Quadrillage RGF93 / Lambert-93 (EPSG:2154), pas de ${step} m – coordonnées en mètres`, 150, BY + 17);
  doc.text(tiled ? "Fond : orthophotographie IGN (Géoplateforme)" : "Fond de plan non disponible (hors connexion) : quadrillage seul", 150, BY + 21.5);
  doc.setTextColor(...GREY_P).setFontSize(7.5).text(`Édité le ${frDate(today())}${getAuteur() ? " par " + getAuteur() : ""}. Positions saisies dans l’application : leur précision dépend du mode de relevé (pointé sur carte ou GPS).`, 150, BY + 27, { maxWidth: 160 });
  /* barre d'échelle */
  const barM = niceBar(o.S, 70), barMm = barM / o.S * 1000, bx = 330, by = BY + 14;
  doc.setFont("helvetica", "normal").setFontSize(7).setTextColor(...INK_P);
  for (let i = 0; i < 5; i++) { doc.setFillColor(...(i % 2 ? [255, 255, 255] : [0, 0, 0])).setDrawColor(0, 0, 0).setLineWidth(0.2).rect(bx + i * barMm / 5, by, barMm / 5, 2.4, "FD"); }
  for (let i = 0; i <= 5; i += (barM >= 50 ? 5 : 1)) doc.text(String(Math.round(barM * i / 5 * 100) / 100), bx + i * barMm / 5, by - 1.2, { align: "center" });
  doc.text(`m  –  ${barM} m = ${Math.round(barMm * 10) / 10} mm sur le papier`, bx, by + 6.5);
  /* nord */
  doc.setFillColor(...INK_P).triangle(FX + FW - 8, BY + 3, FX + FW - 12, BY + 15, FX + FW - 4, BY + 15, "F");
  doc.setFont("helvetica", "bold").setFontSize(9).text("N", FX + FW - 8, BY + 20, { align: "center" });
  return { step, tiled };
}

/* ---------- Tableau des coordonnées ---------- */
function drawCoordTable(doc, c, rows, noPos) {
  const { FX, FW } = PLAN, cols = [["Pl.", 12], ["ID", 52], ["Gamme", 20], ["Taille / modèle", 30], ["X Lambert-93 (m)", 32], ["Y Lambert-93 (m)", 34], ["Latitude WGS84", 30], ["Longitude WGS84", 30], ["GW", 12], ["N° AGL", 40], ["Affecté à", 92]];
  const rh = 6.2, per = 36; let i = 0, page = 0;
  const all = [...rows, ...noPos.map((p) => ({ sheet: "–", p, x: null, y: null }))];
  while (i < all.length || page === 0) {
    doc.addPage("a3", "landscape"); page++;
    doc.setFont("helvetica", "bold").setFontSize(14).setTextColor(...INK_P).text(`Tableau des coordonnées – ${c.nom || "Chantier"}`, FX, 16);
    doc.setFont("helvetica", "normal").setFontSize(8.5).setTextColor(...GREY_P).text(`${rows.length} candélabre(s) positionné(s)${noPos.length ? ` · ${noPos.length} sans position` : ""} · Lambert-93 (EPSG:2154) en mètres, WGS84 en degrés décimaux · page ${page}`, FX, 22);
    let y = 28, x = FX;
    doc.setFillColor(...NAVY).rect(FX, y, FW, rh, "F"); doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(255, 255, 255);
    for (const [h, w] of cols) { doc.text(h, x + 1.5, y + 4.2); x += w; }
    y += rh;
    for (let n = 0; n < per && i < all.length; n++, i++) {
      const r = all[i], p = r.p; x = FX;
      if (n % 2) doc.setFillColor(244, 245, 247).rect(FX, y, FW, rh, "F");
      const vals = [String(r.sheet), p.code || "", p.gamme || "", p.taille ? p.taille + (p.variante ? "." + p.variante : "") + (isSky(p.gamme) ? " " + [p.option, p.sens].filter(Boolean).join(" ") : String(p.variante) === "1" ? " SC" : p.option ? " " + p.option : "") : "",
        r.x == null ? "–" : r.x.toFixed(1), r.y == null ? "–" : r.y.toFixed(1), hasPos(p) ? (+p.lat).toFixed(6) : "–", hasPos(p) ? (+p.lng).toFixed(6) : "–", p.gw ? "Oui" : "", p.agl || "",
        (p.assign || []).map(userName).concat((p.assignCo || []).map((k) => companyName(k))).join(" + ")];
      doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...INK_P);
      vals.forEach((v, j) => { doc.text(String(v), x + 1.5, y + 4.2, { maxWidth: cols[j][1] - 2 }); x += cols[j][1]; });
      y += rh;
    }
    if (i >= all.length) break;
  }
}

/* ---------- Export ---------- */
async function buildPlanPdf(c, ids, opt, set) {
  const { jsPDF } = window.jspdf;
  const sel = polesSel(c, ids).sort((a, b) => a.code.localeCompare(b.code, "fr", { numeric: true }));
  const located = sel.filter(hasPos).map((p) => { const q = GEO.toL93(+p.lat, +p.lng); return { p, x: q.x, y: q.y }; }), noPos = sel.filter((p) => !hasPos(p));
  if (!located.length) throw new Error("aucun point positionné dans la sélection");
  const S = opt.S, sheets = planSheets(located, S).map((sh, i) => {
    const q = GEO.fromL93((sh.bb.x0 + sh.bb.x1) / 2, (sh.bb.y0 + sh.bb.y1) / 2); return { ...sh, n: i + 1, S, center: q };
  });
  const doc = new jsPDF({ unit: "mm", format: "a3", orientation: "landscape" });
  let first = true;
  /* planche d'ensemble */
  if (opt.overview && sheets.length > 1) {
    const b = { x0: Math.min(...sheets.map((s) => s.bb.x0)), x1: Math.max(...sheets.map((s) => s.bb.x1)), y0: Math.min(...sheets.map((s) => s.bb.y0)), y1: Math.max(...sheets.map((s) => s.bb.y1)) };
    const w = (b.x1 - b.x0) + S * PLAN.FW / 1000, h = (b.y1 - b.y0) + S * PLAN.FH / 1000; // marge : une demi-planche autour
    const OS = [1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000].find((s) => w <= PLAN.FW * s / 1000 * 0.95 && h <= PLAN.FH * s / 1000 * 0.95) || 100000;
    const center = GEO.fromL93((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    set("Planche d’ensemble…");
    await drawPlanPage(doc, c, { mode: "overview", center, S: OS, poles: located, sheets, total: sheets.length, withTiles: opt.tiles });
    first = false;
  }
  const sheetOfAll = new Map(); for (const sh of sheets) for (const it of sh.items) sheetOfAll.set(it.p.id, sh.n);
  for (const sh of sheets) {
    set(`Planche ${sh.n}/${sheets.length}…`);
    if (!first) doc.addPage("a3", "landscape"); first = false;
    await drawPlanPage(doc, c, { mode: "detail", center: sh.center, S, poles: located, own: new Set(sh.items.map((i) => i.p.id)), sheetOf: sheetOfAll, ghost: opt.ghost, num: sh.n, total: sheets.length, withTiles: opt.tiles });
  }
  const sheetOf = new Map(); for (const sh of sheets) for (const it of sh.items) sheetOf.set(it.p.id, sh.n);
  drawCoordTable(doc, c, located.map((it) => ({ sheet: sheetOf.get(it.p.id), p: it.p, x: it.x, y: it.y })).sort((a, b) => a.sheet - b.sheet || a.p.code.localeCompare(b.p.code, "fr", { numeric: true })), noPos);
  return { blob: doc.output("blob"), n: sheets.length };
}

function exportPlan(c, ids) {
  const sel = polesSel(c, ids), n = sel.filter(hasPos).length;
  if (!n) return toast("Aucun point positionné dans la sélection");
  const scale = el("select", {}, ...[[250, "1/250 – très précis (cadre ≈ 96 × 57 m)"], [500, "1/500 – recommandé (cadre ≈ 192 × 114 m)"], [1000, "1/1000 – vue large (cadre ≈ 384 × 228 m)"]].map(([v, t]) => el("option", { value: v, selected: v === 500 }, t)));
  const ghost = el("input", { type: "checkbox", checked: true }), over = el("input", { type: "checkbox", checked: true }), tiles = el("input", { type: "checkbox", checked: navigator.onLine });
  const ov = el("div", { class: "modal-ov" }, el("div", { class: "modal" }, el("h2", {}, `🗺 Plan d’implantation – ${n} point(s)`),
    el("label", {}, "Échelle des planches", scale),
    el("label", { class: "check" }, over, "Ajouter une planche d’ensemble (si plusieurs planches)"),
    el("label", { class: "check" }, tiles, "Fond satellite IGN (nécessite une connexion)"),
    el("label", { class: "check" }, ghost, "Afficher en gris les points voisins d’une autre planche (→ Pn)"),
    el("p", { class: "hint" }, "PDF A3 paysage : planches zoomées avec quadrillage Lambert-93 en mètres, barre d’échelle, ID de chaque candélabre, puis tableau des coordonnées. À imprimer à 100 %."),
    el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: async () => {
      ov.remove();
      try {
        const opt = { S: +scale.value, overview: over.checked, tiles: tiles.checked, ghost: ghost.checked };
        const r = await withBusy((set) => buildPlanPdf(c, ids, opt, set), "Génération du plan…");
        const name = `Plan implantation - ${baseName(c)}${selTag(ids)}.pdf`;
        download(r.blob, name);
        if (await enqueueFile(c, "plan", name, r.blob, "application/pdf")) toast(`Plan de ${r.n} planche(s) généré · ☁️ mis en file d’envoi vers Drive`, 5000); else toast(`Plan de ${r.n} planche(s) généré`, 4000);
        autoFlush();
      } catch (e) { console.error(e); toast("⚠️ Plan impossible : " + (e.message || "erreur"), 6000); }
    } }, "Générer le PDF"), el("button", { type: "button", onclick: () => ov.remove() }, "Annuler"))));
  document.body.append(ov);
}
