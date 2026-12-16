import { createClient } from "@supabase/supabase-js"
import { verifyAdmin, verifyAdminWrite } from "@/lib/verify-admin"
import { datesPassages, planifierPassages, montantDuPassage, paiementsParPassages } from "@/lib/contrat-analyse.mjs"
import { normaliserSite } from "@/lib/sites.mjs"
import { classerClient, statutClientValide } from "@/lib/cycle-vie-client.mjs"
import { validerAjoutInteraction, relanceStatutValide } from "@/lib/interactions-client.mjs"
import { autoriseAction } from "@/lib/permissions.mjs"

export const dynamic = "force-dynamic"

// Actions de LECTURE accessibles au rôle "lecture" (consultation).
// Toute action hors de cet ensemble = écriture/suppression/argent → rôle "admin" requis.
const CRM_READ_ACTIONS = new Set([
  "get_leads", "get_leads_traites", "get_clients", "get_encaissement_desync", "get_journal",
  "get_sites", "get_client_statut", "proposer_backfill_statuts",
  "get_cycle_vie_pilotage", "get_suggestions_statut_data",
  "get_client_interactions", "get_performance_commerciale", "get_interventions_finance",
])

function mapStatut(statut) {
  return { brouillon: "contact", envoye: "devis", accepte: "attente", modification_demandee: "relance", en_cours: "attente", termine: "converti", annule: "echec" }[statut] || "contact"
}

// Durée de validité d'un devis / d'une proposition de contrat non signée.
// Passé ce délai sans conversion ni signature, l'affaire passe automatiquement
// en « Perdu » (motif « Dépassement du délai ») : elle sort du pipeline actif,
// reste dans la colonne Perdu et l'Analyse, et peut être relancée (la remettre
// sur une étape commerciale efface le motif). Exécuté au chargement du CRM.
const VALIDITE_JOURS = 30
async function expirerDevisEnRetard(supabase) {
  try {
    const cutoff = new Date(Date.now() - VALIDITE_JOURS * 864e5).toISOString()
    const { data: cands } = await supabase
      .from("devis")
      .select("id, etape, crm_statut, date_envoi, created_at, date_debut_contrat")
    if (!cands || cands.length === 0) return 0
    // Date de la dernière proposition de contrat par devis (validité du contrat
    // = à partir de sa génération, pas de la date du devis).
    const { data: cts } = await supabase.from("contrats").select("devis_id, date_generation, created_at")
    const pdfDate = {}
    for (const c of (cts || [])) {
      if (!c.devis_id) continue
      const dt = c.date_generation || c.created_at
      if (dt && (!pdfDate[c.devis_id] || dt > pdfDate[c.devis_id])) pdfDate[c.devis_id] = dt
    }
    // Exécution RÉELLE d'un travail (≠ simple visite d'évaluation avant contrat) :
    // ne s'expire pas. Une visite d'éval, elle, ne vaut pas signature.
    const EXEC_REELLE = ["intervention", "certificat", "encaissement", "cloture"]
    const COMM_ETAPE = ["prospect", "devis", "relance"]
    const COMM_CRM = ["contact", "devis", "relance", "attente"]
    const toExpire = cands.filter(d => {
      if (d.date_debut_contrat) return false          // contrat signé / actif
      if (d.crm_statut === "echec") return false        // déjà perdu
      if (d.etape === "perdu") return false             // déjà perdu
      const hasPdf = !!pdfDate[d.id]
      if (hasPdf) {
        // Proposition de contrat NON signée : validité depuis sa génération, quelle
        // que soit l'étape commerciale (visite d'éval incluse). On n'expire pas si
        // un vrai travail a démarré (intervention/certificat/…).
        if (EXEC_REELLE.includes(d.etape)) return false
        return pdfDate[d.id] && pdfDate[d.id] < cutoff
      }
      // Devis simple sans contrat : uniquement en étape commerciale.
      const commercial = COMM_ETAPE.includes(d.etape) || COMM_CRM.includes(d.crm_statut) || !d.etape
      if (!commercial || EXEC_REELLE.includes(d.etape) || d.etape === "visite") return false
      const ref = d.date_envoi || d.created_at
      return ref && ref < cutoff
    })
    // Updates indépendants (un devis chacun) : en parallèle, pas en série,
    // pour ne pas enchaîner N allers-retours Supabase sur le chargement principal.
    await Promise.all(toExpire.map(d =>
      supabase.from("devis").update({ etape: "perdu", crm_statut: "echec", motif_echec: "Dépassement du délai" }).eq("id", d.id)
    ))
    return toExpire.length
  } catch (e) {
    return 0
  }
}

export async function GET(req) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const getUser = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!getUser) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const url = new URL(req.url)
  const action = url.searchParams.get("action")
  // Habilitations : toutes les actions GET sont des lectures. Le payload par défaut
  // (sans action) agrège des données financières -> réservé admin/lecture ; un autre
  // rôle n'accède qu'aux lectures couvertes par une capacité accordée.
  if (!autoriseAction(getUser, action || "get_crm_payload", true)) {
    return Response.json({ error: "Droits insuffisants." }, { status: 403 })
  }

  if (action === "get_leads") {
    const { data: leads } = await supabase
      .from("leads")
      .select("id, nom, telephone, email, nuisible, ville, message, urgence, created_at, suivi_statut, suivi_note, rappel_le, dernier_contact")
      .eq("traite", false)
      .order("created_at", { ascending: false })
      .limit(20)
    return Response.json({ leads: leads || [] })
  }

  if (action === "get_leads_traites") {
    const { data: leads } = await supabase
      .from("leads")
      .select("id, nom, telephone, email, nuisible, ville, motif, created_at")
      .eq("traite", true)
      .order("created_at", { ascending: false })
      .limit(50)
    return Response.json({ leads: leads || [] })
  }

  if (action === "get_clients") {
    // Pas d'expiration des devis ici : get_clients ne sert qu'à lister les clients
    // (compteurs des encarts segment). expirerDevisEnRetard fait 2 selects pleins +
    // N updates série et ne touche que `devis` ; l'expiration tourne déjà sur le
    // chargement crm-data principal. L'enlever retire ~qq s de la latence d'ouverture.
    const { data: clients } = await supabase.from("clients").select("*").order("created_at", { ascending: false })
    return Response.json({ clients: clients || [] })
  }

  if (action === "get_encaissement_desync") {
    // Devis marqués « encaissement fait » (parcours) mais dont paiements_recus < montant facturé
    const { data: devis } = await supabase.from("devis").select("id, numero, montant_net, montant_facture_crm, paiements_recus, parcours, clients(nom, prenom, entreprise)")
    const affected = (devis || []).filter(d => {
      const enc = d.parcours && d.parcours.encaissement && d.parcours.encaissement.done
      const facture = d.montant_facture_crm || d.montant_net || 0
      return enc && facture > 0 && (d.paiements_recus || 0) < facture
    }).map(d => ({
      id: d.id, numero: d.numero,
      client: (d.clients && (d.clients.entreprise || [d.clients.prenom, d.clients.nom].filter(Boolean).join(" "))) || "Client",
      facture: d.montant_facture_crm || d.montant_net || 0, recu: d.paiements_recus || 0,
    }))
    return Response.json({ affected })
  }

  // Expiration automatique AVANT de lire les devis, pour que le pipeline et
  // l'analyse reflètent immédiatement les affaires dont le délai est dépassé.
  await expirerDevisEnRetard(supabase)

  const [{ data: devisList }, { data: depenses }, { data: interventions }, { data: depDevis }, { data: personnelList }, { data: chargesFixesRaw }] = await Promise.all([
    supabase.from("devis").select("*, clients(id, nom, prenom, entreprise, email, telephone, ifu, rccm, type_client)").order("created_at", { ascending: false }),
    supabase.from("depenses_globales").select("*").order("created_at"),
    supabase.from("interventions").select("devis_id, montant_prestataire").gt("montant_prestataire", 0),
    supabase.from("depenses_devis").select("*").order("created_at"),
    supabase.from("personnel").select("id, nom, prenom, poste").order("nom"),
    supabase.from("charges_fixes").select("*").order("created_at"),
  ])

  // Charges fixes récurrentes : cumul = montant mensuel × mois écoulés depuis la
  // date de début (mois de début inclus), pour les charges actives uniquement.
  const nowRef = new Date()
  const moisEcoules = (dateDebut, dateFin) => {
    if (!dateDebut) return 0
    const d = new Date(dateDebut)
    if (isNaN(d.getTime())) return 0
    let end = nowRef
    if (dateFin) {
      const f = new Date(dateFin)
      if (!isNaN(f.getTime()) && f.getTime() < nowRef.getTime()) end = f
    }
    const m = (end.getFullYear() - d.getFullYear()) * 12 + (end.getMonth() - d.getMonth()) + 1
    return Math.max(0, m)
  }
  const chargesFixes = (chargesFixesRaw || []).map(c => {
    const mensuel = Number(c.montant_mensuel) || 0
    const actif = c.actif !== false
    const mois = moisEcoules(c.date_debut, c.date_fin)
    return { id: c.id, libelle: c.libelle, montantMensuel: mensuel, dateDebut: c.date_debut, dateFin: c.date_fin || null, actif, mois, cumul: actif ? mensuel * mois : 0 }
  })
  const chargesFixesMensuel = chargesFixes.filter(c => c.actif).reduce((s, c) => s + c.montantMensuel, 0)
  const chargesFixesCumul = chargesFixes.reduce((s, c) => s + c.cumul, 0)

  // Somme des coûts prestataires par devis
  const prestByDevis = {}
  for (const i of (interventions || [])) {
    if (i.devis_id) prestByDevis[i.devis_id] = (prestByDevis[i.devis_id] || 0) + (i.montant_prestataire || 0)
  }

  // Dépenses détaillées par devis
  const depItemsByDevis = {}
  for (const d of (depDevis || [])) {
    if (!depItemsByDevis[d.devis_id]) depItemsByDevis[d.devis_id] = []
    depItemsByDevis[d.devis_id].push({
      id: d.id, libelle: d.libelle, montant: d.montant || 0,
      categorie: d.categorie || "autre",
      personnel_id: d.personnel_id || null,
      date: d.date || (d.created_at ? d.created_at.split("T")[0] : ""),
    })
  }

  const clients = (devisList || []).filter(d => d.crm_statut !== null).map(d => {
    const cl = d.clients || {}
    const nom = [cl.prenom, cl.nom].filter(Boolean).join(" ") || cl.entreprise || "Client"
    const items = depItemsByDevis[d.id] || []
    const depensesItemsTotal = items.reduce((s, i) => s + (i.montant || 0), 0)
    return {
      id: d.id,
      client: nom,
      provenance: d.provenance || "—",
      prestation: d.prestation || "—",
      montantDevis: d.montant_net || 0,
      statut: d.crm_statut || mapStatut(d.statut),
      commentaire: d.description || "",
      dateDevis: d.date_envoi ? d.date_envoi.split("T")[0] : (d.created_at ? d.created_at.split("T")[0] : ""),
      dateFacture: d.date_facture_crm || "",
      montantFacture: d.montant_facture_crm || (d.crm_statut === "converti" ? d.montant_net : 0),
      depenses: depensesItemsTotal || d.depenses_client || 0,
      depensesItems: items,
      paiementsRecus: d.paiements_recus || 0,
      dateContact: d.date_contact || (d.created_at ? d.created_at.split("T")[0] : ""),
      typePrestation: d.prestation || "",
      categorie: d.categorie || "Particulier",
      zone: d.zone || "—",
      motifEchec: d.motif_echec || "—",
      attestation: d.attestation_crm || "non",
      typeContrat: d.type_crm || "ponctuel",
      dureeContratMois: d.duree_contrat_mois || 12,
      frequenceIntervention: d.frequence_intervention || "trimestrielle",
      dateDebutContrat: d.date_debut_contrat || "",
      depensesPrestataires: prestByDevis[d.id] || 0,
      ifu: cl.ifu || "",
      rccm: cl.rccm || "",
      type_client: cl.type_client || "",
      etablissement_ifu: d.etablissement_ifu || "",
      etablissement_rccm: d.etablissement_rccm || "",
      etablissement_nom: d.etablissement_nom || "",
      numero: d.numero || "",
      email: cl.email || "",
      telephone: cl.telephone || "",
      entreprise: cl.entreprise || "",
      superficie: d.superficie || "",
      prixM2: d.prix_m2 || "",
      prixParPrestation: d.prix_par_prestation || {},
      superficieParPrestation: d.superficie_par_prestation || {},
      montantBrut: d.montant_brut || 0,
      remise: d.remise || 0,
      remiseType: d.remise_type || "pct",
      remiseBienvenue: d.remise_bienvenue || 0,
      pctAcompte: d.pct_acompte || 60,
      conditionsPaiement: d.conditions_paiement || "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention.",
    }
  })

  const dep = (depenses || []).map(d => ({
    id: d.id,
    libelle: d.libelle,
    montant: d.montant,
    categorie: d.categorie || "autre",
    date: d.date || (d.created_at ? d.created_at.split("T")[0] : ""),
  }))

  const membres = (personnelList || []).map(p => ({
    id: p.id,
    nom: [p.prenom, p.nom].filter(Boolean).join(" "),
    poste: p.poste || "",
  }))

  return Response.json({ clients, depenses: dep, membres, chargesFixes, chargesFixesMensuel, chargesFixesCumul })
}

// supabase-js ne lève jamais : il renvoie { error }. Les écritures qui ne le
// lisaient pas renvoyaient { ok:true } même en échec → l'UI affichait un succès
// et la carte/le montant revenait au rechargement. fail() centralise le 500.
function fail(error, status = 500) {
  return Response.json({ error: (error && error.message) || "Erreur base de données" }, { status })
}

export async function POST(req) {
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
  const adminUser = await verifyAdmin(req, { allowRoles: ["commercial"] })
  if (!adminUser) return Response.json({ error: "Non autorisé" }, { status: 401 })
  const body = await req.json()
  const { action } = body

  // Habilitations fines : admin = tout ; lecture = lectures ; autres rôles (ex.
  // commercial) = uniquement les actions couvertes par une capacité accordée. Les
  // écritures crm-data restent admin only (aucune capacité write n'y est câblée).
  if (!autoriseAction(adminUser, action, CRM_READ_ACTIONS.has(action))) {
    return Response.json({ error: "Droits insuffisants : compte en lecture seule." }, { status: 403 })
  }

  if (action === "move") {
    // Déplacement unifié : le front envoie une `etape` (source de vérité pipeline).
    // On dérive crm_statut (legacy) + un parcours cohérent. Rétrocompat : accepte
    // encore body.statut (ancien format = crm_statut direct).
    const ORDER = ["prospect", "devis", "relance", "converti", "visite", "intervention", "certificat", "encaissement", "cloture"]
    const CRM = { prospect: "contact", devis: "devis", relance: "relance", converti: "converti", visite: "converti", intervention: "converti", certificat: "converti", encaissement: "converti", cloture: "converti", perdu: "echec" }
    const etape = body.etape || body.statut
    const idx = ORDER.indexOf(etape)
    const parcours = {}
    if (idx >= 4) parcours.visite = { done: true }
    if (idx >= 5) parcours.facture = { done: true }
    if (idx >= 6) parcours.intervention = { done: true }
    if (idx >= 8) parcours.encaissement = { done: true, date: new Date().toISOString().split("T")[0] }
    const ETIQ = { prospect: "Prospect", devis: "Devis envoyé", relance: "Relance", converti: "Converti", visite: "Visite", intervention: "Intervention", certificat: "Certificat", encaissement: "Encaissement", cloture: "Clôturé", perdu: "Perdu" }
    const updateData = { etape, crm_statut: CRM[etape] || "contact", parcours }
    // Perdu : on enregistre le motif de perte ; toute autre étape efface un motif
    // résiduel (un prospect ré-ouvert ne doit pas garder « perdu pour X »).
    updateData.motif_echec = etape === "perdu" ? (body.motif || "Non précisé") : null
    // Lecture de l'état courant (ancienne étape + client) : sert au calcul du montant
    // ET à la ligne de journal ci-dessous.
    const { data: cur } = await supabase.from("devis").select("etape, montant_net, montant_facture_crm, clients(nom, entreprise)").eq("id", body.id).single()
    // Deal gagné (converti+) : initialiser le montant facturé ; encaissement (clôturé)
    // → paiements_recus = facturé (cohérence Finances) ; sinon 0.
    if (idx >= 3) {
      if (cur) {
        if (!cur.montant_facture_crm) updateData.montant_facture_crm = cur.montant_net || 0
        updateData.paiements_recus = (idx >= 8) ? (cur.montant_facture_crm || cur.montant_net || 0) : 0
      }
    } else {
      updateData.paiements_recus = 0
    }
    // Garde-fou : un contrat suivi par passages (frise) possède un paiements_recus
    // dérivé de la somme des passages ; l'étape encaissement ne doit pas l'écraser.
    const { data: ivsParcours } = await supabase.from("interventions").select("montant_du, montant_paye").eq("devis_id", body.id)
    if (paiementsParPassages(ivsParcours)) {
      updateData.paiements_recus = (ivsParcours || []).reduce((s, r) => s + ((Number(r.montant_du) || 0) > 0 ? (Number(r.montant_paye) || 0) : 0), 0)
    }
    const { error: eMove } = await supabase.from("devis").update(updateData).eq("id", body.id)
    if (eMove) return fail(eMove)
    // Journal : tracer le changement d'étape (qui / quand / de → vers), hors no-op.
    const ancienne = cur && cur.etape
    if (ancienne !== etape) {
      const cl = cur && cur.clients
      const nomClient = (cl && (cl.entreprise || cl.nom)) || "Dossier"
      const suffixe = etape === "perdu" && updateData.motif_echec ? " (" + updateData.motif_echec + ")" : ""
      await supabase.from("admin_journal").insert({
        user_email: adminUser.email,
        user_nom: adminUser.email,
        action: "pipeline_move",
        details: nomClient + " : " + (ETIQ[ancienne] || ancienne || "—") + " → " + (ETIQ[etape] || etape) + suffixe,
        devis_id: body.id
      })
    }
    return Response.json({ ok: true })
  }

  if (action === "get_journal") {
    // Historique par dossier : entrées de journal liées aux devis fournis.
    const ids = Array.isArray(body.devisIds) ? body.devisIds.filter(Boolean) : []
    if (!ids.length) return Response.json({ entries: [] })
    const { data } = await supabase
      .from("admin_journal")
      .select("id, action, details, user_email, user_nom, created_at, devis_id")
      .in("devis_id", ids)
      .order("created_at", { ascending: false })
      .limit(50)
    return Response.json({ entries: data || [] })
  }

  if (action === "set_lead_traite") {
    // motif : renseigné quand on marque un lead « perdu » ; effacé à la restauration.
    const patch = { traite: !!body.traite }
    if (body.traite) { if (body.motif !== undefined) patch.motif = body.motif || null }
    else { patch.motif = null }
    const { error } = await supabase.from("leads").update(patch).eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "delete_lead") {
    const { error } = await supabase.from("leads").delete().eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "sync_encaissements") {
    // Backfill : pour les devis encaissés (parcours) mais paiements_recus < facturé, aligner paiements_recus sur le facturé
    const { data: devis } = await supabase.from("devis").select("id, montant_net, montant_facture_crm, paiements_recus, parcours")
    // Contrats suivis par passages : leur paiements_recus appartient aux passages, exclus du backfill.
    const { data: ivsAll } = await supabase.from("interventions").select("devis_id, montant_du")
    const suiviParPassages = {}
    for (const i of (ivsAll || [])) { if ((Number(i.montant_du) || 0) > 0 && i.devis_id) suiviParPassages[i.devis_id] = true }
    let count = 0
    for (const d of (devis || [])) {
      if (suiviParPassages[d.id]) continue
      const enc = d.parcours && d.parcours.encaissement && d.parcours.encaissement.done
      const facture = d.montant_facture_crm || d.montant_net || 0
      if (enc && facture > 0 && (d.paiements_recus || 0) < facture) {
        const { error } = await supabase.from("devis").update({ paiements_recus: facture }).eq("id", d.id)
        if (error) return fail(error)
        count++
      }
    }
    return Response.json({ ok: true, count })
  }

  if (action === "save_client") {
    const { id, client, statut, provenance, zone, categorie, motifEchec, paiementsRecus, dateContact, attestation, dateFacture, montantFacture, commentaire, montantDevis, typePrestation, typeContrat, dureeContratMois, frequenceIntervention, dateDebutContrat } = body
    const devisUpdate = {
      crm_statut: statut,
      provenance,
      zone,
      categorie,
      motif_echec: motifEchec,
      paiements_recus: paiementsRecus || 0,
      date_contact: dateContact || null,
      attestation_crm: attestation,
      date_facture_crm: dateFacture || null,
      montant_facture_crm: montantFacture || 0,
      description: commentaire,
      montant_net: montantDevis || 0,
      type_crm: typeContrat || "ponctuel",
      duree_contrat_mois: dureeContratMois || 12,
      frequence_intervention: frequenceIntervention || "trimestrielle",
      date_debut_contrat: dateDebutContrat || null,
    }
    if (typePrestation && typePrestation !== "—") devisUpdate.prestation = typePrestation
    const { error: eDevis } = await supabase.from("devis").update(devisUpdate).eq("id", id)
    if (eDevis) return fail(eDevis)
    const { data: devisRow } = await supabase.from("devis").select("client_id").eq("id", id).single()
    if (devisRow?.client_id) {
      const clientUpdate = { ifu: body.ifu ?? null, rccm: body.rccm ?? null }
      if (client) clientUpdate.nom = client
      const { error: eCli } = await supabase.from("clients").update(clientUpdate).eq("id", devisRow.client_id)
      if (eCli) return fail(eCli)
    }
    return Response.json({ ok: true })
  }

  if (action === "add_client") {
    const { client, provenance, zone, categorie, motifEchec, paiementsRecus, dateContact, attestation, dateFacture, montantFacture, commentaire, montantDevis, statut, typePrestation, typeContrat, dureeContratMois, frequenceIntervention, dateDebutContrat, offreBienvenue, leadId } = body
    const numero = "DEV-GSE-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase()
    // Création client + devis ATOMIQUE via RPC transactionnelle : si l'insert devis
    // échoue, le client n'est PAS créé (zéro orphelin). Remise bienvenue (5) et
    // archivage du lead sont posés dans la même transaction (cf. rpc_add_client_devis).
    // provenance/zone/categorie/motif_echec : on passe explicitement les DEFAULT base
    // (la RPC insère la valeur telle quelle, sans retomber sur le DEFAULT de colonne).
    const { data: newDevisId, error: rpcErr } = await supabase.rpc("rpc_add_client_devis", {
      p_client: { nom: client, ifu: body.ifu || null, rccm: body.rccm || null },
      p_devis: {
        numero,
        prestation: typePrestation || "—",
        description: commentaire || "",
        montant_net: montantDevis || 0,
        montant_total: montantDevis || 0,
        crm_statut: statut || "contact",
        provenance: provenance || "—",
        zone: zone || "—",
        categorie: categorie || "Particulier",
        motif_echec: motifEchec || "—",
        paiements_recus: paiementsRecus || 0,
        date_contact: dateContact || null,
        attestation_crm: attestation || "non",
        date_facture_crm: dateFacture || null,
        montant_facture_crm: montantFacture || 0,
        type_crm: typeContrat || "ponctuel",
        duree_contrat_mois: dureeContratMois || 12,
        frequence_intervention: frequenceIntervention || "trimestrielle",
        date_debut_contrat: dateDebutContrat || null,
      },
      p_lead_id: leadId || null,
      p_offre_bienvenue: !!offreBienvenue,
    })
    if (rpcErr) return Response.json({ error: "Erreur insertion devis: " + rpcErr.message + " | code: " + rpcErr.code }, { status: 500 })
    return Response.json({ ok: true, id: newDevisId })
  }

  // ── Phase 2 : établissements/sites d'un client ─────────────────────────────
  // get_sites = lecture (admin + lecture) ; save_site / delete_site = écriture
  // (admin uniquement, via la garde CRM_READ_ACTIONS ci-dessus).
  if (action === "get_sites") {
    const { client_id } = body
    if (!client_id) return Response.json({ sites: [] })
    const { data, error } = await supabase.from("sites").select("*").eq("client_id", client_id).order("created_at")
    if (error) return fail(error)
    return Response.json({ sites: data || [] })
  }

  if (action === "save_site") {
    const { id, client_id } = body
    const norm = normaliserSite(body)
    if (norm.error) return Response.json({ error: norm.error }, { status: 400 })
    let res
    if (id) {
      res = await supabase.from("sites").update(norm.row).eq("id", id)
    } else {
      if (!client_id) return Response.json({ error: "client_id requis" }, { status: 400 })
      res = await supabase.from("sites").insert(Object.assign({ client_id }, norm.row))
    }
    if (res.error) return fail(res.error)
    return Response.json({ ok: true })
  }

  if (action === "delete_site") {
    const { id } = body
    if (!id) return Response.json({ error: "id requis" }, { status: 400 })
    const { error } = await supabase.from("sites").delete().eq("id", id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  // ── Phase 3 : cycle de vie client (statut + historique) ────────────────────
  // get_client_statut / proposer_backfill_statuts = lecture ; set_client_statut
  // = écriture (admin only). Nécessite la migration client_cycle_vie appliquée.
  if (action === "get_client_statut") {
    const { client_id } = body
    if (!client_id) return Response.json({ error: "client_id requis" }, { status: 400 })
    const { data: cli } = await supabase.from("clients").select("id, statut").eq("id", client_id).maybeSingle()
    const { data: hist } = await supabase.from("client_statut_historique").select("*").eq("client_id", client_id).order("created_at", { ascending: false })
    return Response.json({ statut: (cli && cli.statut) || null, historique: hist || [] })
  }

  if (action === "set_client_statut") {
    const { client_id, statut, note } = body
    if (!client_id) return Response.json({ error: "client_id requis" }, { status: 400 })
    if (!statutClientValide(statut)) return Response.json({ error: "Statut invalide" }, { status: 400 })
    const { data: cli, error: eRead } = await supabase.from("clients").select("statut").eq("id", client_id).maybeSingle()
    if (eRead) return fail(eRead)
    const ancien = (cli && cli.statut) || null
    if (ancien === statut) return Response.json({ ok: true, inchange: true })
    const { error: eUpd } = await supabase.from("clients").update({ statut }).eq("id", client_id)
    if (eUpd) return fail(eUpd)
    await supabase.from("client_statut_historique").insert({ client_id, ancien_statut: ancien, nouveau_statut: statut, user_email: adminUser.email, note: note || null })
    return Response.json({ ok: true, ancien, nouveau: statut })
  }

  // Classement PROPOSÉ (consultation seule) pour le backfill — n'écrit RIEN.
  if (action === "proposer_backfill_statuts") {
    const { data: clientsRows } = await supabase.from("clients").select("*").order("created_at", { ascending: false })
    const { data: devisRows } = await supabase.from("devis").select("id, client_id, crm_statut, type_crm, date_debut_contrat, date_envoi, date_facture_crm, created_at")
    const { data: intervRows } = await supabase.from("interventions").select("devis_id, date_intervention")
    const devisByClient = {}, devisToClient = {}, lastActByClient = {}
    for (const d of (devisRows || [])) {
      devisToClient[d.id] = d.client_id
      if (d.client_id) (devisByClient[d.client_id] = devisByClient[d.client_id] || []).push(d)
    }
    const maj = (cid, dt) => { if (!cid || !dt) return; const s = String(dt); if (!lastActByClient[cid] || s > lastActByClient[cid]) lastActByClient[cid] = s }
    for (const d of (devisRows || [])) maj(d.client_id, d.date_facture_crm || d.date_envoi || d.created_at)
    for (const i of (intervRows || [])) maj(devisToClient[i.devis_id], i.date_intervention)

    let seuilParam = 12
    try {
      const { data: pr } = await supabase.from("parametres").select("valeur").eq("cle", "cycle_vie_inactif_mois").maybeSingle()
      if (pr && pr.valeur) { const n = Number(pr.valeur); if (Number.isFinite(n) && n > 0) seuilParam = n }
    } catch (e) {}

    const propositions = (clientsRows || []).map((c) => {
      const cls = classerClient({ devis: devisByClient[c.id] || [], derniereActivite: lastActByClient[c.id] || null }, { seuilInactifMois: seuilParam })
      const nom = [c.prenom, c.nom].filter(Boolean).join(" ") || c.entreprise || "Client"
      return { client_id: c.id, nom, statutActuel: c.statut || null, statutPropose: cls.statutPropose, certain: cls.certain, raison: cls.raison, derniereActivite: lastActByClient[c.id] || null }
    })
    const resume = { total: propositions.length, actif: 0, prospect: 0, incertains: 0 }
    for (const p of propositions) { resume[p.statutPropose] = (resume[p.statutPropose] || 0) + 1; if (!p.certain) resume.incertains++ }
    return Response.json({ propositions, resume, seuilInactifMois: seuilParam })
  }

  // Phase 3 Inc.4A : données de pilotage du cycle de vie (LECTURE SEULE, agrégation
  // côté client via lib/pilotage-cycle-vie.mjs). Historique des statuts + prospects
  // (pour la conversion) + dates de devis (pour dater une conversion). N'écrit RIEN.
  if (action === "get_cycle_vie_pilotage") {
    const [{ data: historique }, { data: prospects }, { data: devis }] = await Promise.all([
      supabase.from("client_statut_historique").select("client_id, ancien_statut, nouveau_statut, user_email, created_at").order("created_at", { ascending: true }),
      supabase.from("prospects").select("id, statut, created_at, dernier_contact, devis_id"),
      supabase.from("devis").select("id, created_at"),
    ])
    return Response.json({ historique: historique || [], prospects: prospects || [], devis: devis || [] })
  }

  // Phase 3 Inc.4B : données brutes pour le calcul LIVE des suggestions de statut
  // (lib/suggestions-statut.mjs, côté client). LECTURE SEULE, n'écrit RIEN. Fournit
  // clients, devis (champs métier nécessaires aux règles), interventions (dates
  // réelles + paiement) et le seuil de dormance paramétrable. Aucune suggestion
  // n'est stockée : elle est recalculée à chaque appel et disparaît si sa condition
  // n'est plus vraie.
  if (action === "get_suggestions_statut_data") {
    const [{ data: clientsRows }, { data: devisRows }, { data: intervRows }] = await Promise.all([
      supabase.from("clients").select("id, nom, prenom, entreprise, statut"),
      supabase.from("devis").select("id, client_id, statut, crm_statut, type_crm, date_debut_contrat, duree_contrat_mois, date_envoi, date_acceptation, date_facture_crm"),
      supabase.from("interventions").select("devis_id, statut, date_intervention, montant_paye, date_paiement"),
    ])
    let seuilInactifMois = 12
    try {
      const { data: pr } = await supabase.from("parametres").select("valeur").eq("cle", "cycle_vie_inactif_mois").maybeSingle()
      if (pr && pr.valeur) { const n = Number(pr.valeur); if (Number.isFinite(n) && n > 0) seuilInactifMois = n }
    } catch (e) {}
    // Confidentialité finances : cette action est accessible en lecture pilotage. On
    // n'expose JAMAIS le montant payé ; la logique de suggestion n'a besoin que du
    // booléen « un paiement a eu lieu » (+ sa date). Le montant reste finances only.
    const intervSafe = (intervRows || []).map(r => ({
      devis_id: r.devis_id, statut: r.statut, date_intervention: r.date_intervention,
      a_paye: (Number(r.montant_paye) || 0) > 0, date_paiement: r.date_paiement,
    }))
    return Response.json({ clients: clientsRows || [], devis: devisRows || [], interventions: intervSafe, seuilInactifMois })
  }

  // Montants FINANCIERS des interventions (prestataire / dû / payé). Réservé au
  // périmètre finances (ACTION_CAPACITE -> read:finances) : admin, lecture, et
  // commercial disposant explicitement de read:finances. Un commercial read:interventions
  // seul reçoit 403. La RLS colonne (20261219120000) bloque en plus l'accès direct ;
  // ici le service_role lit légitimement, derrière la garde serveur autoriseAction.
  if (action === "get_interventions_finance") {
    const { data: rows } = await supabase
      .from("interventions")
      .select("id, devis_id, montant_prestataire, montant_du, montant_paye, date_facture, date_paiement")
    return Response.json({ interventions: rows || [] })
  }

  // Phase 3 Inc.5 : journal d'interactions & relances CLIENT (distinct des relances
  // de prospects). Lecture = admin + lecture ; écriture = admin seul. Le contenu
  // (type, note, auteur, date) n'est jamais modifié : update_relance ne touche QUE
  // l'état de relance, et aucune action ne supprime d'interaction.
  if (action === "get_client_interactions") {
    const { client_id } = body
    let q = supabase.from("client_interactions").select("*")
    if (client_id) q = q.eq("client_id", client_id).order("created_at", { ascending: false })
    else q = q.not("prochaine_relance", "is", null) // vue globale : relances programmées (compteur)
    const { data, error } = await q
    if (error) return fail(error)
    return Response.json({ interactions: data || [] })
  }

  if (action === "add_client_interaction") {
    const v = validerAjoutInteraction(body)
    if (!v.ok) return Response.json({ error: v.error }, { status: 400 })
    const pr = body.prochaine_relance && String(body.prochaine_relance).trim() ? body.prochaine_relance : null
    const row = { client_id: body.client_id, type: body.type, note: body.note || null, auteur_email: adminUser.email, prochaine_relance: pr }
    const { data, error } = await supabase.from("client_interactions").insert(row).select().maybeSingle()
    if (error) return fail(error)
    return Response.json({ ok: true, interaction: data })
  }

  // Traitement EXPLICITE d'une relance : effectuée (clôture) ou reportée (nouvelle
  // date). Ne modifie jamais le contenu de l'interaction. Admin seul.
  if (action === "update_relance") {
    const { id, relance_statut, prochaine_relance } = body
    if (!id) return Response.json({ error: "id requis" }, { status: 400 })
    if (!relanceStatutValide(relance_statut)) return Response.json({ error: "Statut de relance invalide" }, { status: 400 })
    const patch = { relance_statut }
    if (relance_statut === "reportee") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(prochaine_relance || ""))) return Response.json({ error: "Nouvelle date de relance requise (AAAA-MM-JJ)" }, { status: 400 })
      patch.prochaine_relance = prochaine_relance
    }
    const { error } = await supabase.from("client_interactions").update(patch).eq("id", id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  // Phase 3 Inc.6C-1 : données pour le tableau de bord de performance commerciale
  // COLLECTIVE (agrégation côté client via lib/performance-commerciale.mjs). LECTURE
  // SEULE, n'écrit RIEN. Prospects (statut/created_at/devis_id) + devis (dates +
  // montant_net pour la valeur des devis générés). Admin + lecture (pas commercial).
  if (action === "get_performance_commerciale") {
    const [{ data: prospects }, { data: devis }] = await Promise.all([
      supabase.from("prospects").select("id, statut, created_at, devis_id"),
      supabase.from("devis").select("id, created_at, montant_net"),
    ])
    return Response.json({ prospects: prospects || [], devis: devis || [] })
  }

  if (action === "delete_client") {
    // Défense en profondeur sur une suppression destructive : écriture réservée au
    // rôle admin (le gate par action le garantit déjà ; garde explicite demandée).
    if (!await verifyAdminWrite(req)) return Response.json({ error: "Droits insuffisants." }, { status: 403 })
    const { clientId } = body
    if (!clientId) return Response.json({ error: "clientId manquant" }, { status: 400 })
    // Suppression devis + client ATOMIQUE via RPC. Refuse si des attestations sont
    // associées (données légales) → la RPC lève CLIENT_HAS_ATTESTATIONS.
    const { error } = await supabase.rpc("rpc_delete_client", { p_client_id: clientId })
    if (error) {
      if (String(error.message || "").includes("CLIENT_HAS_ATTESTATIONS"))
        return Response.json({ error: "attestations", message: "Suppression impossible : ce client a des attestations associées." }, { status: 409 })
      return fail(error)
    }
    return Response.json({ ok: true })
  }

  if (action === "save_devis_fields") {
    const { id, prestations, superficieParPrestation, prixParPrestation, description, montantBrut, remise, remiseType, pctAcompte, conditionsPaiement } = body
    const prestationStr = Array.isArray(prestations) ? prestations.join(", ") : (prestations || "")
    const remiseVal = remise || 0
    const remiseMontant = remiseType === "pct" ? Math.round((montantBrut || 0) * remiseVal / 100) : remiseVal
    const montantNet = (montantBrut || 0) - remiseMontant
    await supabase.from("devis").update({
      prestation: prestationStr || "—",
      superficie_par_prestation: (superficieParPrestation && Object.keys(superficieParPrestation).length > 0) ? superficieParPrestation : null,
      prix_par_prestation: (prixParPrestation && Object.keys(prixParPrestation).length > 0) ? prixParPrestation : null,
      description: description || "",
      montant_brut: montantBrut || 0,
      remise: remiseVal,
      remise_type: remiseType || "pct",
      montant_net: montantNet,
      montant_total: montantNet,
      pct_acompte: pctAcompte || 60,
      conditions_paiement: conditionsPaiement || "",
    }).eq("id", id)
    return Response.json({ ok: true, montantNet })
  }

  if (action === "del_client") {
    const { error } = await supabase.from("devis").delete().eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "add_depense") {
    const { libelle, montant, date, categorie, personnel_id } = body
    const { data: dep, error } = await supabase.from("depenses_globales").insert({ libelle, montant, date: date || null, categorie: categorie || "autre", personnel_id: personnel_id || null }).select().single()
    if (error || !dep) return fail(error)
    return Response.json({ ok: true, dep: { id: dep.id, libelle: dep.libelle, montant: dep.montant, categorie: dep.categorie || "autre", personnel_id: dep.personnel_id || null, date: dep.date || dep.created_at?.split("T")[0] || "" } })
  }

  if (action === "del_depense") {
    const { error } = await supabase.from("depenses_globales").delete().eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "add_charge_fixe") {
    const { libelle, montant_mensuel, date_debut, date_fin } = body
    const { data: c } = await supabase.from("charges_fixes").insert({
      libelle, montant_mensuel: montant_mensuel || 0, date_debut: date_debut || null, date_fin: date_fin || null,
    }).select().single()
    return Response.json({ ok: true, charge: c })
  }

  if (action === "del_charge_fixe") {
    const { error } = await supabase.from("charges_fixes").delete().eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "toggle_charge_fixe") {
    const { error } = await supabase.from("charges_fixes").update({ actif: body.actif }).eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "add_dep_client") {
    const { devisId, libelle, montant, categorie, date, personnel_id } = body
    const { data: dep, error } = await supabase.from("depenses_devis").insert({
      devis_id: devisId, libelle, montant: montant || 0, categorie: categorie || "autre", date: date || null, personnel_id: personnel_id || null,
    }).select().single()
    if (error) {
      // 23505 = violation de l'index unique depenses_devis_uniq (dépense déjà saisie sur l'affaire)
      if (error.code === "23505") return Response.json({ error: "Cette dépense est déjà saisie sur cette affaire." }, { status: 409 })
      return Response.json({ error: error.message }, { status: 400 })
    }
    return Response.json({ ok: true, dep: { id: dep.id, libelle: dep.libelle, montant: dep.montant, categorie: dep.categorie || "autre", personnel_id: dep.personnel_id || null, date: dep.date || dep.created_at?.split("T")[0] || "" } })
  }

  if (action === "del_dep_client") {
    const { error } = await supabase.from("depenses_devis").delete().eq("id", body.id)
    if (error) return fail(error)
    return Response.json({ ok: true })
  }

  if (action === "edit_dep_client") {
    const { id, libelle, montant, categorie, date, personnel_id } = body
    if (!id) return Response.json({ error: "id manquant" }, { status: 400 })
    // Modifie la ligne existante (pas de nouvelle ligne). Même garde-fou doublon que
    // l'ajout : l'index unique depenses_devis_uniq (devis_id, libelle, montant, categorie).
    const { data: dep, error } = await supabase.from("depenses_devis")
      .update({ libelle, montant: montant || 0, categorie: categorie || "autre", date: date || null, personnel_id: personnel_id || null })
      .eq("id", id).select().single()
    if (error) {
      if (error.code === "23505") return Response.json({ error: "Une dépense identique existe déjà sur cette affaire." }, { status: 409 })
      return fail(error)
    }
    return Response.json({ ok: true, dep: { id: dep.id, libelle: dep.libelle, montant: dep.montant, categorie: dep.categorie || "autre", personnel_id: dep.personnel_id || null, date: dep.date || dep.created_at?.split("T")[0] || "" } })
  }

  if (action === "generate_planning") {
    const { devisId, clientNom, adresse } = body
    const { data: devis } = await supabase.from("devis")
      .select("date_debut_contrat, frequence_intervention, duree_contrat_mois, montant_net")
      .eq("id", devisId).single()

    if (!devis?.date_debut_contrat)
      return Response.json({ error: "Renseignez une date de début de contrat avant de générer le planning." }, { status: 400 })

    const freqMap = { mensuelle: 1, bimestrielle: 2, trimestrielle: 3, semestrielle: 6, annuelle: 12 }
    const intervalMois = freqMap[devis.frequence_intervention] || 3
    const duree = devis.duree_contrat_mois || 12
    const nbInterventions = Math.floor(duree / intervalMois)
    const toInsert = []

    for (let i = 0; i < nbInterventions; i++) {
      const iDate = new Date(devis.date_debut_contrat + "T00:00:00")
      iDate.setMonth(iDate.getMonth() + i * intervalMois)
      toInsert.push({
        devis_id: devisId,
        date_intervention: iDate.toISOString().split("T")[0],
        statut: "planifiee",
        client_nom: clientNom || "",
        adresse: adresse || "",
        notes: `Intervention ${i + 1}/${nbInterventions}`,
        type_passage: "intervention",
        montant_du: montantDuPassage({ montantNet: devis.montant_net, nbInterventions, type: "intervention" }),
      })
      // Contrôle au point médian (si intervalle >= 2 mois)
      if (intervalMois >= 2) {
        const cDate = new Date(iDate)
        cDate.setDate(cDate.getDate() + Math.floor(intervalMois * 15))
        const contractEnd = new Date(devis.date_debut_contrat + "T00:00:00")
        contractEnd.setMonth(contractEnd.getMonth() + duree)
        if (cDate < contractEnd) {
          toInsert.push({
            devis_id: devisId,
            date_intervention: cDate.toISOString().split("T")[0],
            statut: "planifiee",
            client_nom: clientNom || "",
            adresse: adresse || "",
            notes: `Contrôle ${i + 1}/${nbInterventions} — vérif. état & boîtes`,
            type_passage: "controle",
            montant_du: 0,
          })
        }
      }
    }

    // Remplacement ATOMIQUE (DELETE planifiées + INSERT) via RPC transactionnelle :
    // si l'INSERT échoue, l'ancien planning n'est PAS perdu (cf. rpc_replace_planning).
    const { data: count, error } = await supabase.rpc("rpc_replace_planning", { p_devis_id: devisId, p_rows: toInsert })
    if (error) return Response.json({ error: error.message }, { status: 500 })
    return Response.json({ ok: true, count: count ?? 0 })
  }

  if (action === "add_devis") {
    const { clientId, prestations } = body
    if (!clientId) return Response.json({ error: "clientId manquant" }, { status: 400 })
    const prestationStr = Array.isArray(prestations) && prestations.length > 0 ? prestations.join(" + ") : (prestations || "À définir")
    // Numéro garanti unique via crypto (le RPC generate_devis_numero renvoie parfois un
    // doublon → violation contrainte unique). crm_statut requis sinon masqué du dashboard.
    const numero = "DEV-GSE-" + new Date().getFullYear() + "-" + crypto.randomUUID().slice(0, 8).toUpperCase()
    const { data: newDevis, error } = await supabase.from("devis").insert({
      client_id: clientId,
      numero,
      prestation: prestationStr,
      montant_net: 0,
      montant_total: 0,
      statut: "brouillon",
      crm_statut: "contact",
    }).select("*, clients(id, nom, prenom, entreprise, email, telephone)").single()
    if (error) return Response.json({ error: "Erreur insertion devis: " + error.message + " | code: " + error.code }, { status: 500 })
    return Response.json({ ok: true, devis: newDevis })
  }

  // Marquer un contrat comme signé et poser son planning d'interventions.
  // Le contrat signé vit sur le devis : type_crm, date de début, durée et
  // fréquence. La table contrats ne trace que les PDF générés.
  if (action === "marquer_contrat_signe") {
    const { devisId, dateDebut, dureeMois, frequence, forceReplan } = body
    if (!devisId || !dateDebut) return Response.json({ error: "devisId et dateDebut requis" }, { status: 400 })

    const duree = Number(dureeMois) || 12
    const freq = frequence || "trimestrielle"

    const { data: devis, error: errDevis } = await supabase
      .from("devis")
      .select("id, client_id, montant_net, clients(nom)")
      .eq("id", devisId)
      .single()
    if (errDevis || !devis) return Response.json({ error: "Devis introuvable" }, { status: 404 })

    const { error: errUp } = await supabase.from("devis").update({
      type_crm: "contrat",
      date_debut_contrat: dateDebut,
      duree_contrat_mois: duree,
      frequence_intervention: freq,
    }).eq("id", devisId)
    if (errUp) return Response.json({ error: "Erreur mise à jour devis: " + errUp.message }, { status: 500 })

    // Planning. Par défaut on ne recrée jamais par dessus un planning existant
    // (passages déjà organisés avec les techniciens). Avec forceReplan (p.ex.
    // changement de la date de début), on régénère DEPUIS LA RÈGLE — mais
    // uniquement si aucun passage n'est engagé (fait, payé ou avec technicien
    // affecté), pour ne jamais détruire du travail déjà organisé.
    const { data: dejaLa } = await supabase
      .from("interventions")
      .select("id, statut, montant_paye, personnel_id, personnel_ids")
      .eq("devis_id", devisId)
    const nbExistantes = (dejaLa || []).length
    const engage = (dejaLa || []).some(i =>
      (i.statut && i.statut !== "planifiee") ||
      (Number(i.montant_paye) || 0) > 0 ||
      i.personnel_id ||
      (Array.isArray(i.personnel_ids) && i.personnel_ids.length > 0)
    )
    let creees = 0
    let replanifie = false
    if (nbExistantes === 0 || (forceReplan && !engage)) {
      if (forceReplan && nbExistantes > 0) {
        const { error: errDel } = await supabase.from("interventions").delete().eq("devis_id", devisId)
        if (errDel) return Response.json({ error: "Replanification impossible: " + errDel.message }, { status: 500 })
        replanifie = true
      }
      // Planning fidèle au contrat : si le contrat porte des compteurs
      // (passages / contrôles), on suit CES nombres (ex. Formule Intégrale =
      // 4 interventions + 8 contrôles mensuels). Sinon, repli sur l'heuristique
      // de fréquence pour les anciens contrats sans params.
      const { data: ctr } = await supabase
        .from("contrats")
        .select("params")
        .eq("devis_id", devisId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
      const prm = (ctr && ctr.params) || {}
      const estIntegrale = /int[ée]grale/i.test(prm.formule || "")
      const passages = (prm.passages || prm.controles)
        ? planifierPassages({
            dateDebut, dureeMois: duree,
            nbInterventions: Number(prm.passages) || 1,
            nbControles: Number(prm.controles) || 0,
            nbAudits: estIntegrale ? Math.max(1, Math.round(duree / 12)) : 0,
          })
        : datesPassages({ dateDebut, dureeMois: duree, frequence: freq })
      if (passages.length > 0) {
        // Le dû découle du contrat : le montant net est réparti sur les
        // interventions (les contrôles sont inclus → 0). Paiement trimestriel
        // d'avance : chaque intervention porte sa part.
        const nbInterv = passages.filter(p => p.type === "intervention").length
        const lignes = passages.map(p => ({
          devis_id: devisId,
          client_nom: (devis.clients && devis.clients.nom) || "",
          date_intervention: p.date,
          type_passage: p.type,
          statut: "planifiee",
          montant_du: montantDuPassage({ montantNet: devis.montant_net, nbInterventions: nbInterv, type: p.type }),
        }))
        const { error: errIns } = await supabase.from("interventions").insert(lignes)
        if (errIns) return Response.json({ error: "Contrat marqué signé, mais planning non créé: " + errIns.message }, { status: 500 })
        creees = lignes.length
      }
    }
    return Response.json({ ok: true, passagesCrees: creees, passagesExistants: nbExistantes, replanifie, engage: !!(forceReplan && engage) })
  }

  return Response.json({ error: "Action inconnue" }, { status: 400 })
}
