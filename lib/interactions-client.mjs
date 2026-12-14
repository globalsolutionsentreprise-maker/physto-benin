// Phase 3 — Incrément 5. Journal d'interactions & relances CLIENT.
// PUR et testable (aucun accès DB/réseau). Distinct des relances de PROSPECTS.
//
// Modèle : chaque interaction est un événement immuable (type, note, auteur, date).
// Elle peut porter une relance via prochaine_relance + relance_statut tri-état :
//   'a_faire' | 'effectuee' | 'reportee'. Une relance est « à traiter » tant qu'elle
//   est échue et non effectuée. Poster une interaction ne touche aucune relance
//   antérieure (les clôtures/report sont des actions explicites côté API).

export const TYPES_INTERACTION = ["appel", "visite", "email", "note"]
export const LABEL_TYPE = { appel: "Appel", visite: "Visite", email: "E-mail", note: "Note" }
export const RELANCE_STATUTS = ["a_faire", "effectuee", "reportee"]
export const LABEL_RELANCE = { a_faire: "À faire", effectuee: "Effectuée", reportee: "Reportée" }

export function typeValide(t) { return TYPES_INTERACTION.indexOf(t) !== -1 }
export function relanceStatutValide(s) { return RELANCE_STATUTS.indexOf(s) !== -1 }

// Jour courant YYYY-MM-DD, tz-safe : une chaîne date est utilisée telle quelle
// (déterministe en test), sinon on dérive de la Date en UTC.
export function jourISO(now) {
  if (typeof now === "string" && /^\d{4}-\d{2}-\d{2}/.test(now)) return now.slice(0, 10)
  const n = now ? new Date(now) : new Date()
  if (isNaN(n.getTime())) return new Date().toISOString().slice(0, 10)
  return n.toISOString().slice(0, 10)
}

const jour = (v) => (v ? String(v).slice(0, 10) : null)

// Validation d'un ajout d'interaction (contrôle métier partagé serveur/UI).
export function validerAjoutInteraction(body) {
  const b = body || {}
  if (!b.client_id) return { ok: false, error: "client_id requis" }
  if (!typeValide(b.type)) return { ok: false, error: "Type invalide (appel, visite, email ou note)" }
  if (b.prochaine_relance != null && b.prochaine_relance !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.prochaine_relance))) {
    return { ok: false, error: "Date de relance invalide (AAAA-MM-JJ)" }
  }
  return { ok: true }
}

// Une relance est-elle à traiter ? (programmée, échue, non effectuée)
export function relanceDue(interaction, now) {
  if (!interaction || !interaction.prochaine_relance) return false
  if (interaction.relance_statut === "effectuee") return false
  return jour(interaction.prochaine_relance) <= jourISO(now)
}

// Nombre de CLIENTS distincts ayant au moins une relance à traiter.
export function compterClientsRelancesDues(interactions, now) {
  const ids = new Set()
  for (const i of interactions || []) if (relanceDue(i, now)) ids.add(i.client_id)
  return ids.size
}

// Mappe une interaction vers un événement de timeline (même forme que
// lib/historique-client.mjs, enrichie d'un détail et de l'info de relance).
export function interactionVersEvenement(i) {
  const ts = i.created_at ? String(i.created_at) : ""
  return {
    ts,
    date: ts.slice(0, 10),
    kind: "interaction",
    nature: LABEL_TYPE[i.type] || "Interaction",
    ref: "",
    site: null,
    montant: null,
    statut: i.auteur_email || null,
    detail: i.note || "",
    prochaine_relance: jour(i.prochaine_relance),
    relance_statut: i.prochaine_relance ? (i.relance_statut || "a_faire") : null,
    rid: i.id == null ? null : i.id,
  }
}

// Fusionne la timeline existante (événements déjà triés ou non) avec les
// interactions, puis trie du plus récent au plus ancien (ISO comparable).
export function fusionnerTimeline(baseEvents, interactions) {
  const out = (baseEvents || []).slice()
  for (const i of interactions || []) out.push(interactionVersEvenement(i))
  return out.sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0))
}
