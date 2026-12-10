/* ==========================================================================
   Import d'une liste de candélabres depuis un CSV (export Excel, SIG, bon de livraison…).
   1) lecture (séparateur et encodage détectés)  2) repérage des colonnes : identifiant, latitude, longitude, modèle, n° AGL
   3) toutes les AUTRES colonnes deviennent des champs supplémentaires du chantier (visibles sur la fiche, filtrables, exportés).
   ========================================================================== */
const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const slugKey = (s) => norm(s).replace(/ /g, "_").slice(0, 40) || "champ";

function decodeText(buf) {
  let t; try { t = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { t = new TextDecoder("windows-1252").decode(buf); } // Excel français = souvent windows-1252
  return t.replace(/^﻿/, "");
}
function parseCsv(text) {
  const first = text.split(/\r?\n/, 1)[0] || "";
  const delim = [";", "\t", ","].map((d) => [d, first.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); cur = ""; if (row.some((x) => x.trim() !== "")) rows.push(row); row = []; }
    else cur += ch;
  }
  row.push(cur); if (row.some((x) => x.trim() !== "")) rows.push(row);
  return { delim, headers: (rows.shift() || []).map((h) => h.trim()), rows };
}
const toNum = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(/\s/g, "").replace(",", ".")); return isNaN(n) ? null : n; };

/* Repérage automatique des colonnes d'après leur titre */
const GUESS = {
  id: [/^(identifiant|id|ident|code|reference|ref|numero|num|n|nom|point|candelabre|lampadaire|id candelabre|id lampadaire|id point)$/, /identifiant|ident |code |reference|numero|candelabre|lampadaire|\bid\b/],
  lat: [/^(lat|latitude|y|lat wgs84|latitude wgs84)$/, /latitude|^lat\b/],
  lng: [/^(lon|lng|long|longitude|x|lon wgs84|longitude wgs84)$/, /longitude|^lon\b|^lng\b|^long\b/],
  modele: [/^(modele|model|type|produit|materiel)$/, /modele|model|type|produit|materiel|gamme|luminaire/],
  agl: [/^(agl|n agl|numero agl|qr|qr code)$/, /\bagl\b|qr/],
  gamme: [/^(gamme|range|famille|produit)$/, /gamme|famille/],
  taille: [/^(taille|size|hauteur|serie|modele now|taille modele)$/, /taille|hauteur/],
  variante: [/^(variante|version|var|\.1 \.2)$/, /variante|version/],
  option: [/^(option|fixation|finition|sc fd vd)$/, /option|fixation|finition/],
  num: [/^(n projet|num projet|numero projet|n chantier|compteur|index)$/, /n chantier|n projet|num projet|compteur/],
};
function guessColumns(headers) {
  const used = new Set(), out = {}, nh = headers.map(norm);
  for (const k of ["lat", "lng", "agl", "gamme", "taille", "variante", "option", "num", "modele", "id"]) { // id en dernier : « Code AGL » doit aller à AGL, pas à l'identifiant
    let idx = -1;
    for (const re of GUESS[k]) { idx = nh.findIndex((h, i) => !used.has(i) && re.test(h)); if (idx >= 0) break; }
    out[k] = idx; if (idx >= 0) used.add(idx);
  }
  return out;
}

/* Lecture d'une ligne : gamme / taille / variante / option / n° (colonnes séparées) */
function parseMastRow(g, r, canon) {
  const cell = (k) => (g[k] >= 0 ? String(r[g[k]] || "").trim() : "");
  const n = norm(cell("gamme")), f = { gamme: n.startsWith("smart") ? "Smart" : n.startsWith("sky") ? "Sky" : n.startsWith("now") ? "Now" : "", taille: "", variante: "", option: "", sens: "", num: "" };
  let t = cell("taille"), v = cell("variante").replace(/^\./, ""), o = cell("option").toUpperCase();
  if (f.gamme && isNow(f.gamme)) { const nt = norm(t); f.taille = canon.now.find((x) => norm(x) === nt) || t; }
  else if (f.gamme) {
    const m = t.match(/(\d+)\s*[.,]\s*([12])/); if (m) { t = m[1]; if (!v) v = m[2]; }
    f.taille = t.replace(/[^\d]/g, "") || t; f.variante = /^[12]/.test(v) ? v[0] : "";
    if (!o && /(FD|VD|SC)/i.test(cell("taille") + " " + cell("variante"))) o = (cell("taille") + " " + cell("variante")).match(/(FD|VD|SC)/i)[1].toUpperCase();
    f.option = f.variante === "1" ? "" : (/^(FD|VD)$/.test(o) ? o : "");
    if (isSky(f.gamme)) { // Sky : .1 imposé ; HeliaS / HeliaM (+ UP / DOWN) / Sunset
      const all = [cell("option"), cell("variante"), cell("taille")].join(" ").toUpperCase(), h = all.match(/HELIA\W*([SM])\b/);
      f.variante = "1"; f.option = h ? "HELIA-" + h[1] : /SUNSET/.test(all) ? "SUNSET" : ""; f.sens = h ? (all.match(/\b(UP|DOWN)\b/) || [])[1] || "" : "";
    }
  }
  const num = parseInt(cell("num")); f.num = num > 0 ? num : "";
  return f;
}

function downloadCsvTemplate() {
  const t = "﻿gamme;taille;variante;option;n° chantier;latitude;longitude;n° AGL;adresse;puissance\r\nSmart;4;2;FD;1;44,122780;0,658395;;Route de Lectoure;40 W\r\nSky;8;1;;2;44,122910;0,658812;;Route de Lectoure;40 W\r\nNow;Follow S;;;3;44,123010;0,659012;;Route de Lectoure;40 W\r\n";
  download(new Blob([t], { type: "text/csv;charset=utf-8" }), "Modèle import candélabres.csv");
}

function openImport(c, file) {
  file.arrayBuffer().then((buf) => {
    const { headers, rows, delim } = parseCsv(decodeText(buf));
    if (!headers.length || !rows.length) return toast("⚠️ Fichier vide ou illisible");
    const g = guessColumns(headers);
    const colSel = (k, label, hint) => {
      const s = el("select", {}, el("option", { value: "-1" }, "— aucune —"), ...headers.map((h, i) => el("option", { value: String(i) }, h || `(colonne ${i + 1})`)));
      s.value = String(g[k]); s.addEventListener("change", () => { g[k] = +s.value; refresh(); });
      return el("label", {}, label, s, hint ? el("span", { class: "hint" }, hint) : null);
    };
    const extraChecks = new Map();
    const extraBox = el("div", { class: "grid" });
    const preview = el("div", { class: "imp-preview" }), summary = el("p", { class: "hint" });
    const takenCols = () => new Set(["id", "lat", "lng", "modele", "agl", "gamme", "taille", "variante", "option", "num"].map((k) => g[k]).filter((i) => i >= 0));
    function refresh() {
      const taken = takenCols(); extraBox.replaceChildren(); extraChecks.clear();
      headers.forEach((h, i) => {
        if (taken.has(i) || !h) return;
        const cb = el("input", { type: "checkbox", checked: true }); extraChecks.set(i, cb);
        extraBox.append(el("label", { class: "check" }, cb, h));
      });
      const ok = g.id >= 0 || g.gamme >= 0;
      let nPos = 0, nBad = 0, nNew = 0, nUpd = 0; const seen = new Set();
      for (const r of rows) {
        const ri = rowInfo(r), code = ri.code; if (!code && !ri.complete) { nBad++; continue; }
        if (!code) { nNew++; continue; }
        const lat = g.lat >= 0 ? toNum(r[g.lat]) : null, lng = g.lng >= 0 ? toNum(r[g.lng]) : null;
        if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) nPos++;
        if (seen.has(code.toLowerCase())) { nBad++; continue; } seen.add(code.toLowerCase());
        if (polesOf(c.id).some((p) => p.code.toLowerCase() === code.toLowerCase())) nUpd++; else nNew++;
      }
      summary.textContent = ok ? `${rows.length} ligne(s) · ${nNew} à créer · ${nUpd} déjà existante(s) (mises à jour) · ${nPos} avec position valide · ${nBad} ignorée(s) (identifiant vide ou en double)` : "Choisis la colonne qui contient l’identifiant du candélabre.";
      go_btn.disabled = !ok;
      preview.replaceChildren(el("table", {}, el("thead", {}, el("tr", {}, ...headers.map((h) => el("th", {}, h)))), el("tbody", {}, ...rows.slice(0, 4).map((r) => el("tr", {}, ...headers.map((_, i) => el("td", {}, r[i] || "")))))));
    }
    const canon = mastOpts(c);
    const rowInfo = (r) => { // identifiant de la ligne : ID construit depuis les colonnes (si complet et numéroté) sinon colonne « identifiant »
      const f = g.gamme >= 0 ? parseMastRow(g, r, canon) : { gamme: "" }, idc = g.id >= 0 ? (r[g.id] || "").trim() : "";
      const complete = !!f.gamme && mastComplete(f);
      return { f, complete, code: complete && f.num ? mastId(f) : idc };
    };
    const mode = el("select", {}, el("option", { value: "update" }, "Mettre à jour les candélabres déjà présents (même identifiant)"), el("option", { value: "skip" }, "Ignorer ceux déjà présents"));
    const go_btn = el("button", { class: "primary", type: "button", onclick: async () => {
      const keep = [...extraChecks].filter(([, cb]) => cb.checked).map(([i]) => i);
      const stats = await withBusy(async (set) => {
        if (!c.champs) c.champs = [];
        const keyOf = {};
        for (const i of keep) { // définition des champs supplémentaires du chantier
          let key = slugKey(headers[i]); const ex = c.champs.find((x) => x.label === headers[i]);
          if (ex) key = ex.key; else { let n = 2, k0 = key; while (c.champs.some((x) => x.key === key)) key = k0 + "_" + n++; c.champs.push({ key, label: headers[i] }); }
          keyOf[i] = key;
        }
        let nNew = 0, nUpd = 0, nPos = 0, nBad = 0, n = 0; const seen = new Set();
        for (const r of rows) {
          set(`Import… ${++n}/${rows.length}`);
          const ri = rowInfo(r); let code = ri.code;
          if (!code && !ri.complete) { nBad++; continue; }
          if (code && seen.has(code.toLowerCase())) { nBad++; continue; } if (code) seen.add(code.toLowerCase());
          let p = code ? polesOf(c.id).find((x) => x.code.toLowerCase() === code.toLowerCase()) : null, isNew = !p;
          if (p && mode.value === "skip") { continue; }
          if (!p) { p = newPole(c.id, code || "(sans ID)"); if (ri.f.num && !poles.some((x) => x.chantierId === c.id && +x.num === +ri.f.num)) p.num = +ri.f.num; }
          if (ri.f.gamme) { Object.assign(p, { gamme: ri.f.gamme, taille: ri.f.taille, variante: ri.f.variante, option: ri.f.option, sens: ri.f.sens || "" }); if (ri.f.num && isNew === false && !p.num) p.num = +ri.f.num; if (applyMast(p) && !code) seen.add(p.code.toLowerCase()); }
          let lat = g.lat >= 0 ? toNum(r[g.lat]) : null, lng = g.lng >= 0 ? toNum(r[g.lng]) : null;
          if (lat !== null && lng !== null && Math.abs(lat) > 90 && Math.abs(lng) <= 90) [lat, lng] = [lng, lat]; // colonnes inversées
          if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) { p.lat = +lat.toFixed(7); p.lng = +lng.toFixed(7); nPos++; }
          if (g.modele >= 0 && (r[g.modele] || "").trim()) p.modele = r[g.modele].trim();
          if (g.agl >= 0 && (r[g.agl] || "").trim()) { p.agl = extractAgl(r[g.agl]) || r[g.agl].trim().toUpperCase(); p.aglSrc = "import CSV"; }
          p.extra = p.extra || {};
          for (const i of keep) if ((r[i] || "").trim() !== "") p.extra[keyOf[i]] = r[i].trim();
          await savePole(p); if (isNew) { poles.push(p); nNew++; } else nUpd++;
        }
        await saveChantier(c);
        return { nNew, nUpd, nPos, nBad };
      }, "Import…");
      $("#importer").remove();
      toast(`✅ Import : ${stats.nNew} créé(s), ${stats.nUpd} mis à jour, ${stats.nPos} positionné(s)${stats.nBad ? ", " + stats.nBad + " ignoré(s)" : ""}`, 6000);
      go(`#/c/${c.id}/list`); rerender();
    } }, "✅ Importer");
    const box = el("div", { id: "importer" }, el("div", { class: "login-box imp-box" },
      el("h2", {}, "Importer des candélabres"),
      el("p", { class: "hint" }, `${file.name} · séparateur « ${delim === "\t" ? "tabulation" : delim} » · ${rows.length} ligne(s). Vérifie les colonnes repérées :`),
      el("div", { class: "grid" }, colSel("id", "Identifiant (si pas de colonnes ci-dessous)", "ex. SMART-4.2-FD-1"), colSel("gamme", "Gamme", "Smart / Sky / Now"), colSel("taille", "Taille (4-8) ou modèle Now", "ex. 4, 8, Follow S"), colSel("variante", "Variante", "1 ou 2 (ou « 4.2 » dans la colonne taille)"), colSel("option", "Option (si variante 2)", "FD ou VD"), colSel("num", "N° dans le chantier", "vide = numéroté à la suite"), colSel("lat", "Latitude", "degrés décimaux (WGS84)"), colSel("lng", "Longitude"), colSel("modele", "Modèle du lampadaire solaire"), colSel("agl", "N° AGL (si déjà connu)")),
      el("h3", {}, "Autres colonnes → champs supplémentaires"), el("p", { class: "hint" }, "Décoche ce que tu ne veux pas garder. Ces champs s’afficheront sur chaque fiche, serviront à rechercher / filtrer et seront dans les exports."),
      extraBox, el("h3", {}, "Aperçu"), preview, el("label", { style: "margin-top:10px" }, "Si l’identifiant existe déjà", mode), summary,
      el("div", { class: "btns" }, go_btn, el("button", { type: "button", onclick: () => $("#importer").remove() }, "Annuler"))));
    document.body.append(box); refresh();
  }).catch((e) => { console.error(e); toast("⚠️ Lecture du fichier impossible"); });
}
