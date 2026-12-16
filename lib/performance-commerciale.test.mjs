import { test } from "node:test"
import assert from "node:assert/strict"
import { bornesPeriode } from "./pilotage-cycle-vie.mjs"
import {
  nouveauxProspects, devisGeneres, repartitionStatutsProspects, performanceCollective,
} from "./performance-commerciale.mjs"

// Période de référence : décembre 2026 (mois).
const BORNES = bornesPeriode("mois", "2026-12-15")

test("nouveauxProspects : compte created_at dans la période", () => {
  const prospects = [
    { created_at: "2026-12-03T09:00:00Z" }, // dans
    { created_at: "2026-12-30T00:00:00Z" }, // dans
    { created_at: "2026-11-30T00:00:00Z" }, // avant
    { created_at: "2027-01-02T00:00:00Z" }, // après
  ]
  assert.equal(nouveauxProspects(prospects, BORNES), 2)
})

test("devisGeneres : nombre + valeur (montant_net), hors période exclu, sans double compte", () => {
  const devis = [
    { id: "d1", created_at: "2026-12-05", montant_net: 100000 },
    { id: "d2", created_at: "2026-12-20", montant_net: 50000 },
    { id: "d3", created_at: "2026-11-01", montant_net: 999999 }, // hors période
    { id: "d4", created_at: "2026-12-10", montant_net: null },   // dans période, sans montant
  ]
  const r = devisGeneres(devis, BORNES)
  assert.equal(r.nombre, 3)      // d1, d2, d4
  assert.equal(r.valeur, 150000) // d1 + d2 (d4 sans montant)
})

test("repartitionStatutsProspects : snapshot par statut", () => {
  const rep = repartitionStatutsProspects([
    { statut: "a_contacter" }, { statut: "a_contacter" },
    { statut: "gagne" }, { statut: "perdu" }, { statut: "negociation" },
    { statut: "inconnu" }, // ignoré des compteurs par statut mais compté dans total
  ])
  assert.equal(rep.total, 6)
  assert.equal(rep.a_contacter, 2)
  assert.equal(rep.gagne, 1)
  assert.equal(rep.perdu, 1)
  assert.equal(rep.negociation, 1)
})

test("performanceCollective : conversions datées via le devis lié ; taux clôturé snapshot", () => {
  const prospects = [
    { statut: "gagne", devis_id: "d1", created_at: "2026-10-01" },   // converti, devis daté déc -> conversion dans période
    { statut: "gagne", devis_id: "d3", created_at: "2026-10-01" },   // converti, devis daté nov -> hors période
    { statut: "perdu", created_at: "2026-12-04" },                   // perdu (nouveau dans période)
    { statut: "contacte", created_at: "2026-12-06" },                // ouvert, nouveau dans période
  ]
  const devis = [
    { id: "d1", created_at: "2026-12-05", montant_net: 300000 },
    { id: "d3", created_at: "2026-11-15", montant_net: 200000 },
  ]
  const r = performanceCollective({ prospects, devis }, BORNES)
  assert.equal(r.nouveauxProspects, 2)        // perdu + contacte créés en déc (les gagnés créés en oct)
  assert.equal(r.conversions, 1)              // seul d1 daté dans la période
  assert.equal(r.devisGeneres.nombre, 1)      // d1 créé en déc
  assert.equal(r.devisGeneres.valeur, 300000)
  assert.equal(r.tauxCloture.gagne, 2)        // snapshot : 2 gagnés
  assert.equal(r.tauxCloture.perdu, 1)        // 1 perdu
  assert.equal(r.tauxCloture.taux, 67)        // 2/(2+1) = 67 %
})

test("performanceCollective : aucune donnée -> zéros, pas d'invention", () => {
  const r = performanceCollective({ prospects: [], devis: [] }, BORNES)
  assert.equal(r.nouveauxProspects, 0)
  assert.equal(r.conversions, 0)
  assert.equal(r.devisGeneres.nombre, 0)
  assert.equal(r.devisGeneres.valeur, 0)
  assert.equal(r.repartition.total, 0)
})
