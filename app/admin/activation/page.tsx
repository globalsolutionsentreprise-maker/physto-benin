"use client"
import { useState, useEffect } from "react"
import { supabase } from "@/lib/supabase-client"

// Page d'ACTIVATION des accès COLLABORATEURS INTERNES (back-office GSE).
// Cible du lien d'invitation sécurisé (type=recovery) généré par /api/admin-auth (invite_user).
// Même mécanisme que la récupération de mot de passe : supabase-js échange le token du hash
// contre une session de récupération (événement PASSWORD_RECOVERY), puis updateUser définit le
// mot de passe. L'authentification n'est pas modifiée ; c'est une page de retour dédiée.
export default function ActivationCollaborateur() {
  const [checking, setChecking] = useState(true)
  const [ready, setReady] = useState(false)
  const [pwd, setPwd] = useState("")
  const [pwd2, setPwd2] = useState("")
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [message, setMessage] = useState<{ type: "error" | "success"; text: string } | null>(null)

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event: string) => {
      if (event === "PASSWORD_RECOVERY") { setReady(true); setChecking(false) }
    })
    ;(async () => {
      // Lien d'invitation = token_hash en query (verifyOtp côté page) : ne dépend PAS
      // de la liste blanche de redirection Supabase. Fallback : hash-fragment / session existante.
      const params = new URLSearchParams(window.location.search)
      const tokenHash = params.get("token_hash")
      const type = params.get("type")
      if (tokenHash && type) {
        const { data, error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type as "recovery" | "invite" | "email" })
        if (!error && data?.session) { setReady(true); setChecking(false); return }
      }
      const { data } = await supabase.auth.getSession()
      if (data.session) setReady(true)
      setChecking(false)
    })()
    return () => { sub.subscription.unsubscribe() }
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setMessage(null)
    if (pwd.length < 8) { setMessage({ type: "error", text: "Le mot de passe doit contenir au moins 8 caractères." }); return }
    if (pwd !== pwd2) { setMessage({ type: "error", text: "Les deux mots de passe ne correspondent pas." }); return }
    setLoading(true)
    const { error } = await supabase.auth.updateUser({ password: pwd })
    if (error) {
      setMessage({ type: "error", text: "Lien expiré ou invalide. Demandez une nouvelle invitation à votre administrateur." })
    } else {
      setDone(true)
      await supabase.auth.signOut()
    }
    setLoading(false)
  }

  const inputStyle: React.CSSProperties = { width: "100%", padding: "12px 14px", border: "1.5px solid #d9d6cd", borderRadius: "8px", fontSize: "15px", outline: "none", backgroundColor: "#fafaf8", boxSizing: "border-box" }
  const labelStyle: React.CSSProperties = { display: "block", fontSize: "12px", fontWeight: 600, color: "#444", marginBottom: "8px", letterSpacing: "0.05em", textTransform: "uppercase" }
  const primaryBtn: React.CSSProperties = { width: "100%", padding: "14px", backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "8px", fontSize: "15px", fontWeight: 700, cursor: "pointer" }

  return (
    <main style={{ fontFamily: "system-ui, -apple-system, sans-serif", backgroundColor: "#f4f5f2", minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: "40px 20px" }}>
      <div style={{ width: "100%", maxWidth: "440px" }}>
        <div style={{ textAlign: "center", marginBottom: "32px" }}>
          <img src="/logo-gse.png" alt="Phyto Bénin by GSE" style={{ width: "64px", height: "64px", objectFit: "contain", borderRadius: "12px", marginBottom: "16px" }} />
          <div style={{ fontSize: "11px", color: "#9c7a2e", fontWeight: 700, letterSpacing: "0.14em", textTransform: "uppercase" }}>Espace collaborateur · Phyto Bénin by GSE</div>
          <h1 style={{ fontSize: "22px", fontWeight: 600, color: "#0a2e1a", margin: "10px 0 6px" }}>Activation de votre accès</h1>
          <p style={{ fontSize: "14px", color: "#888", margin: 0 }}>Définissez votre mot de passe pour accéder à votre espace de travail.</p>
        </div>

        <div style={{ backgroundColor: "#fff", borderRadius: "12px", border: "1px solid #e8e6e0", borderTop: "3px solid #d4a920", padding: "36px 32px" }}>
          {checking ? (
            <p style={{ textAlign: "center", color: "#888", fontSize: "14px", margin: 0 }}>Vérification du lien…</p>
          ) : done ? (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: "34px", marginBottom: "10px", color: "#1a6b38" }}>✓</div>
              <h2 style={{ fontSize: "17px", fontWeight: 700, color: "#0a2e1a", margin: "0 0 8px" }}>Accès activé</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "22px" }}>Connectez-vous avec votre nouveau mot de passe pour accéder à la prospection.</p>
              <a href="/admin" style={{ ...primaryBtn, display: "inline-block", textDecoration: "none", boxSizing: "border-box" }}>Me connecter →</a>
            </div>
          ) : !ready ? (
            <div style={{ textAlign: "center" }}>
              <h2 style={{ fontSize: "16px", fontWeight: 600, color: "#0a2e1a", margin: "0 0 8px" }}>Lien invalide ou expiré</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "22px" }}>Ce lien d&apos;activation n&apos;est plus valide. Demandez une nouvelle invitation à votre administrateur.</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit}>
              <div style={{ marginBottom: "18px" }}>
                <label style={labelStyle}>Nouveau mot de passe</label>
                <input type="password" value={pwd} onChange={e => setPwd(e.target.value)} required placeholder="••••••••" autoComplete="new-password" style={inputStyle} />
                <div style={{ fontSize: "11px", color: "#999", marginTop: "6px" }}>Au moins 8 caractères.</div>
              </div>
              <div style={{ marginBottom: "24px" }}>
                <label style={labelStyle}>Confirmer le mot de passe</label>
                <input type="password" value={pwd2} onChange={e => setPwd2(e.target.value)} required placeholder="••••••••" autoComplete="new-password" style={inputStyle} />
              </div>
              {message && (
                <div style={{ padding: "12px 16px", borderRadius: "8px", marginBottom: "18px", fontSize: "13px", backgroundColor: message.type === "error" ? "#fef2f2" : "#f0fdf4", color: message.type === "error" ? "#b91c1c" : "#166534", border: `1px solid ${message.type === "error" ? "#fecaca" : "#bbf7d0"}` }}>
                  {message.text}
                </div>
              )}
              <button type="submit" disabled={loading} style={{ ...primaryBtn, cursor: loading ? "not-allowed" : "pointer", opacity: loading ? 0.7 : 1 }}>
                {loading ? "Enregistrement…" : "Activer mon accès"}
              </button>
            </form>
          )}
        </div>
        <p style={{ textAlign: "center", marginTop: "20px", fontSize: "12px", color: "#aaa" }}>Phyto Bénin by GSE · Accès réservé</p>
      </div>
    </main>
  )
}
