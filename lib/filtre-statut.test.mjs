import { test } from "node:test"
import assert from "node:assert/strict"
import { clientMatchStatut } from "./filtre-statut.mjs"

test("tous / vide -> tout passe", () => {
  assert.equal(clientMatchStatut("actif", "tous"), true)
  assert.equal(clientMatchStatut(null, "tous"), true)
  assert.equal(clientMatchStatut("prospect", ""), true)
  assert.equal(clientMatchStatut(null, undefined), true)
})

test("a_qualifier -> uniquement statut absent (NULL), jamais un statut réel", () => {
  assert.equal(clientMatchStatut(null, "a_qualifier"), true)
  assert.equal(clientMatchStatut(undefined, "a_qualifier"), true)
  assert.equal(clientMatchStatut("", "a_qualifier"), true)
  assert.equal(clientMatchStatut("actif", "a_qualifier"), false)
  assert.equal(clientMatchStatut("prospect", "a_qualifier"), false)
  assert.equal(clientMatchStatut("inactif", "a_qualifier"), false)
  assert.equal(clientMatchStatut("ancien", "a_qualifier"), false)
})

test("statut précis -> égalité stricte, NULL exclu", () => {
  assert.equal(clientMatchStatut("actif", "actif"), true)
  assert.equal(clientMatchStatut("prospect", "actif"), false)
  assert.equal(clientMatchStatut(null, "actif"), false)
  assert.equal(clientMatchStatut("prospect", "prospect"), true)
  assert.equal(clientMatchStatut("inactif", "inactif"), true)
  assert.equal(clientMatchStatut("ancien", "ancien"), true)
})
