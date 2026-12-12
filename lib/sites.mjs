// Normalisation d'un établissement (site) reçu de l'UI vers les colonnes DB.
// Pur et testable sans base : coercition superficie, nettoyage des chaînes
// vides -> null, statut par défaut. La validation métier vit ici, pas dans la
// route, pour être couverte par un test unitaire.

export const STATUTS_SITE = ["actif", "inactif", "archive"]

function vide(v) {
  const t = v == null ? "" : String(v).trim()
  return t === "" ? null : t
}

// Retourne { row } prêt pour l'insert/update, ou { error } si invalide.
export function normaliserSite(body) {
  const b = body || {}
  const nom = (b.nom == null ? "" : String(b.nom)).trim()
  if (!nom) return { error: "Nom du site requis" }

  let superficie = null
  if (b.superficie !== "" && b.superficie != null) {
    const n = Number(b.superficie)
    if (!Number.isFinite(n) || n < 0) return { error: "Superficie invalide" }
    superficie = n
  }

  const statut = STATUTS_SITE.includes(b.statut) ? b.statut : "actif"

  return {
    row: {
      nom,
      type_site: vide(b.type_site),
      adresse: vide(b.adresse),
      ville: vide(b.ville),
      superficie,
      contact_nom: vide(b.contact_nom),
      contact_tel: vide(b.contact_tel),
      infos: vide(b.infos),
      statut,
    },
  }
}
