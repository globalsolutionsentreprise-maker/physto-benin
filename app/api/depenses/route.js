import { createClient } from "@supabase/supabase-js"
import { verifyAdmin } from "@/lib/verify-admin"
import { autoriseAction } from "@/lib/permissions.mjs"
import { categorieSoumissionValide, editableParSoumetteur, appliquerDecision } from "@/lib/workflow-depenses.mjs"

export const dynamic = "force-dynamic"

function sb() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
}
const SEL = "id, categorie_soumission, categorie, libelle, montant, date, personnel_id, personnel_ids, repartition, devis_id, fournisseur, justificatif_path, statut, soumis_par, soumis_at, decideur, decide_at, motif, depense_table, depense_id, created_at, updated_at"

// Techniciens + montant. PRESTATIONS : répartition [{personnel_id, montant}] (un montant DIFFÉRENT
// par technicien) → montant total = somme, une ligne comptable par technicien à la validation.
// AUTRES catégories (produits, transport, autre) : montant unique + 1 technicien concerné optionnel,
// AUCUNE répartition. personnel_id/personnel_ids gardés pour l'affichage et les coûts par technicien.
function repartitionDepense(body) {
  const rep = Array.isArray(body.repartition)
    ? body.repartition.map((e) => ({ personnel_id: e.personnel_id, montant: Number(e.montant) || 0 })).filter((e) => e.personnel_id)
    : []
  if (rep.length) {
    return { repartition: rep, montant: rep.reduce((s, e) => s + e.montant, 0), personnel_ids: rep.map((e) => e.personnel_id), personnel_id: rep.length === 1 ? rep[0].personnel_id : null }
  }
  return { repartition: [], montant: Number(body.montant) || 0, personnel_ids: body.personnel_id ? [body.personnel_id] : [], personnel_id: body.personnel_id || null }
}

// devis_id référence la table devis (une AFFAIRE). On neutralise toute valeur absente de devis
// (ex. ancien formulaire envoyant un id de client) pour ne JAMAIS violer la clé étrangère.
async function devisValide(supabase, devis_id) {
  if (!devis_id) return null
  const { data } = await supabase.from("devis").select("id").eq("id", devis_id).maybeSingle()
  return data ? devis_id : null
}

// Lectures : commercial habilité (read:depenses) + admin + lecture.
export async function GET(req) {
  const supabase = sb()
  const user = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!user) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const action = new URL(req.url).searchParams.get("action") || "get_mes_depenses"

  if (action === "get_mes_depenses") {
    if (!autoriseAction(user, "get_mes_depenses", true)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const { data } = await supabase.from("depenses_soumissions").select(SEL).eq("soumis_par", user.email).order("created_at", { ascending: false })
    return Response.json({ depenses: data || [] })
  }

  // Espace DG : réservé à l'admin (pas à "lecture", ni à un commercial).
  if (action === "get_depenses_a_valider" || action === "count_a_valider") {
    if (user.acces_role !== "admin") return Response.json({ error: "Validation réservée au DG." }, { status: 403 })
    if (action === "count_a_valider") {
      const { count } = await supabase.from("depenses_soumissions").select("id", { count: "exact", head: true }).eq("statut", "soumise")
      return Response.json({ count: count || 0 })
    }
    const { data } = await supabase.from("depenses_soumissions").select(SEL).in("statut", ["soumise", "a_corriger", "validee", "rejetee"]).order("created_at", { ascending: false }).limit(200)
    return Response.json({ depenses: data || [] })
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

  // ── Soumetteur : créer / enregistrer un brouillon / soumettre ──
  if (action === "submit_depense") {
    if (!autoriseAction(user, "submit_depense", false)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    if (!categorieSoumissionValide(body.categorie_soumission)) return Response.json({ error: "Catégorie de soumission invalide." }, { status: 400 })
    const rep = repartitionDepense(body)
    if (rep.montant <= 0 && body.statut !== "brouillon") return Response.json({ error: "Montant requis pour soumettre." }, { status: 400 })
    const soumettre = body.statut !== "brouillon"   // défaut : soumise
    const row = {
      categorie_soumission: body.categorie_soumission,
      categorie: body.categorie || "autre",
      libelle: body.libelle || null,
      montant: rep.montant,
      date: body.date || null,
      personnel_id: rep.personnel_id, personnel_ids: rep.personnel_ids, repartition: rep.repartition,
      devis_id: await devisValide(supabase, body.devis_id),
      fournisseur: body.fournisseur || null,
      justificatif_path: body.justificatif_path || null,
      statut: soumettre ? "soumise" : "brouillon",
      soumis_par: user.email,                       // serveur : jamais confiance au client
      soumis_at: soumettre ? now : null,
    }
    const { data, error } = await supabase.from("depenses_soumissions").insert(row).select(SEL).single()
    if (error) return Response.json({ error: error.message }, { status: 400 })
    return Response.json({ ok: true, depense: data })
  }

  // ── Soumetteur : corriger SA dépense (brouillon / à corriger), éventuellement re-soumettre ──
  if (action === "update_ma_depense") {
    if (!autoriseAction(user, "update_ma_depense", false)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const { data: cur } = await supabase.from("depenses_soumissions").select("soumis_par, statut").eq("id", body.id).maybeSingle()
    if (!cur) return Response.json({ error: "Introuvable." }, { status: 404 })
    if (cur.soumis_par !== user.email) return Response.json({ error: "Dépense d'un autre utilisateur." }, { status: 403 })
    if (!editableParSoumetteur(cur.statut)) return Response.json({ error: "Dépense non modifiable (soumise ou déjà décidée)." }, { status: 409 })
    const soumettre = body.statut !== "brouillon"
    const repU = repartitionDepense(body)
    const patch = {
      categorie: body.categorie || "autre",
      libelle: body.libelle || null,
      montant: repU.montant,
      date: body.date || null,
      personnel_id: repU.personnel_id, personnel_ids: repU.personnel_ids, repartition: repU.repartition,
      devis_id: await devisValide(supabase, body.devis_id),
      fournisseur: body.fournisseur || null,
      ...(body.justificatif_path !== undefined ? { justificatif_path: body.justificatif_path || null } : {}),
      statut: soumettre ? "soumise" : "brouillon",
      soumis_at: soumettre ? now : null,
      updated_at: now,
    }
    if (body.categorie_soumission && categorieSoumissionValide(body.categorie_soumission)) patch.categorie_soumission = body.categorie_soumission
    const { data, error } = await supabase.from("depenses_soumissions").update(patch).eq("id", body.id).eq("soumis_par", user.email).select(SEL).single()
    if (error) return Response.json({ error: error.message }, { status: 400 })
    return Response.json({ ok: true, depense: data })
  }

  // ── DG : décider (valider / rejeter / corriger). Réservé admin. ──
  if (action === "decider_depense") {
    if (user.acces_role !== "admin") return Response.json({ error: "Validation réservée au DG." }, { status: 403 })
    const { data: cur } = await supabase.from("depenses_soumissions").select("statut").eq("id", body.id).maybeSingle()
    if (!cur) return Response.json({ error: "Introuvable." }, { status: 404 })
    const dec = appliquerDecision(cur.statut, body.decision, body.motif)
    if (!dec.ok) return Response.json({ error: dec.erreur }, { status: 409 })

    if (dec.statut === "validee") {
      // ATOMIQUE : verrou + garde + écriture comptable + validation en UNE transaction (fonction SQL).
      // Idempotent : un 2e appel (double-clic / concurrence) ne crée pas de 2e écriture.
      const { data: s, error } = await supabase.rpc("valider_depense_soumission", { p_id: body.id, p_decideur: user.email })
      if (error) return Response.json({ error: "Comptabilisation impossible : " + error.message }, { status: 400 })
      const row = Array.isArray(s) ? s[0] : s
      if (!row || row.statut !== "validee") return Response.json({ error: "Dépense déjà décidée.", depense: row }, { status: 409 })
      return Response.json({ ok: true, depense: row })
    }

    // Rejet / correction : pas d'écriture comptable. Mise à jour GARDÉE sur statut='soumise'
    // (0 ligne => déjà décidée entre-temps : on refuse plutôt que d'écraser une décision).
    const { data, error } = await supabase.from("depenses_soumissions")
      .update({ statut: dec.statut, decideur: user.email, decide_at: now, motif: body.motif || null, updated_at: now })
      .eq("id", body.id).eq("statut", "soumise").select(SEL)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    if (!data || !data.length) return Response.json({ error: "Dépense déjà décidée." }, { status: 409 })
    return Response.json({ ok: true, depense: data[0] })
  }

  // ── Justificatif : upload (soumetteur) ou URL signée (DG/propriétaire) ──
  if (action === "upload_justificatif") {
    if (!autoriseAction(user, "submit_depense", false)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const { filename, contentType, base64 } = body
    if (!base64 || !filename) return Response.json({ error: "Fichier manquant." }, { status: 400 })
    const ok = /^(image\/(png|jpe?g|webp)|application\/pdf)$/.test(contentType || "")
    if (!ok) return Response.json({ error: "Type non autorisé (image ou PDF)." }, { status: 400 })
    const bytes = Buffer.from(base64, "base64")
    if (bytes.length > 8 * 1024 * 1024) return Response.json({ error: "Fichier trop volumineux (max 8 Mo)." }, { status: 400 })
    const ext = (filename.split(".").pop() || "bin").toLowerCase().slice(0, 5)
    const path = `${user.email.replace(/[^a-z0-9]/gi, "_")}/${Date.now()}.${ext}`
    const { error } = await supabase.storage.from("justificatifs").upload(path, bytes, { contentType, upsert: false })
    if (error) return Response.json({ error: error.message }, { status: 400 })
    return Response.json({ ok: true, path })
  }

  if (action === "justificatif_url") {
    const { data: cur } = await supabase.from("depenses_soumissions").select("soumis_par, justificatif_path").eq("id", body.id).maybeSingle()
    if (!cur || !cur.justificatif_path) return Response.json({ error: "Aucun justificatif." }, { status: 404 })
    if (user.acces_role !== "admin" && cur.soumis_par !== user.email) return Response.json({ error: "Accès refusé." }, { status: 403 })
    const { data, error } = await supabase.storage.from("justificatifs").createSignedUrl(cur.justificatif_path, 300)
    if (error) return Response.json({ error: error.message }, { status: 400 })
    return Response.json({ ok: true, url: data.signedUrl })
  }

  return Response.json({ error: "Action inconnue" }, { status: 400 })
}
