// Phase 3 — Incrément 4B-1. Suggestions de révision de statut client.
// PUR et testable (aucun accès DB, aucun effet de bord). Calcul LIVE : une
// suggestion n'existe que tant que sa condition est vraie (aucune persistance,
// aucun refus mémorisé). L'admin reste seul décisionnaire ; ce module ne fait
// que proposer (Situation 3) ou alerter (Situation 1), jamais changer un statut.
//
// Deux situations seulement (périmètre validé) :
//  - Situation 3 « prospect_qualifie » : client prospect avec devis converti ou
//    contrat → suggestion de passage en actif (décision admin via set_client_statut).
//  - Situation 1 « actif_dormant » : client actif, sans contrat actif, sans
//    activité RÉELLE depuis > seuil mois → ALERTE de vigilance (aucun statut proposé).

import { classerClient, moisEntre } from "./cycle-vie-client.mjs"
import { estCompteTest } from "./pilotage-cycle-vie.mjs"
import { dateFinContrat } from "./contrat-analyse.mjs"

// Jour courant au format YYYY-MM-DD. Accepte une chaîne date (tz-safe pour les
// tests) ou une Date/ISO ; jamais de dépendance à l'heure locale pour une date pure.
export function jourISO(now) {
  if (typeof now === "string" && /^\d{4}-\d{2}-\d{2}/.test(now)) return now.slice(0, 10)
  const n = now ? new Date(now) : new Date()
  if (isNaN(n.getTime())) return new Date().toISOString().slice(0, 10)
  return n.toISOString().slice(0, 10)
}

const jour = (v) => (v ? String(v).slice(0, 10) : null)

// Un client est-il sous contrat ACTIF ? (sert à exclure de la dormance)
// Règle validée :
//  - contrat = devis type_crm='contrat' avec date_debut_contrat ;
//  - durée connue (duree_contrat_mois > 0) : actif si fin calculée >= aujourd'hui ;
//  - durée INCONNUE : potentiellement actif -> considéré actif (jamais de fin inventée).
export function contratActif(devisList, now) {
  const auj = jourISO(now)
  for (const d of devisList || []) {
    if (!d || d.type_crm !== "contrat" || !d.date_debut_contrat) continue
    const duree = Number(d.duree_contrat_mois)
    if (!Number.isFinite(duree) || duree <= 0) return true // durée indéterminable -> potentiellement actif
    const fin = dateFinContrat(d.date_debut_contrat, duree)
    if (fin && fin >= auj) return true
  }
  return false
}

// Dernière activité RÉELLE et datée d'un client (ISO YYYY-MM-DD) ou null.
// Sources fiables UNIQUEMENT, aucune substitution par created_at :
//  - intervention statut='terminee' ET date_intervention <= aujourd'hui ;
//  - devis envoyé (statut != 'brouillon') avec date_envoi ;
//  - devis converti (crm_statut='converti') avec date_facture_crm (sinon date_acceptation) ;
//  - paiement : intervention payée (a_paye, OU montant_paye > 0) avec date_paiement.
//    Note confidentialité : l'API peut ne transmettre que le booléen a_paye (jamais le
//    montant), hors périmètre finances ; on accepte les deux formes.
// Les événements futurs ou sans date fiable sont ignorés.
export function derniereActiviteReelle(devisList, interventionsList, now) {
  const auj = jourISO(now)
  const dates = []
  const push = (v) => { const j = jour(v); if (j && j <= auj) dates.push(j) }

  for (const i of interventionsList || []) {
    if (!i) continue
    if (i.statut === "terminee") push(i.date_intervention)
    if (i.a_paye === true || Number(i.montant_paye) > 0) push(i.date_paiement)
  }
  for (const d of devisList || []) {
    if (!d) continue
    if (d.statut && d.statut !== "brouillon") push(d.date_envoi)
    if (d.crm_statut === "converti") push(d.date_facture_crm || d.date_acceptation)
  }
  if (!dates.length) return null
  dates.sort()
  return dates[dates.length - 1]
}

function nomClient(c) {
  return [c.prenom, c.nom].filter(Boolean).join(" ") || c.entreprise || "Client"
}

// Suggestions pour UN client. Retourne un tableau de 0 ou 1 élément (un client
// est soit prospect soit actif : une seule situation peut s'appliquer).
export function suggestionsClient(client, devisList, interventionsList, opts) {
  const o = opts || {}
  const seuil = Number(o.seuilMois) || 12
  const now = o.now
  const devis = devisList || []
  const interv = interventionsList || []
  const statut = client.statut || null

  // Situation 3 — prospect qualifié -> suggestion actif.
  if (statut === "prospect") {
    const cls = classerClient({ devis }, { seuilInactifMois: seuil, now })
    if (cls.statutPropose === "actif") {
      const preuves = []
      const dc = devis.find((d) => d.crm_statut === "converti")
      if (dc) preuves.push({ label: "Devis converti", date: jour(dc.date_facture_crm || dc.date_acceptation) })
      const ct = devis.find((d) => d.type_crm === "contrat" && d.date_debut_contrat)
      if (ct) preuves.push({ label: "Contrat", date: jour(ct.date_debut_contrat) })
      return [{
        client_id: client.id,
        nom: nomClient(client),
        statut_actuel: statut,
        type: "prospect_qualifie",
        severite: "suggestion",
        statut_propose: "actif",
        raison: "Client prospect avec " + (dc ? "devis converti" : "contrat") + " — passage en actif à valider.",
        preuves,
      }]
    }
    return []
  }

  // Situation 1 — actif dormant -> alerte (aucun statut proposé).
  if (statut === "actif") {
    if (contratActif(devis, now)) return [] // contrat actif / durée inconnue -> jamais dormant
    const derniere = derniereActiviteReelle(devis, interv, now)
    const mois = moisEntre(derniere, now)
    const dormant = derniere == null || (mois != null && mois > seuil)
    if (dormant) {
      return [{
        client_id: client.id,
        nom: nomClient(client),
        statut_actuel: statut,
        type: "actif_dormant",
        severite: "alerte",
        statut_propose: null,
        raison: derniere == null
          ? "Client actif sans activité réelle datée — à examiner."
          : "Client actif sans activité réelle depuis " + mois + " mois (dernière : " + derniere + ") — à examiner.",
        preuves: derniere == null ? [] : [{ label: "Dernière activité réelle", date: derniere }],
      }]
    }
    return []
  }

  return [] // inactif / ancien / à qualifier : hors périmètre 4B-1
}

// Calcul global. data = { clients, devis, interventions }.
// opts = { now?, seuilMois?, inclureTest? }.
// Associe devis->client (devis.client_id) et interventions->client via le devis
// (interventions.devis_id -> devis.id -> client_id ; une intervention sans devis
// rattachable est ignorée). Exclut les comptes de test par défaut.
export function calculerSuggestions(data, opts) {
  const o = opts || {}
  const clients = (data && data.clients) || []
  const devis = (data && data.devis) || []
  const interventions = (data && data.interventions) || []
  const inclureTest = !!o.inclureTest

  const devisByClient = new Map()
  const devisToClient = new Map()
  for (const d of devis) {
    if (!d) continue
    devisToClient.set(d.id, d.client_id)
    if (!d.client_id) continue
    if (!devisByClient.has(d.client_id)) devisByClient.set(d.client_id, [])
    devisByClient.get(d.client_id).push(d)
  }
  const intervByClient = new Map()
  for (const i of interventions) {
    if (!i) continue
    const cid = devisToClient.get(i.devis_id)
    if (!cid) continue
    if (!intervByClient.has(cid)) intervByClient.set(cid, [])
    intervByClient.get(cid).push(i)
  }

  const out = []
  for (const c of clients) {
    if (!c) continue
    if (!inclureTest && estCompteTest(c)) continue
    const s = suggestionsClient(c, devisByClient.get(c.id) || [], intervByClient.get(c.id) || [], o)
    for (const x of s) out.push(x)
  }

  // Tri : suggestions actionnables (prospect_qualifie) d'abord, puis alertes ; par nom.
  const rang = { prospect_qualifie: 0, actif_dormant: 1 }
  out.sort((a, b) => (rang[a.type] - rang[b.type]) || a.nom.localeCompare(b.nom))
  return out
}
