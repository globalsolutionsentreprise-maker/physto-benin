// Phase 3 Inc.4A — logique pure de pilotage du cycle de vie client.
// Lecture seule, aucun effet de bord. Honnêteté des données :
//  - DEBUT_SUIVI : l'historique de statut n'existe réellement qu'à partir du backfill
//    (Inc.1, 13/12/2026). Avant, aucune évolution n'est reconstituable.
//  - Les lignes de backfill (user_email = BACKFILL_MARKER) sont un événement de masse,
//    pas de vraies entrées/sorties : exclues par défaut des comptages d'évolution.
//  - "a_qualifier" (statut NULL) n'est JAMAIS un statut métier : jamais compté comme actif.
//  - Comptes de test exclus par défaut (jamais supprimés ni fusionnés en base).

export const DEBUT_SUIVI = "2026-12-13"
export const BACKFILL_MARKER = "backfill-phase3"
export const STATUTS = ["prospect", "actif", "inactif", "ancien", "a_qualifier"]

// Compte de test : nom/prénom/entreprise contient "test" (insensible à la casse).
// Volontairement conservateur : "Habib Mémé" (doublon réel) N'EST PAS un test.
export function estCompteTest(c) {
  if (!c) return false
  const s = [c.nom, c.prenom, c.entreprise].filter(Boolean).join(" ").toLowerCase()
  return s.indexOf("test") !== -1
}

export function filtrerClients(clients, inclureTest) {
  const list = clients || []
  return inclureTest ? list.slice() : list.filter((c) => !estCompteTest(c))
}

// Répartition par statut. statut NULL/absent -> "a_qualifier". Valeur inconnue ignorée.
export function repartitionStatuts(clients) {
  const r = { prospect: 0, actif: 0, inactif: 0, ancien: 0, a_qualifier: 0, total: 0 }
  for (const c of clients || []) {
    const k = c && c.statut ? c.statut : "a_qualifier"
    if (r[k] == null) continue
    r[k]++
    r.total++
  }
  return r
}

// Format une date (y, m 0-based, d) en "YYYY-MM-DD", avec report correct (ex. mois 12).
function ymd(y, m, d) {
  const dt = new Date(y, m, d)
  const mm = String(dt.getMonth() + 1).padStart(2, "0")
  const dd = String(dt.getDate()).padStart(2, "0")
  return dt.getFullYear() + "-" + mm + "-" + dd
}
// Composants [année, mois0] d'une ancre. Une chaîne date-only (YYYY-MM-DD) est lue
// telle quelle (pas de conversion de fuseau), sinon on retombe sur l'objet Date.
function ancre(ref) {
  if (!ref) { const n = new Date(); return [n.getFullYear(), n.getMonth()] }
  const s = String(ref)
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return [parseInt(s.slice(0, 4), 10), parseInt(s.slice(5, 7), 10) - 1]
  const d = new Date(ref)
  return [d.getFullYear(), d.getMonth()]
}

// Bornes d'une période, en chaînes "YYYY-MM-DD" : { debut (inclus), fin (EXCLUSIF) }.
// type: mois|trimestre|annee|perso. Comparaison par jour calendaire (UTC de stockage),
// déterministe et indépendante du fuseau de la machine.
export function bornesPeriode(type, ref, debutISO, finISO) {
  if (type === "perso") {
    const debut = debutISO ? String(debutISO).slice(0, 10) : null
    let fin = null
    if (finISO) { const f = ancre(finISO); fin = ymd(f[0], f[1], parseInt(String(finISO).slice(8, 10), 10) + 1) }
    return { debut, fin }
  }
  const a = ancre(ref)
  const y = a[0], m = a[1]
  if (type === "annee") return { debut: ymd(y, 0, 1), fin: ymd(y + 1, 0, 1) }
  if (type === "trimestre") {
    const q = Math.floor(m / 3) * 3
    return { debut: ymd(y, q, 1), fin: ymd(y, q + 3, 1) }
  }
  return { debut: ymd(y, m, 1), fin: ymd(y, m + 1, 1) }
}

// Vrai si le jour (10 premiers caractères ISO) de dateISO est dans [debut, fin).
export function dansPeriode(dateISO, bornes) {
  if (!dateISO || !bornes) return false
  const day = String(dateISO).slice(0, 10)
  if (day.length < 10) return false
  if (bornes.debut && day < bornes.debut) return false
  if (bornes.fin && day >= bornes.fin) return false
  return true
}

export function compterNouveauxClients(clients, bornes) {
  return (clients || []).filter((c) => dansPeriode(c && c.created_at, bornes)).length
}

// Entrées/sorties du portefeuille ACTIF sur une période, depuis l'historique des statuts.
// Exclut par défaut le backfill. Entrée = passage À 'actif' ; sortie = passage DE 'actif'.
export function entreesSortiesActif(historique, bornes, inclureBackfill) {
  let entrees = 0
  let sorties = 0
  for (const h of historique || []) {
    if (!inclureBackfill && h && h.user_email === BACKFILL_MARKER) continue
    if (!dansPeriode(h && h.created_at, bornes)) continue
    if (h.nouveau_statut === "actif" && h.ancien_statut !== "actif") entrees++
    if (h.ancien_statut === "actif" && h.nouveau_statut !== "actif") sorties++
  }
  return { entrees, sorties }
}

// Date de conversion d'un prospect gagné : devis lié (devis_id) si dispo, sinon
// dernier_contact, sinon created_at du prospect. (Pas de champ converted_at natif.)
export function dateConversion(prospect, devisById) {
  if (!prospect) return null
  const d = prospect.devis_id && devisById ? devisById[prospect.devis_id] : null
  return (d && d.created_at) || prospect.dernier_contact || prospect.created_at || null
}

// Conversions prospects -> clients sur une période (prospects 'gagne' uniquement).
// Séparé des "nouveaux clients" : à ne jamais additionner (un converti crée 1 client).
export function compterConversions(prospects, devisById, bornes) {
  return (prospects || []).filter(
    (p) => p && p.statut === "gagne" && dansPeriode(dateConversion(p, devisById), bornes)
  ).length
}

// Taux de conversion global (hors période) : gagne / (gagne + perdu). null si aucune issue.
export function tauxConversion(prospects) {
  let g = 0
  let pr = 0
  for (const p of prospects || []) {
    if (p && p.statut === "gagne") g++
    else if (p && p.statut === "perdu") pr++
  }
  const base = g + pr
  return { gagne: g, perdu: pr, taux: base ? Math.round((g / base) * 100) : null }
}

export function indexDevisParId(devis) {
  const m = {}
  for (const d of devis || []) if (d && d.id) m[d.id] = d
  return m
}
