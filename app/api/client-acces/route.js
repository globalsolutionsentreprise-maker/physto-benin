import { createClient } from "@supabase/supabase-js"
import { NextResponse } from "next/server"
// Gestion des ACCÈS espace client, réservée au rôle métier "admin".
// verifyAdminWrite refuse par défaut lecture ET commercial.
import { verifyAdminWrite } from "@/lib/verify-admin"

// Lecture des variables AU NIVEAU MODULE (jamais dans une fonction).
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.phyto-benin.com"
const RESEND_API_KEY = process.env.RESEND_API_KEY

export const dynamic = "force-dynamic"

// listUsers() est paginé : on parcourt tout et on indexe par id ET par email.
async function mapAuthUsers(db) {
  const byId = new Map()
  const byEmail = new Map()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) break
    const users = data?.users || []
    for (const u of users) {
      byId.set(u.id, u)
      if (u.email) byEmail.set(u.email.toLowerCase(), u)
    }
    if (users.length < 1000) break
  }
  return { byId, byEmail }
}

function estBanni(u) {
  const b = u && u.banned_until
  return b ? new Date(b).getTime() > Date.now() : false
}

// Le journal ne doit JAMAIS faire échouer l'action métier.
async function journaliser(db, user, action, details) {
  try {
    await db.from("admin_journal").insert({
      user_email: user.email,
      user_nom: user.email,
      action,
      details: details || null,
    })
  } catch (e) { /* non bloquant */ }
}

// Lien de définition de mot de passe (type recovery) vers la page CLIENT.
// On transmet token_hash (verifyOtp côté page) : indépendant de l'allowlist de
// redirection Supabase. Repli sur action_link si le token n'est pas exposé.
async function genererLienRecovery(db, email) {
  try {
    const { data, error } = await db.auth.admin.generateLink({
      type: "recovery",
      email,
      options: { redirectTo: `${SITE_URL}/espace-client/reset-password` },
    })
    if (error) { console.error("client-acces generateLink:", error.message); return null }
    const th = data && data.properties && data.properties.hashed_token
    return th
      ? `${SITE_URL}/espace-client/reset-password?token_hash=${th}&type=recovery`
      : ((data && data.properties && data.properties.action_link) || null)
  } catch (e) { console.error("client-acces generateLink ex:", e.message); return null }
}

async function envoyerEmailAcces(email, nom, lien, sujet, intro) {
  if (!lien || !RESEND_API_KEY) return false
  const html = `<!DOCTYPE html><html lang="fr"><body style="margin:0;background:#f5f5f0;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:8px;overflow:hidden;">
  <div style="background:#0a2e1a;padding:26px 36px;color:#fff;"><b style="font-size:17px;">Phyto Bénin by GSE</b></div>
  <div style="padding:30px 36px;color:#222;font-size:14px;line-height:1.6;">
    <p>Bonjour ${nom},</p>
    <p>${intro}</p>
    <p>Pour y accéder, définissez votre mot de passe personnel :</p>
    <div style="text-align:center;margin:28px 0;">
      <a href="${lien}" style="display:inline-block;background:#0a2e1a;color:#d4a920;text-decoration:none;padding:13px 32px;border-radius:6px;font-weight:700;">Définir mon mot de passe →</a>
    </div>
    <p style="color:#999;font-size:12px;">Lien à usage unique, valable un court instant. Expiré ? Rendez-vous sur l'espace client et utilisez « Mot de passe oublié ? » avec cette adresse e-mail.</p>
  </div></div></body></html>`
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${RESEND_API_KEY}` },
      body: JSON.stringify({ from: "GSE Phyto-Bénin <direction@phyto-benin.com>", to: email, subject: sujet, html }),
    })
    return r.ok
  } catch (e) { console.error("client-acces email:", e.message); return false }
}

export async function POST(req) {
  // Rôle "admin" strict : lecture et commercial sont refusés (deny by default).
  const user = await verifyAdminWrite(req)
  if (!user) return NextResponse.json({ error: "Non autorisé" }, { status: 401 })

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  const body = await req.json()
  const { action } = body

  // LISTE : clients + statut de compte (auth.users), en lecture seule.
  if (action === "list") {
    const { data: clients } = await db
      .from("clients")
      .select("id, nom, prenom, entreprise, email, user_id, created_at")
      .order("created_at", { ascending: false })
    const { byId } = await mapAuthUsers(db)
    const rows = (clients || []).map(function (c) {
      const au = c.user_id ? byId.get(c.user_id) : null
      return {
        id: c.id,
        nom: c.nom,
        prenom: c.prenom,
        entreprise: c.entreprise,
        email: c.email,
        client_cree_le: c.created_at,
        compte_cree: !!au,
        compte_cree_le: (au && au.created_at) || null,
        email_confirme: !!(au && au.email_confirmed_at),
        derniere_connexion: (au && au.last_sign_in_at) || null,
        banni: estBanni(au),
      }
    })
    return NextResponse.json({ clients: rows })
  }

  // Actions mutantes : toutes ciblent un client existant par son id.
  if (action === "creer_acces" || action === "inviter" || action === "reset_mdp" || action === "desactiver" || action === "reactiver") {
    const { client_id } = body
    if (!client_id) return NextResponse.json({ error: "client_id requis." }, { status: 400 })
    const { data: client } = await db
      .from("clients")
      .select("id, nom, prenom, entreprise, email, user_id")
      .eq("id", client_id)
      .maybeSingle()
    if (!client) return NextResponse.json({ error: "Client introuvable." }, { status: 404 })
    const libelle = client.entreprise || [client.prenom, client.nom].filter(Boolean).join(" ") || client.email || "Client"
    const email = client.email ? String(client.email).trim().toLowerCase() : null

    // CRÉER L'ACCÈS pour un client existant (ne touche JAMAIS aux données métier).
    if (action === "creer_acces") {
      if (!email) return NextResponse.json({ error: "Ce client n'a pas d'adresse e-mail. Ajoutez un e-mail à sa fiche d'abord." }, { status: 400 })
      if (client.user_id) return NextResponse.json({ error: "Un accès existe déjà pour ce client." }, { status: 400 })
      // Compte Auth déjà existant pour cet e-mail ? on LIE au lieu de recréer.
      const { byEmail } = await mapAuthUsers(db)
      let userId = (byEmail.get(email) && byEmail.get(email).id) || null
      if (!userId) {
        const motDePasse = `${crypto.randomUUID()}${crypto.randomUUID()}`
        const { data: created, error: cErr } = await db.auth.admin.createUser({ email, password: motDePasse, email_confirm: true })
        if (cErr) return NextResponse.json({ error: cErr.message }, { status: 400 })
        userId = created && created.user && created.user.id
      }
      if (!userId) return NextResponse.json({ error: "Création du compte impossible." }, { status: 500 })
      // Un compte Auth ne peut appartenir qu'à UN seul client (contrainte UNIQUE
      // clients.user_id). On le vérifie en amont pour renvoyer un message clair
      // plutôt qu'une erreur Postgres technique.
      const { data: dejaLie } = await db.from("clients").select("id").eq("user_id", userId).neq("id", client_id).maybeSingle()
      if (dejaLie) return NextResponse.json({ error: "Cette adresse e-mail est déjà associée à un autre client." }, { status: 409 })
      const { error: uErr } = await db.from("clients").update({ user_id: userId }).eq("id", client_id)
      if (uErr) return NextResponse.json({ error: uErr.message }, { status: 400 })
      await journaliser(db, user, "acces_client_cree", `${libelle} (${email})`)
      return NextResponse.json({ ok: true })
    }

    // INVITER / RENVOYER ou RÉINITIALISER : lien recovery vers la page client.
    if (action === "inviter" || action === "reset_mdp") {
      if (!email) return NextResponse.json({ error: "Ce client n'a pas d'adresse e-mail." }, { status: 400 })
      if (!client.user_id) return NextResponse.json({ error: "Aucun accès pour ce client. Créez d'abord l'accès." }, { status: 400 })
      const lien = await genererLienRecovery(db, email)
      const estReset = action === "reset_mdp"
      const sujet = estReset ? "Réinitialisation de votre mot de passe, espace client GSE" : "Activation de votre espace client GSE"
      const intro = estReset
        ? "Une réinitialisation de votre mot de passe a été demandée pour votre espace client GSE."
        : "Un espace client a été ouvert pour vous sur l'outil GSE, où vous retrouverez vos devis, documents et attestations."
      const emailEnvoye = await envoyerEmailAcces(email, libelle, lien, sujet, intro)
      await journaliser(db, user, estReset ? "acces_client_reset" : "acces_client_invite", `${libelle} (${email})${emailEnvoye ? "" : " [e-mail non parti]"}`)
      return NextResponse.json({ ok: true, emailEnvoye, activationLink: lien })
    }

    // DÉSACTIVER / RÉACTIVER = bannissement Supabase RÉVERSIBLE. Aucune donnée
    // (fiche client, devis, documents, contrats) n'est supprimée ni modifiée,
    // et user_id est CONSERVÉ pour permettre la réactivation.
    if (action === "desactiver" || action === "reactiver") {
      if (!client.user_id) return NextResponse.json({ error: "Aucun compte à modifier pour ce client." }, { status: 400 })
      const ban_duration = action === "desactiver" ? "876000h" : "none"
      const { error: bErr } = await db.auth.admin.updateUserById(client.user_id, { ban_duration })
      if (bErr) return NextResponse.json({ error: bErr.message }, { status: 400 })
      await journaliser(db, user, action === "desactiver" ? "acces_client_desactive" : "acces_client_reactive", libelle)
      return NextResponse.json({ ok: true })
    }
  }

  return NextResponse.json({ error: "Action inconnue" }, { status: 400 })
}
