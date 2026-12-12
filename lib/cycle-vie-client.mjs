// Phase 3 — Règles de cycle de vie client. Pur et testable (aucun accès DB).
// Le pipeline commercial (table prospects) reste distinct : ici on classe un
// CLIENT déjà créé. On ne propose JAMAIS 'inactif' ni 'ancien' automatiquement
// (non dérivables de façon fiable) : les cas douteux sont signalés, pas attribués.

export const STATUTS_CLIENT = ["prospect", "actif", "inactif", "ancien"]

export function statutClientValide(s) {
  return STATUTS_CLIENT.indexOf(s) !== -1
}

// Nombre de mois (approché) entre une date ISO et maintenant. null si date absente/invalide.
export function moisEntre(dateISO, now) {
  if (!dateISO) return null
  const d = new Date(dateISO)
  if (isNaN(d.getTime())) return null
  const n = now ? new Date(now) : new Date()
  if (isNaN(n.getTime())) return null
  return (n.getFullYear() - d.getFullYear()) * 12 + (n.getMonth() - d.getMonth())
}

// Classement proposé d'un client pour le backfill (consultation seule).
// ctx = { devis: [{crm_statut, type_crm, date_debut_contrat}], derniereActivite: ISO|null }
// opts = { seuilInactifMois?, now? }
// Retour : { statutPropose, certain, raison }
export function classerClient(ctx, opts) {
  const o = opts || {}
  const seuil = Number(o.seuilInactifMois) || 12
  const devis = (ctx && ctx.devis) || []
  const hasConverti = devis.some((d) => d.crm_statut === "converti")
  const hasContratActif = devis.some((d) => d.type_crm === "contrat" && !!d.date_debut_contrat)
  const hasDevis = devis.length > 0
  const mois = moisEntre(ctx && ctx.derniereActivite, o.now)

  if (hasConverti || hasContratActif) {
    if (mois != null && mois > seuil) {
      // Affaire gagnée mais plus d'activité depuis longtemps : ne pas trancher
      // actif/inactif à la place du DG -> proposé 'actif' mais marqué incertain.
      return { statutPropose: "actif", certain: false, raison: "Affaire gagnée, mais dernière activité il y a " + mois + " mois — à vérifier (inactif ?)" }
    }
    return { statutPropose: "actif", certain: true, raison: "Devis converti ou contrat actif" }
  }
  if (hasDevis) {
    return { statutPropose: "prospect", certain: true, raison: "Devis en cours, aucune conversion" }
  }
  return { statutPropose: "prospect", certain: true, raison: "Aucun devis enregistré" }
}
