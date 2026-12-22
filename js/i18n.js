/* Internationalisation : français (langue source), anglais, espagnol, allemand.
   - t("Texte français", {n: 3}) pour les textes construits en JavaScript ({n} remplacé).
   - Les textes déjà affichés dans la page sont traduits automatiquement si leur texte exact figure dans DICT.
   - Pour ajouter un texte : une ligne dans DICT.  Pour ajouter une langue : une entrée dans LANGS + une colonne. */
const LANGS = { fr: "Français", en: "English", es: "Español", de: "Deutsch" };
// DICT["texte français"] = [anglais, espagnol, allemand]
const DICT = {
  "Carte": ["Map", "Mapa", "Karte"], "Liste": ["List", "Lista", "Liste"], "Réserves": ["Snags", "Reservas", "Mängel"],
  "Galerie": ["Gallery", "Galería", "Galerie"], "Chantier": ["Site", "Obra", "Baustelle"],
  "Galerie du chantier": ["Site gallery", "Galería de la obra", "Baustellengalerie"],
  "Toutes les photos": ["All photos", "Todas las fotos", "Alle Fotos"], "Étapes de pose": ["Installation steps", "Etapas de instalación", "Montageschritte"],
  "Afficher plus": ["Show more", "Mostrar más", "Mehr anzeigen"],
  "Notifications": ["Notifications", "Notificaciones", "Benachrichtigungen"],
  "Tout marquer comme lu": ["Mark all as read", "Marcar todo como leído", "Alle als gelesen markieren"],
  "Activer les alertes sur cet appareil": ["Enable alerts on this device", "Activar alertas en este dispositivo", "Benachrichtigungen auf diesem Gerät aktivieren"],
  "Fermer": ["Close", "Cerrar", "Schließen"], "Enregistrer": ["Save", "Guardar", "Speichern"], "Annuler": ["Cancel", "Cancelar", "Abbrechen"],
  "Valider": ["Validate", "Validar", "Bestätigen"], "Supprimer": ["Delete", "Eliminar", "Löschen"], "Modifier": ["Edit", "Editar", "Bearbeiten"],
  "Effacer la signature": ["Clear signature", "Borrar la firma", "Unterschrift löschen"],
  "Annuler le dernier": ["Undo last", "Deshacer el último", "Letzten rückgängig"], "Tout effacer": ["Clear all", "Borrar todo", "Alles löschen"],
  "Revenir à l’original": ["Back to original", "Volver al original", "Zum Original zurück"],
  "Trait": ["Pen", "Trazo", "Stift"], "Flèche": ["Arrow", "Flecha", "Pfeil"], "Cercle": ["Circle", "Círculo", "Kreis"], "Carré": ["Square", "Cuadrado", "Quadrat"], "Texte": ["Text", "Texto", "Text"],
  "Fin": ["Thin", "Fino", "Dünn"], "Moyen": ["Medium", "Medio", "Mittel"], "Épais": ["Thick", "Grueso", "Dick"],
  "PV de réception": ["Acceptance report", "Acta de recepción", "Abnahmeprotokoll"], "Rédiger le PV": ["Write the report", "Redactar el acta", "Protokoll erstellen"],
  "Modifier / signer le PV": ["Edit / sign the report", "Editar / firmar el acta", "Protokoll bearbeiten / unterschreiben"],
  "Générer le PDF": ["Generate PDF", "Generar PDF", "PDF erstellen"], "Date de réception": ["Acceptance date", "Fecha de recepción", "Abnahmedatum"],
  "Observations": ["Observations", "Observaciones", "Anmerkungen"], "Réserves émises à la réception": ["Snags issued at acceptance", "Reservas emitidas en la recepción", "Bei der Abnahme festgestellte Mängel"],
  "Signature du client": ["Client signature", "Firma del cliente", "Unterschrift des Kunden"], "Signature de Fonroche": ["Fonroche signature", "Firma de Fonroche", "Unterschrift von Fonroche"],
  "Nom": ["Name", "Nombre", "Name"], "Aucun PV rédigé pour ce chantier.": ["No report written for this site.", "Ningún acta redactada para esta obra.", "Für diese Baustelle wurde kein Protokoll erstellt."],
  "Exports": ["Exports", "Exportaciones", "Exporte"], "Équipe": ["Team", "Equipo", "Team"], "Langue": ["Language", "Idioma", "Sprache"],
  "Mon compte": ["My account", "Mi cuenta", "Mein Konto"], "Se déconnecter": ["Sign out", "Cerrar sesión", "Abmelden"], "Connexion": ["Sign in", "Iniciar sesión", "Anmelden"],
  "Mot de passe": ["Password", "Contraseña", "Passwort"], "Retour": ["Back", "Volver", "Zurück"], "Mes chantiers": ["My sites", "Mis obras", "Meine Baustellen"],
  "Ouverte": ["Open", "Abierta", "Offen"], "Traitée – à valider": ["Handled – to validate", "Tratada – por validar", "Bearbeitet – zu bestätigen"], "Validée": ["Validated", "Validada", "Bestätigt"],
  "Prendre une photo": ["Take a photo", "Hacer una foto", "Foto aufnehmen"], "Rechercher": ["Search", "Buscar", "Suchen"],
  "Rien à signaler : aucune réserve à valider ni déplacement en attente.": ["Nothing to report: no snag to validate and no pending move.", "Nada que señalar: ninguna reserva por validar ni traslado pendiente.", "Nichts zu melden: keine Mängel zu bestätigen und keine ausstehende Verschiebung."],
};
const I18N = { lang: (() => { try { return localStorage.getItem("sc-lang") || ""; } catch { return ""; } })() };
if (!LANGS[I18N.lang]) I18N.lang = (navigator.language || "fr").slice(0, 2); if (!LANGS[I18N.lang]) I18N.lang = "fr";
const _idx = { fr: -1, en: 0, es: 1, de: 2 };
function trCore(s) { // traduit un texte exact (sans les emojis/espaces de début, ni ponctuation finale)
  if (I18N.lang === "fr" || !s) return s;
  const m = /^([^\p{L}\p{N}]*)([\s\S]*?)(\s*[:….]*\s*)$/u.exec(s); if (!m) return s;
  const e = DICT[m[2]] || DICT[m[2] + (m[3].includes(".") ? "." : "")]; const v = e && e[_idx[I18N.lang]];
  return v ? m[1] + v + m[3] : s;
}
function t(s, p) { let r = I18N.lang === "fr" ? s : (DICT[s] && DICT[s][_idx[I18N.lang]]) || trCore(s); if (p) for (const k in p) r = r.replaceAll("{" + k + "}", p[k]); return r; }
const _orig = new WeakMap(); // nœud ou élément -> texte français d'origine
const ATTRS = ["placeholder", "title", "aria-label"];
function trNode(n) {
  if (n.nodeType === 3) {
    if (!n.parentNode || /^(SCRIPT|STYLE|TEXTAREA)$/.test(n.parentNode.nodeName)) return;
    const cur = n.nodeValue; if (n._tr !== undefined && cur !== n._tr) { _orig.delete(n); } // contenu changé par l'appli
    const src = _orig.has(n) ? _orig.get(n) : cur; if (!_orig.has(n)) _orig.set(n, cur);
    const out = I18N.lang === "fr" ? src : trCore(src); n._tr = out; if (out !== cur) n.nodeValue = out;
  } else if (n.nodeType === 1) {
    if (/^(SCRIPT|STYLE)$/.test(n.nodeName)) return;
    for (const a of ATTRS) if (n.hasAttribute(a)) { let o = _orig.get(n) || {}; const cur = n.getAttribute(a); if (o[a] === undefined || o["_" + a] !== cur) o[a] = cur; const out = I18N.lang === "fr" ? o[a] : trCore(o[a]); o["_" + a] = out; _orig.set(n, o); if (out !== cur) n.setAttribute(a, out); }
    n.childNodes.forEach(trNode);
  }
}
let _busy = false;
const _mo = new MutationObserver((ms) => { if (_busy) return; _busy = true; try { for (const m of ms) { if (m.type === "childList") m.addedNodes.forEach(trNode); else if (m.type === "characterData") trNode(m.target); } } finally { _busy = false; } });
function setLang(l) {
  if (!LANGS[l]) return; I18N.lang = l; try { localStorage.setItem("sc-lang", l); } catch {}
  document.documentElement.lang = l; _busy = true; try { trNode(document.body); } finally { _busy = false; }
  const s = document.getElementById("langSel"); if (s) s.value = l;
}
document.addEventListener("DOMContentLoaded", () => {
  const s = document.getElementById("langSel");
  if (s) { for (const [k, v] of Object.entries(LANGS)) s.append(new Option(v, k)); s.value = I18N.lang; s.onchange = () => setLang(s.value); }
  _mo.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.documentElement.lang = I18N.lang; trNode(document.body);
});
