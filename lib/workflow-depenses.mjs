// Workflow de validation DG des dépenses soumises (ex. par Fabrice). PUR et testable.
// Sépare STRICTEMENT la dépense SOUMISE (table depenses_soumissions, file d'attente) de
// la dépense COMPTABILISÉE (depenses_devis/globales, qui alimentent les consolidations).
// Seule une soumission VALIDÉE génère une ligne comptable (côté serveur).

// États (6 du cahier des charges ; « soumise » = « En attente de validation DG »).
export const STATUTS = ["brouillon", "soumise", "a_corriger", "validee", "rejetee"]
export const LABELS_STATUT = {
  brouillon: "Brouillon",
  soumise: "En attente de validation DG",
  a_corriger: "À corriger",
  validee: "Validée",
  rejetee: "Rejetée",
}

// Catégories de soumission (les 3 natures autorisées pour Fabrice).
export const CATEGORIES_SOUMISSION = [
  { cle: "personnel", label: "Charges du personnel" },
  { cle: "produits", label: "Achats de produits" },
  { cle: "intervention", label: "Dépenses d'intervention" },
]
export function categorieSoumissionValide(c) { return CATEGORIES_SOUMISSION.some((x) => x.cle === c) }

// Une soumission est comptabilisée UNIQUEMENT si validée.
export function estComptabilisee(statut) { return statut === "validee" }
// Le soumetteur peut éditer les champs tant que brouillon ou à corriger.
export function editableParSoumetteur(statut) { return statut === "brouillon" || statut === "a_corriger" }
// Terminal : plus aucune transition.
export function estTerminal(statut) { return statut === "validee" || statut === "rejetee" }

// Transitions autorisées : qui (soumetteur|dg) peut passer de -> vers.
//  - soumetteur : brouillon->soumise, a_corriger->soumise, a_corriger->brouillon. JAMAIS valider/rejeter.
//  - dg (admin) : soumise->validee|rejetee|a_corriger.
const T = {
  soumetteur: { brouillon: ["soumise"], a_corriger: ["soumise", "brouillon"] },
  dg: { soumise: ["validee", "rejetee", "a_corriger"] },
}
export function transitionAutorisee(role, de, vers) {
  const r = role === "dg" ? "dg" : "soumetteur"
  return !!(T[r][de] && T[r][de].includes(vers))
}

// Décision DG -> nouvel état (+ exige un motif pour rejet/correction).
export function appliquerDecision(statutActuel, decision, motif) {
  if (statutActuel !== "soumise") return { ok: false, erreur: "Seule une dépense en attente peut être décidée." }
  const map = { valider: "validee", rejeter: "rejetee", corriger: "a_corriger" }
  const vers = map[decision]
  if (!vers) return { ok: false, erreur: "Décision inconnue." }
  if ((decision === "rejeter" || decision === "corriger") && !(motif && String(motif).trim())) {
    return { ok: false, erreur: "Un motif est obligatoire pour rejeter ou demander une correction." }
  }
  return { ok: true, statut: vers }
}

// Table comptable cible d'une soumission validée : rattachée à une affaire -> depenses_devis,
// sinon dépense générale -> depenses_globales. (Aucune règle de calcul modifiée : on insère
// une ligne de dépense ordinaire que les consolidations existantes agrègent déjà.)
export function tableComptable(soumission) {
  return soumission && soumission.devis_id ? "depenses_devis" : "depenses_globales"
}

// Ligne comptable à insérer lors de la validation (jamais avant). Catégorie « investissement »
// préservée telle quelle (comptée à part par les consolidations existantes).
export function ligneComptable(soumission) {
  const base = {
    libelle: soumission.libelle || null,
    montant: Number(soumission.montant) || 0,
    categorie: soumission.categorie || "autre",
    date: soumission.date || null,
    personnel_id: soumission.personnel_id || null,
  }
  if (soumission.devis_id) base.devis_id = soumission.devis_id
  return base
}
