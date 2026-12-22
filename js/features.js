/* Fonctions complémentaires : annotation des photos, centre de notifications, galerie du chantier, PV de réception */
(function () {
  const st = document.createElement("style");
  st.textContent = `
#annot{position:fixed;left:0;top:0;width:100%;height:100vh;height:100dvh;overflow:hidden;z-index:5000;background:#111;display:flex;flex-direction:column;color:#fff}
#annot .abar{flex:none;height:auto;background:#1d1d1d;border-radius:0;max-height:34vh;overflow:auto;display:flex;flex-wrap:wrap;gap:6px;padding:8px;background:#1d1d1d;align-items:center;justify-content:center}
#annot .abar button{background:#333;color:#fff;border:2px solid transparent;border-radius:10px;padding:4px 10px;font-size:.95rem;min-height:40px;width:auto}
#annot .abar button.on{border-color:#e8833a;background:#4a3320}
#annot .abar button.ok{background:#e8833a;font-weight:700}
#annot .sw{width:36px;height:36px;border-radius:50%;padding:0!important;border:3px solid #555!important;min-height:0!important}
#annot .sw.on{border-color:#fff!important}
#annot .stage{flex:1 1 0;min-height:0;position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:4px}
#annot canvas{touch-action:none;background:#000;flex:none}
.photo .x.ann{top:auto;bottom:3px}
.bell{position:relative;background:none;border:0;color:#fff;font-size:1.3rem;padding:6px 8px;cursor:pointer}
.bell b{position:absolute;top:0;right:0;background:#e53935;color:#fff;border-radius:10px;font-size:.7rem;min-width:18px;height:18px;line-height:18px;text-align:center;padding:0 4px}
.nitem{display:block;padding:10px 12px;border:1px solid var(--line,#ddd);border-radius:10px;margin:6px 0;text-decoration:none;color:inherit;background:#fff}
.nitem.new{border-left:5px solid #e8833a;font-weight:600}
.gal{display:flex;flex-wrap:wrap;gap:10px}
.gitem{width:112px}.gitem .cap{font-size:.72rem;line-height:1.2;margin-top:3px;color:#555;word-break:break-word}
.annot-open{overflow:hidden}
.sigpad{border:2px dashed #999;border-radius:10px;background:#fff;touch-action:none;width:100%;height:150px;display:block}
.pvres{display:flex;gap:8px;align-items:flex-start;margin:6px 0}.pvres input{width:22px;flex:none;margin-top:3px}
`;
  document.head.append(st);
})();

/* ============================ Annotation des photos ============================ */
async function annotatePhoto(m) {
  const blob = await getPhotoBlob(m, true);
  if (!blob) return toast("Photo indisponible : reconnecte-toi ou réessaie");
  const orig = await DB.get("photos", m.id + "~orig");
  const bmp = async (b) => { try { return await createImageBitmap(b); } catch { return await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = URL.createObjectURL(b); }); } };
  let base = await bmp(blob);
  const k = Math.min(1, 2000 / Math.max(base.width, base.height)), W = Math.round(base.width * k), H = Math.round(base.height * k);
  const cv = el("canvas", { width: W, height: H }), ctx = cv.getContext("2d");
  let ops = [], cur = null, tool = "pen", color = "#e53935", wk = 0.006;
  const draw1 = (o) => {
    ctx.strokeStyle = o.color; ctx.fillStyle = o.color; ctx.lineWidth = o.lw; ctx.lineCap = "round"; ctx.lineJoin = "round";
    if (o.t === "pen") { ctx.beginPath(); o.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.stroke(); }
    else if (o.t === "arrow") {
      const a = Math.atan2(o.y2 - o.y1, o.x2 - o.x1), h = o.lw * 5;
      ctx.beginPath(); ctx.moveTo(o.x1, o.y1); ctx.lineTo(o.x2, o.y2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(o.x2, o.y2); ctx.lineTo(o.x2 - h * Math.cos(a - 0.4), o.y2 - h * Math.sin(a - 0.4)); ctx.lineTo(o.x2 - h * Math.cos(a + 0.4), o.y2 - h * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
    } else if (o.t === "circle") { ctx.beginPath(); ctx.ellipse((o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2, Math.abs(o.x2 - o.x1) / 2 || 1, Math.abs(o.y2 - o.y1) / 2 || 1, 0, 0, Math.PI * 2); ctx.stroke(); }
    else if (o.t === "rect") ctx.strokeRect(o.x1, o.y1, o.x2 - o.x1, o.y2 - o.y1);
    else if (o.t === "text") {
      ctx.font = `bold ${o.size}px sans-serif`; ctx.textBaseline = "top"; ctx.lineWidth = o.size / 7; ctx.strokeStyle = o.color === "#ffffff" || o.color === "#fdd835" ? "#000" : "#fff";
      o.text.split("\n").forEach((ln, i) => { ctx.strokeText(ln, o.x1, o.y1 + i * o.size * 1.15); ctx.fillText(ln, o.x1, o.y1 + i * o.size * 1.15); });
    }
  };
  const render = () => { ctx.drawImage(base, 0, 0, W, H); ops.forEach(draw1); if (cur) draw1(cur); };
  const pt = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; };
  cv.addEventListener("pointerdown", (e) => {
    e.preventDefault(); const p = pt(e), lw = Math.max(3, W * wk);
    if (tool === "text") { const t = prompt("Texte à écrire sur la photo :"); if (t && t.trim()) { ops.push({ t: "text", x1: p.x, y1: p.y, text: t.trim(), color, size: Math.max(28, Math.round(W / 22)) }); render(); } return; }
    cv.setPointerCapture(e.pointerId);
    cur = tool === "pen" ? { t: "pen", pts: [p], color, lw } : { t: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, color, lw };
  });
  cv.addEventListener("pointermove", (e) => { if (!cur) return; const p = pt(e); if (cur.t === "pen") cur.pts.push(p); else { cur.x2 = p.x; cur.y2 = p.y; } render(); });
  const end = () => { if (!cur) return; ops.push(cur); cur = null; render(); };
  cv.addEventListener("pointerup", end); cv.addEventListener("pointercancel", end);
  const toolBtns = {}, colBtns = [], szBtns = [];
  const mk = (txt, fn, cls = "") => el("button", { type: "button", class: cls, onclick: fn }, txt);
  const setTool = (t) => { tool = t; for (const [k, b] of Object.entries(toolBtns)) b.classList.toggle("on", k === t); };
  const T = [["pen", "✏️ Trait"], ["arrow", "➚ Flèche"], ["circle", "◯ Cercle"], ["rect", "▭ Carré"], ["text", "T Texte"]];
  const COLS = ["#e53935", "#fdd835", "#1e88e5", "#43a047", "#ffffff", "#000000"];
  const SZ = [["Fin", 0.003], ["Moyen", 0.006], ["Épais", 0.011]];
  const ov = el("div", { id: "annot" },
    el("div", { class: "abar" }, ...T.map(([k, l]) => (toolBtns[k] = mk(l, () => setTool(k)))),
      ...COLS.map((c) => { const b = mk("", () => { color = c; colBtns.forEach((x) => x.classList.toggle("on", x === b)); }, "sw"); b.style.background = c; colBtns.push(b); return b; }),
      ...SZ.map(([l, v]) => { const b = mk(l, () => { wk = v; szBtns.forEach((x) => x.classList.toggle("on", x === b)); }); szBtns.push(b); return b; })),
    el("div", { class: "stage" }, cv),
    el("div", { class: "abar" },
      mk("↶ Annuler le dernier", () => { ops.pop(); render(); }), mk("🗑️ Tout effacer", () => { ops = []; render(); }),
      orig ? mk("⟲ Revenir à l’original", async () => { if (!confirm("Remplacer par la photo d’origine (sans dessin) ?")) return; base = await bmp(new Blob([orig.buf], { type: orig.type || "image/jpeg" })); ops = []; render(); }) : null,
      mk("Fermer", () => ov.remove()),
      mk("✅ Enregistrer", async () => {
        render();
        const out = await new Promise((r) => cv.toBlob(r, "image/jpeg", 0.88));
        try {
          if (!orig) await DB.put("photos", { id: m.id + "~orig", buf: await blob.arrayBuffer(), type: "image/jpeg" });
          m.annot = true; ov.remove();
          await withBusy(() => replacePhoto(m, new File([out], "photo.jpg", { type: "image/jpeg" })), "Enregistrement de la photo annotée…", 45000);
          toast("Photo annotée enregistrée"); await rerender(); autoFlush();
        } catch (e) { console.error(e); toast("⚠️ Enregistrement impossible : " + (e.message || e)); }
      }, "ok")));
  const fit = () => { const s = ov.querySelector(".stage"); if (!s.clientWidth) return; const k = Math.min((s.clientWidth - 8) / W, (s.clientHeight - 8) / H); cv.style.width = Math.floor(W * k) + "px"; cv.style.height = Math.floor(H * k) + "px"; };
  const onR = () => { if (!ov.isConnected) return window.removeEventListener("resize", onR); fit(); }; window.addEventListener("resize", onR);
  document.body.classList.add("annot-open"); new MutationObserver((_, o) => { if (!ov.isConnected) { document.body.classList.remove("annot-open"); o.disconnect(); } }).observe(document.body, { childList: true });
  setTool("pen"); colBtns[0].classList.add("on"); szBtns[1].classList.add("on"); render();
  document.body.append(ov); fit(); requestAnimationFrame(fit);
}

/* ============================ Centre de notifications ============================ */
function notifItems() {
  const out = [];
  for (const c of myChantiers()) {
    const adm = canAdmin(c);
    for (const r of reservesOf(c.id)) {
      if (adm && r.statut === "traitee") out.push({ key: `rt:${r.id}:${r.cycle}`, txt: `Réserve ${r.code} traitée : à valider ou refuser`, sub: c.nom || "", href: `#/c/${c.id}/reserves` });
      if (!adm && canWork(c) && r.statut === "ouverte" && (r.cycle || 1) > 1) out.push({ key: `rr:${r.id}:${r.cycle}`, txt: `Réserve ${r.code} rouverte : correction à refaire`, sub: c.nom || "", href: `#/c/${c.id}/reserves` });
    }
    if (adm) for (const p of polesOf(c.id)) if (p.move && p.move.from) out.push({ key: `mv:${p.id}:${p.move.date}`, txt: `${p.code} déplacé${p.move.byName ? " par " + p.move.byName : ""} : à accepter ou annuler`, sub: c.nom || "", href: `#/c/${c.id}/map` });
  }
  return out;
}
const seenNotifs = () => { try { return new Set(JSON.parse(localStorage.getItem("sc-seen") || "[]")); } catch { return new Set(); } };
const saveSeen = (s) => { try { localStorage.setItem("sc-seen", JSON.stringify([...s].slice(-400))); } catch {} };
let lastUnseen = -1;
function updateBell() {
  let b = document.getElementById("btnBell");
  if (document.body.classList.contains("gate") || !(typeof Sync === "undefined" || Sync.user || !Sync.enabled)) { if (b) b.hidden = true; return; }
  if (!b) {
    b = el("button", { id: "btnBell", class: "bell", type: "button", title: "Notifications", "aria-label": "Notifications", onclick: openNotifs }, "🔔", el("b", { hidden: true }));
    const me = document.getElementById("btnMe"); if (me) me.before(b); else return;
  }
  b.hidden = false;
  const seen = seenNotifs(), items = notifItems(), n = items.filter((i) => !seen.has(i.key)).length, badge = b.querySelector("b");
  badge.textContent = n; badge.hidden = !n;
  if (lastUnseen >= 0 && n > lastUnseen) {
    const nw = items.filter((i) => !seen.has(i.key)).slice(-1)[0]; toast("🔔 " + nw.txt, 5000);
    try { if ("Notification" in window && Notification.permission === "granted") { const o = { body: nw.sub, icon: "img/icon-192.png", tag: nw.key }; navigator.serviceWorker && navigator.serviceWorker.ready ? navigator.serviceWorker.ready.then((r) => r.showNotification(nw.txt, o)) : new Notification(nw.txt, o); } } catch {}
  }
  lastUnseen = n;
}
function openNotifs() {
  const items = notifItems(), seen = seenNotifs();
  const ov = el("div", { class: "modal-ov" }), box = el("div", { class: "modal" }); ov.append(box);
  box.append(el("h2", {}, "🔔 Notifications"),
    items.length ? el("div", {}, ...items.map((i) => el("a", { class: "nitem" + (seen.has(i.key) ? "" : " new"), href: i.href, onclick: () => { seen.add(i.key); saveSeen(seen); ov.remove(); setTimeout(updateBell, 100); } }, el("div", {}, i.txt), el("div", { class: "hint" }, i.sub)))) : el("p", { class: "hint" }, "Rien à signaler : aucune réserve à valider ni déplacement en attente."),
    el("div", { class: "btns" }, el("button", { type: "button", onclick: () => { items.forEach((i) => seen.add(i.key)); saveSeen(seen); ov.remove(); updateBell(); } }, "Tout marquer comme lu"),
      "Notification" in window && Notification.permission !== "granted" ? el("button", { type: "button", onclick: async () => { const r = await Notification.requestPermission(); toast(r === "granted" ? "Alertes activées sur cet appareil" : "Alertes refusées par l’appareil"); } }, "Activer les alertes sur cet appareil") : null,
      el("button", { type: "button", class: "primary", onclick: () => ov.remove() }, "Fermer")),
    el("p", { class: "hint" }, "Les alertes arrivent quand l’application est ouverte ou en arrière-plan. Les alertes appli fermée et par e-mail demandent un serveur (à prévoir avec l’informatique)."));
  document.body.append(ov);
}
setInterval(() => { try { updateBell(); } catch {} }, 3000);

/* ============================ Galerie du chantier ============================ */
function viewGallery(c) {
  const app = $("#app"), PAGE = 48;
  const vp = new Set(polesOf(c.id).map((p) => p.id)), vr = new Set(reservesOf(c.id).map((r) => r.id));
  const all = pmetas.filter((m) => m.chantierId === c.id && (m.reserveId ? vr.has(m.reserveId) : vp.has(m.poleId))).sort((a, b) => byDate(b, a));
  const info = (m) => {
    if (m.reserveId) { const r = reserveById(m.reserveId); return { id: r ? r.code : "Réserve", what: m.phase === "correction" ? "Réserve · correction" : "Réserve · constat", kind: "res" }; }
    const p = poleById(m.poleId), s = p && stepsOf(c, p).find((x) => x.id === m.stepId);
    return { id: p ? p.code : "?", what: s ? s.label : "Photo", kind: "step" };
  };
  const q = el("input", { type: "search", placeholder: "Rechercher un ID, une étape, un auteur…" });
  const kind = el("select", {}, el("option", { value: "" }, "Toutes les photos"), el("option", { value: "step" }, "Étapes de pose"), el("option", { value: "res" }, "Réserves"));
  const grid = el("div", { class: "gal" }), more = el("div", { class: "btns" }), cnt = el("p", { class: "hint" });
  let shown = PAGE;
  const draw = () => {
    const t = q.value.trim().toLowerCase();
    const list = all.filter((m) => { const i = info(m); return (!kind.value || kind.value === i.kind) && (!t || `${i.id} ${i.what} ${m.auteur || ""} ${frDate(m.date)}`.toLowerCase().includes(t)); });
    grid.replaceChildren(...list.slice(0, shown).map((m) => { const i = info(m), cap = `${i.id} · ${i.what} · ${frDate(m.date)}${m.auteur ? " · " + m.auteur : ""}`;
      return el("div", { class: "gitem" }, photoThumb(m, cap), el("div", { class: "cap" }, el("b", {}, i.id), el("br"), i.what)); }));
    cnt.textContent = `${list.length} photo${list.length > 1 ? "s" : ""}`;
    more.replaceChildren(list.length > shown ? el("button", { type: "button", onclick: () => { shown += PAGE; draw(); } }, `Afficher plus (${list.length - shown})`) : "");
  };
  q.oninput = () => { shown = PAGE; draw(); }; kind.onchange = () => { shown = PAGE; draw(); };
  app.append(el("div", { class: "card" }, el("h2", {}, "🖼️ Galerie du chantier"), el("div", { class: "grid" }, q, kind), cnt, grid, more));
  draw();
}

/* ============================ PV de réception ============================ */
function sigPad() {
  const cv = el("canvas", { class: "sigpad" }); let drawing = false, dirty = false, ctx;
  const init = () => { const r = cv.getBoundingClientRect(); cv.width = Math.max(300, r.width * 2); cv.height = 300; ctx = cv.getContext("2d"); ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#14202b"; };
  const pos = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.addEventListener("pointerdown", (e) => { if (!ctx) init(); e.preventDefault(); cv.setPointerCapture(e.pointerId); drawing = true; dirty = true; const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y); ctx.stroke(); });
  cv.addEventListener("pointermove", (e) => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
  cv.addEventListener("pointerup", () => { drawing = false; }); cv.addEventListener("pointercancel", () => { drawing = false; });
  return { el: cv, empty: () => !dirty, data: () => (dirty ? cv.toDataURL("image/png") : ""), clear: () => { if (ctx) ctx.clearRect(0, 0, cv.width, cv.height); dirty = false; } };
}
function pvCard(c) {
  const box = el("div", { class: "card" });
  const draw = () => {
    const pv = c.pv || {}, signed = pv.client && pv.client.img, sf = pv.fonroche && pv.fonroche.img;
    box.replaceChildren(el("h2", {}, "📝 PV de réception"),
      el("p", { class: "hint" }, !c.pv ? "Aucun PV rédigé pour ce chantier." : `Réception du ${frDate(pv.date)} · ${signed ? "signé par le client" : "non signé par le client"}${sf ? " et par Fonroche" : ""}.`),
      el("div", { class: "btns" }, el("button", { type: "button", class: "primary", onclick: () => pvEditor(c, draw) }, c.pv ? "Modifier / signer le PV" : "Rédiger le PV"),
        c.pv ? el("button", { type: "button", onclick: () => exportPv(c) }, "📄 Générer le PDF") : null));
  };
  draw(); return box;
}
function pvEditor(c, done) {
  const pv = c.pv || {};
  const date = el("input", { type: "date", value: pv.date || new Date().toISOString().slice(0, 10) });
  const obs = el("textarea", { rows: 5, placeholder: "Observations de réception…" }, pv.obs || "");
  const open = reserves.filter((r) => r.chantierId === c.id && r.statut !== "validee");
  const sel = new Set(pv.resIds || open.map((r) => r.id));
  const nomC = el("input", { placeholder: "Nom et fonction du signataire (client)", value: (pv.client && pv.client.nom) || "" });
  const nomF = el("input", { placeholder: "Nom du signataire Fonroche", value: (pv.fonroche && pv.fonroche.nom) || getAuteur() || "" });
  const padC = sigPad(), padF = sigPad();
  const existing = (who) => who && who.img ? el("div", { class: "hint" }, "Signature enregistrée le " + frDate(who.date) + " : ", el("img", { src: who.img, alt: "signature", style: "height:40px;vertical-align:middle;background:#fff;border:1px solid #ddd" }), " (dessine à nouveau pour la remplacer)") : null;
  const ov = el("div", { class: "modal-ov" }), box = el("div", { class: "modal", style: "max-height:92vh;overflow:auto" }); ov.append(box);
  const collect = () => {
    const sg = (nom, pad, old) => ({ nom: nom.value.trim(), img: pad.empty() ? (old && old.img) || "" : pad.data(), date: pad.empty() ? (old && old.date) || "" : nowIso() });
    return { date: date.value, obs: obs.value.trim(), resIds: [...sel], client: sg(nomC, padC, pv.client), fonroche: sg(nomF, padF, pv.fonroche), updated: nowIso() };
  };
  const save = async () => { c.pv = collect(); await saveChantier(c); done && done(); };
  const add = (...x) => box.append(...x.filter(Boolean));
  add(el("h2", {}, "📝 PV de réception"),
    el("label", {}, "Date de réception", date), el("label", {}, "Observations", obs),
    el("h3", {}, "Réserves émises à la réception"),
    el("p", { class: "hint" }, "Chaque réserve cochée est jointe au PV avec sa photo, son commentaire et sa localisation."),
    ...(open.length ? open.map((r) => { const p = r.kind === "candelabre" && poleById(r.poleId); return el("label", { class: "pvres" }, el("input", { type: "checkbox", checked: sel.has(r.id), onchange: (e) => { e.target.checked ? sel.add(r.id) : sel.delete(r.id); } }), el("span", {}, el("b", {}, r.code), ` ${r.titre || r.description || ""} ${p ? "· " + p.code : ""}`)); }) : [el("p", { class: "hint" }, "Aucune réserve ouverte.")]),
    el("h3", {}, "Signature du client"), el("label", {}, "Nom", nomC), existing(pv.client), padC.el, el("div", { class: "btns" }, el("button", { type: "button", class: "small", onclick: () => padC.clear() }, "Effacer la signature")),
    el("h3", {}, "Signature de Fonroche"), el("label", {}, "Nom", nomF), existing(pv.fonroche), padF.el, el("div", { class: "btns" }, el("button", { type: "button", class: "small", onclick: () => padF.clear() }, "Effacer la signature")),
    el("div", { class: "btns" },
      el("button", { type: "button", class: "primary", onclick: async () => { await save(); toast("PV enregistré"); ov.remove(); } }, "💾 Enregistrer"),
      el("button", { type: "button", onclick: async () => { await save(); ov.remove(); exportPv(c); } }, "📄 Enregistrer et générer le PDF"),
      el("button", { type: "button", onclick: () => ov.remove() }, "Fermer")));
  document.body.append(ov);
}
const pvBlobUrl = (b) => new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = ko; f.readAsDataURL(b); });
async function buildPvPdf(c, setMsg) {
  const { jsPDF } = window.jspdf, doc = new jsPDF({ unit: "mm", format: "a4" }), PW = 210, PH = 297, M = 15, pv = c.pv || {};
  const INK = [20, 32, 43], MUT = [90, 100, 110], OR = [232, 131, 58];
  let y = M;
  const need = (h) => { if (y + h > PH - 18) { doc.addPage(); y = M; } };
  const h2 = (t) => { need(14); y += 4; doc.setFont("helvetica", "bold").setFontSize(12).setTextColor(...OR).text(t.toUpperCase(), M, y); y += 2; doc.setDrawColor(...OR).line(M, y, PW - M, y); y += 5; };
  const para = (t, size = 10, color = INK) => { doc.setFont("helvetica", "normal").setFontSize(size).setTextColor(...color); for (const ln of doc.splitTextToSize(t, PW - 2 * M)) { need(5); doc.text(ln, M, y); y += 4.6; } };
  try { doc.addImage(window.LOGO_DATA, "PNG", M, y, 34, 34 * 434 / 600); } catch {}
  drawClientLogo(doc, c, PW - M - 45, y, 45, 20, true);
  y += 36;
  doc.setFont("helvetica", "bold").setFontSize(18).setTextColor(...INK).text("PROCÈS-VERBAL DE RÉCEPTION", M, y); y += 8;
  doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUT);
  for (const ln of [c.nom || "Chantier", [c.commune, c.client].filter(Boolean).join(" · "), c.codeAffaire ? "Code affaire : " + c.codeAffaire : "", "Date de réception : " + (pv.date ? frDate(pv.date) : "—")].filter(Boolean)) { doc.text(ln, M, y); y += 5; }
  const s = chantierStats(c), rs = reserves.filter((r) => r.chantierId === c.id), cnt = (k) => rs.filter((r) => r.statut === k).length;
  h2("Résumé");
  para(`Candélabres terminés : ${s.done} sur ${s.planned} (${s.pct} %).`);
  para(`Réserves : ${cnt("ouverte")} ouverte(s), ${cnt("traitee")} traitée(s) à valider, ${cnt("validee")} validée(s).`);
  h2("Observations");
  para(pv.obs || "Aucune observation.");
  const sel = rs.filter((r) => (pv.resIds || []).includes(r.id));
  h2(`Réserves émises à la réception (${sel.length})`);
  if (!sel.length) para("Aucune réserve jointe.", 10, MUT);
  let i = 0;
  for (const r of sel) {
    setMsg && setMsg(`Réserve ${++i}/${sel.length}…`);
    const p = r.kind === "candelabre" && poleById(r.poleId), pos = resPos(r), phs = metasOfReserve(r.id, "constat").slice(0, 2), imgs = [];
    for (const m of phs) { try { const b = await getPhotoBlob(m, false); if (b) imgs.push(await pvBlobUrl(b)); } catch {} }
    const desc = doc.splitTextToSize(r.description || r.titre || "", PW - 2 * M - 4);
    const h = 8 + 5 * 2 + desc.length * 4.6 + (imgs.length ? 48 : 0) + 4; need(Math.min(h, 120));
    doc.setDrawColor(210, 205, 195).roundedRect(M, y, PW - 2 * M, Math.min(h, 120), 2, 2);
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...INK).text(`${r.code}${r.titre ? " – " + r.titre : ""}`, M + 3, y + 6);
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUT).text(`Gravité : ${r.gravite || "—"} · Statut : ${RES_LABEL[r.statut] || r.statut}`, M + 3, y + 11);
    doc.text(`Localisation : ${p ? p.code : "hors candélabre"}${pos ? ` · GPS ${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}` : ""}`, M + 3, y + 15.5);
    let yy = y + 21; doc.setFontSize(10).setTextColor(...INK); for (const ln of desc) { doc.text(ln, M + 3, yy); yy += 4.6; }
    let x = M + 3; for (const d of imgs) { try { doc.addImage(d, "JPEG", x, yy, 58, 43.5); } catch {} x += 62; }
    y += Math.min(h, 120) + 4;
  }
  need(70); h2("Signatures");
  const sw = (PW - 2 * M - 10) / 2, box = (x, t, who) => {
    doc.setDrawColor(150).roundedRect(x, y, sw, 42, 2, 2); doc.setFont("helvetica", "bold").setFontSize(10).setTextColor(...INK).text(t, x + 3, y + 6);
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUT).text(`${(who && who.nom) || "—"}${who && who.date ? " · " + frDate(who.date) : ""}`, x + 3, y + 11);
    if (who && who.img) { try { doc.addImage(who.img, "PNG", x + 3, y + 13, sw - 6, (sw - 6) / 2); } catch {} } else doc.text("Non signé", x + 3, y + 25);
  };
  box(M, "Pour le client", pv.client); box(M + sw + 10, "Pour Fonroche", pv.fonroche);
  const n = doc.getNumberOfPages(); for (let k = 1; k <= n; k++) { doc.setPage(k); doc.setFontSize(8).setTextColor(...MUT).text(`${c.nom || ""} – PV de réception – page ${k}/${n}`, PW / 2, PH - 8, { align: "center" }); }
  return doc.output("blob");
}
async function exportPv(c) {
  try {
    const blob = await withBusy((set) => buildPvPdf(c, set), "Génération du PV…");
    const name = `PV de réception - ${baseName(c)}.pdf`;
    download(blob, name);
    if (await enqueueFile(c, "pv", name, blob, "application/pdf")) toast(navigator.onLine ? "☁️ PV mis en file d’envoi vers Drive" : "📴 PV gardé, envoi au retour du réseau"); else toast("PV téléchargé");
    autoFlush();
  } catch (e) { console.error(e); toast("⚠️ Erreur lors de la génération du PV"); }
}
