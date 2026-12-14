import { test } from "node:test"
import assert from "node:assert/strict"
import {
  joursRestants, classeEcheance, itemsRelancesClients, itemsContrats,
  itemsSuggestions, calculerCentre, filtrerFenetre,
} from "./centre-actions.mjs"

const NOW = "2026-12-14"
const clients = [
  { id: "c1", nom: "Dupont", prenom: "Jean" },
  { id: "c2", entreprise: "ACME" },
]
const byId = new Map(clients.map((c) => [c.id, c]))

// ---------- helpers temporels ----------

test("joursRestants : passé négatif, aujourd'hui 0, futur positif", () => {
  assert.equal(joursRestants("2026-12-10", NOW), -4)
  assert.equal(joursRestants("2026-12-14", NOW), 0)
  assert.equal(joursRestants("2026-12-21", NOW), 7)
  assert.equal(joursRestants(null, NOW), null)
})

test("classeEcheance", () => {
  assert.equal(classeEcheance("2026-12-10", NOW), "echu")
  assert.equal(classeEcheance("2026-12-14", NOW), "aujourdhui")
  assert.equal(classeEcheance("2027-01-01", NOW), "avenir")
  assert.equal(classeEcheance(null, NOW), "attente")
})

// ---------- relances clients ----------

test("relance échue -> à traiter ; future -> à surveiller ; effectuée -> ignorée", () => {
  const inter = [
    { id: "r1", client_id: "c1", type: "appel", note: "rappeler", prochaine_relance: "2026-12-10", relance_statut: "a_faire" },
    { id: "r2", client_id: "c2", type: "email", prochaine_relance: "2026-12-30", relance_statut: "a_faire" },
    { id: "r3", client_id: "c1", type: "note", prochaine_relance: "2026-11-01", relance_statut: "effectuee" },
    { id: "r4", client_id: "c1", type: "note", prochaine_relance: null, relance_statut: "a_faire" },
  ]
  const out = itemsRelancesClients(inter, byId, NOW)
  assert.equal(out.length, 2)
  const r1 = out.find((x) => x.source_id === "r1")
  assert.equal(r1.section, "a_traiter")
  assert.equal(r1.classe, "echu")
  assert.equal(r1.nom, "Jean Dupont")
  const r2 = out.find((x) => x.source_id === "r2")
  assert.equal(r2.section, "echeances")
  assert.equal(r2.classe, "avenir")
})

// ---------- contrats (F-1 / F-2) ----------

test("contrat échu -> à traiter, libellé échéance dépassée", () => {
  const devis = [{ id: "d1", client_id: "c1", type_crm: "contrat", date_debut_contrat: "2025-06-01", duree_contrat_mois: 12 }]
  const out = itemsContrats(devis, byId, NOW, 90)
  assert.equal(out.length, 1)
  assert.equal(out[0].section, "a_traiter")
  assert.equal(out[0].classe, "echu")
  assert.match(out[0].detail, /Échéance dépassée — à vérifier/)
})

test("contrat à venir dans la fenêtre -> à surveiller ; au-delà de 90j -> exclu", () => {
  const dans = itemsContrats([{ id: "d2", client_id: "c2", type_crm: "contrat", date_debut_contrat: "2026-02-01", duree_contrat_mois: 11 }], byId, NOW, 90) // fin 2027-01-01, ~18j
  assert.equal(dans.length, 1)
  assert.equal(dans[0].section, "echeances")
  assert.equal(dans[0].classe, "avenir")
  const loin = itemsContrats([{ id: "d3", client_id: "c2", type_crm: "contrat", date_debut_contrat: "2026-11-01", duree_contrat_mois: 12 }], byId, NOW, 90) // fin 2027-11-01, >90j
  assert.equal(loin.length, 0)
})

test("F-1 : contrat sans durée -> en attente, aucune date inventée", () => {
  for (const duree of [null, 0, undefined]) {
    const out = itemsContrats([{ id: "dx", client_id: "c1", type_crm: "contrat", date_debut_contrat: "2024-01-01", duree_contrat_mois: duree }], byId, NOW, 90)
    assert.equal(out.length, 1)
    assert.equal(out[0].classe, "attente")
    assert.equal(out[0].echeance, null)
    assert.equal(out[0].section, "echeances")
    assert.match(out[0].detail, /durée non renseignée/i)
  }
})

test("F-1 : contrat sans date de début NI durée -> aucune échéance fictive", () => {
  // Cas demandé : durée absente, date de début absente, aucune fin calculable.
  // Un contrat non démarré (pas de date_debut) n'est pas un contrat actif (cohérent
  // avec 4B contratActif) : il n'est pas listé, et SURTOUT aucune date n'est inventée.
  const out = itemsContrats([{ id: "dz", client_id: "c1", type_crm: "contrat", date_debut_contrat: null, duree_contrat_mois: null }], byId, NOW, 90)
  assert.equal(out.length, 0)
  // Invariant anti-fiction : sur un lot de contrats à durée absente, aucun item ne
  // porte jamais d'échéance (jamais de défaut 12 mois).
  const lot = itemsContrats([
    { id: "a", client_id: "c1", type_crm: "contrat", date_debut_contrat: "2024-01-01", duree_contrat_mois: null }, // démarré, durée inconnue -> attente sans date
    { id: "b", client_id: "c1", type_crm: "contrat", date_debut_contrat: null, duree_contrat_mois: null },          // non démarré -> exclu
    { id: "c", client_id: "c1", type_crm: "contrat", date_debut_contrat: null, duree_contrat_mois: 5 },             // non démarré (durée connue) -> exclu
  ], byId, NOW, 90)
  assert.equal(lot.length, 1) // seul le contrat démarré apparaît
  assert.equal(lot[0].classe, "attente")
  assert.equal(lot[0].echeance, null)
  assert.ok(lot.every((x) => x.echeance == null || x.jours != null)) // jamais de date sans durée valide
})

test("contrat perdu (echec) ou ponctuel -> ignoré", () => {
  assert.equal(itemsContrats([{ id: "d4", client_id: "c1", type_crm: "contrat", date_debut_contrat: "2026-01-01", duree_contrat_mois: 12, crm_statut: "echec" }], byId, NOW, 90).length, 0)
  assert.equal(itemsContrats([{ id: "d5", client_id: "c1", type_crm: "ponctuel", date_debut_contrat: "2026-01-01", duree_contrat_mois: 12 }], byId, NOW, 90).length, 0)
})

// ---------- suggestions ----------

test("suggestions -> points d'attention, sans date, non urgentes", () => {
  const out = itemsSuggestions([
    { client_id: "c1", nom: "Jean Dupont", type: "prospect_qualifie", statut_propose: "actif", raison: "devis converti" },
    { client_id: "c2", nom: "ACME", type: "actif_dormant", statut_propose: null, raison: "sans activité" },
  ])
  assert.equal(out.length, 2)
  assert.equal(out[0].section, "attention")
  assert.equal(out[0].classe, "attente")
  assert.equal(out.find((x) => x.sousType === "dormant").statut_propose, null)
})

// ---------- agrégat + compteurs ----------

test("calculerCentre : répartition, compteurs, total échus", () => {
  const data = {
    clients,
    interactions: [
      { id: "r1", client_id: "c1", type: "appel", prochaine_relance: "2026-12-10", relance_statut: "a_faire" }, // échu -> a_traiter
      { id: "r2", client_id: "c2", type: "email", prochaine_relance: "2026-12-30", relance_statut: "a_faire" }, // avenir -> echeances
    ],
    devis: [
      { id: "d1", client_id: "c1", type_crm: "contrat", date_debut_contrat: "2025-06-01", duree_contrat_mois: 12 }, // échu -> a_traiter
      { id: "dx", client_id: "c2", type_crm: "contrat", date_debut_contrat: "2024-01-01", duree_contrat_mois: null }, // attente -> echeances
    ],
    suggestions: [{ client_id: "c1", nom: "Jean Dupont", type: "actif_dormant", statut_propose: null, raison: "x" }],
  }
  const r = calculerCentre(data, { now: NOW, plafondJours: 90 })
  assert.equal(r.compteurs.aTraiter, 2) // r1 + d1
  assert.equal(r.compteurs.echeances, 2) // r2 + dx
  assert.equal(r.compteurs.attention, 1) // dormant
  assert.equal(r.compteurs.echusTotal, 2) // r1 + d1
  assert.equal(r.aTraiter[0].classe, "echu") // tri échus d'abord
})

// ---------- filtre fenêtre (F-3) ----------

test("filtrerFenetre : masque seulement les 'avenir' hors fenêtre, garde échus et attente", () => {
  const items = [
    { classe: "echu", jours: -5 },
    { classe: "aujourdhui", jours: 0 },
    { classe: "avenir", jours: 6 },
    { classe: "avenir", jours: 20 },
    { classe: "attente", jours: null },
  ]
  const f7 = filtrerFenetre(items, 7)
  assert.equal(f7.length, 4) // retire l'avenir à 20j
  assert.ok(f7.some((x) => x.classe === "echu") && f7.some((x) => x.classe === "attente"))
  assert.equal(filtrerFenetre(items, 30).length, 5)
  assert.equal(filtrerFenetre(items, 90).length, 5)
})
