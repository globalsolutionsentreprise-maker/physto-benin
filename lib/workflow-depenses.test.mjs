import { test } from "node:test"
import assert from "node:assert/strict"
import {
  STATUTS, CATEGORIES_SOUMISSION, categorieSoumissionValide, estComptabilisee,
  editableParSoumetteur, estTerminal, transitionAutorisee, appliquerDecision,
  tableComptable, ligneComptable,
} from "./workflow-depenses.mjs"

test("seule une dépense validée est comptabilisée", () => {
  assert.equal(estComptabilisee("validee"), true)
  for (const s of ["brouillon", "soumise", "a_corriger", "rejetee"]) assert.equal(estComptabilisee(s), false)
})

test("éditable par le soumetteur : brouillon et à corriger seulement", () => {
  assert.equal(editableParSoumetteur("brouillon"), true)
  assert.equal(editableParSoumetteur("a_corriger"), true)
  for (const s of ["soumise", "validee", "rejetee"]) assert.equal(editableParSoumetteur(s), false)
})

test("transitions soumetteur : jamais valider/rejeter/corriger", () => {
  assert.equal(transitionAutorisee("soumetteur", "brouillon", "soumise"), true)
  assert.equal(transitionAutorisee("soumetteur", "a_corriger", "soumise"), true)
  assert.equal(transitionAutorisee("soumetteur", "soumise", "validee"), false)
  assert.equal(transitionAutorisee("soumetteur", "soumise", "rejetee"), false)
  assert.equal(transitionAutorisee("soumetteur", "validee", "brouillon"), false) // validé = figé
})

test("transitions DG : décide une dépense en attente", () => {
  assert.equal(transitionAutorisee("dg", "soumise", "validee"), true)
  assert.equal(transitionAutorisee("dg", "soumise", "rejetee"), true)
  assert.equal(transitionAutorisee("dg", "soumise", "a_corriger"), true)
  assert.equal(transitionAutorisee("dg", "brouillon", "validee"), false) // pas encore soumise
})

test("appliquerDecision : motif obligatoire pour rejet/correction", () => {
  assert.deepEqual(appliquerDecision("soumise", "valider"), { ok: true, statut: "validee" })
  assert.equal(appliquerDecision("soumise", "rejeter").ok, false)
  assert.equal(appliquerDecision("soumise", "rejeter", "hors budget").statut, "rejetee")
  assert.equal(appliquerDecision("soumise", "corriger", " ").ok, false)
  assert.equal(appliquerDecision("soumise", "corriger", "préciser le fournisseur").statut, "a_corriger")
  assert.equal(appliquerDecision("validee", "valider").ok, false) // déjà décidée
  assert.equal(appliquerDecision("soumise", "nimporte").ok, false)
})

test("catégories de soumission valides", () => {
  assert.deepEqual(CATEGORIES_SOUMISSION.map((c) => c.cle), ["personnel", "produits", "intervention"])
  assert.ok(categorieSoumissionValide("personnel") && categorieSoumissionValide("intervention"))
  assert.equal(categorieSoumissionValide("marges"), false)
})

test("table comptable : affaire -> depenses_devis, sinon globales", () => {
  assert.equal(tableComptable({ devis_id: "d1" }), "depenses_devis")
  assert.equal(tableComptable({ devis_id: null }), "depenses_globales")
  assert.equal(tableComptable({}), "depenses_globales")
})

test("ligneComptable : porte montant/catégorie/technicien, devis_id si affaire", () => {
  const l = ligneComptable({ libelle: "Carburant", montant: "5000", categorie: "transport", date: "2026-12-16", personnel_id: "p1", devis_id: "d9" })
  assert.deepEqual(l, { libelle: "Carburant", montant: 5000, categorie: "transport", date: "2026-12-16", personnel_id: "p1", devis_id: "d9" })
  const g = ligneComptable({ libelle: "Prime", montant: 8000, categorie: "prestataire", personnel_id: "p2" })
  assert.equal(g.devis_id, undefined)
  assert.equal(g.montant, 8000)
})

test("estTerminal / STATUTS", () => {
  assert.equal(STATUTS.length, 5)
  assert.ok(estTerminal("validee") && estTerminal("rejetee"))
  assert.ok(!estTerminal("soumise"))
})
