import { test } from "node:test"
import assert from "node:assert/strict"
import {
  CAPABILITES, capaciteValide, capaciteAccordable, peut, capacitesJusquau,
  normaliserPermissions, capacitesAccordees, autoriseAction, ACTION_CAPACITE,
  aDroitConsultation, vuesCrmAutorisees, ongletsAutorises, VUES_CRM,
} from "./permissions.mjs"

const CRM_READ = [
  "get_leads", "get_leads_traites", "get_clients", "get_encaissement_desync", "get_journal",
  "get_sites", "get_client_statut", "proposer_backfill_statuts",
  "get_cycle_vie_pilotage", "get_suggestions_statut_data", "get_client_interactions", "get_performance_commerciale",
  "get_interventions_finance",
]
// Actions de lecture relevant du périmètre FINANCES (permission distincte read:finances).
const FINANCES_READ = ["get_encaissement_desync", "get_interventions_finance"]
// Fabrice : commercial, lecture seule sur ses 7 modules (pas finances).
const FABRICE = {
  acces_role: "commercial",
  acces_permissions: {
    "read:prospection": true, "read:clients": true, "read:devis": true, "read:contrats": true,
    "read:interventions": true, "read:rapports": true, "read:pilotage": true,
  },
}

test("admin a tout ; delete jamais pour non-admin", () => {
  const admin = { acces_role: "admin" }
  for (const c of CAPABILITES) assert.equal(peut(admin, c.cle), true)
  // delete non accordable et refusé même si présent dans les permissions
  assert.equal(peut({ acces_role: "commercial", acces_permissions: { "delete:clients": true } }, "delete:clients"), false)
})

test("4 actions par module de données ; pilotage/finances en lecture seule", () => {
  assert.ok(capaciteValide("create:devis") && capaciteValide("update:devis") && capaciteValide("delete:devis"))
  assert.equal(capaciteAccordable("delete:devis"), false) // suppression admin only
  assert.equal(capaciteAccordable("read:devis"), true)
  assert.equal(capaciteValide("create:pilotage"), false) // pas d'écriture pilotage
  assert.ok(capaciteValide("read:finances")) // module futur déclaré (extensible)
})

test("déni par défaut : commercial sans grant", () => {
  const u = { acces_role: "commercial", acces_permissions: {} }
  assert.equal(peut(u, "read:clients"), false)
  assert.equal(peut(u, "create:devis"), false)
})

test("Fabrice lecture seule : lit ses modules, n'écrit rien", () => {
  assert.equal(peut(FABRICE, "read:clients"), true)
  assert.equal(peut(FABRICE, "read:pilotage"), true)
  assert.equal(peut(FABRICE, "read:finances"), false) // hors périmètre
  assert.equal(peut(FABRICE, "create:clients"), false)
  assert.equal(peut(FABRICE, "update:devis"), false)
  assert.equal(peut(FABRICE, "delete:clients"), false)
})

test("capacitesJusquau : raccourcis, sans delete", () => {
  const n1 = capacitesJusquau(1)
  assert.ok(n1.every((c) => c.startsWith("read:")))
  assert.ok(!n1.some((c) => c.startsWith("delete:")))
  assert.ok(capacitesJusquau(2).includes("create:devis") && capacitesJusquau(2).includes("update:clients"))
  assert.ok(!capacitesJusquau(2).includes("create:contrats")) // niveau 3
  assert.ok(capacitesJusquau(4).includes("update:rapports"))
  assert.ok(!capacitesJusquau(4).some((c) => c.startsWith("delete:")))
})

test("normaliserPermissions : garde read/create/update connus ; rejette delete/inconnu", () => {
  const n = normaliserPermissions({ "read:clients": true, "update:devis": true, "delete:clients": true, "read:x": true, bidon: true })
  assert.deepEqual(n, { "read:clients": true, "update:devis": true })
})

// ─── autoriseAction : garde serveur crm-data ───
test("autoriseAction admin : tout autorisé", () => {
  const admin = { acces_role: "admin" }
  for (const a of CRM_READ) assert.equal(autoriseAction(admin, a, true), true)
  assert.equal(autoriseAction(admin, "save_client", false), true)
  assert.equal(autoriseAction(admin, "delete_client", false), true)
})

test("autoriseAction lecture : lectures oui, écritures non (inchangé)", () => {
  const lect = { acces_role: "lecture" }
  for (const a of CRM_READ) assert.equal(autoriseAction(lect, a, true), true)
  assert.equal(autoriseAction(lect, "save_client", false), false)
})

test("autoriseAction Fabrice : toutes les lectures de son périmètre OUI, finances NON, toute écriture NON", () => {
  for (const a of CRM_READ) {
    const attendu = !FINANCES_READ.includes(a) // périmètre finances hors Fabrice
    assert.equal(autoriseAction(FABRICE, a, true), attendu, "lecture " + a)
  }
  // Les montants d'intervention (finances) ne sont pas accessibles à Fabrice.
  assert.equal(autoriseAction(FABRICE, "get_interventions_finance", true), false)
  // Aucune écriture possible (non mappée -> déni par défaut), quelle qu'elle soit.
  for (const a of ["save_client", "add_devis", "delete_client", "set_client_statut", "move", "add_client_interaction", "update_relance", "generate_planning"]) {
    assert.equal(autoriseAction(FABRICE, a, false), false, "écriture " + a)
  }
})

test("autoriseAction commercial sans grant : tout refusé", () => {
  const c = { acces_role: "commercial", acces_permissions: {} }
  for (const a of CRM_READ) assert.equal(autoriseAction(c, a, true), false)
  assert.equal(autoriseAction(c, "save_client", false), false)
})

test("module depenses (soumission) : read/create/update accordables, pas de delete, distinct de finances", () => {
  assert.ok(capaciteValide("read:depenses") && capaciteValide("create:depenses") && capaciteValide("update:depenses"))
  assert.equal(capaciteValide("delete:depenses"), false)           // non supprimable
  assert.ok(capaciteAccordable("create:depenses") && capaciteAccordable("update:depenses"))
  // Un soumetteur (Fabrice étendu) : peut soumettre, PAS read:finances.
  const soum = { acces_role: "commercial", acces_permissions: { "create:depenses": true, "update:depenses": true, "read:depenses": true } }
  assert.equal(autoriseAction(soum, "submit_depense", false), true)
  assert.equal(autoriseAction(soum, "update_ma_depense", false), true)
  assert.equal(autoriseAction(soum, "get_mes_depenses", true), true)
  assert.equal(autoriseAction(soum, "get_encaissement_desync", true), false)   // pas de finances
  assert.equal(peut(soum, "read:finances"), false)
  // La validation DG n'est pas une capacité accordable : non mappée -> un commercial est refusé.
  assert.equal(autoriseAction(soum, "decider_depense", false), false)
  assert.equal(autoriseAction(soum, "get_depenses_a_valider", true), false)
  // Fabrice "consultation seule" (7 read, sans create:depenses) ne peut pas soumettre.
  assert.equal(autoriseAction(FABRICE, "submit_depense", false), false)
})

test("module appatage : read/create/update ; clôture/conservation hors capacité ; distinct finances", () => {
  assert.ok(capaciteValide("read:appatage") && capaciteValide("create:appatage") && capaciteValide("update:appatage"))
  assert.equal(capaciteValide("delete:appatage"), false)
  const tech = { acces_role: "commercial", acces_permissions: { "read:appatage": true, "create:appatage": true, "update:appatage": true } }
  assert.equal(autoriseAction(tech, "get_appatage_list", true), true)
  assert.equal(autoriseAction(tech, "create_installation", false), true)
  assert.equal(autoriseAction(tech, "record_inspection", false), true)
  assert.equal(autoriseAction(tech, "record_recuperation", false), true)
  assert.equal(autoriseAction(tech, "prolonger_suivi", false), true)
  // décision de conservation non mappée -> un commercial est refusé (réservé admin)
  assert.equal(autoriseAction(tech, "decision_conservation", false), false)
  // pas d'accès finances via ce module
  assert.equal(peut(tech, "read:finances"), false)
  // Fabrice "consultation seule" (sans create/update:appatage) ne peut pas écrire
  assert.equal(autoriseAction(FABRICE, "create_installation", false), false)
})

test("get_interventions_finance : réservé au périmètre finances", () => {
  assert.equal(autoriseAction({ acces_role: "admin" }, "get_interventions_finance", true), true)
  assert.equal(autoriseAction({ acces_role: "lecture" }, "get_interventions_finance", true), true)
  const comFin = { acces_role: "commercial", acces_permissions: { "read:finances": true } }
  assert.equal(autoriseAction(comFin, "get_interventions_finance", true), true)
  const comInterv = { acces_role: "commercial", acces_permissions: { "read:interventions": true } }
  assert.equal(autoriseAction(comInterv, "get_interventions_finance", true), false)
})

test("toutes les lectures crm-data sont mappées à une capacité read:*", () => {
  for (const a of CRM_READ) {
    const cap = ACTION_CAPACITE[a]
    assert.ok(cap && cap.startsWith("read:"), "mapping manquant/incorrect pour " + a)
  }
})

test("capacitesAccordees : liste lisible", () => {
  assert.deepEqual(capacitesAccordees({ "read:clients": true, "read:devis": true }).sort(), ["read:clients", "read:devis"])
})

// ─── Navigation (visibilité SPA) ───
test("admin/lecture : aucun filtre de navigation (menu complet)", () => {
  for (const r of ["admin", "lecture"]) {
    const u = { acces_role: r }
    assert.equal(aDroitConsultation(u), true)
    assert.equal(vuesCrmAutorisees(u), null)   // null = pas de filtre
    assert.equal(ongletsAutorises(u), null)
  }
})

test("commercial sans habilitation : pas de consultation, redirigé (comportement historique)", () => {
  const u = { acces_role: "commercial", acces_permissions: {} }
  assert.equal(aDroitConsultation(u), false)
  assert.deepEqual(vuesCrmAutorisees(u), [])
  assert.deepEqual(ongletsAutorises(u), [])
})

test("commercial read:finances seul : ne donne PAS l'accès consultation back-office", () => {
  const u = { acces_role: "commercial", acces_permissions: { "read:finances": true } }
  assert.equal(aDroitConsultation(u), false)           // finances exclu du déclencheur
  assert.deepEqual(ongletsAutorises(u), [])
  // sans droit de consultation opérationnelle : aucun accès back-office (redirigé)
  assert.deepEqual(vuesCrmAutorisees(u), [])
})

test("Fabrice : onglet CRM, toutes les sous-vues sauf finances", () => {
  assert.equal(aDroitConsultation(FABRICE), true)
  assert.deepEqual(ongletsAutorises(FABRICE), ["crm"])
  const vues = vuesCrmAutorisees(FABRICE)
  assert.ok(vues.includes("clients") && vues.includes("devis") && vues.includes("contrats"))
  assert.ok(vues.includes("execution") && vues.includes("documents"))
  assert.ok(vues.includes("centre") && vues.includes("portefeuille") && vues.includes("analyse")) // pilotage
  assert.ok(vues.includes("prospection"))
  assert.ok(!vues.includes("finances"))                // hors périmètre
})

test("commercial read:clients seul : voit uniquement la sous-vue clients", () => {
  const u = { acces_role: "commercial", acces_permissions: { "read:clients": true } }
  assert.deepEqual(ongletsAutorises(u), ["crm"])
  assert.deepEqual(vuesCrmAutorisees(u), ["clients"])
})

test("VUES_CRM couvre chaque module qui a une capacité read", () => {
  const modulesAvecRead = new Set(CAPABILITES.filter((c) => c.action === "read").map((c) => c.module))
  const modulesDesVues = new Set(VUES_CRM.map((v) => v.module))
  for (const m of modulesDesVues) assert.ok(modulesAvecRead.has(m), "module de vue sans read: " + m)
})
