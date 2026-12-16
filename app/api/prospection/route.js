import { createClient } from "@supabase/supabase-js"
import { verifyAdmin } from "@/lib/verify-admin"
import { autoriseEcritureProspection } from "@/lib/permissions.mjs"
import { trouverClientExistant } from "@/lib/prospect-conversion.mjs"
import { compterSansActivite, agregerOpportunites, seuilInactif, prospectSansActivite } from "@/lib/pilotage-prospects.mjs"

export const dynamic = "force-dynamic"

const STATUTS = ["a_contacter", "contacte", "qualification", "relance", "rdv", "devis_transmis", "negociation", "gagne", "perdu"]
const PRESTATION_DEFAUT = "Désinsectisation, Dératisation, Désinfection"

export async function GET(req) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  // Prospection = seul périmètre ouvert au rôle "commercial" (consultation).
  if (!await verifyAdmin(req, { allowRoles: ["commercial"] })) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const url = new URL(req.url)
  const action = url.searchParams.get("action") || "list"

  if (action === "list") {
    const statut = url.searchParams.get("statut")
    const segment = url.searchParams.get("segment")
    const campagne = url.searchParams.get("campagne")
    const relances = url.searchParams.get("relances") === "1"
    const stale = url.searchParams.get("stale") === "1" // Inc.6B : sans activité récente
    const q = (url.searchParams.get("q") || "").trim()

    // Inc.6B : seuil d'inactivité (paramètre prospect_inactif_jours, défaut 14).
    let seuil = 14
    try {
      const { data: pr } = await supabase.from("parametres").select("valeur").eq("cle", "prospect_inactif_jours").maybeSingle()
      seuil = seuilInactif(pr && pr.valeur)
    } catch (e) { seuil = seuilInactif(null) }
    const today = new Date().toISOString().split("T")[0]

    let query = supabase.from("prospects").select("*")
    if (statut && STATUTS.includes(statut)) query = query.eq("statut", statut)
    if (segment) query = query.eq("segment", segment)
    if (campagne) query = query.eq("campagne", campagne)
    if (relances) query = query.not("prochaine_relance", "is", null).lte("prochaine_relance", today)
    if (q) query = query.or(`nom.ilike.%${q}%,telephone.ilike.%${q}%,email.ilike.%${q}%`)
    query = query.order("created_at", { ascending: false })

    const { data: prospectsRaw, error } = await query
    if (error) return Response.json({ error: error.message }, { status: 500 })
    // Inc.6B : filtre "sans activité récente" appliqué en JS (cohérent avec le compteur).
    const prospects = stale ? (prospectsRaw || []).filter(p => prospectSansActivite(p, seuil, today)) : (prospectsRaw || [])

    // Compteurs par statut (pour l'en-tête) + relances du jour + Inc.6B (sans activité,
    // opportunités ouvertes, valeur pipeline), sur toute la base.
    const { data: all } = await supabase.from("prospects").select("statut, prochaine_relance, dernier_contact, montant_potentiel")
    const counts = { total: (all || []).length, relances_du_jour: 0 }
    for (const s of STATUTS) counts[s] = 0
    for (const p of (all || [])) {
      if (p.statut in counts) counts[p.statut]++
      if (p.prochaine_relance && p.prochaine_relance <= today) counts.relances_du_jour++
    }
    counts.sans_activite = compterSansActivite(all || [], seuil, today)
    const opp = agregerOpportunites(all || [])
    counts.opportunites_ouvertes = opp.ouvertes
    counts.valeur_pipeline = opp.valeurPipeline
    counts.seuil_inactif_jours = seuil
    // Liste des campagnes distinctes pour le filtre.
    const { data: camps } = await supabase.from("prospects").select("campagne").not("campagne", "is", null)
    const campagnesSet = [...new Set((camps || []).map(c => c.campagne))]

    return Response.json({ prospects: prospects || [], counts, campagnes: campagnesSet })
  }

  return Response.json({ error: "Action inconnue" }, { status: 400 })
}

export async function POST(req) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const adminUser = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!adminUser) return Response.json({ error: "Non autorisé" }, { status: 401 })
  // Écritures prospection : admin + commercial habilité (ou prospecteur historique).
  // "lecture" consulte via GET uniquement. Un commercial en lecture seule (capacités
  // configurées sans create/update:prospection, ex. Fabrice) est refusé ici.
  if (!autoriseEcritureProspection(adminUser)) {
    return Response.json({ error: "Droits insuffisants : consultation seule sur la prospection." }, { status: 403 })
  }
  const body = await req.json()
  const { action } = body

  // La SUPPRESSION d'un prospect reste réservée à l'administrateur.
  // Le commercial passe un prospect en "perdu" (avec motif) mais ne supprime pas.
  if (action === "delete" && adminUser.acces_role !== "admin") {
    return Response.json({ error: "Suppression réservée à l'administrateur." }, { status: 403 })
  }

  if (action === "update_statut") {
    if (!STATUTS.includes(body.statut)) return Response.json({ error: "Statut invalide" }, { status: 400 })
    const patch = { statut: body.statut }
    // Perdu : on garde le motif ; toute autre étape efface un motif résiduel.
    patch.motif_perdu = body.statut === "perdu" ? (body.motif || "Non précisé") : null
    const { error } = await supabase.from("prospects").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true })
  }

  if (action === "log_contact") {
    const patch = { dernier_contact: new Date().toISOString() }
    if (body.canal && ["whatsapp", "tel", "email"].includes(body.canal)) patch.canal = body.canal
    // Un premier contact passe le prospect de « à contacter » à « contacté »
    // (sans écraser un statut plus avancé).
    if (body.avance !== false) {
      const { data: cur } = await supabase.from("prospects").select("statut").eq("id", body.id).single()
      if (cur && cur.statut === "a_contacter") patch.statut = "contacte"
    }
    const { error } = await supabase.from("prospects").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true })
  }

  if (action === "set_relance") {
    // date attendue au format YYYY-MM-DD ; jours=N => today+N.
    let date = body.date || null
    if (!date && body.jours) {
      const d = new Date(); d.setDate(d.getDate() + Number(body.jours))
      date = d.toISOString().split("T")[0]
    }
    const patch = { prochaine_relance: date }
    // Programmer une relance implique qu'on a (re)pris contact.
    const { data: cur } = await supabase.from("prospects").select("statut").eq("id", body.id).single()
    if (cur && (cur.statut === "a_contacter" || cur.statut === "contacte")) patch.statut = "relance"
    const { error } = await supabase.from("prospects").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true })
  }

  if (action === "add_prospect") {
    const p = body.prospect || {}
    if (!p.nom) return Response.json({ error: "nom requis" }, { status: 400 })
    // Inc. habilitations : affectation par défaut au responsable commercial configuré
    // (paramètre commercial_par_defaut), si aucun commercial n'est fourni.
    let commercialDefaut = null
    try { const { data: pr } = await supabase.from("parametres").select("valeur").eq("cle", "commercial_par_defaut").maybeSingle(); if (pr && pr.valeur) commercialDefaut = pr.valeur } catch (e) {}
    const { data, error } = await supabase.from("prospects").insert({
      nom: p.nom, categorie: p.categorie || null, segment: p.segment || null,
      telephone: p.telephone || null, whatsapp: p.whatsapp || null,
      contact_nom: p.contact_nom || null, email: p.email || null,
      ville: p.ville || "Cotonou", adresse: p.adresse || null,
      source: p.source || "manuel", campagne: p.campagne || null,
      montant_potentiel: (p.montant_potentiel === "" || p.montant_potentiel == null) ? null : Number(p.montant_potentiel),
      besoin: p.besoin || null, commercial_email: p.commercial_email || commercialDefaut || null,
    }).select().single()
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true, prospect: data })
  }

  if (action === "update_prospect") {
    if (!body.id) return Response.json({ error: "id requis" }, { status: 400 })
    const p = body.prospect || {}
    const patch = {}
    const champs = ["nom", "contact_nom", "telephone", "whatsapp", "email", "segment", "categorie", "ville", "adresse", "besoin", "commercial_email"]
    for (const k of champs) if (k in p) patch[k] = (p[k] === "" ? null : p[k])
    if ("montant_potentiel" in p) patch.montant_potentiel = (p.montant_potentiel === "" || p.montant_potentiel == null) ? null : Number(p.montant_potentiel)
    if ("nom" in patch && !patch.nom) return Response.json({ error: "nom requis" }, { status: 400 })
    if (!Object.keys(patch).length) return Response.json({ ok: true })
    const { error } = await supabase.from("prospects").update(patch).eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true })
  }

  if (action === "bulk_import") {
    const rows = Array.isArray(body.rows) ? body.rows : []
    if (!rows.length) return Response.json({ error: "Aucune ligne" }, { status: 400 })
    // Limite de taille serveur (anti-abus / anti-dump). Au-delà, refus net.
    const MAX_IMPORT = 1000
    if (rows.length > MAX_IMPORT) {
      return Response.json({ error: `Import trop volumineux : ${rows.length} lignes (max ${MAX_IMPORT} par import).` }, { status: 413 })
    }
    // Validation minimale : on ignore les lignes sans nom et on borne la longueur
    // des champs texte (défense en profondeur, même si le CSV est parsé côté client).
    const clip = (v) => (typeof v === "string" ? v.trim().slice(0, 300) : v)
    // Dédup sur téléphone déjà présent.
    const { data: existing } = await supabase.from("prospects").select("telephone")
    const seen = new Set((existing || []).map(e => (e.telephone || "").replace(/\D/g, "")))
    const toInsert = []
    for (const r of rows) {
      if (!r.nom) continue
      const digits = (r.telephone || "").replace(/\D/g, "")
      if (digits && seen.has(digits)) continue
      if (digits) seen.add(digits)
      toInsert.push({
        nom: clip(r.nom), categorie: clip(r.categorie) || null, segment: clip(r.segment) || null,
        telephone: clip(r.telephone) || null, email: clip(r.email) || null,
        ville: clip(r.ville) || "Cotonou", adresse: clip(r.adresse) || null,
        source: clip(r.source) || "import", campagne: clip(r.campagne) || null,
      })
    }
    if (!toInsert.length) return Response.json({ ok: true, inserted: 0, skipped: rows.length })
    const { error } = await supabase.from("prospects").insert(toInsert)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true, inserted: toInsert.length, skipped: rows.length - toInsert.length })
  }

  // Bascule en EXÉCUTION : un prospect gagné devient un client + un devis dans le
  // pipeline CRM (crm_statut requis sinon invisible du dashboard). Même chemin que
  // crm-data add_client. On lie le devis au prospect et on le passe « gagné ».
  if (action === "convert_to_devis") {
    const { data: prospect, error: errP } = await supabase.from("prospects").select("*").eq("id", body.id).single()
    if (errP || !prospect) return Response.json({ error: "Prospect introuvable" }, { status: 404 })
    if (prospect.devis_id) return Response.json({ ok: true, devisId: prospect.devis_id, already: true })

    // Anti-doublon : réutiliser un client existant (même téléphone ou email)
    // plutôt que d'en recréer un à chaque conversion. Sinon, insertion.
    const { data: clientsExistants } = await supabase.from("clients").select("id, nom, telephone, email")
    const clientMatch = trouverClientExistant(clientsExistants || [], prospect)
    let clientId, clientReutilise = false
    if (clientMatch) {
      clientId = clientMatch.id
      clientReutilise = true
      // Compléter les coordonnées manquantes sans écraser l'existant.
      const comp = {}
      if (!clientMatch.email && prospect.email) comp.email = prospect.email
      if (!clientMatch.telephone && prospect.telephone) comp.telephone = prospect.telephone
      if (Object.keys(comp).length) await supabase.from("clients").update(comp).eq("id", clientMatch.id)
    } else {
      const { data: newClient, error: errC } = await supabase.from("clients").insert({
        nom: prospect.nom, prenom: null, email: prospect.email || null, telephone: prospect.telephone || null,
      }).select().single()
      if (errC || !newClient) return Response.json({ error: "Erreur création client: " + (errC && errC.message) }, { status: 500 })
      clientId = newClient.id
    }

    // Prestation choisie à la conversion (sinon offre 3D par défaut).
    let prestation = PRESTATION_DEFAUT
    if (Array.isArray(body.prestations) && body.prestations.length) prestation = body.prestations.join(", ")
    else if (typeof body.prestation === "string" && body.prestation.trim()) prestation = body.prestation.trim()

    const numero = "DEV-GSE-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase()
    const { data: newDevis, error: errD } = await supabase.from("devis").insert({
      client_id: clientId,
      numero,
      prestation,
      montant_net: 0,
      montant_total: 0,
      statut: "brouillon",
      crm_statut: "contact",
      provenance: "Prospection",
      categorie: prospect.categorie || "Professionnel",
      zone: prospect.ville || "Cotonou",
      description: prospect.notes || "",
    }).select().single()
    if (errD) return Response.json({ error: "Erreur création devis: " + errD.message }, { status: 500 })

    await supabase.from("prospects").update({
      statut: "gagne", devis_id: newDevis.id, dernier_contact: new Date().toISOString(),
    }).eq("id", body.id)

    // Journal : tracer la bascule en exécution.
    await supabase.from("admin_journal").insert({
      user_email: adminUser.email, user_nom: adminUser.email,
      action: "prospect_converti",
      details: prospect.nom + " : prospect converti en devis " + numero + (clientReutilise ? " (client existant réutilisé)" : " (nouveau client)"),
      devis_id: newDevis.id,
    })

    return Response.json({ ok: true, devisId: newDevis.id, clientId: clientId, clientReutilise: clientReutilise })
  }

  if (action === "delete") {
    const { error } = await supabase.from("prospects").delete().eq("id", body.id)
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true })
  }

  return Response.json({ error: "Action inconnue" }, { status: 400 })
}
