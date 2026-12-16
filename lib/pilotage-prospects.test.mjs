import { test } from "node:test"
import assert from "node:assert/strict"
import {
  estOuvert, joursDepuis, seuilInactif, prospectSansActivite, relanceEchue,
  scorePriorite, agregerOpportunites, compterSansActivite, trierParPriorite,
} from "./pilotage-prospects.mjs"

const NOW = "2026-12-16"

test("estOuvert : gagné/perdu fermés, autres ouverts", () => {
  assert.equal(estOuvert({ statut: "gagne" }), false)
  assert.equal(estOuvert({ statut: "perdu" }), false)
  assert.equal(estOuvert({ statut: "qualification" }), true)
  assert.equal(estOuvert({ statut: "a_contacter" }), true)
})

test("joursDepuis : passé positif, futur négatif, null si absent", () => {
  assert.equal(joursDepuis("2026-12-02", NOW), 14)
  assert.equal(joursDepuis("2026-12-16", NOW), 0)
  assert.equal(joursDepuis("2026-12-20", NOW), -4)
  assert.equal(joursDepuis(null, NOW), null)
  assert.equal(joursDepuis("2026-12-02T09:30:00Z", NOW), 14) // timestamptz tronqué
})

test("seuilInactif : param valide sinon 14", () => {
  assert.equal(seuilInactif("30"), 30)
  assert.equal(seuilInactif(7), 7)
  assert.equal(seuilInactif(null), 14)
  assert.equal(seuilInactif("0"), 14)
  assert.equal(seuilInactif("abc"), 14)
})

test("prospectSansActivite : jamais contacté ou au-delà du seuil ; fermés exclus", () => {
  assert.equal(prospectSansActivite({ statut: "contacte", dernier_contact: null }, 14, NOW), true) // jamais
  assert.equal(prospectSansActivite({ statut: "contacte", dernier_contact: "2026-12-01" }, 14, NOW), true) // 15j >= 14
  assert.equal(prospectSansActivite({ statut: "contacte", dernier_contact: "2026-12-10" }, 14, NOW), false) // 6j < 14
  assert.equal(prospectSansActivite({ statut: "gagne", dernier_contact: null }, 14, NOW), false) // fermé
  assert.equal(prospectSansActivite({ statut: "perdu", dernier_contact: "2020-01-01" }, 14, NOW), false) // fermé
})

test("relanceEchue : échue sur prospect ouvert", () => {
  assert.equal(relanceEchue({ statut: "relance", prochaine_relance: "2026-12-10" }, NOW), true)
  assert.equal(relanceEchue({ statut: "relance", prochaine_relance: "2026-12-16" }, NOW), true)
  assert.equal(relanceEchue({ statut: "relance", prochaine_relance: "2026-12-20" }, NOW), false)
  assert.equal(relanceEchue({ statut: "gagne", prochaine_relance: "2020-01-01" }, NOW), false)
  assert.equal(relanceEchue({ statut: "relance", prochaine_relance: null }, NOW), false)
})

test("scorePriorite : relance échue prime TOUJOURS sur inactivité, montant ne neutralise pas", () => {
  // Relance échue sans montant VS inactif avec gros montant -> la relance prime.
  const relancePetit = scorePriorite({ statut: "relance", prochaine_relance: "2026-12-10", montant_potentiel: 0 }, 14, NOW)
  const inactifGros = scorePriorite({ statut: "contacte", dernier_contact: "2026-10-01", montant_potentiel: 5000000 }, 14, NOW)
  assert.ok(relancePetit > inactifGros, "relance échue doit primer sur inactivité à gros montant")
  // Fermé -> 0.
  assert.equal(scorePriorite({ statut: "gagne", prochaine_relance: "2020-01-01" }, 14, NOW), 0)
  // Déterministe : deux appels identiques -> même score.
  const p = { statut: "contacte", dernier_contact: "2026-11-01", montant_potentiel: 200000 }
  assert.equal(scorePriorite(p, 14, NOW), scorePriorite(p, 14, NOW))
  // À urgence égale (deux relances échues au même retard), le montant départage.
  const a = scorePriorite({ statut: "relance", prochaine_relance: "2026-12-10", montant_potentiel: 1000000 }, 14, NOW)
  const b = scorePriorite({ statut: "relance", prochaine_relance: "2026-12-10", montant_potentiel: 0 }, 14, NOW)
  assert.ok(a > b && a - b <= 100, "le montant départage dans le même palier sans dépasser l'écart de palier")
})

test("agregerOpportunites : exclut gagné/perdu, somme les montants ouverts", () => {
  const r = agregerOpportunites([
    { statut: "negociation", montant_potentiel: 300000 },
    { statut: "devis_transmis", montant_potentiel: 200000 },
    { statut: "gagne", montant_potentiel: 999999 }, // exclu
    { statut: "perdu", montant_potentiel: 999999 }, // exclu
    { statut: "a_contacter", montant_potentiel: null }, // ouvert, sans montant
  ])
  assert.equal(r.ouvertes, 3) // negociation + devis_transmis + a_contacter
  assert.equal(r.valeurPipeline, 500000)
})

test("compterSansActivite", () => {
  const list = [
    { statut: "contacte", dernier_contact: null }, // inactif
    { statut: "qualification", dernier_contact: "2026-12-01" }, // 15j -> inactif
    { statut: "rdv", dernier_contact: "2026-12-12" }, // 4j -> actif
    { statut: "gagne", dernier_contact: null }, // fermé
  ]
  assert.equal(compterSansActivite(list, 14, NOW), 2)
})

test("trierParPriorite : relances échues en tête, déterministe", () => {
  const list = [
    { nom: "Z-inactif", statut: "contacte", dernier_contact: "2026-10-01", montant_potentiel: 9000000 },
    { nom: "A-relance", statut: "relance", prochaine_relance: "2026-12-05", montant_potentiel: 0 },
    { nom: "M-recent", statut: "rdv", dernier_contact: "2026-12-14", montant_potentiel: 5000000 },
  ]
  const tri = trierParPriorite(list, 14, NOW)
  assert.equal(tri[0].nom, "A-relance") // relance échue en tête malgré montant nul
  assert.equal(tri[2].nom, "M-recent") // récent, pas d'urgence -> dernier
})
