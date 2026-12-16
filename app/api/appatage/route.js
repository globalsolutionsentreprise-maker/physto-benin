import { createClient } from "@supabase/supabase-js"
import { verifyAdmin } from "@/lib/verify-admin"
import { autoriseAction } from "@/lib/permissions.mjs"
import { echeances, resultatRecuperation } from "@/lib/appatage.mjs"

export const dynamic = "force-dynamic"

function sb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
}
const SEL = "id, client_id, client_nom, telephone, adresse, date_mise_dispo, nb_boites, numeros_boites, technicien_id, technicien_nom, observations_initiales, date_inspection, date_recuperation, statut, inspection_faite_at, recuperation_faite_at, nb_boites_recuperees, nb_boites_manquantes, cree_par, created_at, updated_at"

async function evt(supabase, suivi_id, type, date_reelle, details, auteur) {
  await supabase.from("appatage_evenements").insert({ suivi_id, type, date_reelle: date_reelle || null, details: details || {}, auteur })
}

export async function GET(req) {
  const supabase = sb()
  const user = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!user) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const url = new URL(req.url)
  const action = url.searchParams.get("action") || "get_appatage_list"

  if (action === "get_appatage_list") {
    if (!autoriseAction(user, "get_appatage_list", true)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const { data } = await supabase.from("appatage_suivis").select(SEL).order("date_recuperation", { ascending: true })
    return Response.json({ suivis: data || [] })
  }
  if (action === "get_appatage_detail") {
    if (!autoriseAction(user, "get_appatage_detail", true)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const id = url.searchParams.get("id")
    const { data: suivi } = await supabase.from("appatage_suivis").select(SEL).eq("id", id).maybeSingle()
    if (!suivi) return Response.json({ error: "Introuvable." }, { status: 404 })
    const { data: events } = await supabase.from("appatage_evenements").select("*").eq("suivi_id", id).order("created_at", { ascending: false })
    return Response.json({ suivi, evenements: events || [] })
  }
  return Response.json({ error: "Action inconnue" }, { status: 400 })
}

export async function POST(req) {
  const supabase = sb()
  const user = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!user) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const body = await req.json()
  const { action } = body
  const now = new Date().toISOString()
  const gate = (a, lecture) => autoriseAction(user, a, !!lecture)

  // ── Création d'une installation (échéances J+15/J+30 auto) ──
  if (action === "create_installation") {
    if (!gate("create_installation")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    if (!body.date_mise_dispo) return Response.json({ error: "Date de mise à disposition requise." }, { status: 400 })
    const ech = echeances(body.date_mise_dispo)
    const row = {
      client_id: body.client_id || null,              // lien CRM si fourni ; AUCUNE création de client
      client_nom: body.client_nom || null,
      telephone: body.telephone || null,
      adresse: body.adresse || null,
      date_mise_dispo: body.date_mise_dispo,
      nb_boites: Number(body.nb_boites) || 0,
      numeros_boites: body.numeros_boites || null,
      technicien_id: body.technicien_id || null,
      technicien_nom: body.technicien_nom || null,
      observations_initiales: body.observations_initiales || null,
      date_inspection: body.date_inspection || ech.date_inspection,
      date_recuperation: body.date_recuperation || ech.date_recuperation,
      statut: "en_cours",
      cree_par: user.email,
    }
    const { data, error } = await supabase.from("appatage_suivis").insert(row).select(SEL).single()
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, data.id, "creation", body.date_mise_dispo, { nb_boites: row.nb_boites }, user.email)
    return Response.json({ ok: true, suivi: data })
  }

  // Charge le suivi courant pour les actions ci-dessous.
  async function cur() { const { data } = await supabase.from("appatage_suivis").select(SEL).eq("id", body.id).maybeSingle(); return data }

  // ── Inspection intermédiaire (J+15) ──
  if (action === "record_inspection") {
    if (!gate("record_inspection")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    const { error } = await supabase.from("appatage_suivis").update({ inspection_faite_at: now, updated_at: now }).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, body.id, "inspection", body.date_reelle, {
      etat_boites: body.etat_boites || null, consommation: body.consommation || null, activite: body.activite || null,
      nb_a_reapprovisionner: Number(body.nb_a_reapprovisionner) || 0, observations: body.observations || null, prochaine_action: body.prochaine_action || null,
    }, user.email)
    return Response.json({ ok: true })
  }

  // ── Réapprovisionnement (historisé, n'est PAS une récupération) ──
  if (action === "record_reappro") {
    if (!gate("record_reappro")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    await evt(supabase, body.id, "reapprovisionnement", body.date_reelle, {
      nb_boites: Number(body.nb_boites) || 0, qte_appats: body.qte_appats || null, observations: body.observations || null,
    }, user.email)
    await supabase.from("appatage_suivis").update({ updated_at: now }).eq("id", body.id)
    return Response.json({ ok: true })
  }

  // ── Récupération (J+30) : confirmée explicitement ; jamais de clôture auto ; partielle gérée ──
  if (action === "record_recuperation") {
    if (!gate("record_recuperation")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    const nbRec = Number(body.nb_boites_recuperees) || 0
    const res = resultatRecuperation(s.nb_boites, nbRec)
    const manquantes = Number(body.nb_boites_manquantes)
    const patch = {
      nb_boites_recuperees: nbRec,
      nb_boites_manquantes: Number.isFinite(manquantes) ? manquantes : res.reste,
      updated_at: now,
    }
    if (res.complete && body.confirmer_cloture === true) {
      patch.statut = "cloture"; patch.recuperation_faite_at = now     // clôture EXPLICITE uniquement
    } else {
      patch.statut = "recuperation_partielle"                          // reste du matériel -> alerte persiste
    }
    const { error } = await supabase.from("appatage_suivis").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, body.id, "recuperation", body.date_reelle, {
      nb_recuperees: nbRec, nb_manquantes: patch.nb_boites_manquantes, reste: res.reste, complete: res.complete,
      cloture: patch.statut === "cloture", par: body.par || null, observations: body.observations || null,
    }, user.email)
    return Response.json({ ok: true, complete: res.complete, reste: res.reste, statut: patch.statut })
  }

  // ── Report d'échéance (traçabilité de la modification) ──
  if (action === "update_echeances") {
    if (!gate("update_echeances")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    const patch = { updated_at: now }
    if (body.date_inspection) patch.date_inspection = body.date_inspection
    if (body.date_recuperation) patch.date_recuperation = body.date_recuperation
    const { error } = await supabase.from("appatage_suivis").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, body.id, "modif_echeance", null, { ancienne_inspection: s.date_inspection, ancienne_recuperation: s.date_recuperation, nouvelle_inspection: patch.date_inspection || s.date_inspection, nouvelle_recuperation: patch.date_recuperation || s.date_recuperation, motif: body.motif || null }, user.email)
    return Response.json({ ok: true })
  }

  // ── Prolongation exceptionnelle (action explicite + nouvelle date de récupération) ──
  if (action === "prolonger_suivi") {
    if (!gate("prolonger_suivi")) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    if (!body.nouvelle_date_recuperation) return Response.json({ error: "Nouvelle date de récupération requise." }, { status: 400 })
    const { error } = await supabase.from("appatage_suivis").update({ statut: "prolonge", date_recuperation: body.nouvelle_date_recuperation, updated_at: now }).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, body.id, "prolongation", null, { ancienne_recuperation: s.date_recuperation, nouvelle_recuperation: body.nouvelle_date_recuperation, motif: body.motif || null }, user.email)
    return Response.json({ ok: true })
  }

  // ── Décision de conservation par le particulier : RÉSERVÉE À LA DG (admin). ──
  if (action === "decision_conservation") {
    if (user.acces_role !== "admin") return Response.json({ error: "Décision réservée à la Direction Générale." }, { status: 403 })
    const s = await cur(); if (!s) return Response.json({ error: "Introuvable." }, { status: 404 })
    const { error } = await supabase.from("appatage_suivis").update({ statut: "conserve_client", recuperation_faite_at: now, updated_at: now }).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    await evt(supabase, body.id, "decision_conservation", null, { motif: body.motif || null, decideur: user.email }, user.email)
    return Response.json({ ok: true })
  }

  return Response.json({ error: "Action inconnue" }, { status: 400 })
}
