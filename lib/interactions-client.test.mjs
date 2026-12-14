import { test } from "node:test"
import assert from "node:assert/strict"
import {
  typeValide, relanceStatutValide, validerAjoutInteraction,
  relanceDue, compterClientsRelancesDues, interactionVersEvenement, fusionnerTimeline,
} from "./interactions-client.mjs"

const NOW = "2026-12-14"

// ---------- validation ----------

test("types valides / invalides", () => {
  for (const t of ["appel", "visite", "email", "note"]) assert.equal(typeValide(t), true)
  assert.equal(typeValide("sms"), false)
  assert.equal(typeValide(undefined), false)
})

test("statuts de relance valides", () => {
  for (const s of ["a_faire", "effectuee", "reportee"]) assert.equal(relanceStatutValide(s), true)
  assert.equal(relanceStatutValide("annule"), false)
})

test("validerAjoutInteraction : client_id + type requis, date bien formée", () => {
  assert.equal(validerAjoutInteraction({ client_id: "c1", type: "appel" }).ok, true)
  assert.equal(validerAjoutInteraction({ type: "appel" }).ok, false) // pas de client
  assert.equal(validerAjoutInteraction({ client_id: "c1", type: "sms" }).ok, false) // type invalide
  assert.equal(validerAjoutInteraction({ client_id: "c1", type: "note", prochaine_relance: "14/12/2026" }).ok, false) // date mauvaise
  assert.equal(validerAjoutInteraction({ client_id: "c1", type: "note", prochaine_relance: "2027-01-10" }).ok, true)
  assert.equal(validerAjoutInteraction({ client_id: "c1", type: "note", prochaine_relance: "" }).ok, true) // vide = pas de relance
})

// ---------- relanceDue ----------

test("relance échue non effectuée = due", () => {
  assert.equal(relanceDue({ prochaine_relance: "2026-12-10", relance_statut: "a_faire" }, NOW), true)
})

test("relance future = pas due", () => {
  assert.equal(relanceDue({ prochaine_relance: "2027-01-05", relance_statut: "a_faire" }, NOW), false)
})

test("relance effectuée = jamais due", () => {
  assert.equal(relanceDue({ prochaine_relance: "2026-01-01", relance_statut: "effectuee" }, NOW), false)
})

test("relance reportée échue = due", () => {
  assert.equal(relanceDue({ prochaine_relance: "2026-12-01", relance_statut: "reportee" }, NOW), true)
})

test("sans prochaine_relance = pas due", () => {
  assert.equal(relanceDue({ prochaine_relance: null, relance_statut: "a_faire" }, NOW), false)
})

// ---------- compteur clients ----------

test("compte des CLIENTS distincts avec relance à traiter", () => {
  const list = [
    { client_id: "A", prochaine_relance: "2026-12-01", relance_statut: "a_faire" }, // due
    { client_id: "A", prochaine_relance: "2026-11-01", relance_statut: "a_faire" }, // due (même client A)
    { client_id: "B", prochaine_relance: "2027-02-01", relance_statut: "a_faire" }, // future
    { client_id: "C", prochaine_relance: "2026-10-01", relance_statut: "effectuee" }, // close
    { client_id: "D", prochaine_relance: "2026-12-14", relance_statut: "reportee" }, // due aujourd'hui
  ]
  assert.equal(compterClientsRelancesDues(list, NOW), 2) // A et D
})

// ---------- mapping + fusion timeline ----------

test("interactionVersEvenement : forme et détail", () => {
  const ev = interactionVersEvenement({ id: "i1", type: "appel", note: "RDV pris", auteur_email: "a@b.c", created_at: "2026-12-10T09:30:00Z", prochaine_relance: "2026-12-20", relance_statut: "a_faire" })
  assert.equal(ev.kind, "interaction")
  assert.equal(ev.nature, "Appel")
  assert.equal(ev.detail, "RDV pris")
  assert.equal(ev.date, "2026-12-10")
  assert.equal(ev.relance_statut, "a_faire")
  assert.equal(ev.prochaine_relance, "2026-12-20")
})

test("interaction sans relance -> relance_statut null", () => {
  const ev = interactionVersEvenement({ id: "i2", type: "note", note: "x", created_at: "2026-12-01T00:00:00Z" })
  assert.equal(ev.relance_statut, null)
  assert.equal(ev.prochaine_relance, null)
})

test("fusionnerTimeline : tri décroissant base + interactions", () => {
  const base = [
    { ts: "2026-12-05T00:00:00Z", kind: "devis", nature: "Devis" },
    { ts: "2026-11-01T00:00:00Z", kind: "facture", nature: "Facture" },
  ]
  const interactions = [
    { id: "i1", type: "appel", created_at: "2026-12-12T10:00:00Z" },
    { id: "i2", type: "note", created_at: "2026-10-01T10:00:00Z" },
  ]
  const merged = fusionnerTimeline(base, interactions)
  assert.deepEqual(merged.map((e) => e.ts.slice(0, 10)), ["2026-12-12", "2026-12-05", "2026-11-01", "2026-10-01"])
  assert.equal(merged[0].kind, "interaction")
})

test("fusionnerTimeline sans interactions = base triée, non mutée", () => {
  const base = [{ ts: "2026-01-01T00:00:00Z", kind: "a" }, { ts: "2026-05-01T00:00:00Z", kind: "b" }]
  const merged = fusionnerTimeline(base, [])
  assert.deepEqual(merged.map((e) => e.kind), ["b", "a"])
  assert.equal(base.length, 2) // entrée non mutée
})
