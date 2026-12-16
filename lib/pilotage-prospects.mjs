// Phase 3 — Incrément 6B. Pilotage commercial des prospects.
// PUR et testable (aucun accès DB/réseau). Lecture seule : ne modifie jamais un
// prospect. Réutilise les champs existants de la table prospects (dernier_contact,
// prochaine_relance, montant_potentiel, statut). Distinct du centre 6A (clients).

import { jourISO } from "./interactions-client.mjs"

export const STATUTS_FERMES = ["gagne", "perdu"]
export const SEUIL_INACTIF_DEFAUT = 14

const jour = (v) => (v ? String(v).slice(0, 10) : null)

// Un prospect est "ouvert" tant qu'il n'est ni gagné ni perdu.
export function estOuvert(p) {
  return !!p && STATUTS_FERMES.indexOf(p.statut) === -1
}

// Jours écoulés depuis une date (positif si passée), calcul UTC déterministe.
export function joursDepuis(dateISO, now) {
  const d = jour(dateISO)
  if (!d) return null
  const n = jourISO(now)
  const A = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
  const B = Date.UTC(+n.slice(0, 4), +n.slice(5, 7) - 1, +n.slice(8, 10))
  return Math.round((B - A) / 86400000)
}

// Seuil d'inactivité : paramètre `prospect_inactif_jours` s'il existe (>0), sinon 14.
export function seuilInactif(valeurParam) {
  const n = Number(valeurParam)
  return Number.isFinite(n) && n > 0 ? n : SEUIL_INACTIF_DEFAUT
}

// Prospect OUVERT sans activité récente : jamais contacté, ou dernier contact
// au-delà du seuil (en jours). Les prospects fermés ne sont jamais "sans activité".
export function prospectSansActivite(p, seuilJours, now) {
  if (!estOuvert(p)) return false
  const seuil = seuilInactif(seuilJours)
  if (!p.dernier_contact) return true
  const j = joursDepuis(p.dernier_contact, now)
  return j != null && j >= seuil
}

// Relance échue d'un prospect ouvert (prochaine_relance <= aujourd'hui).
export function relanceEchue(p, now) {
  if (!estOuvert(p) || !p.prochaine_relance) return false
  return jour(p.prochaine_relance) <= jourISO(now)
}

// Score de priorité déterministe. Paliers garantissant qu'une relance échue prime
// toujours sur une simple inactivité, et que le montant ne neutralise jamais
// l'urgence (sa contribution reste sous l'écart entre paliers) :
//   - relance échue   : 2000 + min(jours de retard, 999)
//   - sans activité   : 1000 + min(jours depuis contact, 999)   [si pas de relance échue]
//   - sinon           : 0
//   + bonus montant    : 0..100 (montant_potentiel plafonné à 1 000 000)
// Un prospect fermé a un score 0.
export function scorePriorite(p, seuilJours, now) {
  if (!estOuvert(p)) return 0
  let base = 0
  if (relanceEchue(p, now)) {
    const retard = joursDepuis(p.prochaine_relance, now)
    base = 2000 + Math.min(retard != null && retard > 0 ? retard : 0, 999)
  } else if (prospectSansActivite(p, seuilJours, now)) {
    const anc = p.dernier_contact ? (joursDepuis(p.dernier_contact, now) || 0) : 999
    base = 1000 + Math.min(anc, 999)
  }
  const montant = Number(p.montant_potentiel)
  const bonus = Number.isFinite(montant) && montant > 0 ? Math.min(montant / 1000000, 1) * 100 : 0
  return base + bonus
}

// Agrégat des opportunités OUVERTES : nombre + somme des montants potentiels.
export function agregerOpportunites(prospects) {
  let ouvertes = 0
  let valeurPipeline = 0
  for (const p of prospects || []) {
    if (!estOuvert(p)) continue
    ouvertes++
    const m = Number(p.montant_potentiel)
    if (Number.isFinite(m) && m > 0) valeurPipeline += m
  }
  return { ouvertes, valeurPipeline }
}

// Nombre de prospects ouverts sans activité récente.
export function compterSansActivite(prospects, seuilJours, now) {
  let n = 0
  for (const p of prospects || []) if (prospectSansActivite(p, seuilJours, now)) n++
  return n
}

// Tri décroissant par score de priorité (déterministe : départage par nom).
export function trierParPriorite(prospects, seuilJours, now) {
  return (prospects || []).slice().sort((a, b) => {
    const d = scorePriorite(b, seuilJours, now) - scorePriorite(a, seuilJours, now)
    if (d) return d
    return String(a.nom || "").localeCompare(String(b.nom || ""))
  })
}
