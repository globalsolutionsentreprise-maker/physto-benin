import test from "node:test"
import assert from "node:assert/strict"
import { normaliserSite, STATUTS_SITE } from "./sites.mjs"

test("nom requis", () => {
  assert.equal(normaliserSite({}).error, "Nom du site requis")
  assert.equal(normaliserSite({ nom: "   " }).error, "Nom du site requis")
})

test("nom nettoyé (trim)", () => {
  assert.equal(normaliserSite({ nom: "  Agla  " }).row.nom, "Agla")
})

test("superficie : vide/null -> null", () => {
  assert.equal(normaliserSite({ nom: "A", superficie: "" }).row.superficie, null)
  assert.equal(normaliserSite({ nom: "A", superficie: null }).row.superficie, null)
  assert.equal(normaliserSite({ nom: "A" }).row.superficie, null)
})

test("superficie : nombre valide coercé", () => {
  assert.equal(normaliserSite({ nom: "A", superficie: "120" }).row.superficie, 120)
  assert.equal(normaliserSite({ nom: "A", superficie: 85.5 }).row.superficie, 85.5)
})

test("superficie : invalide/négative -> erreur", () => {
  assert.equal(normaliserSite({ nom: "A", superficie: "abc" }).error, "Superficie invalide")
  assert.equal(normaliserSite({ nom: "A", superficie: -3 }).error, "Superficie invalide")
})

test("statut : défaut actif, valeur inconnue -> actif, valeur valide conservée", () => {
  assert.equal(normaliserSite({ nom: "A" }).row.statut, "actif")
  assert.equal(normaliserSite({ nom: "A", statut: "n_importe_quoi" }).row.statut, "actif")
  assert.equal(normaliserSite({ nom: "A", statut: "inactif" }).row.statut, "inactif")
  for (const s of STATUTS_SITE) assert.equal(normaliserSite({ nom: "A", statut: s }).row.statut, s)
})

test("chaînes vides -> null, valeurs conservées", () => {
  const r = normaliserSite({ nom: "Hévié", type_site: "", ville: "  Abomey-Calavi ", contact_tel: "0153" }).row
  assert.equal(r.type_site, null)
  assert.equal(r.ville, "Abomey-Calavi")
  assert.equal(r.contact_tel, "0153")
})
