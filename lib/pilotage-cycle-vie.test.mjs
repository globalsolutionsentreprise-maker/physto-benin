import { test } from "node:test"
import assert from "node:assert/strict"
import {
  estCompteTest, filtrerClients, repartitionStatuts, bornesPeriode, dansPeriode,
  compterNouveauxClients, entreesSortiesActif, dateConversion, compterConversions,
  tauxConversion, indexDevisParId, DEBUT_SUIVI, BACKFILL_MARKER,
} from "./pilotage-cycle-vie.mjs"

test("estCompteTest : 'test' dans nom/entreprise, pas Habib Mémé", () => {
  assert.equal(estCompteTest({ nom: "TEST Continuité" }), true)
  assert.equal(estCompteTest({ entreprise: "GSE – Client test" }), true)
  assert.equal(estCompteTest({ prenom: "Test", nom: "X" }), true)
  assert.equal(estCompteTest({ nom: "Habib Mémé" }), false)
  assert.equal(estCompteTest({ nom: "YVES" }), false)
  assert.equal(estCompteTest(null), false)
})

test("filtrerClients : exclut les tests par défaut, inclut si demandé", () => {
  const cs = [{ nom: "Habib Mémé" }, { nom: "TEST Continuité" }, { entreprise: "GSE – Client test" }]
  assert.equal(filtrerClients(cs, false).length, 1)
  assert.equal(filtrerClients(cs, true).length, 3)
})

test("repartitionStatuts : NULL -> a_qualifier, inconnu ignoré", () => {
  const r = repartitionStatuts([
    { statut: "actif" }, { statut: "actif" }, { statut: "prospect" },
    { statut: null }, {}, { statut: "zzz" },
  ])
  assert.equal(r.actif, 2)
  assert.equal(r.prospect, 1)
  assert.equal(r.a_qualifier, 2) // null + {}
  assert.equal(r.total, 5)       // "zzz" ignoré
})

test("bornesPeriode : mois / trimestre / annee (bornes 'YYYY-MM-DD', fin exclusive)", () => {
  const ref = "2026-05-15"
  assert.deepEqual(bornesPeriode("mois", ref), { debut: "2026-05-01", fin: "2026-06-01" })
  assert.deepEqual(bornesPeriode("trimestre", ref), { debut: "2026-04-01", fin: "2026-07-01" })
  assert.deepEqual(bornesPeriode("annee", ref), { debut: "2026-01-01", fin: "2027-01-01" })
  // report d'année en décembre
  assert.deepEqual(bornesPeriode("mois", "2026-12-10"), { debut: "2026-12-01", fin: "2027-01-01" })
})

test("bornesPeriode perso : fin inclusive (lendemain exclusif)", () => {
  const b = bornesPeriode("perso", null, "2026-01-10", "2026-01-20")
  assert.equal(dansPeriode("2026-01-10T08:00:00Z", b), true)  // début inclus
  assert.equal(dansPeriode("2026-01-20T23:00:00Z", b), true)  // fin incluse
  assert.equal(dansPeriode("2026-01-21T00:00:00Z", b), false) // lendemain exclu
  assert.equal(dansPeriode("2026-01-09T23:00:00Z", b), false)
})

test("compterNouveauxClients : created_at dans la période", () => {
  const b = bornesPeriode("mois", "2026-03-10")
  const cs = [
    { created_at: "2026-03-01" }, { created_at: "2026-03-31" },
    { created_at: "2026-02-28" }, { created_at: "2026-04-01" }, {},
  ]
  assert.equal(compterNouveauxClients(cs, b), 2)
})

test("entreesSortiesActif : backfill exclu par défaut, logique entrée/sortie", () => {
  const b = bornesPeriode("perso", null, "2026-12-13", "2026-12-31")
  const hist = [
    { nouveau_statut: "actif", ancien_statut: null, user_email: BACKFILL_MARKER, created_at: "2026-12-13T10:00:00Z" }, // backfill -> ignoré
    { nouveau_statut: "actif", ancien_statut: "prospect", user_email: "dg@x", created_at: "2026-12-20T10:00:00Z" },     // entrée
    { nouveau_statut: "inactif", ancien_statut: "actif", user_email: "dg@x", created_at: "2026-12-21T10:00:00Z" },      // sortie
    { nouveau_statut: "ancien", ancien_statut: "inactif", user_email: "dg@x", created_at: "2026-12-22T10:00:00Z" },     // ni l'un ni l'autre
  ]
  assert.deepEqual(entreesSortiesActif(hist, b), { entrees: 1, sorties: 1 })
  // en incluant le backfill : +1 entrée
  assert.deepEqual(entreesSortiesActif(hist, b, true), { entrees: 2, sorties: 1 })
})

test("dateConversion : devis prioritaire, puis dernier_contact, puis created_at", () => {
  const idx = indexDevisParId([{ id: "d1", created_at: "2026-06-01" }])
  assert.equal(dateConversion({ devis_id: "d1", dernier_contact: "2026-07-01", created_at: "2026-05-01" }, idx), "2026-06-01")
  assert.equal(dateConversion({ devis_id: null, dernier_contact: "2026-07-01", created_at: "2026-05-01" }, idx), "2026-07-01")
  assert.equal(dateConversion({ created_at: "2026-05-01" }, idx), "2026-05-01")
})

test("compterConversions : prospects gagnés dans la période uniquement", () => {
  const idx = indexDevisParId([{ id: "d1", created_at: "2026-03-10" }, { id: "d2", created_at: "2026-02-10" }])
  const b = bornesPeriode("mois", "2026-03-10")
  const prospects = [
    { statut: "gagne", devis_id: "d1" },             // mars -> compté
    { statut: "gagne", devis_id: "d2" },             // février -> hors période
    { statut: "perdu", devis_id: "d1" },             // pas gagné
    { statut: "contacte", created_at: "2026-03-15" }, // pas gagné
  ]
  assert.equal(compterConversions(prospects, idx, b), 1)
})

test("tauxConversion : gagne/(gagne+perdu), null si aucune issue", () => {
  assert.deepEqual(tauxConversion([{ statut: "gagne" }, { statut: "gagne" }, { statut: "perdu" }, { statut: "rdv" }]), { gagne: 2, perdu: 1, taux: 67 })
  assert.deepEqual(tauxConversion([{ statut: "a_contacter" }]), { gagne: 0, perdu: 0, taux: null })
})

test("DEBUT_SUIVI = 2026-12-13 (début réel du suivi)", () => {
  assert.equal(DEBUT_SUIVI, "2026-12-13")
})
