import test from "node:test"
import assert from "node:assert/strict"
import { normTel, normEmail, trouverClientExistant } from "./prospect-conversion.mjs"

const clients = [
  { id: "c1", nom: "Hôtel A", telephone: "01 53 04 79 50", email: "contact@a.bj" },
  { id: "c2", nom: "Resto B", telephone: "", email: "Resto.B@Example.com" },
]

test("normTel : chiffres seuls, indicatif 229 ignoré", () => {
  assert.equal(normTel("01 53 04 79 50"), "0153047950")
  assert.equal(normTel("+229 0153047950"), "0153047950")
  assert.equal(normTel("229 01 53 04 79 50"), "0153047950")
  assert.equal(normTel(""), "")
  assert.equal(normTel(null), "")
})

test("match par téléphone (formats différents)", () => {
  const m = trouverClientExistant(clients, { telephone: "+229 0153047950" })
  assert.equal(m && m.id, "c1")
})

test("match par email insensible à la casse", () => {
  const m = trouverClientExistant(clients, { email: "resto.b@example.com" })
  assert.equal(m && m.id, "c2")
})

test("aucune coordonnée => pas de match (jamais de faux positif)", () => {
  assert.equal(trouverClientExistant(clients, { nom: "Inconnu" }), null)
  assert.equal(trouverClientExistant(clients, {}), null)
})

test("coordonnées inconnues => null (l'appelant créera)", () => {
  assert.equal(trouverClientExistant(clients, { telephone: "0190000000", email: "neuf@x.bj" }), null)
})

test("client sans tel/email n'est jamais faussement apparié", () => {
  const liste = [{ id: "x", nom: "Vide", telephone: "", email: "" }]
  assert.equal(trouverClientExistant(liste, { telephone: "", email: "" }), null)
})
