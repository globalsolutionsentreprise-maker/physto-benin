import { test } from "node:test"
import assert from "node:assert/strict"
import {
  echeances, etatEcheance, alertes, compteurs, resultatRecuperation,
  inspectionFaite, recuperationSoldee, JOURS_INSPECTION, JOURS_RECUPERATION,
} from "./appatage.mjs"

test("échéances J+15 / J+30 calculées automatiquement", () => {
  assert.deepEqual(echeances("2026-12-01"), { date_inspection: "2026-12-16", date_recuperation: "2026-12-31" })
  assert.equal(JOURS_INSPECTION, 15); assert.equal(JOURS_RECUPERATION, 30)
  // passage de mois/année
  assert.deepEqual(echeances("2026-12-20"), { date_inspection: "2027-01-04", date_recuperation: "2027-01-19" })
})

const NOW = "2026-12-16T09:00:00Z" // aujourd'hui = 2026-12-16

test("état d'échéance : retard / aujourd'hui / proche / à venir / effectuée", () => {
  assert.equal(etatEcheance("2026-12-10", false, NOW), "retard")
  assert.equal(etatEcheance("2026-12-16", false, NOW), "aujourdhui")
  assert.equal(etatEcheance("2026-12-18", false, NOW), "proche")   // dans 3 j
  assert.equal(etatEcheance("2026-12-25", false, NOW), "a_venir")
  assert.equal(etatEcheance("2026-12-10", true, NOW), "effectuee") // faite -> plus d'alerte même en retard
  assert.equal(etatEcheance(null, false, NOW), "sans_date")
})

test("alertes d'un suivi : inspection vs récupération indépendantes", () => {
  const s = { date_inspection: "2026-12-10", date_recuperation: "2026-12-25", inspection_faite_at: null, statut: "en_cours" }
  assert.deepEqual(alertes(s, NOW), { inspection: "retard", recuperation: "a_venir" })
  // inspection effectuée ne vaut PAS récupération
  const s2 = { ...s, inspection_faite_at: "2026-12-11T10:00:00Z" }
  assert.deepEqual(alertes(s2, NOW), { inspection: "effectuee", recuperation: "a_venir" })
})

test("récupération soldée seulement si clôturé ou conservé client (pas partielle)", () => {
  assert.equal(recuperationSoldee({ statut: "cloture" }), true)
  assert.equal(recuperationSoldee({ statut: "conserve_client" }), true)
  assert.equal(recuperationSoldee({ statut: "recuperation_partielle" }), false)
  // partielle en retard -> alerte récupération persiste
  const sp = { date_recuperation: "2026-12-10", statut: "recuperation_partielle" }
  assert.equal(alertes(sp, NOW).recuperation, "retard")
})

test("compteurs tableau de bord", () => {
  const suivis = [
    { date_inspection: "2026-12-10", date_recuperation: "2026-12-25", inspection_faite_at: null, statut: "en_cours" }, // insp retard, recup a_venir
    { date_inspection: "2026-12-16", date_recuperation: "2026-12-16", inspection_faite_at: null, statut: "en_cours" }, // insp auj, recup auj
    { date_inspection: "2026-12-01", date_recuperation: "2026-12-31", inspection_faite_at: "2026-12-02", statut: "en_cours" }, // insp effectuee
  ]
  const c = compteurs(suivis, NOW)
  assert.equal(c.inspection.retard, 1)
  assert.equal(c.inspection.aujourdhui, 1)
  assert.equal(c.inspection.effectuees, 1)
  assert.equal(c.recuperation.aujourdhui, 1)
  assert.equal(c.recuperation.a_venir, 2) // suivi1 (25/12) + suivi3 (31/12)
})

test("résultat récupération : complète vs partielle (jamais de clôture auto)", () => {
  assert.deepEqual(resultatRecuperation(5, 5), { complete: true, reste: 0, statutPropose: "cloture" })
  assert.deepEqual(resultatRecuperation(5, 3), { complete: false, reste: 2, statutPropose: "recuperation_partielle" })
  assert.deepEqual(resultatRecuperation(5, 0), { complete: false, reste: 5, statutPropose: "recuperation_partielle" })
})
