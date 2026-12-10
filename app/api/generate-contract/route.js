import { NextResponse } from "next/server"
import crypto from "crypto"
import { createClient } from "@supabase/supabase-js"
import { offresContrat, libelleFrequence, echeancesParPeriode } from "@/lib/contrat-analyse.mjs"
import { appendEnglishPage, CONTRAT_EN } from "@/lib/doc-bilingue"
import { verifyAdminWrite } from "@/lib/verify-admin"

export const dynamic = "force-dynamic"

// Le contrat s'ouvre via window.open (GET, aucun header possible). Pour qu'un GET
// non authentifié ne puisse pas lire les données client ni imposer un prix
// arbitraire, l'admin fait d'abord SIGNER la query (POST authentifié) ; le GET
// vérifie la signature HMAC + l'expiration. Secret dédié, repli sur service-role.
const SIGN_SECRET = process.env.CONTRACT_SIGN_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || ""

function canonical(sp) {
  const entries = []
  for (const [k, v] of sp.entries()) { if (k !== "sig") entries.push(k + "=" + v) }
  entries.sort()
  return entries.join("&")
}
function signQuery(sp) {
  return crypto.createHmac("sha256", SIGN_SECRET).update(canonical(sp)).digest("hex")
}
function signatureValide(sp) {
  const sig = sp.get("sig"), exp = parseInt(sp.get("exp") || "0", 10)
  if (!SIGN_SECRET || !sig || !exp || exp < Date.now()) return false
  const attendu = signQuery(sp)
  if (sig.length !== attendu.length) return false
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(attendu))
}

// Signe une query de contrat (réservé admin). L'admin ouvre ensuite
// /api/generate-contract?<query>&exp=..&sig=.. via window.open.
export async function POST(req) {
  // Le POST signe l'URL qui déclenche le GET ; or le GET INSÈRE la ligne contrats
  // à la 1re génération → écriture. Seul "admin" peut donc signer (lecture = 403).
  if (!await verifyAdminWrite(req)) return NextResponse.json({ error: "Droits insuffisants (admin requis)." }, { status: 403 })
  const { query } = await req.json()
  const sp = new URLSearchParams(query || "")
  sp.delete("sig"); sp.delete("exp")
  sp.set("exp", String(Date.now() + 5 * 60 * 1000))
  return NextResponse.json({ exp: sp.get("exp"), sig: signQuery(sp) })
}

export async function GET(req) {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )
  try {
    const url              = new URL(req.url)
    if (!signatureValide(url.searchParams)) {
      return NextResponse.json({ error: "Lien de contrat non signé ou expiré" }, { status: 401 })
    }
    const devisId          = url.searchParams.get("devisId")
    let   prixAnnuel       = parseInt(url.searchParams.get("prixAnnuel") || "200000")
    let   prixTrim         = parseInt(url.searchParams.get("prixTrimestre") || "50000")
    const formule          = url.searchParams.get("formule") || "Formule Intégrale"
    const passages         = parseInt(url.searchParams.get("passages") || "4")
    const controles        = parseInt(url.searchParams.get("controles") || "8")
    const duree            = parseInt(url.searchParams.get("duree") || "12")
    // Engagement ferme total (mois). Peut dépasser la période tarifée `duree`
    // (ex. deux ans fermes dont seule la 1re année est chiffrée, la suivante
    // réévaluée d'un commun accord par avenant). Défaut = duree => aucun
    // changement pour les contrats mono-période existants.
    const engagementMois   = parseInt(url.searchParams.get("engagementMois") || "0") || duree
    // Base tarifaire chiffrée : l'utilisateur saisit le prix au m², le contrat
    // reconstitue la phrase d'explication (prix/m² × superficie × nb prestations).
    // 0 => aucune explication affichée (contrats existants inchangés).
    const prixM2           = parseInt(url.searchParams.get("prixM2") || "0")
    const typeEtablissement = url.searchParams.get("typeEtablissement") || ""
    const paiement         = url.searchParams.get("paiement") || "trimestriel_avance"
    const remisePassed     = parseInt(url.searchParams.get("remise") || "0")
    const remiseGlobale    = Math.min(90, Math.max(0, parseFloat(url.searchParams.get("remiseGlobale") || "0")))
    const sansNoteDevis    = url.searchParams.get("sansNoteDevis") === "1"
    // Paramétrage manuel : l'utilisateur fixe lui-même les montants (mise en
    // place + prix par entretien) au lieu de laisser le code/l'IA les calculer.
    const manuel           = url.searchParams.get("manuel") === "1"
    const misePlace        = parseInt(url.searchParams.get("misePlace") || "0")
    const prixEntretien    = parseInt(url.searchParams.get("prixEntretien") || "0")
    if (manuel && misePlace > 0) {
      prixAnnuel = misePlace + Math.max(0, passages - 1) * prixEntretien
      prixTrim   = Math.round(prixAnnuel / Math.max(1, passages))
    }

    if (!devisId) return NextResponse.json({ error: "devisId requis" }, { status: 400 })

    const { data: devis } = await supabase
      .from("devis")
      .select("*, clients(*)")
      .eq("id", devisId)
      .single()

    if (!devis) return NextResponse.json({ error: "Devis introuvable" }, { status: 404 })

    const client     = devis.clients || {}
    const nomClient  = [client.prenom, client.nom].filter(Boolean).join(" ")
    // Établissement (site) : ses infos priment sur celles du client. Un contrat
    // par site => dénomination « Client · Site », adresse et IFU propres au site.
    const baseEnt    = client.entreprise || nomClient
    const entreprise = devis.etablissement_nom ? (baseEnt ? `${baseEnt} · ${devis.etablissement_nom}` : devis.etablissement_nom) : baseEnt
    const adresse    = devis.etablissement_adresse || client.adresse || "Cotonou, Bénin"
    const ifu        = devis.etablissement_ifu || client.ifu || ""
    const telephone  = client.telephone || "_______________"
    const superficie = devis.superficie ? devis.superficie.toLocaleString("fr-FR") + " m²" : "_______________"
    const montant    = (devis.montant_total || devis.montant || 0).toLocaleString("fr-FR")
    const typeEtabLabel = typeEtablissement || "_______________"
    const prestationLabel = Array.isArray(devis.prestations) && devis.prestations.length > 0
      ? devis.prestations.join(" + ")
      : devis.prestation || "Prestation sanitaire (voir devis)"
    // Le contrat ne doit décrire QUE les volets réellement vendus : on les dérive
    // de la prestation du devis (source de vérité), jamais en dur. Un devis
    // "Désinsectisation" seule ne doit afficher ni dératisation ni stations à rongeurs.
    // Liste des prestations vendues (pour la base tarifaire chiffrée).
    const prestList = prestationLabel.split(" + ").map(s => s.trim()).filter(Boolean)
    const nbPrest   = prestList.length || 1
    const prestNorm = prestationLabel.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    const aDeratisation     = /deratis|rongeur|raticide/.test(prestNorm)
    const aDesinsectisation = /desinsect|insecticide/.test(prestNorm)
    const aDesinfection     = /desinfect/.test(prestNorm)

    // Formules d'engagement (3 / 6 / 12 mois) calculées de façon déterministe
    // depuis le devis. Le client coche sa durée sur le contrat, GSE applique.
    const prixPonctuel = Number(
      devis.montant_net != null ? devis.montant_net
      : (devis.montant_total != null ? devis.montant_total : (devis.montant || 0))
    )
    let { offres: offresEngagement, plancherPassage } = offresContrat({ prixPonctuel, passagesAnnuels: passages })
    // Remise commerciale saisie après la proposition de l'IA : appliquée à toute
    // la grille (Article 4) pour rester cohérente avec le prix retenu déjà remisé
    // côté front (prixAnnuel/prixTrim).
    if (remiseGlobale > 0) {
      const f = 1 - remiseGlobale / 100
      offresEngagement = offresEngagement.map(function(o) {
        return Object.assign({}, o, {
          prixTotal:   Math.round(o.prixTotal * f),
          prixPassage: Math.round(o.prixPassage * f),
        })
      })
    }

    const today  = new Date()
    const annee  = today.getFullYear()
    const dateJour = today.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }).replace(/\//g, " / ")

    // Calcul des initiales
    const prenom = (client.prenom || "").trim().toUpperCase()
    const nom    = (client.nom    || "").trim().toUpperCase()
    const ent    = (client.entreprise || "").trim().toUpperCase()
    let initiales
    if (prenom && nom) {
      initiales = prenom[0] + nom[0]
    } else if (nom.length >= 2) {
      initiales = nom[0] + nom[nom.length - 1]
    } else if (ent.length >= 2) {
      initiales = ent[0] + ent[ent.length - 1]
    } else {
      initiales = (nom[0] || ent[0] || "X").repeat(2)
    }

    // Référence : réutiliser si contrat déjà généré pour ce devis
    let contratRef
    const { data: contratExistant } = await supabase
      .from("contrats")
      .select("reference")
      .eq("devis_id", devisId)
      .maybeSingle()

    if (contratExistant?.reference) {
      contratRef = contratExistant.reference
    } else {
      const { count } = await supabase
        .from("contrats")
        .select("*", { count: "exact", head: true })
        .eq("annee", annee)
      const seq = String((count || 0) + 1).padStart(3, "0")
      contratRef = `CONT-${annee}-${initiales}-GSE-${seq}`
      await supabase.from("contrats").insert({
        devis_id:        devisId,
        client_id:       devis.client_id,
        reference:       contratRef,
        annee,
        date_generation: today.toISOString().slice(0, 10),
        params: {
          prixAnnuel, prixTrim, formule, passages, controles,
          duree, engagementMois, prixM2, paiement, typeEtablissement, remisePassed, remiseGlobale, sansNoteDevis
        }
      })
    }

    const remisePct  = remisePassed > 0 ? remisePassed : (prixTrim * 4 > 0 ? Math.round((1 - prixAnnuel / (prixTrim * 4)) * 100) : 0)
    const prixRef    = remisePct > 0 ? Math.round(prixAnnuel / (1 - remisePct / 100)) : prixTrim * 4
    const remiseMontant = prixRef - prixAnnuel

    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
    }

    function artTitle(text) {
      return `<div class="art-title">${esc(text)}</div>`
    }

    function li(text) {
      return `<li>${esc(text)}</li>`
    }

    // Cadence déduite de l'intervalle réel (durée / passages), valable aussi
    // pour les contrats de moins de 12 mois (ex. 6 passages sur 6 mois = mensuelle).
    function frequenceLabel() {
      const lib = libelleFrequence(duree, passages)
      return lib && lib !== "sur mesure" ? `(${lib})` : `(× ${passages} sur ${duree} mois)`
    }

    // Compteur de passages affiché : « / an » seulement pour un contrat annuel,
    // sinon « sur N mois » (sinon un contrat de 6 mois annoncerait « × 6 / an »).
    const surPeriode = duree === 12 ? "/ an" : `sur ${duree} mois`

    // Périodicité des échéances = celle du PAIEMENT (preavis, résiliation),
    // indépendante du nombre de passages.
    const periodicite        = paiement === "annuel" ? "an" : paiement === "semestriel" ? "semestre" : paiement === "mensuel" ? "mois" : "trimestre"
    const periodiciteEnCours = periodicite === "an" ? "d'année" : `de ${periodicite}`
    const periodiciteRestants = periodicite === "an" ? "les années restantes" : `les ${periodicite}s restants`

    function paiementArticle() {
      if (paiement === "mensuel") return `
        <ul class="clauses">
          ${li("Le paiement s'effectue par mensualité, en avance, avant le début de chaque mois de prestation.")}
          ${li("Aucune prestation ne sera réalisée en l'absence de règlement du mois correspondant.")}
          ${li("Modes acceptés : espèces, Mobile Money (MTN / Moov), virement bancaire.")}
          ${li("Tout retard de paiement supérieur à 10 jours suspend l'exécution du contrat.")}
        </ul>`
      if (paiement === "annuel") return `
        <ul class="clauses">
          ${li("Le règlement s'effectue en une seule fois, en avance, avant le démarrage du contrat.")}
          ${li("Le paiement intégral conditionne le lancement des prestations.")}
          ${li("Modes acceptés : espèces, Mobile Money (MTN / Moov), virement bancaire.")}
          ${li("En cas de résiliation anticipée par le Client, les périodes non consommées ne sont pas remboursées.")}
        </ul>`
      if (paiement === "semestriel") return `
        <ul class="clauses">
          ${li("Le paiement s'effectue par semestre, en avance, avant tout passage semestriel.")}
          ${li("Aucune prestation ne sera réalisée en l'absence de règlement du semestre correspondant.")}
          ${li("Modes acceptés : espèces, Mobile Money (MTN / Moov), virement bancaire.")}
          ${li("Tout retard de paiement supérieur à 15 jours suspend l'exécution du contrat.")}
        </ul>`
      return `
        <ul class="clauses">
          ${li("Le paiement s'effectue par trimestre, en avance, avant tout passage trimestriel.")}
          ${li("Aucune prestation ne sera réalisée en l'absence de règlement du trimestre correspondant.")}
          ${li("Les contrôles mensuels intermédiaires sont inclus dans le forfait trimestriel.")}
          ${li("Modes acceptés : espèces, Mobile Money (MTN / Moov), virement bancaire.")}
          ${li("Tout retard de paiement supérieur à 15 jours suspend l'exécution du contrat.")}
        </ul>`
    }

    function paiementLabel() {
      if (paiement === "mensuel") return `Paiement mensuel en avance`
      if (paiement === "annuel") return `Paiement annuel en avance (intégral)`
      if (paiement === "semestriel") return `Paiement semestriel en avance`
      return `Paiement trimestriel en avance`
    }

    function paiementMontant() {
      if (paiement === "annuel") return `${prixAnnuel.toLocaleString("fr-FR")} FCFA (règlement unique)`
      const unit = paiement === "mensuel" ? "mois" : paiement === "semestriel" ? "semestre" : "trimestre"
      // Prix total réparti sur le nombre réel d'échéances de la durée (pas /12 en dur).
      return `${Math.round(prixAnnuel / echeancesParPeriode(duree, paiement)).toLocaleString("fr-FR")} FCFA / ${unit}`
    }

    const controleRow = (controles > 0 && aDeratisation) ? `
      <tr>
        <td>× ${controles} ${surPeriode}<br><small>(mensuel, inter-passage)</small></td>
        <td>Contrôle des stations à rongeurs</td>
        <td>
          · Vérification état et consommation des appâts<br>
          · Rechargement si nécessaire<br>
          · Rapport succinct transmis au Client
        </td>
      </tr>` : ""

    // Détail de l'intervention principale : uniquement les volets vendus.
    const detailInterv = [
      aDesinsectisation ? "· Traitement insecticide rémanent : murs, plinthes, zones d'ombre" : null,
      aDeratisation     ? "· Dératisation : vérification et rechargement des stations" : null,
      aDesinfection     ? "· Désinfection : traitement des surfaces et points de contact" : null,
      "· Inspection visuelle complète",
      "· Fiche de passage + Attestation GSE à chaque intervention",
    ].filter(Boolean).join("<br>\n            ")

    // Base tarifaire chiffrée : phrase reconstruite depuis le prix/m² saisi,
    // la superficie du devis et les prestations vendues. Rien si prixM2 = 0.
    const superficieNum = Number(devis.superficie) || 0
    const prestPhrase   = prestList.join(", ").toLowerCase()
    let baseTarifNote = ""
    if (prixM2 > 0) {
      if (superficieNum > 0) {
        const parPassage = Math.round(prixM2 * superficieNum * nbPrest)
        baseTarifNote = `<div class="note-box"><strong>Base tarifaire :</strong> ${prixM2.toLocaleString("fr-FR")} FCFA/m² × ${superficieNum.toLocaleString("fr-FR")} m²${nbPrest > 1 ? ` × ${nbPrest} prestations (${esc(prestPhrase)})` : ` (${esc(prestPhrase)})`} = ${parPassage.toLocaleString("fr-FR")} FCFA par passage complet. ${passages} passage${passages > 1 ? "s" : ""} sur ${duree} mois = ${prixAnnuel.toLocaleString("fr-FR")} FCFA.</div>`
      } else {
        baseTarifNote = `<div class="note-box"><strong>Base tarifaire :</strong> ${prixM2.toLocaleString("fr-FR")} FCFA/m², soit ${prixTrim.toLocaleString("fr-FR")} FCFA par passage. ${passages} passage${passages > 1 ? "s" : ""} sur ${duree} mois = ${prixAnnuel.toLocaleString("fr-FR")} FCFA.</div>`
      }
    }

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
<meta charset="UTF-8">
<title>Contrat ${esc(entreprise)} · GSE</title>
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #111; background: #f5f5f0; }
.noprint { text-align: center; padding: 12px; background: #f0fdf4; border-bottom: 1px solid #bbf7d0; }
.noprint button { background: #0a2e1a; color: #d4a920; border: none; border-radius: 6px; padding: 9px 24px; font-size: 13px; font-weight: 700; cursor: pointer; margin: 4px; font-family: inherit; }
.noprint button.sec { background: #fff; color: #0a2e1a; border: 1px solid #0a2e1a; }
.page { max-width: 780px; margin: 0 auto; background: #fff; position: relative; isolation: isolate; }
.page::before { content: ""; position: absolute; inset: 0; background: url("/logo-gse.png") no-repeat center 44%; background-size: min(70%, 520px); opacity: 0.06; z-index: -1; pointer-events: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.hdr { background: #0a2e1a; padding: 16px 28px; display: flex; justify-content: space-between; align-items: center; }
.hdr-left .sub { color: #d4a920; font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 4px; }
.hdr-left .name { color: #fff; font-size: 18px; font-weight: 700; letter-spacing: 0.03em; }
.hdr-right { text-align: right; }
.hdr-right .title { color: #fff; font-size: 14px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.hdr-right .ref { color: #d4a920; font-size: 12px; margin-top: 4px; }
.agr { background: #d4a920; padding: 5px 12px; font-size: 10px; color: #0a2e1a; font-weight: 700; letter-spacing: 0.06em; }
.body { padding: 24px 32px; }
.ref-grid { display: grid; grid-template-columns: repeat(2,1fr); gap: 10px; margin-bottom: 20px; }
.ref-cell { background: #f5f5f0; border-radius: 6px; padding: 10px 12px; text-align: center; }
.ref-label { font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }
.ref-value { font-size: 13px; font-weight: 700; color: #0a2e1a; }
.parties { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-bottom: 16px; }
.party-box { background: #f5f5f0; border-radius: 6px; padding: 12px 14px; }
.party-title { font-size: 10px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.08em; border-bottom: 2px solid #0a2e1a; padding-bottom: 4px; margin-bottom: 8px; }
.party-row { display: flex; gap: 6px; margin-bottom: 4px; font-size: 11.5px; line-height: 1.4; }
.party-key { font-weight: 700; color: #555; min-width: 90px; flex-shrink: 0; }
.party-val { color: #111; }
.art-title { font-size: 11px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 2px solid #0a2e1a; padding-bottom: 4px; margin-top: 18px; margin-bottom: 10px; }
p.art-text { font-size: 12px; line-height: 1.65; margin-bottom: 8px; }
.note-box { background: #f0fdf4; border: 1px solid #d1fae5; border-radius: 6px; padding: 10px 14px; font-size: 11.5px; color: #065f46; margin-bottom: 12px; }
table.services { width: 100%; border-collapse: collapse; margin-bottom: 12px; font-size: 11.5px; }
table.services th { background: #0a2e1a; color: #d4a920; padding: 7px 10px; text-align: left; font-size: 11px; }
table.services td { border: 1px solid #ccc; padding: 7px 10px; vertical-align: top; line-height: 1.5; }
table.services tr:nth-child(odd) td { background: #fafaf8; }
table.finances { width: 100%; border-collapse: collapse; margin-bottom: 6px; font-size: 12px; }
table.finances th { background: #0a2e1a; color: #d4a920; padding: 7px 12px; text-align: left; }
table.finances td { border: 1px solid #ddd; padding: 7px 12px; }
table.finances tr.total td { background: #0a2e1a; color: #d4a920; font-weight: 700; font-size: 13px; }
table.finances tr.alt td { background: #f5f5f0; }
ul.clauses { padding-left: 18px; margin-bottom: 10px; }
ul.clauses li { margin-bottom: 5px; font-size: 12px; line-height: 1.55; }
.sub-title { font-size: 12px; font-weight: 700; color: #0a2e1a; margin-top: 14px; margin-bottom: 6px; }
.sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; margin-top: 28px; }
.sig-box { border: 1px solid #ccc; border-radius: 6px; padding: 14px; }
.sig-title { font-size: 10px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }
.sig-sub { font-size: 10px; color: #888; font-style: italic; margin-bottom: 4px; }
.sig-line { height: 56px; }
.sig-date { font-size: 11px; color: #888; margin-top: 6px; }
.sig-name { font-weight: 700; font-size: 12px; margin-top: 4px; }
.gse-footer { background: #f0ede6; border-top: 1px solid #e0ddd6; padding: 8px 28px; text-align: center; font-size: 10px; color: #888; line-height: 1.6; }
@media print {
  .noprint { display: none; }
  body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-size: 10px; }
  .page { max-width: 100%; }
  @page { size: A4 portrait; margin: 7mm 10mm; }
  .hdr { padding: 8px 16px; }
  .hdr img { width: 40px !important; height: 40px !important; }
  .body { padding: 10px 18px; }
  .art-title { margin-top: 12px; }
  .sigs { margin-top: 18px; }
}
</style>
</head>
<body>
<div class="noprint">
  <button onclick="window.print()">🖨️ Imprimer / PDF</button>
  <button class="sec" onclick="window.close()">Fermer</button>
</div>
<div class="page">

  <div class="hdr">
    <div class="hdr-left">
      <div class="sub">Global Solutions Entreprise</div>
      <div class="name">Phyto Bénin by GSE</div>
    </div>
    <img src="/logo-gse.png" alt="GSE" style="width:56px;height:56px;object-fit:contain;border-radius:4px;background:#fff;padding:3px">
    <div class="hdr-right">
      <div class="title">${engagementMois >= 24 ? "Contrat d'entretien pluriannuel" : (engagementMois < 12 ? `Contrat d'entretien · ${engagementMois} mois` : "Contrat d'entretien annuel")}</div>
      <div class="ref">Réf. ${esc(contratRef)}</div>
    </div>
  </div>
  <div class="agr">✅ Agrément APA-26-026/CNGP-BEN &nbsp;·&nbsp; Police d'assurance N°:3901/7010000035 &nbsp;·&nbsp; RCCM: RB/COT/24 B 38910 &nbsp;·&nbsp; IFU: 3202420126111</div>

  <div class="body">

    <div class="ref-grid">
      <div class="ref-cell"><div class="ref-label">Réf. contrat</div><div class="ref-value">${esc(contratRef)}</div></div>
      <div class="ref-cell"><div class="ref-label">Date de signature</div><div class="ref-value">${esc(dateJour)}</div></div>
    </div>

    ${artTitle("Article 1 · Parties contractantes")}
    <div class="parties">
      <div class="party-box">
        <div class="party-title">Prestataire</div>
        <div class="party-row"><span class="party-key">Société :</span><span class="party-val">Global Solutions Entreprise (GSE)</span></div>
        <div class="party-row"><span class="party-key">Agrément :</span><span class="party-val">N° APA-26-026/CNGP-BEN</span></div>
        <div class="party-row"><span class="party-key">RCCM :</span><span class="party-val">RB/COT/24 B 38910</span></div>
        <div class="party-row"><span class="party-key">IFU :</span><span class="party-val">3202420126111</span></div>
        <div class="party-row"><span class="party-key">Adresse :</span><span class="party-val">Ilot 3535, Cotonou, Bénin</span></div>
        <div class="party-row"><span class="party-key">Téléphone :</span><span class="party-val">+229 01 53 04 79 50</span></div>
        <div class="party-row"><span class="party-key">Email :</span><span class="party-val">direction@phyto-benin.com</span></div>
      </div>
      <div class="party-box">
        <div class="party-title">Client</div>
        <div class="party-row"><span class="party-key">Dénomination :</span><span class="party-val">${esc(entreprise)}</span></div>
        <div class="party-row"><span class="party-key">Représentant :</span><span class="party-val">${esc(nomClient)}</span></div>
        <div class="party-row"><span class="party-key">Adresse :</span><span class="party-val">${esc(adresse)}</span></div>
        ${ifu ? `<div class="party-row"><span class="party-key">IFU :</span><span class="party-val">${esc(ifu)}</span></div>` : ""}
        <div class="party-row"><span class="party-key">Téléphone :</span><span class="party-val">${esc(telephone)}</span></div>
        <div class="party-row"><span class="party-key">Type d'établ. :</span><span class="party-val">${esc(typeEtabLabel)}</span></div>
        <div class="party-row"><span class="party-key">Superficie :</span><span class="party-val">${esc(superficie)}</span></div>
      </div>
    </div>

    ${artTitle("Article 2 · Objet du contrat")}
    <p class="art-text">Le présent contrat a pour objet la réalisation par GSE d'un ${engagementMois >= 12 ? "programme annuel d'entretien sanitaire" : `programme d'entretien sanitaire sur ${engagementMois} mois`} conformément aux recommandations du rapport de visite technique et dans le respect de la loi 91-004 du 11 Février 1991 portant réglementation Phytosanitaire en République du Bénin.</p>

    ${artTitle(`Article 3 · Prestations incluses (${esc(formule)})`)}
    <table class="services">
      <thead>
        <tr>
          <th style="width:18%">Fréquence</th>
          <th style="width:28%">Nature de l'intervention</th>
          <th>Détail</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>× ${passages} ${surPeriode}<br><small>${frequenceLabel()}</small></td>
          <td>${esc(prestationLabel)}</td>
          <td>
            ${detailInterv}
          </td>
        </tr>
        ${controleRow}
        <tr>
          <td>× 1<br><small>(fin de contrat)</small></td>
          <td>${duree < 12 ? "Bilan de conformité sanitaire" : "Audit de conformité sanitaire annuel"}</td>
          <td>
            · Bilan complet du plan IPM sur ${duree} mois<br>
            · Rapport écrit utilisable lors de contrôles sanitaires officiels
          </td>
        </tr>
      </tbody>
    </table>

    ${manuel ? `
    ${artTitle("Article 4 · Formule d'engagement")}
    <p class="art-text">Le présent contrat porte sur <strong>${passages} passage${passages > 1 ? "s" : ""}</strong> sur une durée de <strong>${duree} mois</strong>, selon le détail ci-dessous.</p>
    <table class="finances">
      <thead>
        <tr>
          <th>Prestation</th>
          <th style="width:20%;text-align:right">Quantité</th>
          <th style="width:26%;text-align:right">Montant</th>
        </tr>
      </thead>
      <tbody>
        ${misePlace === prixEntretien ? `
        <tr>
          <td>Passage complet ${frequenceLabel()} : ${esc(prestationLabel)}</td>
          <td style="text-align:right">× ${passages}</td>
          <td style="text-align:right">${prixEntretien.toLocaleString("fr-FR")} FCFA / passage</td>
        </tr>` : `
        <tr>
          <td>Mise en place complète (1ᵉʳ passage)</td>
          <td style="text-align:right">1</td>
          <td style="text-align:right">${misePlace.toLocaleString("fr-FR")} FCFA</td>
        </tr>
        ${passages > 1 ? `<tr>
          <td>Passage d'entretien ${frequenceLabel()}</td>
          <td style="text-align:right">× ${passages - 1}</td>
          <td style="text-align:right">${prixEntretien.toLocaleString("fr-FR")} FCFA / passage</td>
        </tr>` : ""}`}
        <tr class="total">
          <td>Total pour ${duree} mois</td>
          <td style="text-align:right"></td>
          <td style="text-align:right">${prixAnnuel.toLocaleString("fr-FR")} FCFA</td>
        </tr>
      </tbody>
    </table>
    <p style="font-size:11px;color:#888;font-style:italic;margin-bottom:12px">Paiement par ${periodicite}, en avance (voir Article 5). TVA non applicable, entreprise non assujettie. Montant net à payer.</p>
    ` : `
    ${artTitle("Article 4 · Formule d'engagement (à cocher par le Client)")}
    <p class="art-text">Le Client choisit la durée de son engagement en cochant <strong>une seule</strong> case ci-dessous. Le tarif par passage diminue à mesure que l'engagement s'allonge. Prix de référence d'un passage ponctuel : <strong>${prixPonctuel.toLocaleString("fr-FR")} FCFA</strong>.</p>
    <table class="finances">
      <thead>
        <tr>
          <th style="width:12%;text-align:center">Choix</th>
          <th>Engagement</th>
          <th style="width:24%;text-align:right">Prix / passage</th>
          <th style="width:24%;text-align:right">Montant total</th>
        </tr>
      </thead>
      <tbody>
        ${offresEngagement.map(function(o) {
          const reco = o.dureeMois === 12
          const cls = reco ? ' class="total"' : (o.dureeMois === 6 ? ' class="alt"' : '')
          return `<tr${cls}>
          <td style="text-align:center;font-size:18px">☐</td>
          <td>${o.dureeMois} mois · ${o.passages} passage${o.passages > 1 ? "s" : ""} inclus${reco ? " <strong>(le plus avantageux)</strong>" : ""}</td>
          <td style="text-align:right">${o.prixPassage.toLocaleString("fr-FR")} FCFA</td>
          <td style="text-align:right">${o.prixTotal.toLocaleString("fr-FR")} FCFA</td>
        </tr>`
        }).join("")}
      </tbody>
    </table>
    <p style="font-size:11px;color:#888;font-style:italic;margin-bottom:12px">Paiement par ${periodicite}, en avance (voir Article 5). TVA non applicable, entreprise non assujettie. Montant net à payer.</p>
    `}

    ${baseTarifNote}

    ${engagementMois > duree ? `
    <div class="note-box">
      <strong>Engagement ferme de ${engagementMois} mois.</strong> Le tarif ci-dessus s'applique aux ${duree} premiers mois (tarif de démarrage). La période restante (${engagementMois - duree} mois) fera l'objet d'une réévaluation tarifaire d'un commun accord entre les parties, formalisée par avenant, au plus tard 30 jours avant l'échéance de la première période.
    </div>` : ""}

    ${artTitle("Article 5 · Modalités de paiement")}
    ${paiementArticle()}

    ${artTitle("Article 6 · Durée et renouvellement")}
    <ul class="clauses">
      ${li(engagementMois > duree
        ? `Le contrat est conclu pour un engagement ferme de ${engagementMois} mois à compter de la date de signature.`
        : "Le contrat est conclu pour la durée d'engagement cochée à l'Article 4, à compter de la date de signature.")}
      ${li("À l'échéance, il est reconduit tacitement pour une durée identique, sauf dénonciation écrite avant le terme.")}
      ${li("La date du premier passage sera fixée d'un commun accord dans les 30 jours suivant la signature.")}
    </ul>

    ${artTitle("Article 7 · Résiliation")}
    <ul class="clauses">
      ${li(`Chaque partie peut résilier le contrat avec un préavis écrit d'un ${periodicite} complet.`)}
      ${li(`Toute résiliation en cours ${periodiciteEnCours} ne donne droit à aucun remboursement.`)}
      ${li(`En cas de résiliation anticipée du Client, ${periodiciteRestants} sont dus à GSE.`)}
      ${li("GSE peut résilier sans préavis en cas de non-paiement ou d'impossibilité d'accès répétée.")}
    </ul>

    ${artTitle("Article 8 · Obligations des parties")}
    <div class="sub-title">8.1 &nbsp; Obligations de GSE</div>
    <ul class="clauses">
      ${li("Réaliser les interventions aux dates convenues par des techniciens certifiés.")}
      ${li("Utiliser exclusivement des produits homologués par l'État du Bénin.")}
      ${li(`Remettre une fiche de passage + attestation après chaque intervention ${frequenceLabel().replace(/[()]/g, "").trim()}.`)}
      ${li(`Transmettre le ${duree < 12 ? "bilan de fin de programme" : "rapport d'audit annuel"} au plus tard 15 jours après la dernière intervention.`)}
    </ul>
    <div class="sub-title">8.2 &nbsp; Obligations du Client</div>
    <ul class="clauses">
      ${li("Garantir l'accès libre au site dans les 72h suivant la notification de passage par GSE.")}
      ${li("Tout refus d'accès injustifié est décompté comme passage effectué.")}
      ${li("Mettre en œuvre les recommandations d'hygiène émises par GSE.")}
      ${li("Informer GSE de tout changement affectant le site.")}
    </ul>

    ${artTitle("Article 9 · Limitation de responsabilité")}
    <p class="art-text">GSE ne saurait être tenu responsable des recontaminations résultant du non-respect par le Client des recommandations d'hygiène transmises. Le rapport de visite technique GSE fait foi en cas de litige.</p>

    ${artTitle("Article 10 · Révision tarifaire")}
    <p class="art-text">Le tarif peut être révisé à chaque renouvellement sur notification écrite 30 jours avant l'échéance.</p>

    <div class="sigs">
      <div class="sig-box">
        <div class="sig-title">Signature du client</div>
        <div class="sig-sub">${esc(entreprise)} · Bon pour accord</div>
        <div class="sig-line"></div>
        <div class="sig-date">À Cotonou, le ${esc(dateJour)}</div>
      </div>
      <div class="sig-box">
        <div class="sig-title">Pour Global Solutions Entreprise</div>
        <div class="sig-sub">Le Directeur Général</div>
        <div class="sig-line"></div>
        <div class="sig-name">Kabir YAKOUBOU</div>
        <div class="sig-date">À Cotonou, le ${esc(dateJour)}</div>
      </div>
    </div>

  </div>

  <div class="gse-footer">Phyto Bénin by GSE (Global Solutions Entreprise) | Applicateur Agréé | Réf. APA-26-026/CNGP-BEN<br>RCCM: RB/COT/24 B 38910 &nbsp;·&nbsp; IFU: 3202420126111 &nbsp;·&nbsp; direction@phyto-benin.com &nbsp;·&nbsp; Cotonou, Bénin</div>

</div>
</body>
</html>`

    // Client anglophone : ajouter une page EN (traduction de courtoisie, la
    // version FR prévaut). La version FR reste intacte.
    const htmlOut = client.bilingue ? appendEnglishPage(html, CONTRAT_EN) : html

    return new NextResponse(htmlOut, {
      status: 200,
      headers: { "Content-Type": "text/html; charset=utf-8" }
    })

  } catch (err) {
    console.error("generate-contract error:", err)
    return NextResponse.json({ error: err.message }, { status: 500 })
  }
}
