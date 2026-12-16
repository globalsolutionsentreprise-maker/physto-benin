// Phase 3 — Incrément 6C-1. Performance commerciale COLLECTIVE.
// PUR et testable (aucun accès DB/réseau). Fondé EXCLUSIVEMENT sur des dates
// réellement disponibles : prospects.created_at (nouveaux), date du devis lié
// (conversions), devis.created_at (devis générés). Aucune date de changement de
// statut prospect n'existe en base : on ne reconstitue JAMAIS les performances
// passées du pipeline. Réutilise les fonctions de période/conversion de l'Inc.4A.

import { dansPeriode, compterConversions, tauxConversion, indexDevisParId } from "./pilotage-cycle-vie.mjs"

export const STATUTS_PROSPECT = ["a_contacter", "contacte", "qualification", "relance", "rdv", "devis_transmis", "negociation", "gagne", "perdu"]

// Nouveaux prospects créés dans la période (prospects.created_at).
export function nouveauxProspects(prospects, bornes) {
  return (prospects || []).filter((p) => p && dansPeriode(p.created_at, bornes)).length
}

// Devis générés dans la période : nombre + valeur (montant_net). La "valeur des
// devis générés" n'est NI le chiffre d'affaires facturé NI les encaissements :
// on somme uniquement montant_net, une seule fois par devis (pas de double compte).
export function devisGeneres(devis, bornes) {
  let nombre = 0
  let valeur = 0
  for (const d of devis || []) {
    if (!d || !dansPeriode(d.created_at, bornes)) continue
    nombre++
    const m = Number(d.montant_net)
    if (Number.isFinite(m) && m > 0) valeur += m
  }
  return { nombre, valeur }
}

// Répartition ACTUELLE (snapshot) des prospects par statut.
export function repartitionStatutsProspects(prospects) {
  const rep = { total: 0 }
  for (const s of STATUTS_PROSPECT) rep[s] = 0
  for (const p of prospects || []) {
    if (!p) continue
    rep.total++
    if (p.statut in rep) rep[p.statut]++
  }
  return rep
}

// Agrégat collectif pour une période donnée (bornes de l'Inc.4A).
// tauxCloture = gagné / (gagné + perdu) : indicateur du PORTEFEUILLE CLÔTURÉ ACTUEL,
// pas un taux de conversion historique par période.
export function performanceCollective(data, bornes) {
  const prospects = (data && data.prospects) || []
  const devis = (data && data.devis) || []
  const devisById = indexDevisParId(devis)
  return {
    bornes: bornes || null,
    nouveauxProspects: nouveauxProspects(prospects, bornes),
    conversions: compterConversions(prospects, devisById, bornes),
    devisGeneres: devisGeneres(devis, bornes),
    repartition: repartitionStatutsProspects(prospects),
    tauxCloture: tauxConversion(prospects), // { gagne, perdu, taux }
  }
}
