import { createClient } from "@supabase/supabase-js"
import { NextResponse } from "next/server"
// Centralisé sur la lib partagée (plus de verifyAdmin locale dupliquée). La lib
// vérifie : jeton Bearer valide + appartenance ACTIVE à admin_acces, et expose le
// rôle métier sous `user.acces_role` (JAMAIS user.role = "authenticated" côté Auth).
import { verifyAdmin } from "@/lib/verify-admin"
import { normaliserPermissions, capacitesAccordees } from "@/lib/permissions.mjs"

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY

export const dynamic = "force-dynamic"

export async function GET(req) {
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  const user = await verifyAdmin(req)
  // Non authentifié : on n'expose QUE le drapeau de première configuration
  // (table vide), jamais les données admin. (Bootstrap du 1er admin préservé.)
  if (!user) {
    const { count } = await db.from("admin_acces").select("*", { count: "exact", head: true })
    return NextResponse.json({ users: [], journal: [], needsSetup: (count || 0) === 0 }, { status: 200 })
  }
  // Rôle "lecture" : ne pas exposer la liste des admins (emails internes = identifiants).
  if (user.acces_role !== "admin") {
    return NextResponse.json({ users: [], journal: [], needsSetup: false }, { status: 200 })
  }
  const [{ data: users }, { data: journal }] = await Promise.all([
    db.from("admin_acces").select("*").order("created_at"),
    db.from("admin_journal").select("*").order("created_at", { ascending: false }).limit(100),
  ])
  return NextResponse.json({ users: users || [], journal: journal || [] })
}

export async function POST(req) {
  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)
  const body = await req.json()
  const { action } = body

  // Première configuration : crée le premier admin si la table est vide
  if (action === "setup_first_admin") {
    const { count } = await db.from("admin_acces").select("*", { count: "exact", head: true })
    if (count > 0) return NextResponse.json({ error: "Configuration déjà effectuée." }, { status: 400 })
    const { email, password, nom } = body
    if (!email || !password) return NextResponse.json({ error: "Email et mot de passe requis." }, { status: 400 })
    const { error: authErr } = await db.auth.admin.createUser({ email, password, email_confirm: true })
    if (authErr) return NextResponse.json({ error: authErr.message }, { status: 400 })
    await db.from("admin_acces").insert({ email, nom: nom || "Administrateur", role: "admin", actif: true })
    return NextResponse.json({ ok: true })
  }

  // Toute autre action (créer / modifier / supprimer un utilisateur, changer un
  // mot de passe) exige un admin authentifié.
  const user = await verifyAdmin(req)
  if (!user || user.acces_role !== "admin") return NextResponse.json({ error: "Non autorisé" }, { status: 401 })

  if (action === "create_user") {
    const { email, password, nom, role } = body
    if (!email || !password || !nom) return NextResponse.json({ error: "Email, mot de passe et nom requis." }, { status: 400 })
    const { error: authErr } = await db.auth.admin.createUser({ email, password, email_confirm: true })
    if (authErr) return NextResponse.json({ error: authErr.message }, { status: 400 })
    const { error: accErr } = await db.from("admin_acces").insert({ email, nom, role: role || "lecture", actif: true })
    if (accErr) return NextResponse.json({ error: accErr.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }

  // Invitation sécurisée : aucun mot de passe transmis en clair. On crée le compte
  // avec un mot de passe aléatoire JAMAIS divulgué, puis on envoie un lien officiel
  // Supabase (type recovery) vers /espace-client/reset-password où l'invité DÉFINIT
  // lui-même son mot de passe. Même procédé que l'onboarding espace client.
  if (action === "invite_user") {
    const { email, nom, role } = body
    if (!email || !nom) return NextResponse.json({ error: "Email et nom requis." }, { status: 400 })
    const motDePasseAleatoire = `${crypto.randomUUID()}${crypto.randomUUID()}`
    // Crée le compte Auth (ignore l'erreur « déjà existant » pour permettre la ré-invitation).
    const { error: authErr } = await db.auth.admin.createUser({ email, password: motDePasseAleatoire, email_confirm: true })
    if (authErr && !/already|exist/i.test(authErr.message)) {
      return NextResponse.json({ error: authErr.message }, { status: 400 })
    }
    // Ligne d'accès métier (upsert pour ré-invitation propre).
    const { error: accErr } = await db.from("admin_acces").upsert(
      { email, nom, role: role || "lecture", actif: true },
      { onConflict: "email" }
    )
    if (accErr) return NextResponse.json({ error: accErr.message }, { status: 400 })
    // Lien d'activation officiel (généré, envoyé via Resend comme les autres e-mails GSE).
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://www.phyto-benin.com"
    let activationLink = null
    try {
      const { data: linkData, error: linkErr } = await db.auth.admin.generateLink({
        type: "recovery", email,
        options: { redirectTo: `${siteUrl}/admin/activation` },
      })
      if (linkErr) console.error("invite generateLink error:", linkErr.message)
      else {
        // Lien vers NOTRE page avec token_hash (verifyOtp côté page) : indépendant de la
        // liste blanche de redirection Supabase. Repli sur l'action_link si besoin.
        const th = linkData?.properties?.hashed_token
        activationLink = th ? `${siteUrl}/admin/activation?token_hash=${th}&type=recovery` : (linkData?.properties?.action_link || null)
      }
    } catch (e) { console.error("invite generateLink exception:", e.message) }

    let emailEnvoye = false
    if (activationLink && process.env.RESEND_API_KEY) {
      const html = `<!DOCTYPE html><html lang="fr"><body style="margin:0;background:#f5f5f0;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:8px;overflow:hidden;">
  <div style="background:#0a2e1a;padding:26px 36px;color:#fff;"><b style="font-size:17px;">Phyto Bénin by GSE</b></div>
  <div style="padding:30px 36px;color:#222;font-size:14px;line-height:1.6;">
    <p>Bonjour ${nom},</p>
    <p>Un accès <b>${role === "commercial" ? "Commercial (prospection)" : role}</b> a été créé pour vous sur l'outil interne GSE.</p>
    <p>Pour l'activer, définissez votre mot de passe personnel :</p>
    <div style="text-align:center;margin:28px 0;">
      <a href="${activationLink}" style="display:inline-block;background:#0a2e1a;color:#d4a920;text-decoration:none;padding:13px 32px;border-radius:6px;font-weight:700;">Définir mon mot de passe →</a>
    </div>
    <p style="color:#999;font-size:12px;">Lien à usage unique, valable un court instant. Expiré ? Utilisez « Mot de passe oublié ? » avec cette adresse e-mail.</p>
  </div></div></body></html>`
      try {
        const r = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${process.env.RESEND_API_KEY}` },
          body: JSON.stringify({ from: "GSE Phyto-Bénin <direction@phyto-benin.com>", to: email, subject: "Activation de votre accès GSE", html }),
        })
        emailEnvoye = r.ok
      } catch (e) { console.error("invite email error:", e.message) }
    }
    // On renvoie le lien pour permettre un envoi manuel si l'e-mail n'est pas parti.
    return NextResponse.json({ ok: true, emailEnvoye, activationLink })
  }

  if (action === "update_user") {
    const { email, nom, role, actif, permissions } = body
    const patch = { nom, role, actif }
    // Habilitations fines : normalisées (seules capacités accordables connues).
    if (permissions !== undefined) patch.permissions = normaliserPermissions(permissions)
    await db.from("admin_acces").update(patch).eq("email", email)
    // Traçabilité du changement d'habilitation / de statut.
    try {
      await db.from("admin_journal").insert({
        user_email: user.email, user_nom: user.email,
        action: "maj_habilitations",
        details: "Compte " + email + " : rôle=" + role + ", actif=" + actif
          + (patch.permissions ? ", capacités=[" + capacitesAccordees(patch.permissions).join(", ") + "]" : ""),
      })
    } catch (e) {}
    return NextResponse.json({ ok: true })
  }

  if (action === "change_password") {
    const { email, password } = body
    const { data: list } = await db.auth.admin.listUsers()
    const user = (list?.users || []).find(u => u.email === email)
    if (!user) return NextResponse.json({ error: "Utilisateur introuvable." }, { status: 404 })
    const { error } = await db.auth.admin.updateUserById(user.id, { password })
    if (error) return NextResponse.json({ error: error.message }, { status: 400 })
    return NextResponse.json({ ok: true })
  }

  if (action === "delete_user") {
    const { email } = body
    const { data: list } = await db.auth.admin.listUsers()
    const user = (list?.users || []).find(u => u.email === email)
    if (user) await db.auth.admin.deleteUser(user.id)
    await db.from("admin_acces").delete().eq("email", email)
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ error: "Action inconnue" }, { status: 400 })
}
