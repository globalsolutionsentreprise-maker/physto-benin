import test from "node:test"
import assert from "node:assert/strict"
import { STATUTS_CLIENT, statutClientValide, moisEntre, classerClient } from "./cycle-vie-client.mjs"

const NOW = "2026-12-12"

test("statuts valides", () => {
  assert.deepEqual(STATUTS_CLIENT, ["prospect", "actif", "inactif", "ancien"])
  assert.ok(statutClientValide("actif"))
  assert.ok(!statutClientValide("bidon"))
  assert.ok(!statutClientValide(null))
})

test("moisEntre", () => {
  assert.equal(moisEntre("2026-06-12", NOW), 6)
  assert.equal(moisEntre("2025-12-12", NOW), 12)
  assert.equal(moisEntre(null, NOW), null)
  assert.equal(moisEntre("pas-une-date", NOW), null)
})

test("devis converti => actif (certain)", () => {
  const r = classerClient({ devis: [{ crm_statut: "converti" }], derniereActivite: "2026-11-01" }, { now: NOW })
  assert.equal(r.statutPropose, "actif"); assert.equal(r.certain, true)
})

test("contrat actif => actif (certain)", () => {
  const r = classerClient({ devis: [{ type_crm: "contrat", date_debut_contrat: "2026-01-01" }], derniereActivite: "2026-10-01" }, { now: NOW })
  assert.equal(r.statutPropose, "actif"); assert.equal(r.certain, true)
})

test("affaire gagnée mais activité ancienne => actif INCERTAIN (pas d'attribution inactif)", () => {
  const r = classerClient({ devis: [{ crm_statut: "converti" }], derniereActivite: "2024-01-01" }, { now: NOW, seuilInactifMois: 12 })
  assert.equal(r.statutPropose, "actif")
  assert.equal(r.certain, false)
  assert.match(r.raison, /vérifier/i)
})

test("devis sans conversion => prospect", () => {
  const r = classerClient({ devis: [{ crm_statut: "envoye" }], derniereActivite: "2026-11-01" }, { now: NOW })
  assert.equal(r.statutPropose, "prospect"); assert.equal(r.certain, true)
})

test("aucun devis => prospect", () => {
  const r = classerClient({ devis: [], derniereActivite: null }, { now: NOW })
  assert.equal(r.statutPropose, "prospect"); assert.equal(r.certain, true)
})

test("jamais d'attribution automatique inactif/ancien", () => {
  // Quelle que soit l'entrée, le classement ne propose que prospect ou actif.
  for (const ctx of [
    { devis: [{ crm_statut: "converti" }], derniereActivite: "2020-01-01" },
    { devis: [], derniereActivite: null },
    { devis: [{ crm_statut: "envoye" }], derniereActivite: "2019-01-01" },
  ]) {
    const r = classerClient(ctx, { now: NOW })
    assert.ok(r.statutPropose === "prospect" || r.statutPropose === "actif")
    assert.ok(r.statutPropose !== "inactif" && r.statutPropose !== "ancien")
  }
})
