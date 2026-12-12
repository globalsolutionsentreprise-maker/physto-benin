// Agrégation en LECTURE SEULE de l'historique d'un client à partir des modules
// existants (devis, contrats, interventions, rapports, certificats, fiches,
// journal). Aucune donnée inventée : un événement n'existe que si sa source
// porte une date. Tri du plus récent au plus ancien, sans doublon.
// Pur et testable (aucun accès réseau/DB).

function toNum(v) {
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

export function construireHistorique(data) {
  const d = data || {}
  const devis = d.devis || []
  const contrats = d.contrats || []
  const interventions = d.interventions || []
  const rapportsVisite = d.rapportsVisite || []
  const rapportsInterv = d.rapportsInterv || []
  const certificats = d.certificats || []
  const fiches = d.fiches || []
  const journal = d.journal || []

  const byId = {}
  for (const x of devis) byId[x.id] = x
  const refOf = (id) => { const x = byId[id]; return x ? (x.numero || "") : "" }
  const siteOf = (id) => { const x = byId[id]; return x ? (x.etablissement_nom || null) : null }

  const ev = []
  const add = (ts, kind, nature, ref, site, montant, statut, rid) => {
    if (!ts) return // pas de date réelle => pas d'événement (on n'invente pas)
    const s = String(ts)
    ev.push({ ts: s, date: s.slice(0, 10), kind, nature, ref: ref || "", site: site || null, montant: toNum(montant), statut: statut || null, rid: rid == null ? null : rid })
  }

  for (const x of devis) {
    add(x.date_envoi || x.dateDevis || x.created_at, "devis", "Devis", x.numero, x.etablissement_nom || null,
      (x.montant_net != null ? x.montant_net : (x.montant_total != null ? x.montant_total : x.montantDevis)),
      (x.crm_statut || x.statut), x.id)
    const df = x.date_facture_crm || x.dateFacture
    if (df) add(df, "facture", "Facture", x.numero, x.etablissement_nom || null,
      (x.montant_facture_crm != null ? x.montant_facture_crm : x.montantFacture), null, x.id)
  }
  for (const c of contrats) add(c.date_generation || c.created_at, "contrat", "Contrat généré", refOf(c.devis_id), siteOf(c.devis_id), null, null, c.id)
  for (const i of interventions) {
    if (i.type_passage === "rapport") continue // jalon, pas un passage terrain
    add(i.date_intervention || i.created_at, "intervention", "Intervention", refOf(i.devis_id), siteOf(i.devis_id), i.montant_prestataire, i.statut, i.id)
  }
  for (const r of rapportsVisite) add(r.date_visite || r.created_at, "rapport_visite", "Rapport de visite", r.numero_unique || refOf(r.devis_id), siteOf(r.devis_id), null, null, r.id)
  for (const r of rapportsInterv) add(r.date_intervention || r.created_at, "rapport_interv", "Rapport d'intervention", r.numero_unique || refOf(r.devis_id), siteOf(r.devis_id), null, null, r.id)
  for (const c of certificats) add(c.created_at || c.date, "certificat", "Certificat", c.numero_unique || refOf(c.devis_id), siteOf(c.devis_id), null, (c.envoye ? "envoyé" : "émis"), c.id)
  for (const f of fiches) add(f.date || f.created_at, "fiche", "Fiche de passage", refOf(f.devis_id), siteOf(f.devis_id), null, null, f.id)
  for (const h of journal) add(h.created_at, "journal", h.action || "Échange", refOf(h.devis_id), siteOf(h.devis_id), null, null, h.id)

  // Dédoublonnage (une source = un événement) puis tri décroissant (ISO comparable).
  const seen = new Set()
  return ev
    .filter((e) => { const k = e.kind + ":" + e.rid + ":" + e.ts; if (seen.has(k)) return false; seen.add(k); return true })
    .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
}
