// Suivi des boîtes d'appâtage chez des particuliers SANS contrat. Logique PURE et testable.
// Échéances calculées depuis la date de mise à disposition ; alertes dérivées EN DIRECT
// (comparaison de dates, comme le centre d'actions existant — aucun cron parallèle).
// Dates au format "YYYY-MM-DD", comparaisons par chaîne (tz-safe).

export const JOURS_INSPECTION = 15   // J+15
export const JOURS_RECUPERATION = 30 // J+30
export const SEUIL_PROCHE = 3        // "à l'approche" = dans les 3 jours

// Statuts de suivi (jamais de clôture automatique à J+30).
export const STATUTS = ["en_cours", "recuperation_partielle", "cloture", "conserve_client", "prolonge"]
export const STATUT_OUVERT = ["en_cours", "recuperation_partielle", "prolonge"] // cycle encore actif

function ajouterJours(dateISO, n) {
  if (!dateISO) return null
  const d = new Date(dateISO.slice(0, 10) + "T00:00:00Z")
  if (isNaN(d.getTime())) return null
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export function jourISO(now) {
  const d = now ? new Date(now) : new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())).toISOString().slice(0, 10)
}

// Échéances par défaut à partir de la mise à disposition (modifiables ensuite par l'utilisateur).
export function echeances(dateMiseDispo) {
  return {
    date_inspection: ajouterJours(dateMiseDispo, JOURS_INSPECTION),
    date_recuperation: ajouterJours(dateMiseDispo, JOURS_RECUPERATION),
  }
}

// État d'une échéance : effectuee | retard | aujourdhui | proche | a_venir | sans_date.
export function etatEcheance(dateEcheance, faite, now) {
  if (faite) return "effectuee"
  if (!dateEcheance) return "sans_date"
  const auj = jourISO(now)
  const d = dateEcheance.slice(0, 10)
  if (d < auj) return "retard"
  if (d === auj) return "aujourdhui"
  if (d <= ajouterJours(auj, SEUIL_PROCHE)) return "proche"
  return "a_venir"
}

// Une inspection est "faite" si inspection_faite_at est posée.
// Une récupération est "faite" (échéance soldée) si le suivi est clôturé OU conservé client :
// une récupération PARTIELLE laisse l'alerte active pour le matériel restant.
export function inspectionFaite(s) { return !!s.inspection_faite_at }
export function recuperationSoldee(s) { return s.statut === "cloture" || s.statut === "conserve_client" }

export function alertes(suivi, now) {
  return {
    inspection: etatEcheance(suivi.date_inspection, inspectionFaite(suivi), now),
    recuperation: etatEcheance(suivi.date_recuperation, recuperationSoldee(suivi), now),
  }
}

// Agrégats pour le tableau de bord : par catégorie (inspection / récupération),
// nombre d'opérations à venir / aujourd'hui / en retard / effectuées.
export function compteurs(suivis, now) {
  const vide = () => ({ a_venir: 0, aujourdhui: 0, retard: 0, effectuees: 0, proche: 0 })
  const acc = { inspection: vide(), recuperation: vide() }
  const bump = (cat, etat) => {
    if (etat === "effectuee") acc[cat].effectuees++
    else if (etat === "retard") acc[cat].retard++
    else if (etat === "aujourdhui") acc[cat].aujourdhui++
    else if (etat === "proche") { acc[cat].proche++; acc[cat].a_venir++ }
    else if (etat === "a_venir") acc[cat].a_venir++
  }
  for (const s of (suivis || [])) {
    const a = alertes(s, now)
    bump("inspection", a.inspection)
    bump("recuperation", a.recuperation)
  }
  return acc
}

// Récupération : solde du matériel. Retourne le statut résultant SANS clôture automatique.
//  - toutes récupérées -> 'cloture' PROPOSÉ (la clôture reste une confirmation explicite côté API) ;
//  - partielle -> 'recuperation_partielle' + reste à récupérer.
export function resultatRecuperation(nbInstallees, nbRecuperees) {
  const inst = Math.max(0, Number(nbInstallees) || 0)
  const rec = Math.max(0, Number(nbRecuperees) || 0)
  const reste = Math.max(0, inst - rec)
  return { complete: reste === 0 && inst > 0, reste, statutPropose: reste === 0 && inst > 0 ? "cloture" : "recuperation_partielle" }
}
