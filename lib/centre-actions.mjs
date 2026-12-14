// Phase 3 — Incrément 6A. Centre de pilotage « À faire ».
// PUR et testable (aucun accès DB/réseau). CENTRALISATION EN LECTURE de signaux
// déjà existants (relances clients Inc.5, renouvellements de contrats, suggestions
// 4B) : aucune nouvelle donnée, aucune écriture, aucune décision métier automatique.
//
// Arbitrages appliqués :
//  F-1 : durée de contrat absente -> JAMAIS de défaut 12 mois, jamais de date fictive
//        -> classé « en attente » avec mention « Durée non renseignée ».
//  F-2 : contrat échu ou du jour -> « Actions à traiter » (libellé « Échéance dépassée
//        — à vérifier » si échu) ; contrat à venir -> « Échéances à surveiller ».
//        Un contrat n'apparaît qu'une seule fois.
//  F-3 : fenêtre 90 j ; filtres 7/30/90 appliqués AUX seules échéances « à venir »
//        (échus et « en attente » toujours visibles).
//  F-4 : actifs dormants et suggestions -> « Points d'attention », sans urgence ni
//        modification de statut.

import { jourISO, relanceDue, LABEL_TYPE } from "./interactions-client.mjs"
import { dateFinContrat } from "./contrat-analyse.mjs"

const jour = (v) => (v ? String(v).slice(0, 10) : null)

// Jours entre aujourd'hui et une date (négatif si passée), calcul UTC déterministe.
export function joursRestants(dateISO, now) {
  const d = jour(dateISO)
  if (!d) return null
  const n = jourISO(now)
  const A = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
  const B = Date.UTC(+n.slice(0, 4), +n.slice(5, 7) - 1, +n.slice(8, 10))
  return Math.round((A - B) / 86400000)
}

// Classe temporelle : 'echu' | 'aujourdhui' | 'avenir' | 'attente' (sans date).
export function classeEcheance(dateISO, now) {
  const j = joursRestants(dateISO, now)
  if (j == null) return "attente"
  if (j < 0) return "echu"
  if (j === 0) return "aujourdhui"
  return "avenir"
}

function nomDe(clientsById, id, fallback) {
  const c = clientsById.get(id)
  if (!c) return fallback || "Client"
  return [c.prenom, c.nom].filter(Boolean).join(" ") || c.entreprise || fallback || "Client"
}

// Relances clients (Inc.5). Échéance = prochaine_relance. 'effectuee' ignorée.
export function itemsRelancesClients(interactions, clientsById, now) {
  const out = []
  for (const i of interactions || []) {
    if (!i || !i.prochaine_relance || i.relance_statut === "effectuee") continue
    const ech = jour(i.prochaine_relance)
    const classe = classeEcheance(ech, now)
    out.push({
      sousType: "relance_client",
      section: (classe === "echu" || classe === "aujourdhui") ? "a_traiter" : "echeances",
      client_id: i.client_id,
      nom: nomDe(clientsById, i.client_id),
      echeance: ech,
      classe,
      jours: joursRestants(ech, now),
      detail: (LABEL_TYPE[i.type] || "Relance") + (i.note ? " · " + i.note : ""),
      source_id: i.id,
    })
  }
  return out
}

// Renouvellements de contrats (depuis devis). F-1/F-2 appliqués. Un contrat = un item.
export function itemsContrats(devis, clientsById, now, plafondJours) {
  const plafond = Number.isFinite(plafondJours) ? plafondJours : 90
  const out = []
  for (const d of devis || []) {
    if (!d || d.type_crm !== "contrat" || !d.date_debut_contrat) continue
    if (d.crm_statut === "echec") continue // affaire perdue : pas un contrat actif
    const duree = Number(d.duree_contrat_mois)
    const base = {
      sousType: "contrat",
      client_id: d.client_id,
      nom: nomDe(clientsById, d.client_id),
      source_id: d.id,
    }
    if (!Number.isFinite(duree) || duree <= 0) {
      // F-1 : durée inconnue -> en attente, aucune date inventée.
      out.push(Object.assign({}, base, { section: "echeances", echeance: null, classe: "attente", jours: null, detail: "Contrat · durée non renseignée" }))
      continue
    }
    const fin = dateFinContrat(d.date_debut_contrat, duree) // duree>0 : pas de défaut
    const classe = classeEcheance(fin, now)
    const j = joursRestants(fin, now)
    if (classe === "avenir" && j > plafond) continue // au-delà de la fenêtre : non listé
    const libelle = classe === "echu" ? "Échéance dépassée — à vérifier" : (classe === "aujourdhui" ? "Échéance aujourd'hui" : "Fin de contrat")
    out.push(Object.assign({}, base, {
      section: (classe === "echu" || classe === "aujourdhui") ? "a_traiter" : "echeances",
      echeance: fin,
      classe,
      jours: j,
      detail: libelle + " · fin le " + fin,
    }))
  }
  return out
}

// Points d'attention : suggestions 4B (prospect qualifié / actif dormant). Jamais
// présentées comme urgentes ; aucune date (classe 'attente').
export function itemsSuggestions(suggestions) {
  const out = []
  for (const s of suggestions || []) {
    if (!s) continue
    out.push({
      sousType: s.type === "actif_dormant" ? "dormant" : "suggestion_prospect",
      section: "attention",
      client_id: s.client_id,
      nom: s.nom,
      echeance: null,
      classe: "attente",
      jours: null,
      detail: s.raison || "",
      statut_propose: s.statut_propose || null,
      source_id: s.client_id,
    })
  }
  return out
}

// Agrégat complet pour le centre. Entrées = données déjà disponibles côté CRM.
export function calculerCentre(data, opts) {
  const o = opts || {}
  const now = o.now
  const plafond = Number.isFinite(o.plafondJours) ? o.plafondJours : 90
  const clientsById = new Map()
  for (const c of (data && data.clients) || []) if (c && c.id) clientsById.set(c.id, c)

  const relances = itemsRelancesClients((data && data.interactions) || [], clientsById, now)
  const contrats = itemsContrats((data && data.devis) || [], clientsById, now, plafond)
  const suggestions = itemsSuggestions((data && data.suggestions) || [])

  const ordre = { echu: 0, aujourdhui: 1, avenir: 2, attente: 3 }
  const tri = (a, b) => (ordre[a.classe] - ordre[b.classe]) || ((a.jours == null ? 1e9 : a.jours) - (b.jours == null ? 1e9 : b.jours)) || String(a.nom).localeCompare(String(b.nom))

  const tous = relances.concat(contrats).concat(suggestions)
  const aTraiter = tous.filter((x) => x.section === "a_traiter").sort(tri)
  const echeances = tous.filter((x) => x.section === "echeances").sort(tri)
  const attention = tous.filter((x) => x.section === "attention").sort(tri)
  const echusTotal = tous.filter((x) => x.classe === "echu").length

  return {
    aTraiter,
    echeances,
    attention,
    compteurs: { aTraiter: aTraiter.length, echeances: echeances.length, attention: attention.length, echusTotal },
  }
}

// Filtre de fenêtre pour l'UI : ne masque QUE les échéances « à venir » au-delà de
// `jours`. Les éléments échus, du jour et « en attente » restent toujours visibles.
export function filtrerFenetre(items, jours) {
  const lim = Number(jours)
  if (!Number.isFinite(lim)) return (items || []).slice()
  return (items || []).filter((x) => x.classe !== "avenir" || (x.jours != null && x.jours <= lim))
}
