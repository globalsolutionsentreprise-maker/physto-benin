import { test } from "node:test"
import assert from "node:assert/strict"
import { coutsParTechnicien, chargesNonImputees } from "./couts-techniciens.mjs"

const PERS = [
  { id: "p-fab", nom: "ADOSSOU", prenom: "Fabrice", poste: "Responsable technico-commercial" },
  { id: "p-olivier", nom: "LOKO", prenom: "Olivier", poste: "Technicien" },
  { id: "p-josue", nom: "SOSSOU", prenom: "Coffi Josué", poste: "Technicien Phytosanitaire" },
]

test("impute les charges par technicien, trie décroissant, ignore non imputées", () => {
  const depDevis = [
    { montant: 12000, categorie: "prestataire", personnel_id: "p-olivier" },
    { montant: 8000, categorie: "prestataire", personnel_id: "p-josue" },
    { montant: 5000, categorie: "deplacement", personnel_id: "p-olivier" },
    { montant: 3000, categorie: "autre", personnel_id: null }, // non imputée
  ]
  const depGlob = [
    { montant: 2000, categorie: "deplacement", personnel_id: "p-fab" },
  ]
  const r = coutsParTechnicien(PERS, depDevis, depGlob)
  assert.equal(r.length, 3)
  assert.equal(r[0].id, "p-olivier")          // 17000 = plus grosses charges
  assert.equal(r[0].charges, 17000)
  assert.equal(r[0].nb, 2)
  assert.equal(r[0].nom, "Olivier LOKO")
  assert.equal(r.find((t) => t.id === "p-josue").charges, 8000)
  assert.equal(r.find((t) => t.id === "p-fab").charges, 2000)
})

test("investissement compté à part, jamais dans les charges", () => {
  const r = coutsParTechnicien(PERS, [
    { montant: 50000, categorie: "investissement", personnel_id: "p-olivier" },
    { montant: 4000, categorie: "prestataire", personnel_id: "p-olivier" },
  ], [])
  const o = r.find((t) => t.id === "p-olivier")
  assert.equal(o.charges, 4000)
  assert.equal(o.investissements, 50000)
  assert.equal(o.total, 54000)
})

test("technicien sans charge imputée n'apparaît pas", () => {
  const r = coutsParTechnicien(PERS, [{ montant: 1000, categorie: "autre", personnel_id: "p-fab" }], [])
  assert.deepEqual(r.map((t) => t.id), ["p-fab"])
})

test("personnel_id inconnu ignoré (pas de crash)", () => {
  const r = coutsParTechnicien(PERS, [{ montant: 1000, personnel_id: "p-inconnu" }], [])
  assert.deepEqual(r, [])
})

test("chargesNonImputees : total des lignes sans technicien", () => {
  const n = chargesNonImputees(
    [{ montant: 3000, personnel_id: null }, { montant: 1000, personnel_id: "p-fab" }],
    [{ montant: 500 }]
  )
  assert.deepEqual(n, { nb: 2, montant: 3500 })
})

test("entrées vides : robustesse", () => {
  assert.deepEqual(coutsParTechnicien(null, null, null), [])
  assert.deepEqual(chargesNonImputees(null, null), { nb: 0, montant: 0 })
})
