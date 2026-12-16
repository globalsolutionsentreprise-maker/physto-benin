// Coûts imputés par technicien — PUR et testable. Ne change AUCUNE règle de calcul
// financière : agrège simplement les lignes de dépenses déjà en base, ventilées par
// `personnel_id` (imputation explicite saisie par l'utilisateur). L'investissement
// (matériel durable) est compté à part, jamais mêlé aux charges d'exploitation
// (cohérent avec lib/depenses-affaire.mjs).

const INVEST_CAT = "investissement"

// personnel        : [{ id, nom, prenom, poste }]
// depensesDevis     : [{ montant, categorie, personnel_id }]  (charges imputées à une affaire)
// depensesGlobales  : [{ montant, categorie, personnel_id }]  (charges globales)
// Renvoie une ligne par technicien AYANT au moins une charge imputée, triée par
// charges décroissantes : { id, nom, poste, charges, investissements, total, nb }.
export function coutsParTechnicien(personnel, depensesDevis, depensesGlobales) {
  const byId = new Map()
  for (const p of (personnel || [])) {
    byId.set(p.id, {
      id: p.id,
      nom: [p.prenom, p.nom].filter(Boolean).join(" ") || p.nom || "Technicien",
      poste: p.poste || "",
      charges: 0, investissements: 0, total: 0, nb: 0,
    })
  }
  const ventiler = (rows) => {
    for (const r of (rows || [])) {
      const pid = r.personnel_id
      if (!pid || !byId.has(pid)) continue   // charge non imputée (ou technicien inconnu) : ignorée ici
      const acc = byId.get(pid)
      const m = Number(r.montant) || 0
      if ((r.categorie || "autre") === INVEST_CAT) acc.investissements += m
      else acc.charges += m
      acc.total += m
      acc.nb += 1
    }
  }
  ventiler(depensesDevis)
  ventiler(depensesGlobales)
  return Array.from(byId.values())
    .filter((t) => t.nb > 0)
    .sort((a, b) => b.charges - a.charges || b.total - a.total)
}

// Part des charges NON imputées à un technicien (pour transparence : ce qui reste global).
export function chargesNonImputees(depensesDevis, depensesGlobales) {
  let n = 0, montant = 0
  for (const r of [...(depensesDevis || []), ...(depensesGlobales || [])]) {
    if (!r.personnel_id) { n += 1; montant += Number(r.montant) || 0 }
  }
  return { nb: n, montant }
}
