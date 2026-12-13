// Phase 3 Inc.3 — prédicat pur de filtrage d'un client par statut de cycle de vie.
// "tous" (ou vide) = aucun filtre. "a_qualifier" = statut ABSENT (NULL) : c'est un
// filtre d'affichage, JAMAIS une valeur stockée en base. Les autres valeurs =
// égalité stricte avec le statut réellement enregistré (prospect/actif/inactif/ancien).
export function clientMatchStatut(statut, filtre) {
  if (!filtre || filtre === "tous") return true
  if (filtre === "a_qualifier") return !statut
  return statut === filtre
}
