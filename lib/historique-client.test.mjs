import test from "node:test"
import assert from "node:assert/strict"
import { construireHistorique } from "./historique-client.mjs"

const devis = [
  { id: "d1", numero: "DEV-1", created_at: "2026-01-10", date_envoi: "2026-01-12", montant_net: 100000, crm_statut: "converti", date_facture_crm: "2026-02-01", montant_facture_crm: 100000, etablissement_nom: "Agla" },
  { id: "d2", numero: "DEV-2", created_at: "2026-03-05", montant_net: 50000, crm_statut: "devis" },
]

test("entrée vide => aucun événement (rien inventé)", () => {
  assert.deepEqual(construireHistorique({}), [])
  assert.deepEqual(construireHistorique(), [])
})

test("devis => événement Devis + Facture si date de facture", () => {
  const ev = construireHistorique({ devis })
  const kinds = ev.map(e => e.kind)
  assert.ok(kinds.includes("devis"))
  assert.ok(kinds.includes("facture"))
  // d2 n'a pas de facture => une seule facture au total
  assert.equal(ev.filter(e => e.kind === "facture").length, 1)
})

test("tri du plus récent au plus ancien", () => {
  const ev = construireHistorique({
    devis,
    interventions: [{ id: "i1", devis_id: "d1", date_intervention: "2026-02-15", statut: "terminee" }],
  })
  const ts = ev.map(e => e.ts)
  const sorted = [...ts].sort().reverse()
  assert.deepEqual(ts, sorted)
  assert.equal(ev[0].ts.slice(0, 10), "2026-03-05") // DEV-2 (05/03) plus récent que l'intervention (15/02)
})

test("référence et site hérités du devis lié", () => {
  const ev = construireHistorique({
    devis,
    rapportsVisite: [{ id: "rv1", devis_id: "d1", date_visite: "2026-01-20" }],
  })
  const rv = ev.find(e => e.kind === "rapport_visite")
  assert.equal(rv.ref, "DEV-1")
  assert.equal(rv.site, "Agla")
})

test("passage 'rapport' ignoré (jalon, pas terrain)", () => {
  const ev = construireHistorique({ devis, interventions: [{ id: "i9", devis_id: "d1", date_intervention: "2026-02-20", type_passage: "rapport" }] })
  assert.equal(ev.filter(e => e.kind === "intervention").length, 0)
})

test("pas de doublon pour une même source", () => {
  const ev = construireHistorique({ devis, certificats: [{ id: "c1", devis_id: "d1", created_at: "2026-02-10", numero_unique: "CERT-1", envoye: true }] })
  assert.equal(ev.filter(e => e.kind === "certificat" && e.rid === "c1").length, 1)
})

test("montant coercé en nombre ou null", () => {
  const ev = construireHistorique({ devis })
  const dv = ev.find(e => e.kind === "devis" && e.ref === "DEV-1")
  assert.equal(dv.montant, 100000)
  const dv2 = ev.find(e => e.kind === "devis" && e.ref === "DEV-2")
  assert.equal(dv2.montant, 50000)
})

test("événement sans date => exclu", () => {
  const ev = construireHistorique({ contrats: [{ id: "k1", devis_id: "d1" }] }) // pas de date
  assert.equal(ev.length, 0)
})
