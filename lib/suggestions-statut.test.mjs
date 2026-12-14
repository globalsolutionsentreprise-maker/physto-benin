import { test } from "node:test"
import assert from "node:assert/strict"
import {
  derniereActiviteReelle,
  contratActif,
  suggestionsClient,
  calculerSuggestions,
} from "./suggestions-statut.mjs"

const NOW = "2026-12-14"

// ---------- derniereActiviteReelle ----------

test("intervention terminée passée compte comme activité", () => {
  const d = derniereActiviteReelle([], [{ statut: "terminee", date_intervention: "2026-10-01" }], NOW)
  assert.equal(d, "2026-10-01")
})

test("intervention planifiée ne compte pas", () => {
  const d = derniereActiviteReelle([], [{ statut: "planifiee", date_intervention: "2026-10-01" }], NOW)
  assert.equal(d, null)
})

test("intervention terminée datée dans le futur est ignorée", () => {
  const d = derniereActiviteReelle([], [{ statut: "terminee", date_intervention: "2027-03-01" }], NOW)
  assert.equal(d, null)
})

test("devis brouillon ignoré, devis envoyé compté", () => {
  const dr = derniereActiviteReelle(
    [{ statut: "brouillon", date_envoi: "2026-11-01" }, { statut: "envoye", date_envoi: "2026-09-15" }],
    [], NOW,
  )
  assert.equal(dr, "2026-09-15")
})

test("devis converti sans date n'alimente pas la date d'activité", () => {
  const dr = derniereActiviteReelle([{ crm_statut: "converti", date_facture_crm: null, date_acceptation: null }], [], NOW)
  assert.equal(dr, null)
})

test("devis converti avec date_facture_crm compté", () => {
  const dr = derniereActiviteReelle([{ crm_statut: "converti", date_facture_crm: "2026-08-20" }], [], NOW)
  assert.equal(dr, "2026-08-20")
})

test("paiement daté compté, paiement sans date ignoré", () => {
  assert.equal(derniereActiviteReelle([], [{ montant_paye: 50000, date_paiement: "2026-07-10" }], NOW), "2026-07-10")
  assert.equal(derniereActiviteReelle([], [{ montant_paye: 50000, date_paiement: null }], NOW), null)
})

test("aucun fallback created_at", () => {
  const dr = derniereActiviteReelle(
    [{ statut: "envoye", date_envoi: null, created_at: "2026-11-30" }],
    [{ statut: "terminee", date_intervention: null, created_at: "2026-11-30" }],
    NOW,
  )
  assert.equal(dr, null)
})

test("max de plusieurs activités réelles", () => {
  const dr = derniereActiviteReelle(
    [{ statut: "envoye", date_envoi: "2026-05-01" }, { crm_statut: "converti", date_facture_crm: "2026-10-05" }],
    [{ statut: "terminee", date_intervention: "2026-08-08" }, { montant_paye: 1, date_paiement: "2026-06-06" }],
    NOW,
  )
  assert.equal(dr, "2026-10-05")
})

// ---------- contratActif ----------

test("contrat avec durée connue, fin future -> actif", () => {
  assert.equal(contratActif([{ type_crm: "contrat", date_debut_contrat: "2026-06-01", duree_contrat_mois: 12 }], NOW), true)
})

test("contrat avec durée connue, fin passée -> non actif", () => {
  assert.equal(contratActif([{ type_crm: "contrat", date_debut_contrat: "2025-06-01", duree_contrat_mois: 12 }], NOW), false)
})

test("contrat sans durée connue -> potentiellement actif (exclu dormance)", () => {
  assert.equal(contratActif([{ type_crm: "contrat", date_debut_contrat: "2024-01-01", duree_contrat_mois: null }], NOW), true)
  assert.equal(contratActif([{ type_crm: "contrat", date_debut_contrat: "2024-01-01", duree_contrat_mois: 0 }], NOW), true)
})

test("devis ponctuel n'est pas un contrat actif", () => {
  assert.equal(contratActif([{ type_crm: "ponctuel", date_debut_contrat: "2026-06-01", duree_contrat_mois: 12 }], NOW), false)
})

// ---------- Situation 3 : prospect qualifié ----------

test("prospect avec devis converti -> suggestion actif", () => {
  const s = suggestionsClient(
    { id: "c1", nom: "Dupont", statut: "prospect" },
    [{ crm_statut: "converti", date_facture_crm: "2026-10-01" }], [], { now: NOW },
  )
  assert.equal(s.length, 1)
  assert.equal(s[0].type, "prospect_qualifie")
  assert.equal(s[0].statut_propose, "actif")
  assert.equal(s[0].severite, "suggestion")
  assert.ok(s[0].preuves.some((p) => p.label === "Devis converti"))
})

test("prospect avec contrat -> suggestion actif", () => {
  const s = suggestionsClient(
    { id: "c2", entreprise: "ACME", statut: "prospect" },
    [{ type_crm: "contrat", date_debut_contrat: "2026-06-01", duree_contrat_mois: 12 }], [], { now: NOW },
  )
  assert.equal(s.length, 1)
  assert.equal(s[0].statut_propose, "actif")
})

test("prospect sans conversion ni contrat -> aucune suggestion", () => {
  const s = suggestionsClient(
    { id: "c3", nom: "X", statut: "prospect" },
    [{ crm_statut: "relance", statut: "envoye", date_envoi: "2026-11-01" }], [], { now: NOW },
  )
  assert.equal(s.length, 0)
})

// ---------- Situation 1 : actif dormant ----------

test("actif dernière activité > seuil -> alerte", () => {
  const s = suggestionsClient(
    { id: "a1", nom: "Vieux", statut: "actif" },
    [{ statut: "envoye", date_envoi: "2025-01-01" }], [], { now: NOW, seuilMois: 12 },
  )
  assert.equal(s.length, 1)
  assert.equal(s[0].type, "actif_dormant")
  assert.equal(s[0].severite, "alerte")
  assert.equal(s[0].statut_propose, null)
})

test("actif activité récente < seuil -> aucune alerte", () => {
  const s = suggestionsClient(
    { id: "a2", nom: "Récent", statut: "actif" },
    [], [{ statut: "terminee", date_intervention: "2026-10-01" }], { now: NOW, seuilMois: 12 },
  )
  assert.equal(s.length, 0)
})

test("actif sous contrat actif mais sans intervention -> PAS d'alerte", () => {
  const s = suggestionsClient(
    { id: "a3", nom: "SousContrat", statut: "actif" },
    [{ type_crm: "contrat", date_debut_contrat: "2026-06-01", duree_contrat_mois: 24 }], [], { now: NOW, seuilMois: 12 },
  )
  assert.equal(s.length, 0)
})

test("actif sans activité datable et sans contrat -> alerte inconnue", () => {
  const s = suggestionsClient({ id: "a4", nom: "Inconnu", statut: "actif" }, [], [], { now: NOW, seuilMois: 12 })
  assert.equal(s.length, 1)
  assert.equal(s[0].type, "actif_dormant")
  assert.equal(s[0].preuves.length, 0)
  assert.match(s[0].raison, /sans activité réelle datée/)
})

test("seuil configurable respecté (6 mois)", () => {
  const devis = [{ statut: "envoye", date_envoi: "2026-05-01" }] // ~7 mois avant NOW
  assert.equal(suggestionsClient({ id: "s1", statut: "actif" }, devis, [], { now: NOW, seuilMois: 6 }).length, 1)
  assert.equal(suggestionsClient({ id: "s2", statut: "actif" }, devis, [], { now: NOW, seuilMois: 12 }).length, 0)
})

// ---------- calculerSuggestions (global) ----------

test("comptes test exclus par défaut, inclus sur option", () => {
  const data = {
    clients: [{ id: "t1", nom: "TEST Continuité", statut: "prospect" }],
    devis: [{ id: "d1", client_id: "t1", crm_statut: "converti", date_facture_crm: "2026-10-01" }],
    interventions: [],
  }
  assert.equal(calculerSuggestions(data, { now: NOW }).length, 0)
  assert.equal(calculerSuggestions(data, { now: NOW, inclureTest: true }).length, 1)
})

test("liaison intervention->client via devis ; devis_id orphelin ignoré", () => {
  const data = {
    clients: [{ id: "c1", nom: "Client", statut: "actif" }],
    devis: [{ id: "d1", client_id: "c1", statut: "envoye", date_envoi: "2024-01-01" }],
    interventions: [
      { devis_id: "d1", statut: "terminee", date_intervention: "2026-11-01" }, // récente -> pas dormant
      { devis_id: "inconnu", statut: "terminee", date_intervention: "2026-12-01" }, // orpheline, ignorée
    ],
  }
  // activité récente via d1 -> pas d'alerte
  assert.equal(calculerSuggestions(data, { now: NOW, seuilMois: 12 }).length, 0)
})

test("chaque client_id traité séparément (doublons non fusionnés)", () => {
  const data = {
    clients: [
      { id: "h1", nom: "Mémé", prenom: "Habib", statut: "prospect" },
      { id: "h2", nom: "Mémé", prenom: "Habib", statut: "actif" },
    ],
    devis: [{ id: "d1", client_id: "h1", crm_statut: "converti", date_facture_crm: "2026-10-01" }],
    interventions: [],
  }
  const r = calculerSuggestions(data, { now: NOW, seuilMois: 12 })
  // h1 (prospect converti) -> suggestion ; h2 (actif sans activité) -> alerte
  assert.equal(r.length, 2)
  assert.equal(r[0].type, "prospect_qualifie") // tri : suggestions avant alertes
  assert.equal(r[0].client_id, "h1")
  assert.equal(r[1].type, "actif_dormant")
  assert.equal(r[1].client_id, "h2")
})
