// Habilitations fines, ÉVOLUTIVES et EXTENSIBLES, en surcouche du rôle technique
// (admin|lecture|commercial) — SANS nouveau rôle technique. Stockées dans
// admin_acces.permissions (jsonb : { "<capacite>": true }). Source unique de vérité,
// utilisée par les gardes serveur ET l'interface DG. PUR et testable.
//
// Principes :
//  - Admin = tout, toujours. Lecture = consultation (géré par la route). Autres
//    rôles (ex. commercial) = UNIQUEMENT ce qui est explicitement accordé (déni par défaut).
//  - 4 actions : read (lecture), create (création), update (modification),
//    delete (suppression). La SUPPRESSION est RÉSERVÉE AUX ADMINS : jamais accordable.
//  - Extensible : ajouter un module dans MODULES suffit (facturation, règlements,
//    achats, stocks, RH, matériel, …). Le catalogue de capacités s'en déduit.
//  - Les niveaux sont des RACCOURCIS de configuration, pas des profils rigides :
//    le DG peut toujours accorder/retirer chaque capacité individuellement.

export const ACTIONS = [
  { cle: "read", label: "Lecture", accordable: true },
  { cle: "create", label: "Création", accordable: true },
  { cle: "update", label: "Modification", accordable: true },
  { cle: "delete", label: "Suppression", accordable: false }, // admin uniquement, non accordable
]

// Modules fonctionnels. `niveauWrite` = niveau de raccourci pour create/update
// (null => module en lecture seule par nature, ex. tableaux de bord). `supprimable`
// => expose une capacité delete (non accordable, admin only) pour l'affichage.
// EXTENSIBLE : ajouter une entrée pour un futur module.
const MODULES_DEF = [
  { cle: "prospection", label: "Prospection & leads", niveauWrite: 2, supprimable: true },
  { cle: "clients", label: "Clients & historique", niveauWrite: 2, supprimable: true },
  { cle: "devis", label: "Devis & propositions", niveauWrite: 2, supprimable: true },
  { cle: "contrats", label: "Contrats", niveauWrite: 3, supprimable: true },
  { cle: "interventions", label: "Interventions & planning", niveauWrite: 4, supprimable: true },
  { cle: "rapports", label: "Rapports d'intervention", niveauWrite: 4, supprimable: true },
  { cle: "pilotage", label: "Tableaux de bord & indicateurs", niveauWrite: null, supprimable: false },
  // Saisie & soumission de dépenses soumises à validation DG (circuit de validation).
  // DISTINCT de finances : permet de CRÉER/soumettre et de consulter SES propres soumissions,
  // sans donner accès aux montants comptabilisés, dépenses globales ni marges (read:finances).
  // La VALIDATION (valider/rejeter/corriger) reste réservée à l'admin (non accordable).
  { cle: "depenses", label: "Saisie & soumission de dépenses", niveauWrite: 2, supprimable: false },
  // Suivi des boîtes d'appâtage chez des particuliers sans contrat (workflow opérationnel).
  // read = consulter ; create = créer une installation ; update = inspection/réappro/
  // récupération/report de date/prolongation. Clôture & décision de conservation = DG (admin).
  { cle: "appatage", label: "Suivi des boîtes d'appâtage", niveauWrite: 2, supprimable: false },
  // Modules futurs (déclarés pour extensibilité ; aucune action n'y est encore câblée) :
  { cle: "finances", label: "Facturation, règlements & finances", niveauWrite: null, supprimable: false },
]

export const MODULES = MODULES_DEF.map((m) => ({ cle: m.cle, label: m.label }))

// Catalogue dérivé des modules. read = niveau 1 ; create/update = niveauWrite du
// module ; delete = présent mais NON accordable (admin only).
export const CAPABILITES = (() => {
  const caps = []
  for (const m of MODULES_DEF) {
    caps.push({ cle: "read:" + m.cle, module: m.cle, action: "read", niveau: 1, accordable: true, label: "Consulter · " + m.label })
    if (m.niveauWrite != null) {
      caps.push({ cle: "create:" + m.cle, module: m.cle, action: "create", niveau: m.niveauWrite, accordable: true, label: "Créer · " + m.label })
      caps.push({ cle: "update:" + m.cle, module: m.cle, action: "update", niveau: m.niveauWrite, accordable: true, label: "Modifier · " + m.label })
    }
    if (m.supprimable) {
      caps.push({ cle: "delete:" + m.cle, module: m.cle, action: "delete", niveau: 99, accordable: false, label: "Supprimer · " + m.label + " (admin)" })
    }
  }
  return caps
})()

const PAR_CLE = new Map(CAPABILITES.map((c) => [c.cle, c]))
export function capaciteValide(cle) { return PAR_CLE.has(cle) }
export function capaciteAccordable(cle) { const c = PAR_CLE.get(cle); return !!c && c.accordable }

// L'utilisateur a-t-il une capacité ? Admin = toujours. Suppression = jamais pour un
// non-admin. Sinon : uniquement si explicitement accordée (déni par défaut).
export function peut(user, cle) {
  if (!user) return false
  if (user.acces_role === "admin") return true
  const c = PAR_CLE.get(cle)
  if (c && c.action === "delete") return false // suppression réservée admin
  const p = user.acces_permissions || {}
  return p[cle] === true
}

// Capacités accordables jusqu'à un niveau (raccourci de trajectoire). Exclut delete.
export function capacitesJusquau(niveau) {
  return CAPABILITES.filter((c) => c.accordable && c.niveau <= niveau).map((c) => c.cle)
}

// Normalise un objet reçu de l'UI : ne garde que des capacités ACCORDABLES connues
// à true (jamais de delete, jamais de clé inconnue). Déterministe.
export function normaliserPermissions(obj) {
  const out = {}
  if (obj && typeof obj === "object") {
    for (const c of CAPABILITES) if (c.accordable && obj[c.cle] === true) out[c.cle] = true
  }
  return out
}

export function capacitesAccordees(permissions) {
  const p = permissions || {}
  return CAPABILITES.filter((c) => p[c.cle] === true).map((c) => c.cle)
}

// ─── Mapping ACTION d'API → capacité (gardes serveur) ───────────────────────
// Seules les LECTURES de crm-data sont mappées (elles doivent devenir accessibles
// à un commercial disposant du read:<module> correspondant). Toute action non
// mappée est, pour un non-admin, REFUSÉE PAR DÉFAUT (notamment toutes les écritures
// crm-data, qui restent admin only tant qu'aucune capacité write n'y est câblée).
export const ACTION_CAPACITE = {
  get_leads: "read:prospection",
  get_leads_traites: "read:prospection",
  get_clients: "read:clients",
  get_client_statut: "read:clients",
  get_client_interactions: "read:clients",
  get_sites: "read:clients",
  get_journal: "read:clients",
  get_cycle_vie_pilotage: "read:pilotage",
  get_suggestions_statut_data: "read:pilotage",
  get_performance_commerciale: "read:pilotage",
  proposer_backfill_statuts: "read:pilotage",
  get_encaissement_desync: "read:finances",
  get_interventions_finance: "read:finances",
  // Circuit de soumission des dépenses (route /api/depenses). La validation DG
  // (get_depenses_a_valider, decider_depense) n'est PAS mappée ici : réservée à l'admin,
  // contrôlée explicitement dans la route (acces_role === "admin") + RLS is_admin.
  get_mes_depenses: "read:depenses",
  submit_depense: "create:depenses",
  update_ma_depense: "update:depenses",
  // Suivi des boîtes d'appâtage (route /api/appatage). Clôture & décision de conservation
  // (cloturer_suivi, decision_conservation) = admin only -> non mappées ici.
  get_appatage_list: "read:appatage",
  get_appatage_detail: "read:appatage",
  create_installation: "create:appatage",
  record_inspection: "update:appatage",
  record_reappro: "update:appatage",
  record_recuperation: "update:appatage",
  update_echeances: "update:appatage",
  prolonger_suivi: "update:appatage",
}

// Décision d'autorisation d'une action d'API pour un utilisateur.
//  - admin : tout.
//  - lecture : uniquement les actions de lecture (estLecture).
//  - autres (commercial, …) : capacité explicite requise ; sinon déni.
export function autoriseAction(user, action, estLecture) {
  if (!user) return false
  if (user.acces_role === "admin") return true
  if (user.acces_role === "lecture") return !!estLecture
  const cap = ACTION_CAPACITE[action]
  if (!cap) return false
  return peut(user, cap)
}

// ─── Visibilité de navigation (interface /admin) ────────────────────────────
// Dérive, à partir des capacités de LECTURE, ce qu'un utilisateur peut consulter
// dans la SPA. PUR et testable. Ne gouverne QUE l'affichage : la sécurité réelle
// reste (a) les gardes serveur (autoriseAction) et (b) la RLS.
//
// Chaque sous-vue du module CRM exige la capacité read:<module> correspondante.
// « finances » reste hors périmètre commercial tant qu'aucune capacité finances
// n'est accordable au-delà d'admin/lecture (le payload agrégé est admin/lecture only).
export const VUES_CRM = [
  { vue: "centre",       module: "pilotage" },
  { vue: "prospection",  module: "prospection" },
  { vue: "execution",    module: "interventions" },
  { vue: "clients",      module: "clients" },
  { vue: "portefeuille", module: "pilotage" },
  { vue: "contrats",     module: "contrats" },
  { vue: "devis",        module: "devis" },
  { vue: "analyse",      module: "pilotage" },
  { vue: "documents",    module: "rapports" },
  { vue: "mes-depenses", module: "depenses" },   // espace « Mes dépenses » du soumetteur
  { vue: "appatage",     module: "appatage" },    // suivi des boîtes d'appâtage
  { vue: "finances",     module: "finances" },
]

// Au moins une lecture d'un module opérationnel (hors finances) => accès au
// back-office en consultation. Admin/lecture : toujours.
export function aDroitConsultation(user) {
  if (!user) return false
  if (user.acces_role === "admin" || user.acces_role === "lecture") return true
  const p = user.acces_permissions || {}
  return VUES_CRM.some((v) => v.module !== "finances" && p["read:" + v.module] === true)
}

// Sous-vues CRM visibles, dans l'ordre d'affichage. null = aucun filtre (admin/lecture).
// Un rôle restreint sans droit de consultation opérationnelle (ex. read:finances
// seul) n'accède pas au back-office : liste vide (il est redirigé).
export function vuesCrmAutorisees(user) {
  if (user && (user.acces_role === "admin" || user.acces_role === "lecture")) return null
  if (!aDroitConsultation(user)) return []
  const p = user.acces_permissions || {}
  return VUES_CRM.filter((v) => p["read:" + v.module] === true).map((v) => v.vue)
}

// Onglets principaux du back-office visibles. null = aucun filtre (admin/lecture
// gardent leur menu complet). Pour les autres rôles : uniquement « crm » si au
// moins une sous-vue CRM opérationnelle est autorisée.
export function ongletsAutorises(user) {
  if (user && (user.acces_role === "admin" || user.acces_role === "lecture")) return null
  const vues = vuesCrmAutorisees(user)
  return vues && vues.length ? ["crm"] : []
}

// Écriture dans le module Prospection (/api/prospection), qui précède le modèle de
// capacités et autorisait tout commercial. Transition SÛRE et réversible :
//  - admin : oui ; lecture : non.
//  - commercial SANS aucune capacité configurée (prospecteur « historique », ex. Aude) :
//    conserve l'accès écriture démarchage (compat — ne casse personne au déploiement).
//  - commercial AVEC des capacités configurées (ex. Fabrice) : régi strictement par
//    elles → écriture seulement si create:prospection ou update:prospection accordée.
// ponytail: pont de compatibilité (perms vide = accès hérité). Cible : accorder les
// capacités explicitement aux prospecteurs puis retirer ce repli.
export function autoriseEcritureProspection(user) {
  if (!user) return false
  if (user.acces_role === "admin") return true
  if (user.acces_role !== "commercial") return false
  const p = user.acces_permissions || {}
  if (Object.keys(p).length === 0) return true // commercial historique (démarchage)
  return p["create:prospection"] === true || p["update:prospection"] === true
}
