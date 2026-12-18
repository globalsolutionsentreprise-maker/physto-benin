"use client"
import React, { useState, useEffect } from "react"
import { createClient } from "@supabase/supabase-js"
import { nomFichierDoc, buildFichePassageHtml, buildFicheControleHtml } from "@/lib/fiche-html"
import QRCode from "qrcode"
import { appendEnglishPage, DEVIS_EN, RAPPORT_INTERV_EN, CERT_EN } from "@/lib/doc-bilingue"
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer } from "recharts"
import { resumeContrat, dateFinContrat, paiementsParPassages } from "@/lib/contrat-analyse.mjs"
import { MODULES as PERM_MODULES, CAPABILITES as PERM_CAPS, capacitesJusquau as permNiveau, aDroitConsultation, ongletsAutorises, vuesCrmAutorisees } from "@/lib/permissions.mjs"
import { clientMatchesQuery } from "@/lib/client-search.mjs"
import { clientMatchStatut } from "@/lib/filtre-statut.mjs"
import { filtrerClients, repartitionStatuts, bornesPeriode, compterNouveauxClients, entreesSortiesActif, compterConversions, tauxConversion, indexDevisParId, DEBUT_SUIVI } from "@/lib/pilotage-cycle-vie.mjs"
import { calculerSuggestions } from "@/lib/suggestions-statut.mjs"
import { fusionnerTimeline, compterClientsRelancesDues, relanceDue, LABEL_TYPE, LABEL_RELANCE } from "@/lib/interactions-client.mjs"
import { calculerCentre, filtrerFenetre } from "@/lib/centre-actions.mjs"
import { performanceCollective } from "@/lib/performance-commerciale.mjs"
import { synthDepenses, isInvestissement } from "@/lib/depenses-affaire.mjs"
import { coutsParTechnicien } from "@/lib/couts-techniciens.mjs"
import { CATEGORIES_SOUMISSION, LABELS_STATUT, editableParSoumetteur } from "@/lib/workflow-depenses.mjs"
import { compteurs as appatageCompteurs, alertes as appatageAlertes, echeances as appatageEcheances, STATUTS as APPATAGE_STATUTS } from "@/lib/appatage.mjs"
import { parseEtiquettes, mergeEtiquettes } from "@/lib/etiquettes.mjs"
import { construireHistorique } from "@/lib/historique-client.mjs"
import DocumentsClient from "./DocumentsClient"

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
)

const CHIFFRES_DEFAUT = [
  { id: 1, valeur: "+50", label: "Clients proteges", ordre: 1 },
  { id: 2, valeur: "2h", label: "Delai intervention", ordre: 2 },
  { id: 4, valeur: "24h/24", label: "Disponibilite urgence", ordre: 4 },
]

var AUDIO_MAX_FILES = 5
var AUDIO_MAX_BYTES = 3 * 1024 * 1024
var AUDIO_MAX_TOTAL_B64 = 4300000
function mimeAudioDepuisNom(file) {
  if (file.type) return file.type
  var n = (file.name || '').toLowerCase()
  if (n.endsWith('.opus') || n.endsWith('.ogg')) return 'audio/ogg'
  if (n.endsWith('.m4a') || n.endsWith('.mp4')) return 'audio/mp4'
  if (n.endsWith('.mp3')) return 'audio/mpeg'
  if (n.endsWith('.wav')) return 'audio/wav'
  if (n.endsWith('.aac')) return 'audio/aac'
  if (n.endsWith('.flac')) return 'audio/flac'
  return 'audio/ogg'
}
function lireAudioBase64(file) {
  return new Promise(function(resolve, reject) {
    var reader = new FileReader()
    reader.onload = function() {
      var res = reader.result || ''
      var base64 = String(res).split(',')[1] || ''
      resolve({ name: file.name || 'note-vocale', mimeType: mimeAudioDepuisNom(file), data: base64 })
    }
    reader.onerror = function() { reject(reader.error) }
    reader.readAsDataURL(file)
  })
}

export default function Admin() {
  const [connecte, setConnecte] = useState(false)
  const [emailLogin, setEmailLogin] = useState("")
  const [mdp, setMdp] = useState("")
  const [erreurMdp, setErreurMdp] = useState(false)
  const [setupMode, setSetupMode] = useState(false)
  const [isMobile, setIsMobile] = useState(false)
  useEffect(function() {
    function _chk() { setIsMobile(typeof window !== "undefined" && window.innerWidth < 768) }
    _chk(); window.addEventListener("resize", _chk)
    return function() { window.removeEventListener("resize", _chk) }
  }, [])
  const [setupNom, setSetupNom] = useState("")
  const [currentUser, setCurrentUser] = useState(null)
  const [adminUsers, setAdminUsers] = useState([])
  // Habilitations fines (espace DG) : utilisateur dont on édite les capacités + état d'édition.
  const [permPanel, setPermPanel] = useState(null)   // email ciblé ou null
  const [permEdit, setPermEdit] = useState({})       // { "read:clients": true, ... }
  const [permSaving, setPermSaving] = useState(false)
  const [journalEntries, setJournalEntries] = useState([])
  const [formAcces, setFormAcces] = useState({ email: "", nom: "", role: "lecture", password: "" })
  const [accesSaving, setAccesSaving] = useState(false)
  const [accesSaveMsg, setAccesSaveMsg] = useState("")
  // Onglet « Accès espace client »
  const [accesClients, setAccesClients] = useState([])
  const [accesClientsLoading, setAccesClientsLoading] = useState(false)
  const [accesClientsRecherche, setAccesClientsRecherche] = useState("")
  const [accesClientsFiltre, setAccesClientsFiltre] = useState("tous")
  const [accesClientMsg, setAccesClientMsg] = useState("")
  const [accesClientBusy, setAccesClientBusy] = useState(null)
  const [onglet, setOnglet] = useState("pilotage")
  // Menu latéral : rubrique « Site web » repliable (8 entrées). Fermée par défaut
  // pour alléger la vue ; réouverte si l'onglet actif en fait partie (cf. rendu).
  const [siteWebOuvert, setSiteWebOuvert] = useState(false)
  const [sousTexte, setSousTexte] = useState("accueil")
  const [chargement, setChargement] = useState(false)
  const [message, setMessage] = useState("")
  const [erreurDB, setErreurDB] = useState("")

  const [parametres, setParametres] = useState({})
  const [chiffres, setChiffres] = useState(CHIFFRES_DEFAUT)
  const [contenus, setContenus] = useState({})
  const [temoignages, setTemoignages] = useState([])
  const [articles, setArticles] = useState([])
  const [equipe, setEquipe] = useState([])
  const [services, setServices] = useState([])
  const [nouveauService, setNouveauService] = useState({ ico: "", titre: "", accroche: "", description: "", tag: "" })
  const [realisations, setRealisations] = useState([])
  const [uploadEnCours, setUploadEnCours] = useState(false)
  const [stockProduits, setStockProduits] = React.useState([])
  const [stockMouvements, setStockMouvements] = React.useState([])
  const [stockModal, setStockModal] = React.useState(null)
  const [stockForm, setStockForm] = React.useState({})
  const [stockSaving, setStockSaving] = React.useState(false)
  const [clientsStock, setClientsStock] = React.useState([])

  const [nouveauTemoignage, setNouveauTemoignage] = useState({ init: "", nom: "", role: "", texte: "" })
  const [nouvelArticle, setNouvelArticle] = useState({ categorie: "", titre: "", resume: "", contenu: "", date: "", lecture: "5 min", vedette: false })
  const [nouveauMembre, setNouveauMembre] = useState({ init: "", nom: "", role: "", description: "", ordre: 0 })
  const [sujetArticle, setSujetArticle] = useState("")
  const [generatingArticle, setGeneratingArticle] = useState(false)
  const [articleGenMsg, setArticleGenMsg] = useState("")

  useEffect(function() {
    supabase.auth.getSession().then(async function({ data: { session } }) {
      if (session?.user) {
        try {
          const { data: acces } = await supabase.from("admin_acces").select("nom, role, actif, permissions").eq("email", session.user.email).maybeSingle()
          if (acces?.actif) {
            const u = { email: session.user.email, nom: acces.nom, role: acces.role, acces_role: acces.role, acces_permissions: acces.permissions || {} }
            // Rôle "commercial" : sans habilitation de consultation back-office, périmètre
            // limité à la prospection (redirection, comportement historique). Avec des
            // capacités de lecture accordées (ex. Fabrice), on l'admet en consultation.
            if (acces.role === "commercial" && !aDroitConsultation(u)) { window.location.href = "/admin/prospection"; return }
            if (acces.role === "commercial") setOnglet("crm")
            setCurrentUser(u)
            setConnecte(true)
            chargerTout()
            return
          }
        } catch(e) {}
        await supabase.auth.signOut()
      }
    })
  }, [])

  async function chargerTout() {
    setChargement(true)
    setErreurDB("")
    try {
      const [p, c, co, t, a, e] = await Promise.all([
        supabase.from("parametres").select("*"),
        supabase.from("chiffres").select("*").order("ordre"),
        supabase.from("contenus").select("*"),
        supabase.from("temoignages").select("*").order("id"),
        supabase.from("articles").select("*").order("id"),
        supabase.from("equipe").select("*").order("ordre"),
        supabase.from("services").select("*").order("ordre"),
      ])

      if (p.error) setErreurDB("Erreur table parametres: " + p.error.message)
      if (p.data) {
        const obj = {}
        p.data.forEach(function(r) { obj[r.cle] = r.valeur })
        setParametres(obj)
      }

      // Chiffres : si vide on garde les valeurs par defaut
      if (c.error) {
        setErreurDB("Erreur table chiffres: " + c.error.message)
      } else if (c.data && c.data.length > 0) {
        setChiffres(c.data)
      } else {
        // Table vide : on insere les valeurs par defaut
        await initialiserChiffres()
      }

      if (co.data) {
        const obj = {}
        co.data.forEach(function(r) { obj[r.cle] = r.valeur })
        setContenus(obj)
      }
      if (t.data) setTemoignages(t.data)
      if (a.data) setArticles(a.data)
      if (e.data) setEquipe(e.data)
      const sv = await supabase.from("services").select("*").order("ordre")
      if (sv.data) setServices(sv.data)
      const r = await supabase.from("realisations").select("*").order("id")
      if (r.data) setRealisations(r.data)

      const [stRes, mvRes, clRes] = await Promise.all([
        supabase.from('stock_produits').select('*').order('nom'),
        supabase.from('stock_mouvements').select('*, clients(id, nom, prenom, entreprise)').order('created_at', { ascending: false }),
        supabase.from('clients').select('id, nom, prenom, entreprise, etiquettes_postes').order('nom'),
      ])
      if (stRes.data) setStockProduits(stRes.data)
      if (mvRes.data) setStockMouvements(mvRes.data)
      if (clRes.data) setClientsStock(clRes.data)

    } catch(err) {
      setErreurDB("Erreur de connexion: " + err.message)
    }
    setChargement(false)
  }

  async function initialiserChiffres() {
    const { data, error } = await supabase.from("chiffres").insert(
      CHIFFRES_DEFAUT.map(function(c) {
        return { valeur: c.valeur, label: c.label, ordre: c.ordre }
      })
    ).select()
    if (!error && data) setChiffres(data)
  }

  async function seConnecter(e) {
    e.preventDefault()
    setErreurMdp(false)

    // Mode première configuration
    if (setupMode) {
      if (!emailLogin || !mdp || !setupNom) { setErreurMdp(true); return }
      try {
        const res = await fetch("/api/admin-auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setup_first_admin", email: emailLogin, password: mdp, nom: setupNom }) })
        const r = await res.json()
        if (!r.ok) { setErreurMdp(true); return }
        // Connexion automatique après setup
      } catch(e) { setErreurMdp(true); return }
    }

    // Connexion via Supabase Auth
    if (emailLogin) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: emailLogin, password: mdp })
      if (!error && data?.user) {
        const { data: acces } = await supabase.from("admin_acces").select("nom, role, actif, permissions").eq("email", data.user.email).maybeSingle()
        if (acces?.actif) {
          const u = { email: data.user.email, nom: acces.nom, role: acces.role, acces_role: acces.role, acces_permissions: acces.permissions || {} }
          // Commercial sans habilitation de consultation : redirigé vers la prospection
          // (comportement historique). Avec capacités de lecture : admis en consultation.
          if (acces.role === "commercial" && !aDroitConsultation(u)) { window.location.href = "/admin/prospection"; return }
          if (acces.role === "commercial") setOnglet("crm")
          setCurrentUser(u)
          setConnecte(true)
          chargerTout()
          return
        }
        await supabase.auth.signOut()
        setErreurMdp(true)
        return
      }
      // Vérifier si première configuration nécessaire
      try {
        const chk = await fetch("/api/admin-auth")
        const d = await chk.json()
        if (d.needsSetup) { setSetupMode(true); return }
      } catch(e) {}
      setErreurMdp(true)
      return
    }

    setErreurMdp(true)
  }

  async function seDeconnecter() {
    await supabase.auth.signOut()
    setConnecte(false)
    setCurrentUser(null)
  }

  function afficherMessage(msg) {
    setMessage(msg)
    setTimeout(function() { setMessage("") }, 3000)
  }

  async function logAction(action, details) {
    if (!currentUser?.email) return
    try {
      await supabase.from("admin_journal").insert({ user_email: currentUser.email, user_nom: currentUser.nom || currentUser.email, action, details: details || null })
    } catch(e) {}
  }

  async function authHeaders() {
    const { data: { session } } = await supabase.auth.getSession()
    return { "Content-Type": "application/json", "Authorization": "Bearer " + (session?.access_token || "") }
  }

  async function chargerAdminData() {
    try {
      const res = await fetch("/api/admin-auth", { headers: await authHeaders() })
      const d = await res.json()
      setAdminUsers(d.users || [])
      setJournalEntries(d.journal || [])
    } catch(e) {}
  }

  async function chargerAccesClients() {
    setAccesClientsLoading(true)
    try {
      const res = await fetch("/api/client-acces", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "list" }) })
      const d = await res.json()
      setAccesClients(d.clients || [])
    } catch (e) {}
    setAccesClientsLoading(false)
  }

  async function actionAccesClient(client_id, action, confirmMsg) {
    if (confirmMsg && !confirm(confirmMsg)) return
    setAccesClientMsg(""); setAccesClientBusy(client_id)
    try {
      const res = await fetch("/api/client-acces", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: action, client_id: client_id }) })
      const d = await res.json()
      if (d.ok) {
        if (d.activationLink !== undefined) {
          setAccesClientMsg(d.emailEnvoye ? "E-mail envoyé au client." : "E-mail non parti. Lien à transmettre : " + (d.activationLink || "(non généré)"))
        } else {
          setAccesClientMsg("Action effectuée.")
        }
        chargerAccesClients()
      } else {
        setAccesClientMsg(d.error || "Erreur.")
      }
    } catch (e) { setAccesClientMsg("Erreur réseau.") }
    setAccesClientBusy(null)
  }

  React.useEffect(function() {
    if ((onglet === "acces" || onglet === "journal") && currentUser?.role === "admin") {
      chargerAdminData()
    }
    if (onglet === "acces-clients" && currentUser?.role === "admin") {
      chargerAccesClients()
    }
  }, [onglet])

  async function sauvegarderParametre(cle) {
    const valeur = parametres[cle]
    if (valeur === undefined) return
    const { error } = await supabase.from("parametres").upsert({ cle: cle, valeur: valeur }, { onConflict: "cle" })
    if (!error) afficherMessage("Sauvegarde reussie")
    else afficherMessage("Erreur: " + error.message)
  }

  function modifierParametre(cle, val) {
    setParametres(function(prev) {
      const n = Object.assign({}, prev)
      n[cle] = val
      return n
    })
  }

  function modifierChiffre(id, champ, val) {
    setChiffres(function(prev) {
      return prev.map(function(c) {
        if (c.id === id) return Object.assign({}, c, { [champ]: val })
        return c
      })
    })
  }

  async function sauvegarderChiffre(id) {
    const chiffre = chiffres.find(function(item) { return item.id === id })
    if (!chiffre) return
    const { error } = await supabase
      .from("chiffres")
      .update({ valeur: chiffre.valeur, label: chiffre.label })
      .eq("id", id)
    if (!error) afficherMessage("Chiffre sauvegarde")
    else afficherMessage("Erreur: " + error.message)
  }

  function modifierContenu(cle, val) {
    setContenus(function(prev) {
      const n = Object.assign({}, prev)
      n[cle] = val
      return n
    })
  }

  async function sauvegarderContenu(cle) {
    const valeur = contenus[cle]
    if (valeur === undefined) return
    const { error } = await supabase.from("contenus").update({ valeur: valeur }).eq("cle", cle)
    if (!error) afficherMessage("Texte sauvegarde")
    else afficherMessage("Erreur: " + error.message)
  }

  function modifierTemoignage(id, champ, val) {
    setTemoignages(function(prev) {
      return prev.map(function(t) {
        if (t.id === id) return Object.assign({}, t, { [champ]: val })
        return t
      })
    })
  }

  async function sauvegarderTemoignage(id) {
    const t = temoignages.find(function(item) { return item.id === id })
    if (!t) return
    const { error } = await supabase.from("temoignages").update({
      init: t.init,
      nom: t.nom,
      role: t.role,
      texte: t.texte
    }).eq("id", id)
    if (!error) afficherMessage("Temoignage sauvegarde")
    else afficherMessage("Erreur: " + error.message)
  }

  async function supprimerTemoignage(id) {
    const { error } = await supabase.from("temoignages").delete().eq("id", id)
    if (!error) {
      setTemoignages(function(prev) { return prev.filter(function(t) { return t.id !== id }) })
      afficherMessage("Temoignage supprime")
    }
  }

  async function ajouterTemoignage() {
    if (!nouveauTemoignage.nom || !nouveauTemoignage.texte) return
    const { error } = await supabase.from("temoignages").insert([nouveauTemoignage])
    if (!error) {
      setNouveauTemoignage({ init: "", nom: "", role: "", texte: "" })
      chargerTout()
      afficherMessage("Temoignage ajoute")
    }
  }

  function modifierArticle(id, champ, val) {
    setArticles(function(prev) {
      return prev.map(function(a) {
        if (a.id === id) return Object.assign({}, a, { [champ]: val })
        return a
      })
    })
  }

  async function sauvegarderArticle(id) {
    const a = articles.find(function(item) { return item.id === id })
    if (!a) return
    const { error } = await supabase.from("articles").update(a).eq("id", id)
    if (!error) afficherMessage("Article sauvegarde")
    else afficherMessage("Erreur: " + error.message)
  }

  async function supprimerArticle(id) {
    const { error } = await supabase.from("articles").delete().eq("id", id)
    if (!error) {
      setArticles(function(prev) { return prev.filter(function(a) { return a.id !== id }) })
      afficherMessage("Article supprime")
    }
  }

  async function ajouterArticle() {
    if (!nouvelArticle.titre) return
    const { error } = await supabase.from("articles").insert([nouvelArticle])
    if (!error) {
      setNouvelArticle({ categorie: "", titre: "", resume: "", contenu: "", date: "", lecture: "5 min", vedette: false })
      chargerTout()
      afficherMessage("Article ajoute")
    }
  }

  function modifierMembre(id, champ, val) {
    setEquipe(function(prev) {
      return prev.map(function(m) {
        if (m.id === id) return Object.assign({}, m, { [champ]: val })
        return m
      })
    })
  }

  async function sauvegarderMembre(id) {
    const m = equipe.find(function(item) { return item.id === id })
    if (!m) return
    const { error } = await supabase.from("equipe").update({
      init: m.init,
      nom: m.nom,
      role: m.role,
      description: m.description,
      ordre: m.ordre
    }).eq("id", id)
    if (!error) afficherMessage("Membre sauvegarde")
    else afficherMessage("Erreur: " + error.message)
  }

  async function supprimerMembre(id) {
    const { error } = await supabase.from("equipe").delete().eq("id", id)
    if (!error) {
      setEquipe(function(prev) { return prev.filter(function(m) { return m.id !== id }) })
      afficherMessage("Membre supprime")
    }
  }

  async function ajouterMembre() {
    if (!nouveauMembre.nom) return
    const { error } = await supabase.from("equipe").insert([nouveauMembre])
    if (!error) {
      setNouveauMembre({ init: "", nom: "", role: "", description: "", ordre: 0 })
      chargerTout()
      afficherMessage("Membre ajoute")
    }
  }


  function modifierService(id, champ, val) {
    setServices(function(prev) {
      return prev.map(function(s) { if (s.id === id) return Object.assign({}, s, { [champ]: val }); return s })
    })
  }
  async function sauvegarderService(id) {
    const s = services.find(function(item) { return item.id === id })
    if (!s) return
    // Envoyer uniquement les champs modifiables - pas id, pas actif
    const { error } = await supabase.from("services").update({
      ico: s.ico,
      titre: s.titre,
      accroche: s.accroche,
      description: s.description,
      tag: s.tag,
      ordre: s.ordre
    }).eq("id", id)
    if (!error) afficherMessage("Service sauvegarde")
    else afficherMessage("Erreur lors de la sauvegarde")
  }
  async function supprimerService(id) {
    const { error } = await supabase.from("services").delete().eq("id", id)
    if (!error) { setServices(function(prev) { return prev.filter(function(s) { return s.id !== id }) }); afficherMessage("Service supprime") }
  }
  async function ajouterService() {
    if (!nouveauService.titre || !nouveauService.description) return
    const { error } = await supabase.from("services").insert([{
      ico: nouveauService.ico || "🔧",
      titre: nouveauService.titre,
      accroche: nouveauService.accroche || "",
      description: nouveauService.description,
      tag: nouveauService.tag || "",
      ordre: services.length + 1,
      actif: true
    }])
    if (!error) { setNouveauService({ ico: "", titre: "", accroche: "", description: "", tag: "" }); chargerTout(); afficherMessage("Service ajoute") }
  }


  async function uploaderFichier(fichier, dossier) {
    const ext = fichier.name.split('.').pop()
    const nom = dossier + '_' + Date.now() + '.' + ext
    const { data, error } = await supabase.storage.from('realisations').upload(nom, fichier, { upsert: true })
    if (error) { afficherMessage('Erreur upload: ' + error.message); return null }
    const { data: urlData } = supabase.storage.from('realisations').getPublicUrl(nom)
    return urlData.publicUrl
  }

  async function sauvegarderRealisation(id) {
    const r = realisations.find(function(item) { return item.id === id })
    if (!r) return
    const { error } = await supabase.from('realisations').update({
      secteur: r.secteur,
      probleme: r.probleme,
      resultat: r.resultat,
      photo_avant: r.photo_avant,
      photo_apres: r.photo_apres,
      video: r.video,
      actif: r.actif
    }).eq('id', id)
    if (!error) afficherMessage('Realisation sauvegardee')
    else afficherMessage('Erreur: ' + error.message)
  }

  function modifierRealisation(id, champ, val) {
    setRealisations(function(prev) {
      return prev.map(function(r) { if (r.id === id) return Object.assign({}, r, { [champ]: val }); return r })
    })
  }

  async function uploaderPhotoAvant(id, fichier) {
    setUploadEnCours(true)
    const url = await uploaderFichier(fichier, 'avant')
    if (url) { modifierRealisation(id, 'photo_avant', url); afficherMessage('Photo avant uploadee') }
    setUploadEnCours(false)
  }

  async function uploaderPhotoApres(id, fichier) {
    setUploadEnCours(true)
    const url = await uploaderFichier(fichier, 'apres')
    if (url) { modifierRealisation(id, 'photo_apres', url); afficherMessage('Photo apres uploadee') }
    setUploadEnCours(false)
  }

  async function uploaderVideo(id, fichier) {
    setUploadEnCours(true)
    const url = await uploaderFichier(fichier, 'video')
    if (url) { modifierRealisation(id, 'video', url); afficherMessage('Video uploadee') }
    setUploadEnCours(false)
  }

  const inp = { width: "100%", padding: "10px 12px", borderRadius: "6px", border: "1px solid #e0e0e0", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box", backgroundColor: "#fff" }
  const lbl = { fontSize: "10px", color: "#888", fontWeight: "700", letterSpacing: "0.08em", display: "block", marginBottom: "5px" }
  const card = { backgroundColor: "#fff", border: "1px solid #f0f0f0", borderRadius: "10px", padding: "20px", marginBottom: "12px" }
  const cardVert = Object.assign({}, card, { borderLeft: "3px solid #1a6b38" })
  const cardOr = Object.assign({}, card, { borderLeft: "3px solid #d4a920", backgroundColor: "#fffdf5" })
  // Rôle "lecture" : masquer les boutons d'écriture (Sauvegarder/Supprimer/Ajouter)
  // du back-office contenu. Ces 4 styles sont partagés → masquage centralisé.
  // La sécurité réelle reste côté serveur (verifyAdminWrite) ; ceci est l'UX.
  const roMasque = currentUser?.role === "admin" ? null : { display: "none" }
  const btnSuppr = { fontSize: "11px", color: "#991b1b", background: "none", border: "1px solid #991b1b", padding: "6px 12px", borderRadius: "5px", cursor: "pointer", fontFamily: "inherit", ...roMasque }
  const btnSave = { fontSize: "11px", color: "#1a6b38", background: "none", border: "1px solid #1a6b38", padding: "6px 12px", borderRadius: "5px", cursor: "pointer", fontFamily: "inherit", marginRight: "8px", ...roMasque }
  const btnAjouter = { backgroundColor: "#0a2e1a", color: "#d4a920", fontWeight: "700", fontSize: "13px", padding: "10px 20px", borderRadius: "6px", border: "none", cursor: "pointer", fontFamily: "inherit", ...roMasque }
  const btnSauvegarder = { backgroundColor: "#0a2e1a", color: "#d4a920", fontWeight: "700", fontSize: "12px", padding: "10px 16px", borderRadius: "6px", border: "none", cursor: "pointer", whiteSpace: "nowrap", fontFamily: "inherit", ...roMasque }

  const menuGroupes = [
    { titre: "Pilotage", items: [
      { id: "pilotage", label: "🏠 Tableau de bord" },
    ] },
    { titre: "Gestion", items: [
      { id: "crm", label: "📊 CRM Pipeline" },
      { id: "rh", label: "👥 Planning & RH" },
      { id: "recrutement", label: "🧑‍💼 Recrutement" },
      { id: "stock", label: "📦 Stock produits" },
      { id: "paiements", label: "💳 Paiements déclarés" },
    ] },
    { titre: "Site web", pliable: true, icone: "🌐", items: [
      { id: "chiffres", label: "Chiffres cles" },
      { id: "parametres", label: "Coordonnees" },
      { id: "textes", label: "Textes du site" },
      { id: "temoignages", label: "Temoignages" },
      { id: "articles", label: "Articles Blog" },
      { id: "services", label: "Nos Services" },
      { id: "realisations", label: "Realisations" },
      { id: "equipe", label: "Équipe (site web)" },
    ] },
    ...(currentUser?.role === "admin" ? [
      { titre: "Admin", items: [
        { id: "acces", label: "🔐 Accès utilisateurs" },
        { id: "acces-clients", label: "🔐 Accès espace client" },
        { id: "journal", label: "📋 Journal activité" },
      ] },
    ] : []),
  ]

  // Habilitations : un rôle restreint (commercial habilité) ne voit que les onglets
  // couverts par ses capacités de lecture. Admin/lecture : menu complet (null = pas
  // de filtre). La sécurité réelle reste côté serveur + RLS ; ceci est la navigation.
  const _ongAutorises = ongletsAutorises(currentUser)
  const menuGroupesVisible = _ongAutorises == null
    ? menuGroupes
    : menuGroupes
        .map(function(g) { return Object.assign({}, g, { items: g.items.filter(function(it) { return _ongAutorises.indexOf(it.id) !== -1 }) }) })
        .filter(function(g) { return g.items.length })

  // ── STOCK (Admin scope) ───────────────────────────────────────────────────
  async function rechargerStock() {
    const [stRes, mvRes, clRes] = await Promise.all([
      supabase.from('stock_produits').select('*').order('nom'),
      supabase.from('stock_mouvements').select('*, clients(id, nom, prenom, entreprise)').order('created_at', { ascending: false }),
      supabase.from('clients').select('id, nom, prenom, entreprise, etiquettes_postes').order('nom'),
    ])
    if (stRes.data) setStockProduits(stRes.data)
    if (mvRes.data) setStockMouvements(mvRes.data)
    if (clRes.data) setClientsStock(clRes.data)
  }
  function ouvrirAjoutStock() {
    setStockForm({ nom: '', unite: 'litre', seuil_alerte: '' })
    setStockModal({ mode: 'form', produit: null })
  }
  function ouvrirEditStock(p) {
    setStockForm({ nom: p.nom, unite: p.unite, seuil_alerte: p.seuil_alerte })
    setStockModal({ mode: 'form', produit: p })
  }
  function ouvrirMouvementStock(p, sens) {
    setStockForm({ qte: '', clientId: '', note: '', etiquettes: '' })
    setStockModal({ mode: sens, produit: p })
  }
  async function sauvegarderFormStock() {
    if (!stockForm.nom || !stockForm.nom.trim()) return
    setStockSaving(true)
    var data = { nom: stockForm.nom.trim(), unite: stockForm.unite || 'unité', seuil_alerte: parseFloat(stockForm.seuil_alerte) || 0, updated_at: new Date().toISOString() }
    var res
    if (stockModal.produit) {
      res = await supabase.from('stock_produits').update(data).eq('id', stockModal.produit.id)
    } else {
      res = await supabase.from('stock_produits').insert(Object.assign({}, data, { quantite: 0 }))
    }
    setStockSaving(false)
    if (res.error) { alert('Erreur enregistrement stock : ' + res.error.message); return }
    setStockModal(null)
    await rechargerStock()
  }
  async function appliquerMouvementStock() {
    var isSortie = stockModal.mode === 'sortie'
    // Sortie chez un client : si on saisit les numéros d'étiquettes posées,
    // la quantité est DÉDUITE des plages (ex. "1-107" = 107), jamais retapée.
    var etq = (isSortie && (stockForm.etiquettes || '').trim()) ? parseEtiquettes(stockForm.etiquettes) : null
    if (etq && !etq.ok) { alert('Étiquettes invalides : ' + etq.error); return }
    var delta = etq ? etq.count : (parseFloat(stockForm.qte) || 0)
    if (!delta) return
    setStockSaving(true)
    var p = stockModal.produit
    var newQte = parseFloat(p.quantite) + (isSortie ? -delta : delta)
    if (newQte < 0) newQte = 0
    // ponytail: 2 écritures non atomiques (pas de transaction côté client) ; sur échec
    // partiel on resynchronise et on alerte. Passer par une RPC transactionnelle si besoin.
    var [mvRes, pdRes] = await Promise.all([
      supabase.from('stock_mouvements').insert({
        produit_id: p.id, type: stockModal.mode, quantite: delta,
        client_id: (isSortie && stockForm.clientId) ? stockForm.clientId : null,
        note: stockForm.note || null,
        etiquettes: etq ? etq.text : null,
      }),
      supabase.from('stock_produits').update({ quantite: newQte, updated_at: new Date().toISOString() }).eq('id', p.id),
    ])
    setStockSaving(false)
    var mvErr = mvRes.error || pdRes.error
    if (mvErr) { await rechargerStock(); alert('Erreur mouvement stock : ' + mvErr.message + '\nLa quantité affichée a été resynchronisée, vérifiez-la.'); return }
    // Les N° déposés remontent dans le parc du client (union), pour se retrouver
    // ensuite dans la fiche de passage et la fiche client. Source de vérité = clients.etiquettes_postes.
    if (etq && etq.text && isSortie && stockForm.clientId) {
      var cliStock = clientsStock.find(function(c) { return c.id === stockForm.clientId })
      var u = mergeEtiquettes((cliStock && cliStock.etiquettes_postes) || '', etq.text)
      if (u.ok) await supabase.from('clients').update({ etiquettes_postes: u.text }).eq('id', stockForm.clientId)
    }
    setStockModal(null)
    await rechargerStock()
  }
  async function supprimerStockProduit(id) {
    if (!window.confirm('Supprimer ce produit du stock ?')) return
    var { error } = await supabase.from('stock_produits').delete().eq('id', id)
    if (error) { alert('Erreur suppression stock : ' + error.message); return }
    await rechargerStock()
  }
  function renderStockModal() {
    if (!stockModal) return null
    var m = stockModal
    var inp = { width: '100%', padding: '9px 12px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl = { display: 'block', fontSize: '11px', fontWeight: '700', color: '#888', marginBottom: '5px', textTransform: 'uppercase' }
    var isForm = m.mode === 'form'
    var isEntree = m.mode === 'entree'
    var titre = isForm ? (m.produit ? '✏️ Modifier ' + m.produit.nom : '📦 Nouveau produit') : (isEntree ? '➕ Entrée stock · ' + m.produit.nom : '➖ Sortie stock · ' + m.produit.nom)
    var couleur = isEntree ? '#1a6b38' : '#991b1b'
    return React.createElement('div', {
      style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' },
      onClick: function(e) { if (e.target === e.currentTarget) setStockModal(null) }
    },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', padding: '28px', width: '100%', maxWidth: '440px' } },
        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' } },
          React.createElement('div', { style: { fontSize: '16px', fontWeight: '700', color: '#0a2e1a' } }, titre),
          React.createElement('button', { onClick: function() { setStockModal(null) }, style: { background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#888' } }, '×')
        ),
        isForm
          ? React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
              React.createElement('div', null,
                React.createElement('label', { style: lbl }, 'Nom du produit'),
                React.createElement('input', { value: stockForm.nom || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { nom: e.target.value }) }) }, placeholder: 'Ex: IMPERA 300 CS', style: inp })
              ),
              React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
                React.createElement('div', null,
                  React.createElement('label', { style: lbl }, 'Unité'),
                  React.createElement('input', { value: stockForm.unite || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { unite: e.target.value }) }) }, placeholder: 'litre, kg, boîte…', style: inp })
                ),
                React.createElement('div', null,
                  React.createElement('label', { style: lbl }, "Seuil d'alerte"),
                  React.createElement('input', { type: 'number', min: '0', step: '0.1', value: stockForm.seuil_alerte || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { seuil_alerte: e.target.value }) }) }, placeholder: '2', style: inp })
                )
              ),
              React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end', paddingTop: '4px' } },
                React.createElement('button', { onClick: function() { setStockModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '10px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler'),
                React.createElement('button', { onClick: sauvegarderFormStock, disabled: stockSaving, style: { backgroundColor: '#0a2e1a', color: '#d4a920', border: 'none', borderRadius: '6px', padding: '10px 22px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' } }, stockSaving ? '...' : '💾 Enregistrer')
              )
            )
          : React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '14px' } },
              React.createElement('div', { style: { backgroundColor: '#f8f7f4', borderRadius: '8px', padding: '12px 16px', fontSize: '13px', color: '#555' } },
                'Stock actuel : ', React.createElement('strong', null, parseFloat(m.produit.quantite) + ' ' + m.produit.unite)
              ),
              React.createElement('div', null,
                React.createElement('label', { style: lbl }, 'Quantité ' + (isEntree ? 'achetée / reçue' : 'déposée / utilisée') + ' (' + m.produit.unite + ')'),
                React.createElement('input', { type: 'number', min: '0', step: '0.1', value: stockForm.qte || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { qte: e.target.value }) }) }, placeholder: '0', autoFocus: true, style: Object.assign({}, inp, { fontSize: '20px', textAlign: 'center', fontWeight: '700', color: couleur }) })
              ),
              !isEntree && React.createElement('div', null,
                React.createElement('label', { style: lbl }, 'N° des étiquettes posées (optionnel)'),
                React.createElement('input', { value: stockForm.etiquettes || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { etiquettes: e.target.value }) }) }, placeholder: 'Ex : 1-107, 109-150', style: inp }),
                (function() {
                  if (!(stockForm.etiquettes || '').trim()) return null
                  var r = parseEtiquettes(stockForm.etiquettes)
                  if (!r.ok) return React.createElement('div', { style: { fontSize: '11px', color: '#991b1b', marginTop: '4px' } }, '⚠ ' + r.error)
                  return React.createElement('div', { style: { fontSize: '11px', color: '#1a6b38', marginTop: '4px' } }, r.count + ' boîte(s) · la quantité est calculée depuis les numéros' + (r.ranges.length > 1 ? ' (plages non contiguës = étiquettes manquantes)' : ''))
                })()
              ),
              !isEntree && React.createElement('div', null,
                React.createElement('label', { style: lbl }, 'Client concerné (optionnel)'),
                React.createElement('select', {
                  value: stockForm.clientId || '',
                  onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { clientId: e.target.value }) }) },
                  style: inp
                },
                  React.createElement('option', { value: '' }, '· Sortie générale (pas chez un client) ·'),
                  clientsStock.slice().sort(function(a,b){ return (a.nom||'').localeCompare(b.nom||'') }).map(function(c) {
                    var nom = [c.prenom, c.nom].filter(Boolean).join(' ') || c.entreprise || 'Client'
                    return React.createElement('option', { key: c.id, value: c.id }, nom + (c.entreprise ? ' · ' + c.entreprise : ''))
                  })
                )
              ),
              React.createElement('div', null,
                React.createElement('label', { style: lbl }, 'Note (optionnel)'),
                React.createElement('input', { value: stockForm.note || '', onChange: function(e) { setStockForm(function(prev) { return Object.assign({}, prev, { note: e.target.value }) }) }, placeholder: isEntree ? 'Ex: Livraison du 01/06' : 'Ex: Posé lors de l\'intervention', style: inp })
              ),
              React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end' } },
                React.createElement('button', { onClick: function() { setStockModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '10px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler'),
                React.createElement('button', { onClick: appliquerMouvementStock, disabled: stockSaving, style: { backgroundColor: couleur, color: '#fff', border: 'none', borderRadius: '6px', padding: '10px 22px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' } }, stockSaving ? '...' : (isEntree ? '➕ Ajouter au stock' : '➖ Retirer du stock'))
              )
            )
      )
    )
  }
  // ── FIN STOCK (Admin scope) ───────────────────────────────────────────────

  if (!connecte) {
    return (
      <main style={{ minHeight: "100vh", backgroundColor: "#f5f5f5", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <div style={{ backgroundColor: "#fff", borderRadius: "12px", padding: "48px 40px", width: "100%", maxWidth: "380px", boxShadow: "0 4px 24px rgba(0,0,0,0.08)" }}>
          <div style={{ textAlign: "center", marginBottom: "28px" }}>
            <img src="/logo-gse.png" alt="Logo" className="logo-anime" style={{ width: "64px", height: "64px", objectFit: "contain", borderRadius: "10px", marginBottom: "16px" }} />
            <h1 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "4px" }}>{setupMode ? "Première configuration" : "Back Office"}</h1>
            <p style={{ fontSize: "13px", color: "#888" }}>{setupMode ? "Créez votre compte administrateur" : "Phyto Bénin"}</p>
          </div>
          <form onSubmit={seConnecter} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            {setupMode && (
              <div>
                <label style={lbl}>VOTRE NOM</label>
                <input type="text" value={setupNom} onChange={function(e) { setSetupNom(e.target.value) }} placeholder="Ex: Yakoubou Kabir" style={inp} required />
              </div>
            )}
            <div>
              <label style={lbl}>ADRESSE EMAIL</label>
              <input type="email" value={emailLogin} onChange={function(e) { setEmailLogin(e.target.value) }} placeholder="votre@email.com" style={inp} />
            </div>
            <div>
              <label style={lbl}>{setupMode ? "CRÉER UN MOT DE PASSE" : "MOT DE PASSE"}</label>
              <input type="password" value={mdp} onChange={function(e) { setMdp(e.target.value) }} placeholder="Mot de passe" style={Object.assign({}, inp, erreurMdp ? { borderColor: "#991b1b" } : {})} />
              {erreurMdp && <p style={{ fontSize: "12px", color: "#991b1b", marginTop: "5px" }}>{setupMode ? "Erreur lors de la configuration" : "Identifiants incorrects ou accès non autorisé"}</p>}
            </div>
            <button type="submit" style={{ backgroundColor: "#0a2e1a", color: "#d4a920", fontWeight: "700", fontSize: "14px", padding: "13px", borderRadius: "6px", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
              {setupMode ? "Créer mon compte" : "Se connecter"}
            </button>
            {setupMode && (
              <button type="button" onClick={function() { setSetupMode(false) }} style={{ background: "none", border: "none", color: "#888", fontSize: "12px", cursor: "pointer" }}>← Retour à la connexion</button>
            )}
          </form>
        </div>
      </main>
    )
  }

  return (
    <main style={{ minHeight: "100vh", backgroundColor: "#f5f5f5" }}>
      {stockModal ? renderStockModal() : null}

      <div style={{ backgroundColor: "#0a2e1a", padding: isMobile ? "12px 14px" : "14px 32px", display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
          <img src="/logo-gse.png" alt="Logo" className="logo-anime" style={{ width: "36px", height: "36px", objectFit: "contain", borderRadius: "6px" }} />
          <div>
            <div style={{ fontSize: "14px", fontWeight: "700", color: "#d4a920" }}>Back Office Phyto Bénin</div>
            <div style={{ fontSize: "10px", color: "rgba(255,255,255,0.4)", letterSpacing: "0.06em" }}>
              {chargement ? "Chargement..." : "Connecte a Supabase · Modifications en temps reel"}
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: "16px", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
          {message && <span style={{ fontSize: "12px", color: "#4ade80", fontWeight: "600", backgroundColor: "rgba(74,222,128,0.1)", padding: "6px 12px", borderRadius: "5px" }}>{message}</span>}
          {erreurDB && <span style={{ fontSize: "11px", color: "#fca5a5", maxWidth: "300px" }}>{erreurDB}</span>}
          {currentUser && <span style={{ fontSize: "12px", color: "rgba(255,255,255,0.7)", backgroundColor: "rgba(255,255,255,0.1)", padding: "4px 10px", borderRadius: "20px" }}>👤 {currentUser.nom} {currentUser.role === "lecture" ? "· lecture" : ""}</span>}
          <button onClick={chargerTout} style={{ fontSize: "11px", color: "rgba(255,255,255,0.6)", background: "none", border: "1px solid rgba(255,255,255,0.2)", padding: "5px 10px", borderRadius: "5px", cursor: "pointer", fontFamily: "inherit" }}>Recharger</button>
          <a href="/" style={{ fontSize: "12px", color: "rgba(255,255,255,0.5)", textDecoration: "none" }}>Voir le site</a>
          <button onClick={seDeconnecter} style={{ fontSize: "12px", color: "rgba(255,255,255,0.5)", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>Déconnexion</button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "220px 1fr", minHeight: "calc(100vh - 64px)" }}>

        <div style={isMobile ? { backgroundColor: "#fff", borderBottom: "1px solid #f0f0f0", padding: "8px 10px", display: "flex", gap: "6px", overflowX: "auto", WebkitOverflowScrolling: "touch" } : { backgroundColor: "#fff", borderRight: "1px solid #f0f0f0", padding: "20px 0" }}>
          {isMobile ? menuGroupesVisible.reduce(function(a, g) { return a.concat(g.items) }, []).map(function(item) { return React.createElement("button", { key: item.id, onClick: function() { setOnglet(item.id) }, style: { flex: "0 0 auto", padding: "8px 13px", fontSize: "12px", fontWeight: onglet === item.id ? "700" : "500", color: onglet === item.id ? "#0a2e1a" : "#555", backgroundColor: onglet === item.id ? "#f0f8f3" : "#f6f5f2", border: "1px solid " + (onglet === item.id ? "#1a6b38" : "#e8e6e0"), borderRadius: "20px", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" } }, item.label) }) : menuGroupesVisible.map(function(groupe) {
            var actifDansGroupe = groupe.items.some(function(i) { return i.id === onglet })
            // Rubrique pliable : ouverte si l'utilisateur l'a dépliée OU si l'onglet
            // actif en fait partie (on ne la referme pas sous les pieds de l'utilisateur).
            var ouvert = groupe.pliable ? (siteWebOuvert || actifDansGroupe) : true
            return (
              <div key={groupe.titre} style={{ marginBottom: "18px" }}>
                {groupe.pliable ? (
                  <button type="button" onClick={function() { setSiteWebOuvert(function(v) { return !v }) }} aria-expanded={ouvert} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", width: "100%", padding: "0 20px 6px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>
                    <span style={{ fontSize: "10px", fontWeight: "700", letterSpacing: "0.08em", textTransform: "uppercase", color: "#b0aca3" }}>{(groupe.icone ? groupe.icone + " " : "") + groupe.titre}</span>
                    <span style={{ fontSize: "9px", color: "#b0aca3", display: "inline-block", transform: ouvert ? "rotate(90deg)" : "none", transition: "transform 0.15s" }}>▶</span>
                  </button>
                ) : (
                  <div style={{ padding: "0 20px 6px", fontSize: "10px", fontWeight: "700", letterSpacing: "0.08em", textTransform: "uppercase", color: "#b0aca3" }}>{groupe.titre}</div>
                )}
                {ouvert && groupe.items.map(function(item) {
                  return (
                    <button key={item.id} onClick={function() { setOnglet(item.id) }} style={{ display: "block", width: "100%", textAlign: "left", padding: "12px 20px", fontSize: "12px", fontWeight: onglet === item.id ? "700" : "400", color: onglet === item.id ? "#0a2e1a" : "#666", backgroundColor: onglet === item.id ? "#f0f8f3" : "transparent", borderLeft: onglet === item.id ? "3px solid #1a6b38" : "3px solid transparent", borderTop: "none", borderRight: "none", borderBottom: "none", cursor: "pointer", fontFamily: "inherit" }}>
                      {item.label}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>

        <div style={{ padding: isMobile ? "16px 12px" : "32px", overflowY: "auto", minWidth: 0 }}>

          {currentUser && currentUser.role !== "admin" && (
            <div style={{ backgroundColor: "#fff7ed", border: "1px solid #fed7aa", color: "#9a3412", borderRadius: "8px", padding: "12px 16px", marginBottom: "20px", fontSize: "13px", fontWeight: "600" }}>
              👁️ Mode lecture seule — vous pouvez consulter les données, mais pas les modifier. Les actions d'écriture sont réservées aux administrateurs.
            </div>
          )}

          {onglet === "chiffres" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>Chiffres cles</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "28px" }}>Ces 4 chiffres apparaissent dans le hero de la page d accueil. Modifiez puis cliquez Sauvegarder.</p>

              {chiffres.length === 0 ? (
                <div style={{ backgroundColor: "#fff3cd", border: "1px solid #ffc107", borderRadius: "8px", padding: "20px", marginBottom: "20px" }}>
                  <p style={{ fontSize: "13px", color: "#856404", marginBottom: "12px" }}>Aucun chiffre trouve dans la base de donnees.</p>
                  <button onClick={initialiserChiffres} style={btnAjouter}>Initialiser les chiffres par defaut</button>
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                  {chiffres.map(function(c) {
                    return (
                      <div key={c.id} style={cardVert}>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", padding: "12px", backgroundColor: "#f0f8f3", borderRadius: "6px" }}>
                          <div style={{ width: "52px", height: "52px", borderRadius: "10px", backgroundColor: "#0a2e1a", display: "flex", alignItems: "center", justifyContent: "center", color: "#d4a920", fontSize: "13px", fontWeight: "700", flexShrink: 0 }}>
                            {c.valeur}
                          </div>
                          <div style={{ fontSize: "12px", color: "#555" }}>{c.label}</div>
                        </div>
                        <div style={{ marginBottom: "10px" }}>
                          <label style={lbl}>VALEUR AFFICHEE</label>
                          <input type="text" value={c.valeur} onChange={function(e) { modifierChiffre(c.id, "valeur", e.target.value) }} placeholder="Ex: +50, 2h, 100%..." style={inp} />
                        </div>
                        <div style={{ marginBottom: "16px" }}>
                          <label style={lbl}>LIBELLE</label>
                          <input type="text" value={c.label} onChange={function(e) { modifierChiffre(c.id, "label", e.target.value) }} placeholder="Ex: Clients proteges" style={inp} />
                        </div>
                        <button onClick={function() { sauvegarderChiffre(c.id) }} style={btnSauvegarder}>
                          Sauvegarder ce chiffre
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {onglet === "parametres" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>Coordonnees de contact</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "28px" }}>Ces informations apparaissent dans la navbar, le footer et la page contact.</p>
              {[
                { cle: "agrement", label: "NUMERO D AGREMENT OFFICIEL", placeholder: "N AGREMENT-BENIN-XXXXX" },
                { cle: "telephone", label: "TELEPHONE", placeholder: "+229 XX XX XX XX" },
                { cle: "whatsapp", label: "NUMERO WHATSAPP (sans +)", placeholder: "22901234567" },
                { cle: "email", label: "EMAIL", placeholder: "direction@phyto-benin.com" },
                { cle: "adresse", label: "ADRESSE", placeholder: "Cotonou, Benin" },
              ].map(function(p) {
                return (
                  <div key={p.cle} style={card}>
                    <label style={lbl}>{p.label}</label>
                    <div style={{ display: "flex", gap: "10px" }}>
                      <input type="text" value={parametres[p.cle] || ""} onChange={function(e) { modifierParametre(p.cle, e.target.value) }} placeholder={p.placeholder} style={inp} />
                      <button onClick={function() { sauvegarderParametre(p.cle) }} style={btnSauvegarder}>Sauvegarder</button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {onglet === "textes" && (() => {
            const groupesTextes = {
              accueil: {
                titre: "Textes de la page d accueil",
                sousTitre: "Modifiez chaque texte puis cliquez Sauvegarder.",
                champs: [
                  { cle: "hero_badge", label: "BADGE HERO", type: "input" },
                  { cle: "hero_titre_1", label: "HERO TITRE LIGNE 1", type: "input" },
                  { cle: "hero_titre_2", label: "HERO TITRE LIGNE 2 (en or)", type: "input" },
                  { cle: "hero_titre_3", label: "HERO TITRE LIGNE 3", type: "input" },
                  { cle: "hero_description", label: "HERO DESCRIPTION", type: "textarea" },
                  { cle: "intro_titre", label: "SECTION ENGAGEMENT TITRE", type: "input" },
                  { cle: "intro_texte_1", label: "SECTION ENGAGEMENT PARAGRAPHE 1", type: "textarea" },
                  { cle: "intro_texte_2", label: "SECTION ENGAGEMENT PARAGRAPHE 2", type: "textarea" },
                  { cle: "cta_titre", label: "BANDEAU FINAL TITRE", type: "input" },
                  { cle: "cta_description", label: "BANDEAU FINAL DESCRIPTION", type: "textarea" },
                ],
              },
              mission: {
                titre: "Textes Qui sommes-nous",
                sousTitre: "Modifiez les textes de la page Qui sommes-nous.",
                champs: [
                  { cle: "mission_texte_1", label: "NOTRE MISSION PARAGRAPHE 1", type: "textarea" },
                  { cle: "mission_texte_2", label: "NOTRE MISSION PARAGRAPHE 2", type: "textarea" },
                ],
              },
              garanties: {
                titre: "Textes des garanties",
                sousTitre: "Ces textes apparaissent dans la section Nos engagements.",
                champs: [
                  { cle: "garantie_agrement_desc", label: "AGREMENT DESCRIPTION", type: "textarea" },
                  { cle: "garantie_produits_desc", label: "PRODUITS HOMOLOGUES DESCRIPTION", type: "textarea" },
                  { cle: "garantie_resultats_desc", label: "RESULTATS GARANTIS DESCRIPTION", type: "textarea" },
                ],
              },
            }
            const sousOnglets = [
              { id: "accueil", label: "Accueil" },
              { id: "mission", label: "Qui sommes-nous" },
              { id: "garanties", label: "Garanties" },
            ]
            const actif = groupesTextes[sousTexte] || groupesTextes.accueil
            return (
              <div>
                <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>Textes du site</h2>
                <p style={{ fontSize: "13px", color: "#888", marginBottom: "20px" }}>{actif.sousTitre}</p>
                <div style={{ display: "flex", gap: "6px", marginBottom: "24px", borderBottom: "1px solid #eceae4" }}>
                  {sousOnglets.map(function(s) {
                    return (
                      <button key={s.id} onClick={function() { setSousTexte(s.id) }} style={{ padding: "8px 16px", fontSize: "13px", fontWeight: sousTexte === s.id ? "700" : "500", color: sousTexte === s.id ? "#0a2e1a" : "#888", backgroundColor: "transparent", border: "none", borderBottom: sousTexte === s.id ? "2px solid #1a6b38" : "2px solid transparent", cursor: "pointer", fontFamily: "inherit", marginBottom: "-1px" }}>
                        {s.label}
                      </button>
                    )
                  })}
                </div>
                {actif.champs.map(function(t) {
                  return (
                    <div key={t.cle} style={card}>
                      <label style={lbl}>{t.label}</label>
                      <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
                        {t.type === "input" ? (
                          <input type="text" value={contenus[t.cle] || ""} onChange={function(e) { modifierContenu(t.cle, e.target.value) }} style={inp} />
                        ) : (
                          <textarea rows={3} value={contenus[t.cle] || ""} onChange={function(e) { modifierContenu(t.cle, e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} />
                        )}
                        <button onClick={function() { sauvegarderContenu(t.cle) }} style={btnSauvegarder}>Sauvegarder</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )
          })()}

          {onglet === "temoignages" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "24px" }}>Temoignages clients</h2>
              {temoignages.map(function(t) {
                return (
                  <div key={t.id} style={cardVert}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                      <div><label style={lbl}>INITIALES</label><input type="text" value={t.init || ""} onChange={function(e) { modifierTemoignage(t.id, "init", e.target.value) }} style={inp} /></div>
                      <div><label style={lbl}>NOM</label><input type="text" value={t.nom || ""} onChange={function(e) { modifierTemoignage(t.id, "nom", e.target.value) }} style={inp} /></div>
                    </div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>ROLE ET VILLE</label><input type="text" value={t.role || ""} onChange={function(e) { modifierTemoignage(t.id, "role", e.target.value) }} style={inp} /></div>
                    <div style={{ marginBottom: "14px" }}><label style={lbl}>TEMOIGNAGE</label><textarea rows={3} value={t.texte || ""} onChange={function(e) { modifierTemoignage(t.id, "texte", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                    <button onClick={function() { sauvegarderTemoignage(t.id) }} style={btnSave}>Sauvegarder</button>
                    <button onClick={function() { supprimerTemoignage(t.id) }} style={btnSuppr}>Supprimer</button>
                  </div>
                )
              })}
              <div style={cardOr}>
                <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "14px" }}>Ajouter un temoignage</h3>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                  <div><label style={lbl}>INITIALES</label><input type="text" value={nouveauTemoignage.init} onChange={function(e) { setNouveauTemoignage(function(p) { return Object.assign({}, p, { init: e.target.value }) }) }} placeholder="Ex: A.K" style={inp} /></div>
                  <div><label style={lbl}>NOM</label><input type="text" value={nouveauTemoignage.nom} onChange={function(e) { setNouveauTemoignage(function(p) { return Object.assign({}, p, { nom: e.target.value }) }) }} placeholder="Ex: A. Kone" style={inp} /></div>
                </div>
                <div style={{ marginBottom: "10px" }}><label style={lbl}>ROLE ET VILLE</label><input type="text" value={nouveauTemoignage.role} onChange={function(e) { setNouveauTemoignage(function(p) { return Object.assign({}, p, { role: e.target.value }) }) }} placeholder="Ex: Directeur, Cotonou" style={inp} /></div>
                <div style={{ marginBottom: "14px" }}><label style={lbl}>TEMOIGNAGE</label><textarea rows={3} value={nouveauTemoignage.texte} onChange={function(e) { setNouveauTemoignage(function(p) { return Object.assign({}, p, { texte: e.target.value }) }) }} placeholder="Ecrivez le temoignage..." style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                <button onClick={ajouterTemoignage} style={btnAjouter}>Ajouter ce temoignage</button>
              </div>
            </div>
          )}

          {onglet === "articles" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "24px" }}>Articles du blog</h2>
              {articles.map(function(a) {
                return (
                  <div key={a.id} style={cardVert}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                      <div><label style={lbl}>CATEGORIE</label><input type="text" value={a.categorie || ""} onChange={function(e) { modifierArticle(a.id, "categorie", e.target.value) }} style={inp} /></div>
                      <div><label style={lbl}>DATE</label><input type="text" value={a.date || ""} onChange={function(e) { modifierArticle(a.id, "date", e.target.value) }} style={inp} /></div>
                    </div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>TITRE</label><input type="text" value={a.titre || ""} onChange={function(e) { modifierArticle(a.id, "titre", e.target.value) }} style={inp} /></div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>RESUME</label><textarea rows={2} value={a.resume || ""} onChange={function(e) { modifierArticle(a.id, "resume", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>CONTENU COMPLET</label><textarea rows={8} value={a.contenu || ""} onChange={function(e) { modifierArticle(a.id, "contenu", e.target.value) }} placeholder="Redigez le contenu complet de l article ici..." style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                    <label style={{ display: "flex", alignItems: "center", gap: "8px", marginBottom: "14px", cursor: "pointer" }}>
                      <input type="checkbox" checked={a.vedette || false} onChange={function(e) { modifierArticle(a.id, "vedette", e.target.checked) }} style={{ accentColor: "#d4a920" }} />
                      <span style={{ fontSize: "12px", color: "#555" }}>Article a la une</span>
                    </label>
                    <button onClick={function() { sauvegarderArticle(a.id) }} style={btnSave}>Sauvegarder</button>
                    <button onClick={function() { supprimerArticle(a.id) }} style={btnSuppr}>Supprimer</button>
                  </div>
                )
              })}
              <div style={cardOr}>
                <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "6px" }}>Générer un article avec l'IA</h3>
                <p style={{ fontSize: "12px", color: "#888", marginBottom: "14px" }}>Donnez un sujet, l'IA rédige un article SEO complet optimisé pour Cotonou / Bénin.</p>
                <div style={{ display: "flex", gap: "10px", marginBottom: "10px" }}>
                  <input
                    type="text"
                    value={sujetArticle}
                    onChange={function(e) { setSujetArticle(e.target.value) }}
                    onKeyDown={async function(e) { if (e.key === "Enter") e.preventDefault() }}
                    placeholder="Ex: comment prévenir les punaises de lit dans un hôtel"
                    style={Object.assign({}, inp, { flex: 1 })}
                  />
                  <button
                    onClick={async function() {
                      if (!sujetArticle.trim()) return
                      setGeneratingArticle(true)
                      setArticleGenMsg("")
                      try {
                        const res = await fetch("/api/generate-article", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ sujet: sujetArticle }) })
                        const d = await res.json()
                        if (!d.ok) { setArticleGenMsg("❌ " + (d.error || "Erreur IA")); return }
                        const a = d.article
                        const today = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })
                        setNouvelArticle({ categorie: a.categorie || "", titre: a.titre || "", resume: a.resume || "", contenu: a.contenu || "", date: today, lecture: a.lecture || "5 min", vedette: false })
                        setSujetArticle("")
                        setArticleGenMsg("✅ Article généré · vérifiez et cliquez Publier")
                      } catch(e) { setArticleGenMsg("❌ Erreur réseau") }
                      setGeneratingArticle(false)
                    }}
                    disabled={generatingArticle || !sujetArticle.trim()}
                    style={{ backgroundColor: "#1a6b38", color: "#fff", border: "none", borderRadius: "6px", padding: "10px 18px", fontSize: "13px", fontWeight: "700", cursor: generatingArticle ? "wait" : "pointer", fontFamily: "inherit", whiteSpace: "nowrap", opacity: (!sujetArticle.trim() || generatingArticle) ? 0.6 : 1 }}
                  >
                    {generatingArticle ? "⏳ Génération..." : "✨ Générer"}
                  </button>
                </div>
                {articleGenMsg && <p style={{ fontSize: "12px", color: articleGenMsg.startsWith("✅") ? "#1a6b38" : "#991b1b", marginBottom: "10px", fontWeight: "600" }}>{articleGenMsg}</p>}

                <div style={{ borderTop: "1px solid #e8e6e0", paddingTop: "14px", marginTop: "4px" }}>
                  <h3 style={{ fontSize: "13px", fontWeight: "700", color: "#555", marginBottom: "12px" }}>ou rédiger manuellement</h3>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                    <div><label style={lbl}>CATEGORIE</label><input type="text" value={nouvelArticle.categorie} onChange={function(e) { setNouvelArticle(function(p) { return Object.assign({}, p, { categorie: e.target.value }) }) }} placeholder="Ex: DESINSECTISATION" style={inp} /></div>
                    <div><label style={lbl}>DATE</label><input type="text" value={nouvelArticle.date} onChange={function(e) { setNouvelArticle(function(p) { return Object.assign({}, p, { date: e.target.value }) }) }} placeholder="Ex: 15 Avril 2025" style={inp} /></div>
                  </div>
                  <div style={{ marginBottom: "10px" }}><label style={lbl}>TITRE</label><input type="text" value={nouvelArticle.titre} onChange={function(e) { setNouvelArticle(function(p) { return Object.assign({}, p, { titre: e.target.value }) }) }} placeholder="Titre de l article..." style={inp} /></div>
                  <div style={{ marginBottom: "10px" }}><label style={lbl}>RESUME</label><textarea rows={2} value={nouvelArticle.resume} onChange={function(e) { setNouvelArticle(function(p) { return Object.assign({}, p, { resume: e.target.value }) }) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                  <div style={{ marginBottom: "14px" }}><label style={lbl}>CONTENU COMPLET</label><textarea rows={6} value={nouvelArticle.contenu} onChange={function(e) { setNouvelArticle(function(p) { return Object.assign({}, p, { contenu: e.target.value }) }) }} placeholder="Redigez le contenu complet..." style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                  <button onClick={ajouterArticle} style={btnAjouter}>Publier l'article</button>
                </div>
              </div>
            </div>
          )}

                              {onglet === "realisations" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>Realisations</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "28px" }}>Modifiez le cas client, uploadez les photos avant/apres et la video. Activez ou desactivez l affichage sur le site.</p>
              {realisations.map(function(r) {
                return (
                  <div key={r.id} style={cardVert}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                      <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111" }}>Cas client #{r.id}</h3>
                      <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer" }}>
                        <input type="checkbox" checked={r.actif || false} onChange={function(e) { modifierRealisation(r.id, "actif", e.target.checked) }} />
                        Afficher sur le site
                      </label>
                    </div>
                    <div style={{ marginBottom: "10px" }}>
                      <label style={lbl}>SECTEUR (ex: Hotel - Cotonou)</label>
                      <input type="text" value={r.secteur || ""} onChange={function(e) { modifierRealisation(r.id, "secteur", e.target.value) }} style={inp} />
                    </div>
                    <div style={{ marginBottom: "10px" }}>
                      <label style={lbl}>LE PROBLEME</label>
                      <textarea rows={3} value={r.probleme || ""} onChange={function(e) { modifierRealisation(r.id, "probleme", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} />
                    </div>
                    <div style={{ marginBottom: "20px" }}>
                      <label style={lbl}>LE RESULTAT</label>
                      <textarea rows={3} value={r.resultat || ""} onChange={function(e) { modifierRealisation(r.id, "resultat", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} />
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "12px", marginBottom: "16px" }}>
                      <div>
                        <label style={lbl}>PHOTO AVANT</label>
                        {r.photo_avant && <img src={r.photo_avant} style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px", marginBottom: "6px" }} />}
                        <input type="file" accept="image/*" onChange={function(e) { if (e.target.files[0]) uploaderPhotoAvant(r.id, e.target.files[0]) }} style={{ fontSize: "11px", width: "100%" }} />
                      </div>
                      <div>
                        <label style={lbl}>PHOTO APRES</label>
                        {r.photo_apres && <img src={r.photo_apres} style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px", marginBottom: "6px" }} />}
                        <input type="file" accept="image/*" onChange={function(e) { if (e.target.files[0]) uploaderPhotoApres(r.id, e.target.files[0]) }} style={{ fontSize: "11px", width: "100%" }} />
                      </div>
                      <div>
                        <label style={lbl}>VIDEO</label>
                        {r.video && <video src={r.video} style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px", marginBottom: "6px" }} controls />}
                        <input type="file" accept="video/*" onChange={function(e) { if (e.target.files[0]) uploaderVideo(r.id, e.target.files[0]) }} style={{ fontSize: "11px", width: "100%" }} />
                      </div>
                    </div>
                    {uploadEnCours && <p style={{ fontSize: "12px", color: "#888", marginBottom: "10px" }}>Upload en cours...</p>}
                    <button onClick={function() { sauvegarderRealisation(r.id) }} style={btnSave}>Sauvegarder</button>
                  </div>
                )
              })}
            </div>
          )}

{onglet === "services" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>Nos Services</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "28px" }}>Modifiez chaque service puis cliquez Sauvegarder.</p>
              {services.map(function(s) {
                return (
                  <div key={s.id} style={cardVert}>
                    <div style={{ display: "grid", gridTemplateColumns: "80px 1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                      <div><label style={lbl}>ICONE</label><input type="text" value={s.ico || ""} onChange={function(e) { modifierService(s.id, "ico", e.target.value) }} style={inp} /></div>
                      <div><label style={lbl}>NOM DU SERVICE</label><input type="text" value={s.titre || ""} onChange={function(e) { modifierService(s.id, "titre", e.target.value) }} style={inp} /></div>
                      <div><label style={lbl}>ETIQUETTE</label><input type="text" value={s.tag || ""} onChange={function(e) { modifierService(s.id, "tag", e.target.value) }} style={inp} /></div>
                    </div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>ACCROCHE</label><input type="text" value={s.accroche || ""} onChange={function(e) { modifierService(s.id, "accroche", e.target.value) }} style={inp} /></div>
                    <div style={{ marginBottom: "14px" }}><label style={lbl}>DESCRIPTION</label><textarea rows={3} value={s.description || ""} onChange={function(e) { modifierService(s.id, "description", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                    <button onClick={function() { sauvegarderService(s.id) }} style={btnSave}>Sauvegarder</button>
                    <button onClick={function() { supprimerService(s.id) }} style={btnSuppr}>Supprimer</button>
                  </div>
                )
              })}
              <div style={cardOr}>
                <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "14px" }}>Ajouter un service</h3>
                <div style={{ display: "grid", gridTemplateColumns: "80px 1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                  <div><label style={lbl}>ICONE</label><input type="text" value={nouveauService.ico} onChange={function(e) { setNouveauService(function(p) { return Object.assign({}, p, { ico: e.target.value }) }) }} placeholder="🔧" style={inp} /></div>
                  <div><label style={lbl}>NOM</label><input type="text" value={nouveauService.titre} onChange={function(e) { setNouveauService(function(p) { return Object.assign({}, p, { titre: e.target.value }) }) }} placeholder="Ex: Desinsectisation" style={inp} /></div>
                  <div><label style={lbl}>ETIQUETTE</label><input type="text" value={nouveauService.tag} onChange={function(e) { setNouveauService(function(p) { return Object.assign({}, p, { tag: e.target.value }) }) }} placeholder="Ex: Devis gratuit 24h" style={inp} /></div>
                </div>
                <div style={{ marginBottom: "10px" }}><label style={lbl}>ACCROCHE</label><input type="text" value={nouveauService.accroche} onChange={function(e) { setNouveauService(function(p) { return Object.assign({}, p, { accroche: e.target.value }) }) }} placeholder="Ex: Cafards · Fourmis" style={inp} /></div>
                <div style={{ marginBottom: "14px" }}><label style={lbl}>DESCRIPTION</label><textarea rows={3} value={nouveauService.description} onChange={function(e) { setNouveauService(function(p) { return Object.assign({}, p, { description: e.target.value }) }) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                <button onClick={ajouterService} style={btnAjouter}>Ajouter ce service</button>
              </div>
            </div>
          )}

{onglet === "equipe" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "24px" }}>Notre equipe</h2>
              {equipe.map(function(m) {
                return (
                  <div key={m.id} style={cardVert}>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                      <div><label style={lbl}>INITIALES</label><input type="text" value={m.init || ""} onChange={function(e) { modifierMembre(m.id, "init", e.target.value) }} style={inp} /></div>
                      <div><label style={lbl}>NOM COMPLET</label><input type="text" value={m.nom || ""} onChange={function(e) { modifierMembre(m.id, "nom", e.target.value) }} style={inp} /></div>
                    </div>
                    <div style={{ marginBottom: "10px" }}><label style={lbl}>POSTE</label><input type="text" value={m.role || ""} onChange={function(e) { modifierMembre(m.id, "role", e.target.value) }} style={inp} /></div>
                    <div style={{ marginBottom: "14px" }}><label style={lbl}>DESCRIPTION</label><textarea rows={3} value={m.description || ""} onChange={function(e) { modifierMembre(m.id, "description", e.target.value) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                    <button onClick={function() { sauvegarderMembre(m.id) }} style={btnSave}>Sauvegarder</button>
                    <button onClick={function() { supprimerMembre(m.id) }} style={btnSuppr}>Supprimer</button>
                  </div>
                )
              })}
              <div style={cardOr}>
                <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "14px" }}>Ajouter un membre</h3>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", marginBottom: "10px" }}>
                  <div><label style={lbl}>INITIALES</label><input type="text" value={nouveauMembre.init} onChange={function(e) { setNouveauMembre(function(p) { return Object.assign({}, p, { init: e.target.value }) }) }} placeholder="Ex: YK" style={inp} /></div>
                  <div><label style={lbl}>NOM COMPLET</label><input type="text" value={nouveauMembre.nom} onChange={function(e) { setNouveauMembre(function(p) { return Object.assign({}, p, { nom: e.target.value }) }) }} placeholder="Ex: Yakoubou Kabir" style={inp} /></div>
                </div>
                <div style={{ marginBottom: "10px" }}><label style={lbl}>POSTE</label><input type="text" value={nouveauMembre.role} onChange={function(e) { setNouveauMembre(function(p) { return Object.assign({}, p, { role: e.target.value }) }) }} placeholder="Ex: Directeur General" style={inp} /></div>
                <div style={{ marginBottom: "14px" }}><label style={lbl}>DESCRIPTION</label><textarea rows={3} value={nouveauMembre.description} onChange={function(e) { setNouveauMembre(function(p) { return Object.assign({}, p, { description: e.target.value }) }) }} style={Object.assign({}, inp, { resize: "vertical" })} /></div>
                <button onClick={ajouterMembre} style={btnAjouter}>Ajouter ce membre</button>
              </div>
            </div>
          )}

          {onglet === "pilotage" && (
            <SectionPilotage
              setOnglet={setOnglet}
              stockProduits={stockProduits}
              role={currentUser?.role}
              nomUser={currentUser?.nom}
              objectifs={(function() { try { return JSON.parse(parametres.objectifs || "{}") } catch (e) { return {} } })()}
            />
          )}

          {onglet === "crm" && (
            <div>
              <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" }}>CRM · Clients & Devis</h2>
              <p style={{ fontSize: "13px", color: "#888", marginBottom: "28px" }}>Pipeline commercial, devis, clients et finances.</p>
              <SectionClientsDevis db={supabase} agrement={parametres.agrement || ""} vueInitiale="prospection" canWrite={currentUser?.role === "admin"} vuesAutorisees={vuesCrmAutorisees(currentUser)} />
            </div>
          )}

          {onglet === "rh" && (
            <div style={{ margin: "-32px" }}>
              <iframe
                src="/api/rh-frame"
                title="Équipe & Planning GSE"
                style={{ width: "100%", height: "calc(100vh - 64px)", border: "none", display: "block" }}
              />
            </div>
          )}

          {onglet === "recrutement" && (<SectionRecrutement canWrite={currentUser?.role === "admin"} />)}

          {onglet === "paiements" && (<SectionPaiements canWrite={currentUser?.role === "admin"} />)}

          {onglet === "acces" && currentUser?.role === "admin" && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "24px" }}>
                <div>
                  <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "4px" }}>🔐 Accès utilisateurs</h2>
                  <p style={{ fontSize: "13px", color: "#888" }}>Gérez les comptes autorisés à se connecter au back-office.</p>
                </div>
                <button onClick={chargerAdminData} style={{ background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>↻ Actualiser</button>
              </div>

              {/* Liste des utilisateurs */}
              <div style={{ marginBottom: "32px" }}>
                {adminUsers.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "32px", backgroundColor: "#f8f7f4", borderRadius: "12px", color: "#888", fontSize: "13px" }}>Aucun utilisateur trouvé.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                    {adminUsers.map(function(u) {
                      return (
                        <div key={u.id} style={{ backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px 20px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                          <div>
                            <div style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "2px" }}>{u.nom}</div>
                            <div style={{ fontSize: "12px", color: "#888" }}>{u.email}</div>
                          </div>
                          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                            <span style={{ fontSize: "11px", fontWeight: "700", backgroundColor: u.role === "admin" ? "#f0fdf4" : "#f8f7f4", color: u.role === "admin" ? "#1a6b38" : "#666", border: "1px solid " + (u.role === "admin" ? "#bbf7d0" : "#e0ddd6"), borderRadius: "20px", padding: "3px 10px" }}>
                              {u.role === "admin" ? "Admin" : u.role === "commercial" ? "Commercial" : "Lecture"}
                            </span>
                            <span style={{ fontSize: "11px", fontWeight: "700", backgroundColor: u.actif ? "#fff" : "#fef2f2", color: u.actif ? "#1a6b38" : "#991b1b", border: "1px solid " + (u.actif ? "#bbf7d0" : "#fecaca"), borderRadius: "20px", padding: "3px 10px" }}>
                              {u.actif ? "Actif" : "Désactivé"}
                            </span>
                            {u.role !== "admin" && (
                              <button onClick={function() { setPermPanel(u.email); setPermEdit(Object.assign({}, u.permissions || {})) }} style={{ background: "none", border: "1px solid #cfe0f0", color: "#1e40af", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>Habilitations</button>
                            )}
                            {u.email !== currentUser?.email && (
                              <button onClick={async function() {
                                if (!confirm("Désactiver / réactiver cet utilisateur ?")) return
                                await fetch("/api/admin-auth", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "update_user", email: u.email, nom: u.nom, role: u.role, actif: !u.actif }) })
                                chargerAdminData()
                              }} style={{ background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>
                                {u.actif ? "Désactiver" : "Réactiver"}
                              </button>
                            )}
                            {u.email !== currentUser?.email && (
                              <button onClick={async function() {
                                if (!confirm("Supprimer définitivement " + u.nom + " ?")) return
                                await fetch("/api/admin-auth", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "delete_user", email: u.email }) })
                                chargerAdminData()
                              }} style={{ background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>
                                🗑
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Responsable commercial par défaut : affecte les nouveaux leads du
                  site et les nouveaux prospects du CRM. Modifiable sans intervention
                  technique. Aucun effet rétroactif sur les affectations existantes. */}
              {(function() {
                var commerciauxActifs = adminUsers.filter(function(u) { return u.role === "commercial" && u.actif })
                var valeur = parametres["commercial_par_defaut"] || ""
                return React.createElement("div", { style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "12px", padding: "20px 22px", marginBottom: "32px" } },
                  React.createElement("div", { style: { fontSize: "15px", fontWeight: "700", color: "#111", marginBottom: "4px" } }, "🎯 Responsable commercial par défaut"),
                  React.createElement("p", { style: { fontSize: "12px", color: "#888", margin: "0 0 14px", maxWidth: "640px", lineHeight: "1.5" } },
                    "Reçoit les nouveaux leads du site et se voit affecter les nouveaux prospects créés dans le CRM. Le changement ne s'applique qu'aux entrées futures (aucune réaffectation rétroactive). La notification part sur le lead (un seul e-mail, pas de doublon)."),
                  commerciauxActifs.length === 0
                    ? React.createElement("div", { style: { fontSize: "12px", color: "#8a6d3b", background: "#fcf8ee", border: "1px solid #f0e3c0", borderRadius: "8px", padding: "10px 12px" } }, "Aucun compte commercial actif pour l'instant. Créez-en un ci-dessus pour pouvoir le désigner.")
                    : React.createElement("div", { style: { display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap" } },
                        React.createElement("select", {
                          value: valeur,
                          onChange: function(e) { modifierParametre("commercial_par_defaut", e.target.value) },
                          style: { padding: "9px 12px", borderRadius: "6px", border: "1px solid #e0ddd6", fontSize: "13px", fontFamily: "inherit", minWidth: "280px", backgroundColor: "#fff" }
                        },
                          React.createElement("option", { value: "" }, "— Aucun (adresse historique) —"),
                          commerciauxActifs.map(function(u) { return React.createElement("option", { key: u.email, value: u.email }, u.nom + " (" + u.email + ")") })
                        ),
                        React.createElement("button", { onClick: function() { sauvegarderParametre("commercial_par_defaut") }, style: { backgroundColor: "#0a2e1a", color: "#d4a920", fontWeight: "700", fontSize: "12px", padding: "9px 18px", borderRadius: "6px", border: "none", cursor: "pointer", fontFamily: "inherit" } }, "Enregistrer")
                      )
                )
              })()}

              {permPanel && (function() {
                var cible = adminUsers.find(function(x) { return x.email === permPanel }) || {}
                var toggle = function(cle) { setPermEdit(function(p) { var n = Object.assign({}, p); if (n[cle]) { delete n[cle] } else { n[cle] = true } return n }) }
                var appliquerNiveau = function(niv) { var n = {}; permNiveau(niv).forEach(function(c) { n[c] = true }); setPermEdit(n) }
                var sauver = async function() {
                  setPermSaving(true)
                  try {
                    await fetch("/api/admin-auth", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "update_user", email: cible.email, nom: cible.nom, role: cible.role, actif: cible.actif, permissions: permEdit }) })
                    await chargerAdminData()
                    setPermPanel(null)
                  } catch (e) { alert("Erreur réseau") }
                  setPermSaving(false)
                }
                return (
                  <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "20px" }} onClick={function() { setPermPanel(null) }}>
                    <div onClick={function(e) { e.stopPropagation() }} style={{ background: "#fff", borderRadius: "12px", padding: "24px", maxWidth: "620px", width: "100%", maxHeight: "85vh", overflow: "auto" }}>
                      <div style={{ fontSize: "15px", fontWeight: "800", color: "#111", marginBottom: "2px" }}>Habilitations — {cible.nom}</div>
                      <div style={{ fontSize: "12px", color: "#888", marginBottom: "14px" }}>{permPanel} · rôle technique « {cible.role} » (inchangé). La suppression reste réservée aux administrateurs.</div>
                      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "16px", alignItems: "center" }}>
                        <span style={{ fontSize: "11px", fontWeight: "700", color: "#888" }}>Raccourcis :</span>
                        {[1, 2, 3, 4].map(function(niv) { return <button key={niv} onClick={function() { appliquerNiveau(niv) }} style={{ fontSize: "12px", padding: "5px 12px", borderRadius: "20px", border: "1px solid #e0ddd6", background: "#fff", cursor: "pointer", fontFamily: "inherit" }}>{"Niveau " + niv}</button> })}
                        <button onClick={function() { setPermEdit({}) }} style={{ fontSize: "12px", padding: "5px 12px", borderRadius: "20px", border: "1px solid #fecaca", color: "#991b1b", background: "#fff", cursor: "pointer", fontFamily: "inherit" }}>Tout retirer</button>
                      </div>
                      {PERM_MODULES.map(function(m) {
                        var caps = PERM_CAPS.filter(function(c) { return c.module === m.cle && c.accordable })
                        if (!caps.length) return null
                        return (
                          <div key={m.cle} style={{ borderTop: "1px solid #f0ede6", padding: "8px 0" }}>
                            <div style={{ fontSize: "12px", fontWeight: "700", color: "#444", marginBottom: "4px" }}>{m.label}</div>
                            <div style={{ display: "flex", gap: "14px", flexWrap: "wrap" }}>
                              {caps.map(function(c) {
                                return (
                                  <label key={c.cle} style={{ fontSize: "12px", color: "#555", display: "inline-flex", alignItems: "center", gap: "5px", cursor: "pointer" }}>
                                    <input type="checkbox" checked={!!permEdit[c.cle]} onChange={function() { toggle(c.cle) }} />
                                    {c.action === "read" ? "Lecture" : c.action === "create" ? "Création" : "Modification"}
                                  </label>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                      <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "18px" }}>
                        <button onClick={function() { setPermPanel(null) }} style={{ fontSize: "13px", padding: "8px 16px", borderRadius: "6px", border: "1px solid #e0ddd6", background: "#fff", cursor: "pointer", fontFamily: "inherit" }}>Annuler</button>
                        <button disabled={permSaving} onClick={sauver} style={{ fontSize: "13px", fontWeight: "700", padding: "8px 18px", borderRadius: "6px", border: "none", background: "#0a2e1a", color: "#fff", cursor: permSaving ? "wait" : "pointer", fontFamily: "inherit" }}>{permSaving ? "…" : "Enregistrer"}</button>
                      </div>
                    </div>
                  </div>
                )
              })()}

              {/* Formulaire ajout utilisateur */}
              <div style={{ backgroundColor: "#f8f7f4", border: "1px solid #e8e6e0", borderRadius: "12px", padding: "24px" }}>
                <h3 style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "16px" }}>Ajouter un utilisateur</h3>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" }}>
                  <div>
                    <label style={lbl}>NOM COMPLET</label>
                    <input type="text" value={formAcces.nom} onChange={function(e) { setFormAcces(function(p) { return Object.assign({}, p, { nom: e.target.value }) }) }} placeholder="Ex: Marie Dupont" style={inp} />
                  </div>
                  <div>
                    <label style={lbl}>ADRESSE EMAIL</label>
                    <input type="email" value={formAcces.email} onChange={function(e) { setFormAcces(function(p) { return Object.assign({}, p, { email: e.target.value }) }) }} placeholder="marie@gse.bj" style={inp} />
                  </div>
                  <div>
                    <label style={lbl}>MOT DE PASSE TEMPORAIRE</label>
                    <input type="password" value={formAcces.password} onChange={function(e) { setFormAcces(function(p) { return Object.assign({}, p, { password: e.target.value }) }) }} placeholder="Min. 6 caractères" style={inp} />
                  </div>
                  <div>
                    <label style={lbl}>RÔLE</label>
                    <select value={formAcces.role} onChange={function(e) { setFormAcces(function(p) { return Object.assign({}, p, { role: e.target.value }) }) }} style={Object.assign({}, inp, { cursor: "pointer" })}>
                      <option value="lecture">Lecture seule</option>
                      <option value="commercial">Commercial — prospection</option>
                      <option value="admin">Administrateur</option>
                    </select>
                  </div>
                </div>
                {accesSaveMsg && <p style={{ fontSize: "12px", color: accesSaveMsg.includes("ajouté") ? "#1a6b38" : "#991b1b", marginBottom: "10px" }}>{accesSaveMsg}</p>}
                <button onClick={async function() {
                  if (!formAcces.email || !formAcces.nom || !formAcces.password) { setAccesSaveMsg("Tous les champs sont requis."); return }
                  setAccesSaving(true); setAccesSaveMsg("")
                  try {
                    const res = await fetch("/api/admin-auth", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "create_user", email: formAcces.email, nom: formAcces.nom, password: formAcces.password, role: formAcces.role }) })
                    const d = await res.json()
                    if (d.ok) {
                      setAccesSaveMsg("Utilisateur ajouté avec succès.")
                      setFormAcces({ email: "", nom: "", role: "lecture", password: "" })
                      chargerAdminData()
                    } else {
                      setAccesSaveMsg(d.error || "Erreur lors de la création.")
                    }
                  } catch(e) { setAccesSaveMsg("Erreur réseau.") }
                  setAccesSaving(false)
                }} disabled={accesSaving} style={{ backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "10px 20px", fontSize: "13px", fontWeight: "700", cursor: accesSaving ? "wait" : "pointer", fontFamily: "inherit", opacity: accesSaving ? 0.7 : 1, marginRight: "10px" }}>
                  {accesSaving ? "Création..." : "Créer l'utilisateur"}
                </button>
                <button onClick={async function() {
                  if (!formAcces.email || !formAcces.nom) { setAccesSaveMsg("Email et nom requis pour inviter."); return }
                  setAccesSaving(true); setAccesSaveMsg("")
                  try {
                    const res = await fetch("/api/admin-auth", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "invite_user", email: formAcces.email, nom: formAcces.nom, role: formAcces.role }) })
                    const d = await res.json()
                    if (d.ok) {
                      setAccesSaveMsg((d.emailEnvoye ? "Invitation envoyée par e-mail. " : "Compte créé. E-mail non parti — ") + "Lien d'activation à transmettre : " + (d.activationLink || "(non généré)"))
                      setFormAcces({ email: "", nom: "", role: "lecture", password: "" })
                      chargerAdminData()
                    } else {
                      setAccesSaveMsg(d.error || "Erreur lors de l'invitation.")
                    }
                  } catch(e) { setAccesSaveMsg("Erreur réseau.") }
                  setAccesSaving(false)
                }} disabled={accesSaving} title="Crée le compte sans mot de passe : l'utilisateur définit le sien via un lien sécurisé." style={{ backgroundColor: "#fff", color: "#0a2e1a", border: "1.5px solid #0a2e1a", borderRadius: "6px", padding: "10px 20px", fontSize: "13px", fontWeight: "700", cursor: accesSaving ? "wait" : "pointer", fontFamily: "inherit", opacity: accesSaving ? 0.7 : 1 }}>
                  Inviter (mot de passe défini par l'invité)
                </button>
              </div>
            </div>
          )}

          {onglet === "acces-clients" && currentUser?.role === "admin" && (() => {
            const fmt = (d) => d ? new Date(d).toLocaleDateString("fr-FR") : "—"
            const q = accesClientsRecherche.trim().toLowerCase()
            const liste = accesClients.filter((c) => {
              if (q) {
                const hay = [c.nom, c.prenom, c.entreprise, c.email].filter(Boolean).join(" ").toLowerCase()
                if (!hay.includes(q)) return false
              }
              if (accesClientsFiltre === "avec_acces") return c.compte_cree
              if (accesClientsFiltre === "sans_acces") return !c.compte_cree
              if (accesClientsFiltre === "actifs") return c.compte_cree && !c.banni && c.derniere_connexion
              if (accesClientsFiltre === "jamais") return c.compte_cree && !c.derniere_connexion
              if (accesClientsFiltre === "desactives") return c.banni
              return true
            })
            const statut = (c) => {
              if (!c.compte_cree) return { txt: "Pas d'accès", bg: "#f8f7f4", fg: "#666", bd: "#e0ddd6" }
              if (c.banni) return { txt: "Désactivé", bg: "#fef2f2", fg: "#991b1b", bd: "#fecaca" }
              if (!c.derniere_connexion) return { txt: "Jamais connecté", bg: "#fffbeb", fg: "#92400e", bd: "#fde68a" }
              return { txt: "Actif", bg: "#f0fdf4", fg: "#1a6b38", bd: "#bbf7d0" }
            }
            const btn = { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }
            const btnDanger = { ...btn, border: "1px solid #fecaca", color: "#991b1b" }
            const btnPrimary = { ...btn, border: "1px solid #0a2e1a", color: "#0a2e1a", fontWeight: "700" }
            return (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "16px" }}>
                <div>
                  <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "4px" }}>🔐 Accès espace client</h2>
                  <p style={{ fontSize: "13px", color: "#888" }}>Gérez les accès de vos clients au portail. Désactiver bloque la connexion sans jamais supprimer les données.</p>
                </div>
                <button onClick={chargerAccesClients} style={{ background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>↻ Actualiser</button>
              </div>

              <div style={{ display: "flex", gap: "10px", marginBottom: "16px", flexWrap: "wrap" }}>
                <input type="text" value={accesClientsRecherche} onChange={(e) => setAccesClientsRecherche(e.target.value)} placeholder="Rechercher un client (nom, entreprise, e-mail)…" style={{ ...inp, flex: "1 1 260px" }} />
                <select value={accesClientsFiltre} onChange={(e) => setAccesClientsFiltre(e.target.value)} style={{ ...inp, cursor: "pointer", flex: "0 0 200px" }}>
                  <option value="tous">Tous les clients</option>
                  <option value="avec_acces">Avec accès</option>
                  <option value="sans_acces">Sans accès</option>
                  <option value="actifs">Actifs</option>
                  <option value="jamais">Jamais connectés</option>
                  <option value="desactives">Désactivés</option>
                </select>
              </div>

              {accesClientMsg && <p style={{ fontSize: "12px", color: accesClientMsg.includes("Erreur") || accesClientMsg.includes("non parti") ? "#991b1b" : "#1a6b38", marginBottom: "12px", wordBreak: "break-all" }}>{accesClientMsg}</p>}

              {accesClientsLoading ? (
                <div style={{ textAlign: "center", padding: "32px", color: "#888", fontSize: "13px" }}>Chargement…</div>
              ) : liste.length === 0 ? (
                <div style={{ textAlign: "center", padding: "32px", backgroundColor: "#f8f7f4", borderRadius: "12px", color: "#888", fontSize: "13px" }}>Aucun client pour ce filtre.</div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                  {liste.map((c) => {
                    const s = statut(c)
                    const busy = accesClientBusy === c.id
                    const nomAff = c.entreprise || [c.prenom, c.nom].filter(Boolean).join(" ") || "Client"
                    return (
                      <div key={c.id} style={{ backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                        <div style={{ minWidth: "200px" }}>
                          <div style={{ fontSize: "14px", fontWeight: "700", color: "#111", marginBottom: "2px" }}>{nomAff}</div>
                          <div style={{ fontSize: "12px", color: "#888" }}>{c.email || "pas d'e-mail"}</div>
                          <div style={{ fontSize: "11px", color: "#aaa", marginTop: "3px" }}>
                            Compte créé : {fmt(c.compte_cree_le)} · Dernière connexion : {fmt(c.derniere_connexion)}
                          </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                          <span style={{ fontSize: "11px", fontWeight: "700", backgroundColor: s.bg, color: s.fg, border: "1px solid " + s.bd, borderRadius: "20px", padding: "3px 10px" }}>{s.txt}</span>
                          {!c.compte_cree && c.email && (
                            <button disabled={busy} onClick={() => actionAccesClient(c.id, "creer_acces", "Créer un accès espace client pour " + nomAff + " ?")} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}>Créer l'accès</button>
                          )}
                          {!c.compte_cree && !c.email && (
                            <span style={{ fontSize: "11px", color: "#aaa" }}>Ajoutez un e-mail à la fiche</span>
                          )}
                          {c.compte_cree && (
                            <>
                              <button disabled={busy} onClick={() => actionAccesClient(c.id, "inviter", "Envoyer / renvoyer l'invitation à " + nomAff + " ?")} style={{ ...btn, opacity: busy ? 0.6 : 1 }}>{c.derniere_connexion ? "Renvoyer invit." : "Inviter"}</button>
                              <button disabled={busy} onClick={() => actionAccesClient(c.id, "reset_mdp", "Envoyer un lien de réinitialisation de mot de passe à " + nomAff + " ?")} style={{ ...btn, opacity: busy ? 0.6 : 1 }}>Réinit. mdp</button>
                              {c.banni ? (
                                <button disabled={busy} onClick={() => actionAccesClient(c.id, "reactiver", "Réactiver l'accès de " + nomAff + " ?")} style={{ ...btnPrimary, opacity: busy ? 0.6 : 1 }}>Réactiver</button>
                              ) : (
                                <button disabled={busy} onClick={() => actionAccesClient(c.id, "desactiver", "Désactiver l'accès de " + nomAff + " ? Il ne pourra plus se connecter. Ses données sont conservées.")} style={{ ...btnDanger, opacity: busy ? 0.6 : 1 }}>Désactiver</button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            )
          })()}

          {onglet === "journal" && currentUser?.role === "admin" && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "24px" }}>
                <div>
                  <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "4px" }}>📋 Journal d'activité</h2>
                  <p style={{ fontSize: "13px", color: "#888" }}>Historique des 100 dernières actions effectuées dans le back-office.</p>
                </div>
                <button onClick={chargerAdminData} style={{ background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" }}>↻ Actualiser</button>
              </div>

              {journalEntries.length === 0 ? (
                <div style={{ textAlign: "center", padding: "48px", backgroundColor: "#f8f7f4", borderRadius: "12px", color: "#888" }}>
                  <div style={{ fontSize: "32px", marginBottom: "12px" }}>📋</div>
                  <div style={{ fontSize: "14px", fontWeight: "600", marginBottom: "6px" }}>Aucune activité enregistrée</div>
                  <div style={{ fontSize: "13px" }}>Les actions des administrateurs apparaîtront ici.</div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  {journalEntries.map(function(entry) {
                    var date = new Date(entry.created_at)
                    var dateStr = date.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" })
                    var heureStr = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                    var actLabel = { pipeline_move: "🔄 Changement d'étape" }[entry.action] || entry.action
                    return (
                      <div key={entry.id} style={{ backgroundColor: "#fff", border: "1px solid #f0ede6", borderRadius: "8px", padding: "12px 16px", display: "flex", gap: "16px", alignItems: "flex-start" }}>
                        <div style={{ flexShrink: 0, textAlign: "right", minWidth: "80px" }}>
                          <div style={{ fontSize: "11px", fontWeight: "700", color: "#555" }}>{dateStr}</div>
                          <div style={{ fontSize: "11px", color: "#aaa" }}>{heureStr}</div>
                        </div>
                        <div style={{ flex: 1, borderLeft: "2px solid #e8e6e0", paddingLeft: "14px" }}>
                          <div style={{ fontSize: "12px", fontWeight: "700", color: "#111", marginBottom: "2px" }}>{actLabel}</div>
                          {entry.details && <div style={{ fontSize: "12px", color: "#666" }}>{entry.details}</div>}
                        </div>
                        <div style={{ flexShrink: 0 }}>
                          <span style={{ fontSize: "11px", backgroundColor: "#f0f8f3", color: "#1a6b38", border: "1px solid #bbf7d0", borderRadius: "20px", padding: "2px 8px" }}>{entry.user_nom || entry.user_email}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {onglet === "stock" && (
            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "24px" }}>
                <div>
                  <h2 style={{ fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "4px" }}>📦 Stock produits</h2>
                  <p style={{ fontSize: "13px", color: "#888" }}>Suivi des niveaux de stock. Les achats continuent de s'enregistrer dans les dépenses comme avant.</p>
                </div>
                {currentUser?.role === "admin" && <button onClick={ouvrirAjoutStock} style={{ backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "8px", padding: "10px 20px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" }}>+ Nouveau produit</button>}
              </div>

              {stockProduits.length === 0 ? (
                <div style={{ textAlign: "center", padding: "48px", backgroundColor: "#f8f7f4", borderRadius: "12px", color: "#888" }}>
                  <div style={{ fontSize: "32px", marginBottom: "12px" }}>📦</div>
                  <div style={{ fontSize: "15px", fontWeight: "600", marginBottom: "6px" }}>Aucun produit en stock</div>
                  <div style={{ fontSize: "13px" }}>Cliquez sur "+ Nouveau produit" pour commencer</div>
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "16px" }}>
                  {stockProduits.map(function(p) {
                    var qte = parseFloat(p.quantite) || 0
                    var seuil = parseFloat(p.seuil_alerte) || 0
                    var statut = qte === 0 ? "rupture" : (seuil > 0 && qte <= seuil ? "bas" : "ok")
                    var couleurStatut = statut === "ok" ? "#1a6b38" : statut === "bas" ? "#b45309" : "#991b1b"
                    var bgStatut = statut === "ok" ? "#f0fdf4" : statut === "bas" ? "#fffbeb" : "#fef2f2"
                    var borderStatut = statut === "ok" ? "#bbf7d0" : statut === "bas" ? "#fde68a" : "#fecaca"
                    var labelStatut = statut === "ok" ? "✅ Stock OK" : statut === "bas" ? "⚠️ Stock bas" : "🚨 Rupture"

                    // Placements chez clients : regrouper les sorties par client
                    var placementsMap = {}
                    stockMouvements.filter(function(mv) {
                      return mv.produit_id === p.id && mv.type === 'sortie' && mv.client_id && mv.clients
                    }).forEach(function(mv) {
                      var cid = mv.client_id
                      var nom = [mv.clients.prenom, mv.clients.nom].filter(Boolean).join(' ') || mv.clients.entreprise || 'Client'
                      if (!placementsMap[cid]) {
                        var cliP = clientsStock.find(function(c) { return c.id === cid })
                        placementsMap[cid] = { nom: nom, qte: 0, etiquettes: [], parc: (cliP && cliP.etiquettes_postes) || '' }
                      }
                      placementsMap[cid].qte += parseFloat(mv.quantite) || 0
                      if (mv.etiquettes) placementsMap[cid].etiquettes.push(mv.etiquettes)
                    })
                    var placements = Object.values(placementsMap).filter(function(pl) { return pl.qte > 0 }).sort(function(a,b){ return b.qte - a.qte })

                    return (
                      <div key={p.id} style={{ backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "12px", padding: "20px", boxShadow: "0 1px 4px rgba(0,0,0,0.05)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "16px" }}>
                          <div style={{ fontSize: "15px", fontWeight: "700", color: "#0a2e1a" }}>{p.nom}</div>
                          <span style={{ fontSize: "10px", fontWeight: "700", backgroundColor: bgStatut, color: couleurStatut, border: "1px solid " + borderStatut, borderRadius: "20px", padding: "3px 9px" }}>{labelStatut}</span>
                        </div>

                        <div style={{ textAlign: "center", padding: "16px 0", borderTop: "1px solid #f0ede6", borderBottom: "1px solid #f0ede6", marginBottom: "16px" }}>
                          <div style={{ fontSize: "36px", fontWeight: "800", color: couleurStatut, lineHeight: 1 }}>{qte % 1 === 0 ? qte : qte.toFixed(2)}</div>
                          <div style={{ fontSize: "12px", color: "#888", marginTop: "4px" }}>{p.unite}</div>
                          {seuil > 0 && <div style={{ fontSize: "11px", color: "#aaa", marginTop: "2px" }}>seuil : {seuil} {p.unite}</div>}
                        </div>

                        {placements.length > 0 && (
                          <div style={{ backgroundColor: "#f8f7f4", borderRadius: "8px", padding: "10px 12px", marginBottom: "12px" }}>
                            <div style={{ fontSize: "10px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "8px" }}>📍 Chez les clients</div>
                            {placements.map(function(pl, idx) {
                              return (
                                <div key={idx} style={{ marginBottom: idx < placements.length - 1 ? "6px" : 0 }}>
                                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "12px", color: "#444" }}>
                                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "65%" }}>{pl.nom}</span>
                                    <span style={{ fontWeight: "700", color: "#0a2e1a", whiteSpace: "nowrap" }}>{pl.qte % 1 === 0 ? pl.qte : pl.qte.toFixed(2)} {p.unite}</span>
                                  </div>
                                  {(pl.parc || pl.etiquettes.length > 0) && <div style={{ fontSize: "10px", color: "#888", marginTop: "1px" }}>🏷 N° {pl.parc || pl.etiquettes.join(', ')}</div>}
                                </div>
                              )
                            })}
                          </div>
                        )}

                        {currentUser?.role === "admin" && (<>
                        <div style={{ display: "flex", gap: "6px", marginBottom: "10px" }}>
                          <button onClick={function() { ouvrirMouvementStock(p, "entree") }} style={{ flex: 1, backgroundColor: "#f0fdf4", border: "1px solid #bbf7d0", color: "#1a6b38", borderRadius: "6px", padding: "8px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }}>➕ Entrée</button>
                          <button onClick={function() { ouvrirMouvementStock(p, "sortie") }} style={{ flex: 1, backgroundColor: "#fef2f2", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "8px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }}>➖ Sortie</button>
                        </div>
                        <div style={{ display: "flex", gap: "6px" }}>
                          <button onClick={function() { ouvrirEditStock(p) }} style={{ flex: 1, background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "7px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>✏️ Modifier</button>
                          <button onClick={function() { supprimerStockProduit(p.id) }} style={{ background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "7px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>🗑</button>
                        </div>
                        </>)}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

        </div>
      </div>
    </main>
  )
}

// ══════════════════════════════════════════════════
// COMPOSANT SECTION CLIENTS & DEVIS · VERSION COMPLÈTE
// ══════════════════════════════════════════════════
function SectionClientsDevis({ db, agrement, vueInitiale, canWrite, vuesAutorisees }) {
  // Habilitations : vuesAutorisees == null => accès complet (admin/lecture) ;
  // sinon liste blanche des sous-vues consultables (commercial habilité).
  const vueAutorisee = function(v) { return vuesAutorisees == null || vuesAutorisees.indexOf(v) !== -1 }
  // Vue initiale sûre : la demandée si permise, sinon la 1re autorisée.
  const _vueDepart = (vuesAutorisees == null || vuesAutorisees.indexOf(vueInitiale) !== -1)
    ? (vueInitiale || "devis")
    : (vuesAutorisees[0] || "clients")
  // P2 : masque les actions d'ÉCRITURE pour le rôle "lecture" (défense en profondeur ;
  // le serveur refuse déjà toute écriture en 403). canWrite indéfini => affiché (admin).
  const roHide = canWrite === false ? { display: "none" } : null
  // Helper d'auth local : ce composant reçoit `db` en prop ; le authHeaders du
  // composant Admin n'est PAS dans sa portée (d'où "authHeaders is not defined").
  async function authHeaders() {
    const { data: { session } } = await db.auth.getSession()
    return { "Content-Type": "application/json", "Authorization": "Bearer " + (session?.access_token || "") }
  }
  const [vue, setVue] = React.useState(_vueDepart)
  // ── Circuit de soumission des dépenses (workflow DG) ──
  const [mesDepenses, setMesDepenses] = React.useState(null)
  const [depValider, setDepValider] = React.useState(null)
  const [depValiderCount, setDepValiderCount] = React.useState(0)
  const DEP_SOUM_VIDE = { categorie_soumission: "intervention", categorie: "transport", libelle: "", montant: "", date: new Date().toISOString().slice(0, 10), personnel_id: "", personnel_ids: [], devis_id: "", fournisseur: "", justificatif_path: "" }
  const [soumForm, setSoumForm] = React.useState(null)       // null = fermé ; objet = formulaire ouvert
  const [soumBusy, setSoumBusy] = React.useState(false)
  const [soumMsg, setSoumMsg] = React.useState("")
  async function chargerMesDepenses() {
    try { var r = await fetch("/api/depenses?action=get_mes_depenses", { headers: await authHeaders() }); var d = await r.json(); if (r.ok) setMesDepenses(d.depenses || []) } catch (e) {}
  }
  async function chargerAValider() {
    try { var r = await fetch("/api/depenses?action=get_depenses_a_valider", { headers: await authHeaders() }); var d = await r.json(); if (r.ok) setDepValider(d.depenses || []) } catch (e) {}
  }
  async function chargerCountAValider() {
    try { var r = await fetch("/api/depenses?action=count_a_valider", { headers: await authHeaders() }); var d = await r.json(); if (r.ok) setDepValiderCount(d.count || 0) } catch (e) {}
  }
  React.useEffect(function() {
    if (vue === "mes-depenses" && mesDepenses == null) chargerMesDepenses()
    if (vue === "depenses-validation") chargerAValider()
  }, [vue])
  React.useEffect(function() { if (canWrite !== false) chargerCountAValider() }, [])
  async function soumettreDepense(brouillon) {
    if (!soumForm) return
    var montant = parseFloat(soumForm.montant) || 0
    if (!brouillon && montant <= 0) { setSoumMsg("Montant requis pour soumettre."); return }
    setSoumBusy(true); setSoumMsg("")
    try {
      var payload = Object.assign({}, soumForm, { montant: montant, statut: brouillon ? "brouillon" : "soumise" })
      var action = soumForm.id ? "update_ma_depense" : "submit_depense"
      var r = await fetch("/api/depenses", { method: "POST", headers: await authHeaders(), body: JSON.stringify(Object.assign({ action: action }, payload)) })
      var d = await r.json()
      if (!r.ok) { setSoumMsg(d.error || "Erreur."); setSoumBusy(false); return }
      setSoumForm(null); await chargerMesDepenses()
      setSoumMsg(brouillon ? "Brouillon enregistré." : "Dépense soumise au DG.")
    } catch (e) { setSoumMsg("Erreur réseau.") }
    setSoumBusy(false)
  }
  async function deciderDepense(id, decision) {
    var motif = ""
    if (decision === "rejeter" || decision === "corriger") { motif = window.prompt(decision === "rejeter" ? "Motif du rejet :" : "Que doit corriger le soumetteur ?") || ""; if (!motif.trim()) return }
    try {
      var r = await fetch("/api/depenses", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "decider_depense", id: id, decision: decision, motif: motif }) })
      var d = await r.json()
      if (!r.ok) { setMsg(d.error || "Erreur décision."); return }
      await chargerAValider(); await chargerCountAValider()
      setMsg(decision === "valider" ? "Dépense validée et comptabilisée." : decision === "rejeter" ? "Dépense rejetée." : "Correction demandée.")
    } catch (e) { setMsg("Erreur réseau.") }
  }
  // ── Suivi des boîtes d'appâtage ──
  const [appatageList, setAppatageList] = React.useState(null)
  const [appatageFiltre, setAppatageFiltre] = React.useState({ statut: "ouverts", echeance: "tous" })
  const [appatageDetail, setAppatageDetail] = React.useState(null)   // { suivi, evenements }
  const [appatageForm, setAppatageForm] = React.useState(null)       // { mode, ... }
  const [appatageBusy, setAppatageBusy] = React.useState(false)
  const APP_STATUT_LBL = { en_cours: "En cours", recuperation_partielle: "Récup. partielle", cloture: "Clôturé", conserve_client: "Conservé client", prolonge: "Prolongé" }
  const APP_ALERTE_LBL = { retard: "En retard", aujourdhui: "Aujourd'hui", proche: "Imminent", a_venir: "À venir", effectuee: "Fait", sans_date: "—" }
  const APP_ALERTE_COL = { retard: ["#fbeaf0", "#991b1b"], aujourdhui: ["#fff0c4", "#8a6d1b"], proche: ["#fde9d6", "#9a4a06"], a_venir: ["#eef2f6", "#555"], effectuee: ["#e1f5ee", "#04342c"], sans_date: ["#eee", "#777"] }
  async function chargerAppatage() {
    try { var r = await fetch("/api/appatage?action=get_appatage_list", { headers: await authHeaders() }); var d = await r.json(); if (r.ok) setAppatageList(d.suivis || []) } catch (e) {}
  }
  async function ouvrirDetailAppatage(id) {
    try { var r = await fetch("/api/appatage?action=get_appatage_detail&id=" + encodeURIComponent(id), { headers: await authHeaders() }); var d = await r.json(); if (r.ok) setAppatageDetail({ suivi: d.suivi, evenements: d.evenements || [] }) } catch (e) {}
  }
  React.useEffect(function() { if (vue === "appatage" && appatageList == null) chargerAppatage() }, [vue])
  async function actionAppatage(payload, okMsg) {
    setAppatageBusy(true)
    try {
      var r = await fetch("/api/appatage", { method: "POST", headers: await authHeaders(), body: JSON.stringify(payload) })
      var d = await r.json()
      if (!r.ok) { setMsg(d.error || "Erreur."); setAppatageBusy(false); return false }
      await chargerAppatage()
      if (appatageDetail && payload.id) await ouvrirDetailAppatage(payload.id)
      setAppatageForm(null); setMsg(okMsg || "Enregistré.")
      setAppatageBusy(false); return true
    } catch (e) { setMsg("Erreur réseau."); setAppatageBusy(false); return false }
  }
  async function voirJustificatif(id) {
    try { var r = await fetch("/api/depenses", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "justificatif_url", id: id }) }); var d = await r.json(); if (r.ok && d.url) window.open(d.url, "_blank"); else setMsg(d.error || "Aucun justificatif.") } catch (e) {}
  }
  // Segment actif du CRM : « tous » (défaut, vue globale), « particulier » ou
  // « entreprise ». Filtre toutes les vues (clients, finances, analyse, pipeline…).
  const [segmentCRM, setSegmentCRM] = React.useState("tous")
  const [devisList, setDevisList] = React.useState([])
  const [clients, setClients] = React.useState([])
  const [clientsLoaded, setClientsLoaded] = React.useState(false)
  const [rechercheClient, setRechercheClient] = React.useState("")
  const [pageClients, setPageClients] = React.useState(1)
  const [pageSizeClients, setPageSizeClients] = React.useState(25)
  // Phase 3 Inc.3 : filtre de la liste CRM par statut de cycle de vie (affichage seul).
  const [filtreStatut, setFiltreStatut] = React.useState("tous")
  // Phase 3 Inc.4A : pilotage du portefeuille (lecture seule).
  const [piloData, setPiloData] = React.useState(null)
  const [piloLoading, setPiloLoading] = React.useState(false)
  const [piloErr, setPiloErr] = React.useState("")
  const [piloPeriode, setPiloPeriode] = React.useState("mois")
  const [piloDebut, setPiloDebut] = React.useState("")
  const [piloFin, setPiloFin] = React.useState("")
  const [piloInclureTest, setPiloInclureTest] = React.useState(false)
  // Phase 3 Inc.4B : suggestions de révision de statut (live-only, intégrées au portefeuille).
  const [sugData, setSugData] = React.useState(null)
  const [sugLoading, setSugLoading] = React.useState(false)
  const [sugErr, setSugErr] = React.useState("")
  const [sugSaving, setSugSaving] = React.useState(null) // client_id en cours de validation
  const [loading, setLoading] = React.useState(true)
  const [msg, setMsg] = React.useState("")
  const [filtre, setFiltre] = React.useState("tous")

  const [validating, setValidating] = React.useState(null)
  const [savingDevis, setSavingDevis] = React.useState(false)
  const [certModal, setCertModal] = React.useState(null)
  const [certForm, setCertForm] = React.useState({})
  const [certSaving, setCertSaving] = React.useState(false)
  const [perduModal, setPerduModal] = React.useState(null)
  const [perduMotif, setPerduMotif] = React.useState("")
  const [pipeCompact, setPipeCompact] = React.useState(false)
  const [pipeOpen, setPipeOpen] = React.useState({})
  const [ficheModal, setFicheModal] = React.useState(null)
  const [ficheForm, setFicheForm] = React.useState({})
  const [savingFiche, setSavingFiche] = React.useState(false)
  const [certsList, setCertsList] = React.useState([])
  const [fichesList, setFichesList] = React.useState([])
  // Médias terrain d'une fiche (URLs signées), chargés à la demande : { ficheId: [{path,type,url}] }
  const [ficheMedias, setFicheMedias] = React.useState({})
  const [contratsList, setContratsList] = React.useState([])
  const [contratOuvert, setContratOuvert] = React.useState({})
  const [contratFiltreStatut, setContratFiltreStatut] = React.useState("tous")
  const [afficheForm, setAfficheForm] = React.useState({ nom: "", lieu: "" })
  const [rapportsVisite, setRapportsVisite] = React.useState([])
  const [rapportsInterv, setRapportsInterv] = React.useState([])
  const [rapportVisiteModal, setRapportVisiteModal] = React.useState(null)
  const [rapportVisiteForm, setRapportVisiteForm] = React.useState({})
  const [savingRapportVisite, setSavingRapportVisite] = React.useState(false)
  const [uploadingPhotoVisite, setUploadingPhotoVisite] = React.useState(false)
  const [audiosVisite, setAudiosVisite] = React.useState([])
  const [uploadingAudioVisite, setUploadingAudioVisite] = React.useState(false)
  const [rapportIntervModal, setRapportIntervModal] = React.useState(null)
  const [rapportIntervForm, setRapportIntervForm] = React.useState({})
  const [savingRapportInterv, setSavingRapportInterv] = React.useState(false)
  const [uploadingPhotoInterv, setUploadingPhotoInterv] = React.useState(false)
  const [audiosInterv, setAudiosInterv] = React.useState([])
  const [uploadingAudioInterv, setUploadingAudioInterv] = React.useState(false)
  const [extractingFramesVisite, setExtractingFramesVisite] = React.useState(null)
  const [extractingFramesInterv, setExtractingFramesInterv] = React.useState(null)
  const [videosVisite, setVideosVisite] = React.useState([])
  const [videosInterv, setVideosInterv] = React.useState([])
  const [generatingRapportVisite, setGeneratingRapportVisite] = React.useState(false)
  const [rapportVisitePhase, setRapportVisitePhase] = React.useState('saisie')
  const [rapportVisiteErreurIA, setRapportVisiteErreurIA] = React.useState(null)
  const [generatingRapportInterv, setGeneratingRapportInterv] = React.useState(false)
  const [rapportIntervPhase, setRapportIntervPhase] = React.useState('saisie')
  const [rapportIntervErreurIA, setRapportIntervErreurIA] = React.useState(null)
  const [interventionsList, setInterventionsList] = React.useState([])
  const [personnelAdmin, setPersonnelAdmin] = React.useState([])
  const [meteoData, setMeteoData] = React.useState(null)
  const [loadingMeteo, setLoadingMeteo] = React.useState(false)
  const [filtreDoc, setFiltreDoc] = React.useState("tous")
  const [contratModal, setContratModal] = React.useState(null)
  const [contratForm, setContratForm] = React.useState({ typeEtablissement: "", demandeClient: "trimestriel sur un an", notes: "" })
  const [contratAnalyse, setContratAnalyse] = React.useState(null)
  const [contratRapport, setContratRapport] = React.useState(null)
  const [offreChoisie, setOffreChoisie] = React.useState(null)
  const [signForm, setSignForm] = React.useState({})
  const [signEnCours, setSignEnCours] = React.useState(null)
  const [contratQuestions, setContratQuestions] = React.useState(null)
  const [contratReponses, setContratReponses] = React.useState({})
  const [finData, setFinData] = React.useState(null)
  const [finLoading, setFinLoading] = React.useState(false)
  const [depModal, setDepModal] = React.useState(false)
  const [depForm, setDepForm] = React.useState({ categorie: "autre", libelle: "", montant: "", date: "" })
  // Filtres de la vue Finances « Dépenses par affaire »
  const [depAffSearch, setDepAffSearch] = React.useState("")
  const [depAffNature, setDepAffNature] = React.useState("tous")   // tous | charge | invest
  const [depAffCat, setDepAffCat] = React.useState("toutes")
  const [depAffFrom, setDepAffFrom] = React.useState("")
  const [depAffTo, setDepAffTo] = React.useState("")
  const [chargeForm, setChargeForm] = React.useState({ libelle: "", montant: "", dateDebut: "", dateFin: "" })
  const [depSaving, setDepSaving] = React.useState(false)
  const [depErr, setDepErr] = React.useState("")
  const [objectifs, setObjectifs] = React.useState({ arrEnt: 0, arrPart: 0, ponctEnt: 0, ponctPart: 0 })
  const [objModal, setObjModal] = React.useState(false)
  const [objForm, setObjForm] = React.useState({ arrEnt: "", arrPart: "", ponctEnt: "", ponctPart: "" })
  const [objSaving, setObjSaving] = React.useState(false)
  React.useEffect(function() {
    if ((vue === "finances" || vue === "analyse" || vue === "prospection" || vue === "execution") && !finData && !finLoading) chargerFinances()
    if (vue === "analyse") chargerLeadsTraites()   // pour l'encart « Leads perdus »
    if (vue === "portefeuille" && !piloData && !piloLoading) chargerPilotage()
    if (vue === "portefeuille" && !sugData && !sugLoading) chargerSuggestions()
    if (vue === "portefeuille" && !perfData) chargerPerf()
    if ((vue === "clients" || vue === "devis-client") && relancesGlob == null) chargerRelancesGlob()
    // Inc.6A : centre « À faire » — réutilise les loaders existants (aucune nouvelle API).
    if (vue === "centre" && relancesGlob == null) chargerRelancesGlob()
    if (vue === "centre" && !sugData && !sugLoading) chargerSuggestions()
  }, [vue])
  React.useEffect(function() {
    db.from("parametres").select("valeur").eq("cle", "objectifs").maybeSingle().then(function(res) {
      if (res && res.data && res.data.valeur) {
        try { var o = JSON.parse(res.data.valeur); setObjectifs({ arrEnt: o.arrEnt || 0, arrPart: o.arrPart || 0, ponctEnt: o.ponctEnt || 0, ponctPart: o.ponctPart || 0 }) } catch (e) {}
      }
    }).catch(function() {})
  }, [])
  const [analysingContrat, setAnalysingContrat] = React.useState(false)
  const [contratErreur, setContratErreur] = React.useState(null)
  const [editingDevis, setEditingDevis] = React.useState(null)
  const [showNouveauDevis, setShowNouveauDevis] = React.useState(false)
  const [nouveauDevisPresta, setNouveauDevisPresta] = React.useState([])
  const COND_PAIEMENT_DEFAUT = "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention."
  const [formDevis, setFormDevis] = React.useState({ clientId: "", prenom: "", nom: "", email: "", telephone: "", entreprise: "", etabNom: "", etabIfu: "", etabRccm: "", etabAdresse: "", prestation: "", prestations: [], lignes: [{ prestation: "", secteur: "", superficie: "", prixM2: "" }], superficie: "", prixM2: "", prixParPrestation: {}, superficieParPrestation: {}, description: "", montantBrut: "", remise: "", remiseType: "pct", modeTransmission: "email", pctAcompte: "60", conditionsPaiement: "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention." })
  const [showFormClient, setShowFormClient] = React.useState(false)
  const [editingClient, setEditingClient] = React.useState(null)
  const [submittingClient, setSubmittingClient] = React.useState(false)
  const [clientDetail, setClientDetail] = React.useState(null)
  // Phase 2 : établissements/sites (entités de premier rang) du client ouvert.
  const [sites, setSites] = React.useState([])
  const [sitesLoading, setSitesLoading] = React.useState(false)
  const [siteModal, setSiteModal] = React.useState(null)
  const [siteForm, setSiteForm] = React.useState({})
  const [siteSaving, setSiteSaving] = React.useState(false)
  // Phase 3 : statut de cycle de vie du client ouvert + historique des changements.
  const [statutClient, setStatutClient] = React.useState(null)
  const [statutHist, setStatutHist] = React.useState([])
  const [statutLoading, setStatutLoading] = React.useState(false)
  const [statutSaving, setStatutSaving] = React.useState(false)
  // Phase 3 Inc.5 : journal d'interactions & relances du client ouvert + relances globales (compteur).
  const [interClient, setInterClient] = React.useState([])
  const [interLoading, setInterLoading] = React.useState(false)
  const [interForm, setInterForm] = React.useState({ type: "appel", note: "", prochaine_relance: "" })
  const [interSaving, setInterSaving] = React.useState(false)
  const [relancesGlob, setRelancesGlob] = React.useState(null)
  // Phase 3 Inc.6A : filtre de fenêtre du centre « À faire » (7/30/90 j).
  const [centreFiltre, setCentreFiltre] = React.useState(90)
  // Phase 3 Inc.6C-1 : données de performance commerciale collective (lecture seule).
  const [perfData, setPerfData] = React.useState(null)
  const [formClient, setFormClient] = React.useState({ prenom: "", nom: "", email: "", telephone: "", entreprise: "", adresse: "", bilingue: false, etiquettes_postes: "" })
  // Historique (journal Phase 2) des devis du client ouvert : chargé à l'ouverture
  // de la fiche, affiché par dossier dans renderDossier.
  const [journalDossier, setJournalDossier] = React.useState([])
  React.useEffect(function() {
    if (!clientDetail) { setJournalDossier([]); return }
    var ids = devisList.filter(function(d) { return d.client_id === clientDetail.id }).map(function(d) { return d.id })
    if (!ids.length) { setJournalDossier([]); return }
    var annule = false
    ;(async function() {
      try {
        var sess = await db.auth.getSession()
        var token = (sess.data.session && sess.data.session.access_token) || ""
        var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "get_journal", devisIds: ids }) })
        var j = await res.json()
        if (!annule) setJournalDossier((j && j.entries) || [])
      } catch (e) {}
    })()
    return function() { annule = true }
  }, [clientDetail && clientDetail.id])
  // Phase 2 : (re)charger les établissements à l'ouverture d'une fiche client.
  React.useEffect(function() {
    chargerSites(clientDetail && clientDetail.id)
    chargerStatut(clientDetail && clientDetail.id)
    chargerInteractions(clientDetail && clientDetail.id)
  }, [clientDetail && clientDetail.id])
  const [pipelineExpanded, setPipelineExpanded] = React.useState(null)
  const [leads, setLeads] = React.useState([])
  const [leadsTraites, setLeadsTraites] = React.useState([])
  const [showTraites, setShowTraites] = React.useState(false)
  const [leadEnConversion, setLeadEnConversion] = React.useState(null)

  const STATUTS = {
    brouillon: { label: "Brouillon", c: "#92400e", bg: "#fef3c7" },
    envoye: { label: "Envoyé", c: "#1e40af", bg: "#dbeafe" },
    accepte: { label: "Accepté", c: "#065f46", bg: "#d1fae5" },
    modification_demandee: { label: "Modif. demandée", c: "#7c3aed", bg: "#ede9fe" },
    en_cours: { label: "En cours", c: "#0f766e", bg: "#ccfbf1" },
    termine: { label: "Terminé", c: "#1f2937", bg: "#f3f4f6" },
    annule: { label: "Annulé", c: "#991b1b", bg: "#fee2e2" }
  }
  // Prestations = catégories d'activité GSE (alignées sur la fiche technicien TYPES_PRESTA) ; la cible précise (cafards, rats, termites, moustiques…) se saisit dans le détail de chaque ligne.
  const PRESTATIONS = ["Désinsectisation", "Désinfection", "Dératisation", "Fumigation", "Traitement phytosanitaire espaces verts"]

  function ligneVide() { return { prestation: "", secteur: "", superficie: "", prixM2: "", forfait: "" } }

  // Montant d'une ligne : un forfait saisi prime sur le calcul surface × prix/m².
  function montantLigne(l) {
    var f = parseFloat(l.forfait) || 0
    if (f > 0) return Math.round(f)
    var s = parseFloat(l.superficie) || 0
    var p = parseFloat(l.prixM2) || 0
    return (s && p) ? Math.round(s * p) : 0
  }

  // Rétrocompat : reconstruit les lignes d'un devis. Si d.lignes existe → l'utilise ;
  // sinon reconstruit depuis l'ancien format (prestation + maps par prestation).
  function lignesFromDevis(d) {
    if (Array.isArray(d.lignes) && d.lignes.length > 0) {
      return d.lignes.map(function(l) {
        return { prestation: l.prestation || "", secteur: l.secteur || "", superficie: l.superficie != null ? String(l.superficie) : "", prixM2: l.prix_m2 != null ? String(l.prix_m2) : "", forfait: l.forfait != null && l.forfait !== 0 ? String(l.forfait) : "" }
      })
    }
    var ppp = d.prix_par_prestation || d.prixParPrestation || {}
    var spp = d.superficie_par_prestation || d.superficieParPrestation || {}
    var types = d.prestation ? String(d.prestation).split(" + ").map(function(p) { return p.trim() }).filter(Boolean) : []
    if (types.length === 0) return [ligneVide()]
    return types.map(function(p) {
      return { prestation: p, secteur: "", superficie: spp[p] != null ? String(spp[p]) : "", prixM2: ppp[p] != null ? String(ppp[p]) : "" }
    })
  }

  function resumePrestations(lignes) {
    var seen = []
    ;(lignes || []).forEach(function(l) { if (l.prestation && seen.indexOf(l.prestation) === -1) seen.push(l.prestation) })
    return seen.join(" + ")
  }

  function totalLignes(lignes) {
    return (lignes || []).reduce(function(s, x) { return s + montantLigne(x) }, 0)
  }

  // Prix de base d'un devis. Dès qu'il y a des lignes chiffrées, ELLES font foi :
  // `montantBrut` n'est qu'une saisie manuelle de secours (aucune ligne chiffrée).
  // Sans cette règle, `montantBrut` pouvait rester figé sur une ancienne valeur
  // (ex. le montant net d'une version précédente du devis, chargé par
  // ouvrirEditionDevis) pendant que les lignes affichaient un autre total : le
  // client était facturé sur l'ancien montant, plus bas que les prestations.
  function baseDevis(form) {
    var t = totalLignes(form.lignes)
    return t > 0 ? t : (parseFloat(form.montantBrut) || 0)
  }

  // ── Pipeline : parcours client piloté par le champ `devis.etape` ───────────
  var ETAPES = [
    { id: "prospect",     label: "📞 Prospect",     lane: "commercial" },
    { id: "devis",        label: "📄 Devis envoyé", lane: "commercial" },
    { id: "relance",      label: "🔔 Relance",      lane: "commercial" },
    { id: "converti",     label: "✅ Converti",      lane: "commercial" },
    { id: "visite",       label: "🔍 Visite",       lane: "execution" },
    { id: "intervention", label: "🔧 Intervention", lane: "execution" },
    { id: "certificat",   label: "📋 Certificat",   lane: "execution" },
    { id: "encaissement", label: "💳 Encaissement", lane: "execution" },
    { id: "cloture",      label: "🏁 Clôturé",      lane: "execution" }
  ]
  var ETAPE_IDS = ETAPES.map(function(x) { return x.id })
  var ETAPE_PERDU = { id: "perdu", label: "❌ Perdu" }
  var ETAPE_LABEL = {}
  ETAPES.concat([ETAPE_PERDU]).forEach(function(e) { ETAPE_LABEL[e.id] = e.label })
  var ETAPE_CRM = { prospect: "contact", devis: "devis", relance: "relance", converti: "converti", visite: "converti", intervention: "converti", certificat: "converti", encaissement: "converti", cloture: "converti", perdu: "echec" }
  var PROCHAINE_ETAPE = { prospect: "devis", devis: "converti", relance: "converti", converti: "visite", visite: "intervention", intervention: "certificat", certificat: "encaissement", encaissement: "cloture" }
  // Libellé du bouton principal = verbe métier de l'action suivante (ChatGPT §20).
  var ACTION_LABEL = { prospect: "→ Faire le devis", devis: "✓ Marquer gagné", relance: "✓ Marquer gagné", converti: "📅 Planifier la visite", visite: "🔧 Démarrer l'intervention", intervention: "📋 Générer le certificat", certificat: "💳 Encaisser", encaissement: "🏁 Clôturer" }
  // Motifs de perte d'un prospect (choix rapide au passage en « Perdu »).
  var MOTIFS_PERTE = ["Pas de retour du client", "Client injoignable", "Prix jugé trop élevé", "Choix d'un concurrent", "Le client s'en est chargé lui-même", "Budget insuffisant / reporté", "Besoin annulé", "Hors zone / non desservie", "Autre"]

  // Filet : étape par défaut d'un devis sans `etape` stocké (rétrocompat).
  function etapeParDefaut(crmStatut) {
    if (crmStatut === "echec") return "perdu"
    if (crmStatut === "devis") return "devis"
    if (crmStatut === "attente" || crmStatut === "relance") return "relance"
    if (crmStatut === "converti" || crmStatut === "termine") return "converti"
    return "prospect"
  }

  // Étape déduite d'un parcours d'exécution (utilisée par saveParcours).
  // Le mapping suit l'ancienne logique colUnifiee (facture.done → intervention).
  function etapeFromParcours(parcours) {
    var p = parcours || {}
    if (p.encaissement && p.encaissement.done) return "cloture"
    if (p.intervention && p.intervention.done) return "certificat"
    if (p.facture && p.facture.done) return "intervention"
    if (p.visite && p.visite.done) return "visite"
    return null
  }

  // Parcours cumulé cohérent pour une étape d'exécution (déplacement manuel).
  // Seul `encaissement.done` (= payé) est critique : lu par les Finances.
  function parcoursForEtape(etape) {
    var idx = ETAPE_IDS.indexOf(etape)
    var p = {}
    if (idx >= 4) p.visite = { done: true }
    if (idx >= 5) p.facture = { done: true }
    if (idx >= 6) p.intervention = { done: true }
    if (idx >= 8) p.encaissement = { done: true, date: new Date().toISOString().split("T")[0] }
    return p
  }

  const inp = { width: "100%", padding: "10px 12px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "14px", fontFamily: "inherit", boxSizing: "border-box" }
  const lbl = { display: "block", fontSize: "11px", fontWeight: "700", color: "#888", marginBottom: "6px", textTransform: "uppercase" }

  // Au montage : on déclenche d'abord l'expiration serveur (get_clients la lance),
  // puis on charge les listes · ainsi devisList reflète les affaires expirées.
  React.useEffect(function() {
    (async function() {
      try {
        var s = await db.auth.getSession()
        var t = (s.data.session && s.data.session.access_token) || ""
        // Peupler les clients dès ce premier appel (sert les compteurs d'encarts
        // segment en tête) au lieu de jeter la réponse : évite le flash « 0 client ».
        var r = await fetch("/api/crm-data?action=get_clients", { headers: { "Authorization": "Bearer " + t } })
        var j = await r.json()
        if (j && j.clients) { setClients(j.clients); setClientsLoaded(true) }
      } catch (e) {}
      charger()
    })()
  }, [])

  async function charger() {
    setLoading(true)
    const [{ data: devis }, { data: cls }, { data: certs }, { data: fiches }, { data: rVisite }, { data: rInterv }, { data: intervs }, { data: contrats }, { data: perso }] = await Promise.all([
      db.from("devis").select("*, clients(id, nom, prenom, entreprise, email, telephone, ifu, rccm, adresse, type_client)").order("created_at", { ascending: false }),
      Promise.resolve({ data: [] }),
      db.from("certificats").select("*").order("created_at", { ascending: false }),
      db.from("fiches_passage").select("*").order("created_at", { ascending: false }),
      db.from("rapports_visite").select("*").order("created_at", { ascending: false }),
      db.from("rapports_intervention").select("*").order("created_at", { ascending: false }),
      // Colonnes OPÉRATIONNELLES uniquement : les montants (prestataire/dû/payé) sont
      // réservés au périmètre finances (RLS colonne 20261219120000) et chargés à part via
      // l'API finances pour les utilisateurs autorisés (cf. merge plus bas).
      db.from("interventions").select("id, devis_id, personnel_id, personnel_ids, date_intervention, heure_debut, statut, client_nom, adresse, notes, type_passage, date_facture, date_paiement, fiche_token, fiche_remplie_at, fiche_draft, created_at, personnel(id,nom,prenom)").order("date_intervention"),
      db.from("contrats").select("*").order("created_at", { ascending: false }),
      db.from("personnel").select("id, nom, prenom, poste").order("nom"),
    ])
    setDevisList(devis || [])
    // Ne pas écraser les clients ici : `cls` est toujours vide (chargés via l'API
    // get_clients, préchargée au mount + rechargée plus bas). Les blanchir ferait
    // clignoter les compteurs d'encarts à « 0 » pendant le chargement.
    setCertsList(certs || [])
    setFichesList(fiches || [])
    setRapportsVisite(rVisite || [])
    setRapportsInterv(rInterv || [])
    setInterventionsList(intervs || [])
    setContratsList(contrats || [])
    setPersonnelAdmin((perso || []).map(function(p) { return { id: p.id, nom: [p.prenom, p.nom].filter(Boolean).join(' '), poste: p.poste || '' } }))
    setLoading(false)
    db.auth.getSession().then(function(res) {
      var token = (res.data.session && res.data.session.access_token) || ''
      return Promise.all([
        fetch("/api/crm-data?action=get_leads", { headers: { "Authorization": "Bearer " + token } }).then(function(r) { return r.json() }),
        fetch("/api/crm-data?action=get_clients", { headers: { "Authorization": "Bearer " + token } }).then(function(r) { return r.json() }),
        // Montants financiers des interventions : API réservée read:finances. 403 pour un
        // commercial sans finances -> on ne fusionne rien (montants absents, pas d'erreur).
        fetch("/api/crm-data?action=get_interventions_finance", { headers: { "Authorization": "Bearer " + token } }).then(function(r) { return r.ok ? r.json() : { interventions: [] } }).catch(function() { return { interventions: [] } }),
      ])
    }).then(function(results) {
      setLeads(results[0].leads || [])
      setClients(results[1].clients || [])
      setClientsLoaded(true)
      var fin = (results[2] && results[2].interventions) || []
      if (fin.length) {
        var byId = {}; fin.forEach(function(f) { byId[f.id] = f })
        // Réintègre les montants dans la liste d'interventions pour les vues financières
        // (frise d'encaissement, statut de paiement des contrats). Sans finances : inchangé.
        setInterventionsList(function(prev) {
          return (prev || []).map(function(i) {
            var m = byId[i.id]
            return m ? Object.assign({}, i, { montant_prestataire: m.montant_prestataire, montant_du: m.montant_du, montant_paye: m.montant_paye }) : i
          })
        })
      }
    }).catch(function() {})
  }

  // Génère le PDF du contrat (ouvre un onglet) et recharge la liste : l'insertion
  // dans `contrats` se fait côté serveur pendant le rendu, donc sans ce reload le
  // contrat n'apparaissait nulle part tant qu'on ne cliquait pas « Recharger ».
  // ponytail: délai fixe 3s, largement suffisant pour une insertion d'1 ligne ;
  // remplacer par un vrai signal serveur seulement si l'insert devient plus lent.
  async function ouvrirContrat(url) {
    // Fenêtre ouverte SYNCHRONE (dans le geste de clic, sinon bloquée par le
    // navigateur), puis on fait signer la query (POST authentifié) avant de
    // poser l'URL signée : le GET public exige désormais exp + sig valides.
    var win = window.open("", "_blank")
    try {
      var qs = url.split("?")[1] || ""
      var res = await fetch("/api/generate-contract", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ query: qs }) })
      var d = await res.json()
      if (!res.ok || !d.sig) { if (win) win.close(); setMsg("Erreur: " + ((d && d.error) || "signature du contrat")); return }
      var full = url + "&exp=" + encodeURIComponent(d.exp) + "&sig=" + encodeURIComponent(d.sig)
      if (win) win.location = full; else window.open(full, "_blank")
    } catch (e) { if (win) win.close(); setMsg("Erreur réseau: " + e.message); return }
    setTimeout(function() { charger() }, 3000)
  }

  async function saveParcours(devisId, newParcours) {
    // Si l'étape « Encaissement » vient de basculer, refléter le paiement dans les Finances :
    // encaissement fait → paiements_recus = montant facturé ; annulé → 0.
    var d = devisList.find(function(x) { return x.id === devisId }) || {}
    var wasEncaisse = !!(d.parcours && d.parcours.encaissement && d.parcours.encaissement.done)
    var nowEncaisse = !!(newParcours.encaissement && newParcours.encaissement.done)
    // Avancement d'exécution → l'étape suit le parcours (source de vérité pipeline).
    // Parcours vidé en contexte Dossier = retour à « converti » (exécution démarrée).
    var etapeDerivee = etapeFromParcours(newParcours) || "converti"
    var update = { parcours: newParcours, etape: etapeDerivee }
    // Contrat suivi par passages (frise) : paiements_recus appartient aux passages,
    // l'étape encaissement ne l'écrase pas (garde-fou aligné sur le serveur).
    var suiviPassages = paiementsParPassages((interventionsList || []).filter(function(i) { return i.devis_id === devisId }))
    var paiementChange
    if (nowEncaisse !== wasEncaisse && !suiviPassages) {
      paiementChange = nowEncaisse ? (d.montant_facture_crm || d.montant_net || 0) : 0
      update.paiements_recus = paiementChange
    }
    var rP = await db.from('devis').update(update).eq('id', devisId)
    if (rP.error) { setMsg('Erreur enregistrement parcours : ' + rP.error.message); await charger(); return }
    setDevisList(function(prev) {
      return prev.map(function(x) { return x.id === devisId ? Object.assign({}, x, { parcours: newParcours, etape: etapeDerivee }, paiementChange !== undefined ? { paiements_recus: paiementChange } : {}) : x })
    })
    // Reflet immédiat de l'encaissement dans les données Finances/Analyse (aplati), sans rechargement
    if (paiementChange !== undefined) {
      setFinData(function(prev) {
        if (!prev) return prev
        return Object.assign({}, prev, { clients: (prev.clients || []).map(function(x) { return x.id === devisId ? Object.assign({}, x, { paiementsRecus: paiementChange }) : x }) })
      })
    }
  }

  // Pointe un passage de contrat fait / pas fait. La frise lit `statut === "terminee"`
  // pour le compteur « X/Y faits » et les retards ; rien d'autre ne bascule ce statut.
  async function togglePassage(passageId, statutActuel) {
    if (!passageId) return
    var nouveau = statutActuel === "terminee" ? "planifiee" : "terminee"
    // MAJ optimiste, puis on route par l'API (service_role + verifyAdmin) : jamais
    // db.from direct sur une table RLS depuis page.js (échec silencieux, cf. lessons).
    setInterventionsList(function(prev) {
      return prev.map(function(x) { return x.id === passageId ? Object.assign({}, x, { statut: nouveau }) : x })
    })
    var ok = false
    try {
      // authHeaders() vit dans le composant externe, hors scope ici : on prend le
      // token via db.auth.getSession() comme les autres POST de cette section.
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/rh-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ action: "set_passage_statut", id: passageId, statut: nouveau })
      })
      ok = res.ok
    } catch (e) { ok = false }
    if (!ok) {
      // Échec : on remet l'ancien statut pour ne pas mentir sur l'état réel.
      setInterventionsList(function(prev) {
        return prev.map(function(x) { return x.id === passageId ? Object.assign({}, x, { statut: statutActuel }) : x })
      })
      alert("Échec de l'enregistrement du passage. Réessaie.")
    }
  }

  // Génère le lien token du passage (fiche terrain) et l'envoie à Fabrice par
  // WhatsApp (le lien est aussi copié). Fabrice ouvre /fiche/<token> sur son tél,
  // remplit sur place (photos/vidéos) → la fiche remonte dans l'admin.
  async function envoyerLienFiche(p) {
    if (!p || !p.id) return
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/rh-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ action: "generer_fiche_token", id: p.id })
      })
      var data = await res.json()
      if (!res.ok || !data.token) { alert("Erreur génération du lien : " + (data.error || "inconnue")); return }
      var url = "https://www.phyto-benin.com/fiche/" + data.token
      try { await navigator.clipboard.writeText(url) } catch (e) {}
      var msg = "Fiche de passage GSE à remplir sur place :\n" + url
      window.open("https://wa.me/2290193428585?text=" + encodeURIComponent(msg), "_blank")
    } catch (e) { alert("Erreur réseau : " + e.message) }
  }

  // Modifie la date et/ou le technicien d'un passage depuis la frise. patch =
  // { date } et/ou { personnelId }. MAJ optimiste ; en cas d'échec on resynchro
  // depuis la base (charger) pour ne jamais afficher une date fausse.
  async function savePassagePlanning(passageId, patch) {
    if (!passageId) return
    setInterventionsList(function(prev) {
      return prev.map(function(x) {
        if (x.id !== passageId) return x
        var n = Object.assign({}, x)
        if (patch.date !== undefined) n.date_intervention = patch.date || null
        if (patch.personnelId !== undefined) {
          n.personnel_id = patch.personnelId || null
          var m = personnelAdmin.find(function(p) { return p.id === patch.personnelId })
          n.personnel = m ? { id: m.id, nom: m.nom, prenom: "" } : null
        }
        if (patch.personnelIds !== undefined) {
          n.personnel_ids = patch.personnelIds
          n.personnel_id = patch.personnelIds[0] || null
          var m0 = personnelAdmin.find(function(p) { return p.id === n.personnel_id })
          n.personnel = m0 ? { id: m0.id, nom: m0.nom, prenom: "" } : null
        }
        return n
      })
    })
    var ok = false
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/rh-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify(Object.assign({ action: "set_passage_planning", id: passageId }, patch))
      })
      ok = res.ok
    } catch (e) { ok = false }
    if (!ok) {
      charger()
      alert("Échec de l'enregistrement. Les données ont été rechargées.")
    }
  }

  // Encaissement d'un passage : dû, payé (cumulé), facturé le, payé le.
  // Maj optimiste de interventionsList ; recharge les Finances (paiements_recus
  // recalculé côté serveur pour un contrat).
  async function savePassageFinances(passageId, patch) {
    if (!passageId) return
    setInterventionsList(function(prev) {
      return prev.map(function(x) {
        if (x.id !== passageId) return x
        var n = Object.assign({}, x)
        if (patch.montantDu !== undefined) n.montant_du = patch.montantDu
        if (patch.montantPaye !== undefined) n.montant_paye = patch.montantPaye
        if (patch.dateFacture !== undefined) n.date_facture = patch.dateFacture || null
        if (patch.datePaiement !== undefined) n.date_paiement = patch.datePaiement || null
        return n
      })
    })
    var ok = false
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/rh-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify(Object.assign({ action: "set_passage_finances", id: passageId }, patch)) })
      ok = res.ok
    } catch (e) { ok = false }
    if (!ok) { charger(); alert("Échec de l'enregistrement. Les données ont été rechargées.") }
    else if (typeof chargerFinances === "function") { chargerFinances() }
  }

  // Avance l'étape d'un devis SEULEMENT vers l'avant (jamais reculer), en
  // fusionnant le parcours. Appelé quand un vrai document est créé (certificat,
  // fiche) pour que le pipeline reflète le travail réalisé.
  async function avancerEtapeMin(devisId, cibleEtape) {
    var d = devisList.find(function(x) { return x.id === devisId })
    if (!d) return
    var actuelle = d.etape || "prospect"
    if (ETAPE_IDS.indexOf(cibleEtape) <= ETAPE_IDS.indexOf(actuelle)) return
    var parcours = Object.assign({}, d.parcours || {}, parcoursForEtape(cibleEtape))
    var rA = await db.from("devis").update({ etape: cibleEtape, parcours: parcours, crm_statut: ETAPE_CRM[cibleEtape] || "converti" }).eq("id", devisId)
    if (rA.error) return  // avancement best-effort : on n'avance pas l'UI si la base a refusé (le charger() de l'appelant resynchronise)
    setDevisList(function(prev) { return prev.map(function(x) { return x.id === devisId ? Object.assign({}, x, { etape: cibleEtape, parcours: parcours }) : x }) })
  }

  function ouvrirAjoutClient() {
    setEditingClient(null)
    setLeadEnConversion(null)
    setFormClient({ prenom: "", nom: "", email: "", telephone: "", entreprise: "", adresse: "", ifu: "", rccm: "", bilingue: false, etiquettes_postes: "" })
    setShowFormClient(true)
    setMsg("")
  }

  function ouvrirEditionClient(c) {
    setEditingClient(c)
    setFormClient({ prenom: c.prenom || "", nom: c.nom || "", email: c.email || "", telephone: c.telephone || "", entreprise: c.entreprise || "", adresse: c.adresse || "", ifu: c.ifu || "", rccm: c.rccm || "", bilingue: !!c.bilingue, etiquettes_postes: c.etiquettes_postes || "" })
    setShowFormClient(true)
    setMsg("")
  }

  async function sauvegarderClient() {
    if (!formClient.nom) { setMsg("Le nom est obligatoire."); return }
    setSubmittingClient(true); setMsg("")
    // Évite le "doublon" d'affichage : si l'entreprise est identique au nom, on la
    // vide · sinon le rendu « nom · entreprise » affiche deux fois la même valeur.
    var entRedondante = (formClient.entreprise || "").trim().toLowerCase() === (formClient.nom || "").trim().toLowerCase()
    var formClientNorm = Object.assign({}, formClient, { entreprise: entRedondante ? "" : formClient.entreprise })
    if (editingClient) {
      const { error } = await db.from("clients").update(formClientNorm).eq("id", editingClient.id)
      if (error) { setMsg("Erreur: " + error.message); setSubmittingClient(false); return }
      setMsg("✓ Client mis à jour")
      setShowFormClient(false); setEditingClient(null)
      var editedId = editingClient.id
      await charger()
      if (clientDetail && clientDetail.id === editedId) {
        setClientDetail(function(prev) { return Object.assign({}, prev, formClientNorm) })
      }
      setSubmittingClient(false)
    } else {
      try {
        var leadDescription = null
        if (leadEnConversion) {
          var parts = []
          if (leadEnConversion.nuisible) parts.push("Nuisible : " + leadEnConversion.nuisible)
          if (leadEnConversion.message) parts.push(leadEnConversion.message)
          leadDescription = parts.join("\n") || null
        }
        const res = await fetch("/api/create-client", {
          method: "POST",
          headers: await authHeaders(),
          body: JSON.stringify(Object.assign({}, formClientNorm, { leadDescription: leadDescription }))
        })
        const data = await res.json()
        if (!res.ok) { setMsg("Erreur: " + (data.error || "Échec")); setSubmittingClient(false); return }
        setMsg("✓ " + data.message)
        setShowFormClient(false)
        if (leadEnConversion) {
          var convLead = leadEnConversion
          try {
            var s2 = await db.auth.getSession()
            var tok2 = (s2.data.session && s2.data.session.access_token) || ""
            await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + tok2 }, body: JSON.stringify({ action: "set_lead_traite", id: convLead.id, traite: true }) })
          } catch(e2) {}
          setLeads(function(prev) { return prev.filter(function(l) { return l.id !== convLead.id }) })
          setLeadEnConversion(null)
        }
        await charger(); setSubmittingClient(false)
      } catch(e) { setMsg("Erreur réseau: " + e.message); setSubmittingClient(false) }
    }
  }

  async function supprimerClient(c) {
    var nbDevis = devisList.filter(function(d) { return d.client_id === c.id }).length
    var msgConfirm = nbDevis > 0 ? "Ce client a " + nbDevis + " devis. Supprimer quand même ?" : "Supprimer " + (c.prenom || "") + " " + c.nom + " ?"
    if (!window.confirm(msgConfirm)) return
    // Suppression devis + client ATOMIQUE côté serveur (rpc_delete_client, service_role)
    // au lieu de 2 DELETE directs non atomiques.
    var sess = await db.auth.getSession()
    var token = (sess.data.session && sess.data.session.access_token) || ""
    var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "delete_client", clientId: c.id }) })
    var out = {}; try { out = await res.json() } catch (e) {}
    if (!res.ok) {
      if (res.status === 409 || out.error === "attestations")
        setMsg("Suppression impossible : ce client a des attestations associées.")
      else
        setMsg("Erreur suppression : " + (out.error || res.status))
      await charger()
      return
    }
    setMsg("✓ Client supprimé")
    await charger()
  }

  function voirDevisClient(c) { setClientDetail(c); setVue("devis-client") }

  function ouvrirEditionDevis(d) {
    var cl = clients.find(function(c) { return c.id === d.client_id })
    // Le prix de base repart des lignes du devis. Reprendre `montant_net` (montant
    // APRÈS remise de la version précédente) comme base rendait la remise cumulative
    // à chaque réouverture, en plus de désynchroniser la base du total des lignes.
    var lignesD = lignesFromDevis(d)
    var baseD = totalLignes(lignesD)
    setEditingDevis(d)
    // Le formulaire d'édition n'est rendu que dans la vue "devis" (renderFormDevis
    // n'est appelé que par renderVueDevis). Sans ce setVue, un clic sur « Modifier
    // devis » depuis le tableau de bord client (vue "devis-client") ne montrait rien.
    setVue("devis")
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" })
    setFormDevis({
      clientId: d.client_id || "",
      prenom: cl ? (cl.prenom || "") : "",
      nom: cl ? cl.nom : "",
      email: cl ? cl.email : "",
      telephone: cl ? (cl.telephone || "") : "",
      entreprise: cl ? (cl.entreprise || "") : "",
      etabNom: d.etablissement_nom || "",
      etabIfu: d.etablissement_ifu || "",
      etabRccm: d.etablissement_rccm || "",
      etabAdresse: d.etablissement_adresse || "",
      prestation: d.prestation || "",
      prestations: d.prestation ? d.prestation.split(" + ").map(function(p) { return p.trim() }).filter(function(p) { return PRESTATIONS.includes(p) }) : [],
      lignes: lignesD,
      superficie: d.superficie ? String(d.superficie) : "",
      prixM2: d.prix_m2 ? String(d.prix_m2) : "",
      prixParPrestation: d.prix_par_prestation || {},
      superficieParPrestation: d.superficie_par_prestation || {},
      description: d.description || "",
      montantBrut: baseD > 0 ? String(baseD) : (d.montant_net || d.montant_total || ""),
      remise: d.remise_bienvenue ? String(d.remise_bienvenue) : "",
      remiseType: "pct",
      modeTransmission: "email",
      pctAcompte: d.pct_acompte ? String(d.pct_acompte) : "60",
      conditionsPaiement: d.conditions_paiement || "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention."
    })
    setMsg("")
  }

  async function creerNouveauDevisClient(cl) {
    if (nouveauDevisPresta.length === 0) { setMsg("Sélectionnez au moins une prestation."); return }
    // Création via l'API (service_role) : l'insert direct côté client sur devis (table RLS)
    // échouait silencieusement. Standard projet : toute écriture Supabase passe par l'API.
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ action: "add_devis", clientId: cl.id, prestations: nouveauDevisPresta })
      })
      var data = await res.json()
      if (!res.ok || !data.ok) { setMsg("Erreur : " + (data.error || "création du devis impossible")); return }
      setShowNouveauDevis(false)
      setNouveauDevisPresta([])
      await charger()
      ouvrirEditionDevis(data.devis)
      setVue("devis")
    } catch (e) {
      setMsg("Erreur réseau : " + e.message)
    }
  }

  // Ajouter un établissement (site) à un client entreprise : crée un nouveau
  // devis/contrat sous le même client, pré-rempli depuis son dernier contrat
  // (prestations, secteurs, prix/m², remise). On ne saisit que les surfaces du
  // nouveau site + ses infos propres (nom, IFU, RCCM, adresse). Générique :
  // marche sur n'importe quelle fiche client.
  async function ajouterEtablissement(cl) {
    try {
      var dsClient = devisList.filter(function(d) { return d.client_id === cl.id })
      var src = dsClient.find(function(d) { return d.type_crm === "contrat" }) || dsClient[0] || null
      var prestas = (src && src.prestation) ? src.prestation.split(" + ").map(function(p) { return p.trim() }).filter(function(p) { return PRESTATIONS.includes(p) }) : []
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "add_devis", clientId: cl.id, prestations: prestas }) })
      var data = await res.json()
      if (!res.ok || !data.ok) { setMsg("Erreur : " + (data.error || "création de l'établissement impossible")); return }
      await charger()
      ouvrirEditionDevis(data.devis)
      if (src) {
        var lignesSrc = lignesFromDevis(src)
        var baseSrc = totalLignes(lignesSrc)
        setFormDevis(function(prev) {
          return Object.assign({}, prev, {
            prestations: prestas,
            prestation: src.prestation || prev.prestation,
            lignes: lignesSrc.length ? lignesSrc.map(function(l) { return Object.assign({}, l) }) : prev.lignes,
            montantBrut: baseSrc > 0 ? String(baseSrc) : prev.montantBrut,
            remise: src.remise_bienvenue ? String(src.remise_bienvenue) : prev.remise,
            etabNom: "", etabIfu: "", etabRccm: "", etabAdresse: ""
          })
        })
      }
      setMsg("Nouvel établissement pré-rempli depuis le dernier contrat du client. Ajuste les surfaces et renseigne le nom, l'IFU et l'adresse du site.")
    } catch (e) {
      setMsg("Erreur réseau : " + e.message)
    }
  }

  async function creerDevis() {
    var lignesClean = (formDevis.lignes || [])
      .filter(function(l) { return l.prestation || (parseFloat(l.forfait) || 0) > 0 })
      .map(function(l) { return { prestation: l.prestation, secteur: (l.secteur || "").trim(), superficie: parseFloat(l.superficie) || 0, prix_m2: parseFloat(l.prixM2) || 0, forfait: parseFloat(l.forfait) || 0, montant: montantLigne(l) } })
    var prestationStr = resumePrestations(lignesClean) || "Prestation forfaitaire"
    if ((!formDevis.clientId && !formDevis.nom) || !prestationStr || !formDevis.montantBrut) {
      setMsg("Remplissez tous les champs obligatoires."); return
    }
    if (lignesClean.filter(function(l) { return l.montant > 0 }).length === 0) { setMsg("Ajoutez au moins une ligne avec surface et prix."); return }
    setMsg("")

    var brut = baseDevis(formDevis)
    var remiseVal = formDevis.remise ? parseFloat(formDevis.remise) : 0
    var remiseMontant = formDevis.remiseType === "pct"
      ? Math.round(brut * remiseVal / 100)
      : Math.round(remiseVal)
    var montantNet = Math.max(0, brut - remiseMontant)
    var enLigne = formDevis.modeTransmission === "email"
    // Règlement hors site : plus de surcharge. Le montant client = montant net (nouveaux devis).
    var montantClient = Math.round(montantNet)
    var superficieVal = formDevis.superficie ? parseFloat(formDevis.superficie) : null
    var prixM2Val = formDevis.prixM2 ? parseFloat(formDevis.prixM2) : null

    // Le formulaire d'édition est très haut : une fois démonté (setEditingDevis(null)),
    // la page raccourcit brutalement et le navigateur garde le scroll → l'utilisateur
    // reste dans le vide sous le contenu (« page blanche »), sans voir le message de
    // confirmation ni la liste. On remonte donc en haut après chaque sauvegarde.
    var remonterEnHaut = function() {
      if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" })
    }

    var viderForm = function() {
      setFormDevis({ clientId: "", prenom: "", nom: "", email: "", telephone: "", entreprise: "", etabNom: "", etabIfu: "", etabRccm: "", etabAdresse: "", prestation: "", prestations: [], lignes: [{ prestation: "", secteur: "", superficie: "", prixM2: "" }], superficie: "", prixM2: "", prixParPrestation: {}, superficieParPrestation: {}, description: "", montantBrut: "", remise: "", remiseType: "pct", modeTransmission: "email", pctAcompte: "60", conditionsPaiement: "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention." })
    }

    if (editingDevis) {
      if (savingDevis) return  // anti-double-soumission (évite double update + double email)
      setSavingDevis(true)
      var cl = clients.find(function(c) { return c.id === editingDevis.client_id })
      var { error } = await db.from("devis").update({
        prestation: prestationStr,
        description: formDevis.description,
        montant_total: montantClient,
        montant_net: montantNet,
        statut: "envoye",
        notes_modification: null,
        date_envoi: new Date().toISOString(),
        pct_acompte: parseInt(formDevis.pctAcompte) || 60,
        conditions_paiement: formDevis.conditionsPaiement || null,
        superficie: superficieVal,
        prix_m2: prixM2Val,
        lignes: lignesClean,
        prix_par_prestation: null,
        superficie_par_prestation: null,
        // Infos propres au site (établissement). Vides => on lira celles du client.
        etablissement_nom: (formDevis.etabNom || "").trim() || null,
        etablissement_ifu: (formDevis.etabIfu || "").trim() || null,
        etablissement_rccm: (formDevis.etabRccm || "").trim() || null,
        etablissement_adresse: (formDevis.etabAdresse || "").trim() || null,
        // Enregistrer/renvoyer un devis = étape « Devis envoyé », sans jamais faire
        // reculer une carte déjà convertie/en exécution.
        etape: (!editingDevis.etape || editingDevis.etape === "prospect") ? "devis" : editingDevis.etape
      }).eq("id", editingDevis.id)
      if (error) { setMsg("Erreur: " + error.message); setSavingDevis(false); return }
      if (enLigne && cl && cl.email) {
        try {
          await fetch("/api/send-devis", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ clientEmail: cl.email, clientNom: cl.nom, clientPrenom: cl.prenom || "", devisNumero: editingDevis.numero, prestation: prestationStr, montant: montantClient, description: formDevis.description }) })
          setMsg("✓ Devis modifié et renvoyé à " + cl.email)
        } catch(e) { setMsg("✓ Devis modifié (email non envoyé)") }
      } else if (!enLigne) {
        setMsg("✓ Devis modifié")
        var imprimData = { numero: editingDevis.numero, clientNom: cl ? cl.nom : "", clientPrenom: cl ? (cl.prenom || "") : "", clientEmail: cl ? cl.email : "", clientTelephone: cl ? (cl.telephone || "") : "", clientEntreprise: cl ? (cl.entreprise || "") : "", prestation: prestationStr, lignes: lignesClean, description: formDevis.description, montantBrut: brut, remiseMontant: remiseMontant, remiseLabel: formDevis.remiseType === "pct" ? (remiseVal + "%") : (remiseMontant.toLocaleString("fr-FR") + " FCFA"), montantNet: montantNet, pctAcompte: parseInt(formDevis.pctAcompte) || 60, conditionsPaiement: formDevis.conditionsPaiement, agrement: agrement, bilingue: cl ? !!cl.bilingue : false, estParticulier: segmentClient(cl) === "particulier" }
        imprimerDevis(imprimData)
      } else { setMsg("✓ Devis modifié") }
      setEditingDevis(null)
      viderForm()
      remonterEnHaut()
      await charger()
      setSavingDevis(false)
      return
    }
  }

  async function validerLivraison(id) {
    setValidating(id)
    var rL = await db.from("devis").update({ statut: "en_cours" }).eq("id", id)
    if (rL.error) { setMsg("Erreur validation livraison : " + rL.error.message); setValidating(null); return }
    setMsg("✓ Livraison validée · le client peut payer le solde")
    await charger(); setValidating(null)
  }

  async function renvoyerEmail(d) {
    var cl = d.clients || clients.find(function(c) { return c.id === d.client_id })
    if (!cl || !cl.email) { setMsg("Ce client n'a pas d'email."); return }
    try {
      var res = await fetch("/api/send-devis", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ clientEmail: cl.email, clientNom: cl.nom, clientPrenom: cl.prenom || "", devisNumero: d.numero, prestation: d.prestation, montant: d.montant_total, description: d.description || "" }) })
      var data = await res.json()
      if (data.success) { setMsg("✓ Email renvoyé à " + cl.email) }
      else { setMsg("Erreur: " + (data.error || "Échec envoi")) }
    } catch(e) { setMsg("Erreur réseau: " + e.message) }
  }

  async function supprimerDevis(id, numero) {
    if (!window.confirm("Supprimer le devis " + numero + " ?")) return
    var { error } = await db.from("devis").delete().eq("id", id)
    if (error) { setMsg("Erreur suppression : " + error.message); return }
    setMsg("✓ Devis supprimé")
    await charger()
  }

  // Référence suivante = compteur global par année, dérivé des certificats déjà
  // enregistrés (certsList) : plus besoin de se rappeler la précédente. Un
  // certificat 'double' consomme deux numéros consécutifs (NNN-MMM/YY).
  function nextCertRef(type) {
    var yy = String(new Date().getFullYear()).slice(-2)
    var max = 0
    certsList.forEach(function(c) {
      var r = c && c.form_data && c.form_data.ref
      if (!r) return
      var m = String(r).match(/\/(\d{2})\s*$/)
      if (!m || m[1] !== yy) return
      String(r).replace(/\/\d{2}\s*$/, '').split(/[^\d]+/).forEach(function(p) {
        var n = parseInt(p, 10)
        if (!isNaN(n) && n > max) max = n
      })
    })
    var pad = function(n) { return String(n).padStart(3, '0') }
    var next = max + 1
    return type === 'double' ? pad(next) + '-' + pad(next + 1) + '/' + yy : pad(next) + '/' + yy
  }

  function openCertModal(type, d) {
    var cl = d.clients || clients.find(function(c) { return c.id === d.client_id })
    var now = new Date()
    var jour = String(now.getDate()).padStart(2, '0')
    var mois = String(now.getMonth() + 1).padStart(2, '0')
    // Contrat = un devis : on reprend les infos du certificat précédent du même
    // dossier. Seules les dates d'exécution changent d'un passage à l'autre.
    var prev = certsList.find(function(c) { return c.devis_id === d.id })
    var prevT = certsList.find(function(c) { return c.devis_id === d.id && c.type === type })
    var pf = (prev && prev.form_data) || {}
    var pft = (prevT && prevT.form_data) || {}
    // Site (établissement) : ses infos priment sur celles du client. Nom composé
    // « Client · Nom du site » quand le devis porte un établissement.
    var baseEnt = (cl && cl.entreprise) ? cl.entreprise : [(cl && cl.prenom) || '', (cl && cl.nom) || ''].filter(Boolean).join(' ')
    var entSite = d.etablissement_nom ? (baseEnt ? baseEnt + ' · ' + d.etablissement_nom : d.etablissement_nom) : baseEnt
    setCertForm({
      ref: nextCertRef(type),
      dateJour: jour,
      dateMois: mois,
      entreprise: pf.entreprise || entSite,
      ifu: d.etablissement_ifu || pf.ifu || (cl && cl.ifu) || '',
      rccm: d.etablissement_rccm || pf.rccm || (cl && cl.rccm) || '',
      locaux: pf.locaux || d.description || '',
      situation: d.etablissement_adresse || pf.situation || (d.lieu_intervention) || (cl && cl.adresse) || '',
      dateDebut: '',
      dateFin: '',
      matieres: pft.matieres || ((type === 'desinsect' || type === 'double') ? 'IMPERA 300 CS\nROCOGEL' : 'VERTOX'),
      matieresDerat: pft.matieresDerat || (type === 'double' ? 'VERTOX' : ''),
      bilingue: !!(cl && cl.bilingue),
    })
    setCertModal({ type: type, devis: d, cl: cl })
  }

  async function saveCertificat() {
    setCertSaving(true)
    var type = certModal.type
    var devisId = certModal.devis.id
    var clientId = certModal.devis.client_id
    var editingId = certModal.editingId || null
    var existingNumero = certModal.existingNumero || null
    var savedForm = Object.assign({}, certForm)
    try {
      if (editingId) {
        var { error: upErr } = await db.from('certificats').update({ form_data: savedForm }).eq('id', editingId)
        if (upErr) { setMsg('Erreur: ' + upErr.message); setCertSaving(false); return }
        setMsg('✓ Certificat ' + existingNumero + ' mis à jour')
      } else {
        var { data: numero } = await db.rpc('generate_certificat_numero', { cert_type: type })
        var certNumero = numero || ('CERT-' + type.toUpperCase() + '-' + new Date().getFullYear() + '-' + Date.now().toString().slice(-4))
        var { data: inserted, error: insErr } = await db.from('certificats').insert({ numero_unique: certNumero, devis_id: devisId, client_id: clientId, type: type, form_data: savedForm }).select().single()
        if (insErr) { setMsg('Erreur: ' + insErr.message); setCertSaving(false); return }
        setCertModal(function(prev) { return Object.assign({}, prev, { editingId: inserted.id, existingNumero: certNumero }) })
        setMsg('✓ Certificat ' + certNumero + ' sauvegardé')
        await avancerEtapeMin(devisId, 'certificat')
      }
      await charger()
    } catch(e) { setMsg('Erreur: ' + e.message) }
    setCertSaving(false)
  }

  function imprimerCertificat() {
    var html = buildCertificatHtml(certModal.type, certForm)
    if (certForm.bilingue || (certModal.cl && certModal.cl.bilingue)) html = appendEnglishPage(html, CERT_EN)
    ouvrirDocImprimable(html, 920, 1050)
  }

  async function genererCertificat() {
    await saveCertificat()
    imprimerCertificat()
  }

  function rouvrirCertModal(cert, devis, client) {
    var form = cert.form_data || {}
    var d = devis || {}
    var cl = client || {}
    // Bénéficiaire : le form_data sauvegardé prime, puis l'établissement du devis,
    // puis le client. On mappe aussi les anciennes clés (client / adresse).
    var baseEnt = cl.entreprise ? cl.entreprise : [cl.prenom || '', cl.nom || ''].filter(Boolean).join(' ')
    var entSite = d.etablissement_nom ? (baseEnt ? baseEnt + ' · ' + d.etablissement_nom : d.etablissement_nom) : baseEnt
    setCertForm({
      ref: form.ref || nextCertRef(cert.type),
      dateJour: form.dateJour || '',
      dateMois: form.dateMois || '',
      entreprise: form.entreprise || form.client || entSite || '',
      ifu: form.ifu || d.etablissement_ifu || cl.ifu || '',
      rccm: form.rccm || d.etablissement_rccm || cl.rccm || '',
      locaux: form.locaux || '',
      situation: form.situation || form.adresse || d.etablissement_adresse || d.lieu_intervention || cl.adresse || '',
      dateDebut: form.dateDebut || '',
      dateFin: form.dateFin || '',
      matieres: form.matieres || [form.matiere1, form.matiere2, form.matiere3].filter(Boolean).join('\n') || '',
      matieresDerat: form.matieresDerat || '',
    })
    setCertModal({ type: cert.type, devis: devis || { id: cert.devis_id, client_id: cert.client_id }, cl: client, editingId: cert.id, existingNumero: cert.numero_unique })
  }

  function renderCertModal() {
    if (!certModal) return null
    var type = certModal.type
    var title = type === 'desinsect' ? 'Certificat de Désinsectisation' : type === 'double' ? 'Certificat de Désinsectisation & Dératisation' : 'Certificat de Dératisation'
    var updateForm = function(field, val) {
      setCertForm(function(prev) { return Object.assign({}, prev, { [field]: val }) })
    }
    var inp2 = { width: '100%', padding: '8px 10px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl2 = { display: 'block', fontSize: '10px', fontWeight: '700', color: '#888', marginBottom: '4px', textTransform: 'uppercase' }
    return React.createElement('div', {
      style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000, overflowY: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px' },
      onClick: function(e) { if (e.target === e.currentTarget) setCertModal(null) }
    },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', padding: '28px', width: '100%', maxWidth: '700px', marginTop: '20px' } },

        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' } },
          React.createElement('div', null,
            React.createElement('h3', { style: { fontSize: '16px', fontWeight: '700', color: '#0a2e1a', margin: '0 0 4px' } }, '📋 ' + title),
            certModal.existingNumero && React.createElement('div', { style: { fontSize: '11px', color: '#065f46', backgroundColor: '#f0fdf4', padding: '3px 8px', borderRadius: '4px', display: 'inline-block' } }, '✓ Sauvegardé : ' + certModal.existingNumero)
          ),
          React.createElement('button', { onClick: function() { setCertModal(null) }, style: { background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#888', lineHeight: 1 } }, '×')
        ),

        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' } },
          React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'Référence'), React.createElement('input', { value: certForm.ref || '', onChange: function(e) { updateForm('ref', e.target.value) }, style: inp2 })),
          React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'Jour (certif.)'), React.createElement('input', { value: certForm.dateJour || '', onChange: function(e) { updateForm('dateJour', e.target.value) }, placeholder: '24', style: inp2 })),
          React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'Mois (certif.)'), React.createElement('input', { value: certForm.dateMois || '', onChange: function(e) { updateForm('dateMois', e.target.value) }, placeholder: '05', style: inp2 }))
        ),

        React.createElement('div', { style: { backgroundColor: '#f8f7f4', borderRadius: '8px', padding: '16px', marginBottom: '16px' } },
          React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', marginBottom: '12px', textTransform: 'uppercase' } }, 'Informations bénéficiaire'),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' } },
            React.createElement('div', { style: { gridColumn: '1/-1' } }, React.createElement('label', { style: lbl2 }, 'Entreprise bénéficiaire'), React.createElement('input', { value: certForm.entreprise || '', onChange: function(e) { updateForm('entreprise', e.target.value) }, style: inp2 })),
            React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'N° IFU'), React.createElement('input', { value: certForm.ifu || '', onChange: function(e) { updateForm('ifu', e.target.value) }, style: inp2 })),
            React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'RCCM'), React.createElement('input', { value: certForm.rccm || '', onChange: function(e) { updateForm('rccm', e.target.value) }, style: inp2 })),
            React.createElement('div', { style: { gridColumn: '1/-1' } }, React.createElement('label', { style: lbl2 }, 'Magasin / Locaux'), React.createElement('input', { value: certForm.locaux || '', onChange: function(e) { updateForm('locaux', e.target.value) }, style: inp2 })),
            React.createElement('div', { style: { gridColumn: '1/-1' } }, React.createElement('label', { style: lbl2 }, 'Situation Géographique'), React.createElement('input', { value: certForm.situation || '', onChange: function(e) { updateForm('situation', e.target.value) }, style: inp2 }))
          )
        ),

        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '16px' } },
          React.createElement('div', null, React.createElement('label', { style: lbl2 }, "Date début d'exécution"), React.createElement('input', { value: certForm.dateDebut || '', onChange: function(e) { updateForm('dateDebut', e.target.value) }, placeholder: 'Ex: 20 mai', style: inp2 })),
          React.createElement('div', null, React.createElement('label', { style: lbl2 }, "Date fin d'exécution"), React.createElement('input', { value: certForm.dateFin || '', onChange: function(e) { updateForm('dateFin', e.target.value) }, placeholder: 'Ex: 22 mai', style: inp2 }))
        ),

        React.createElement('div', { style: { backgroundColor: '#f8f7f4', borderRadius: '8px', padding: '16px', marginBottom: '16px' } },
          React.createElement('label', { style: lbl2 }, type === 'double' ? 'Matières actives · Désinsectisation' : 'Matières actives utilisées'),
          React.createElement('textarea', { value: certForm.matieres || '', onChange: function(e) { updateForm('matieres', e.target.value) }, placeholder: 'Ex: IMPERA 300 CS\nROCOGEL', style: Object.assign({}, inp2, { minHeight: '80px', resize: 'vertical' }) }),
          type === 'double' && React.createElement('div', { style: { marginTop: '12px' } },
            React.createElement('label', { style: lbl2 }, 'Matières actives · Dératisation'),
            React.createElement('textarea', { value: certForm.matieresDerat || '', onChange: function(e) { updateForm('matieresDerat', e.target.value) }, placeholder: 'Ex: VERTOX', style: Object.assign({}, inp2, { minHeight: '80px', resize: 'vertical' }) })
          )
        ),

        React.createElement('div', { style: { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '6px', padding: '10px 14px', marginBottom: '16px', fontSize: '11px', color: '#065f46' } },
          '✅ Observations fixes sur le certificat : Agrément APA-26-026/CNGP-BEN'
        ),

        React.createElement('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } },
          React.createElement('button', {
            onClick: saveCertificat,
            disabled: certSaving,
            style: { backgroundColor: '#1e40af', color: '#fff', border: 'none', borderRadius: '6px', padding: '12px 24px', fontSize: '14px', fontWeight: '700', cursor: certSaving ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: certSaving ? 0.7 : 1 }
          }, certSaving ? '...' : '💾 Sauvegarder'),
          React.createElement('button', {
            onClick: imprimerCertificat,
            style: { backgroundColor: '#0a2e1a', color: '#fff', border: 'none', borderRadius: '6px', padding: '12px 24px', fontSize: '14px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' }
          }, '🖨️ Imprimer / PDF'),
          React.createElement('button', { onClick: function() { setCertModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '12px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Fermer')
        )
      )
    )
  }

  async function toggleCertEnvoye(cert) {
    var newVal = !cert.envoye
    var { error } = await db.from('certificats').update({ envoye: newVal, envoye_at: newVal ? new Date().toISOString() : null }).eq('id', cert.id)
    if (error) { setMsg('Erreur mise à jour « envoyé » : ' + error.message); return }
    await charger()
  }

  async function toggleFicheEnvoye(fiche) {
    var newVal = !fiche.envoye
    var { error } = await db.from('fiches_passage').update({ envoye: newVal, envoye_at: newVal ? new Date().toISOString() : null }).eq('id', fiche.id)
    if (error) { setMsg('Erreur mise à jour « envoyé » : ' + error.message); return }
    await charger()
  }

  async function supprimerCertificat(id) {
    if (!window.confirm('Supprimer ce certificat ?')) return
    var { error } = await db.from('certificats').delete().eq('id', id)
    if (error) { setMsg('Erreur suppression : ' + error.message); return }
    setMsg('✓ Certificat supprimé')
    await charger()
  }

  function apercuCert(cert) {
    var form = cert.form_data || {}
    var html = buildCertificatHtml(cert.type, form)
    if (form.bilingue) html = appendEnglishPage(html, CERT_EN)
    ouvrirDocImprimable(html, 920, 1050)
  }

  async function apercuFiche(fiche, client) {
    var form = {
      nomClient: [(client && client.prenom) || '', (client && client.nom) || ''].filter(Boolean).join(' '),
      adresse: (client && client.adresse) || '',
      tel: (client && client.telephone) || '',
      mob: '',
      typePassage: fiche.type_passage || '',
      prestations: fiche.prestations || [],
      autresPrestation: fiche.autres_prestation || '',
      lieuPrestation: fiche.lieu_prestation || '',
      nuisibles: fiche.nuisibles || [],
      autresNuisible: fiche.autres_nuisible || '',
      produits: fiche.produits || {},
      produitsCoches: fiche.produits ? Object.keys(fiche.produits).filter(function(k) { return !!fiche.produits[k] }) : [],
      dureeDebut: fiche.duree_debut || '',
      dureeFin: fiche.duree_fin || '',
      remarques: fiche.remarques || '',
      datePassage: fiche.date_passage || '',
      dateFinPassage: fiche.date_fin_passage || '',
      journees: Array.isArray(fiche.journees) ? fiche.journees : [],
      clientSignataire: fiche.client_signataire || ((fiche.controle_data || {}).clientSignataire) || '',
      signatureClient: fiche.signature_client_data_url || ((fiche.controle_data || {}).signatureDataUrl) || '',
      signatureTech: fiche.signature_tech_data_url || '',
      superviseurNom: fiche.superviseur_nom || '',
      superviseurContact: fiche.superviseur_contact || '',
    }
    var medias = await signMediasAdmin(fiche.medias)
    // Fiche de contrôle = document distinct (type Contrôle ou controle_data présent).
    var estControle = fiche.type_passage === 'Contrôle' || !!fiche.controle_data
    var html = estControle
      ? buildFicheControleHtml(fiche, client || {}, fiche.numero_unique, medias, { bilingue: !!(client && client.bilingue) })
      : buildFichePassageHtml(form, client || {}, fiche.numero_unique, medias, { bilingue: !!(client && client.bilingue) })
    ouvrirDocImprimable(html, 920, 1100)
  }

  async function supprimerFiche(id) {
    if (!window.confirm('Supprimer cette fiche ?')) return
    var { error } = await db.from('fiches_passage').delete().eq('id', id)
    if (error) { setMsg('Erreur suppression fiche : ' + error.message); return }
    await charger()
  }

  // Signe les chemins des médias terrain (bucket privé) via l'API service_role.
  // Retourne [{path,type,name,url}] ; jamais de lecture directe du bucket côté client.
  async function signMediasAdmin(medias) {
    var paths = (medias || []).map(function(m) { return m.path }).filter(Boolean)
    if (!paths.length) return []
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/rh-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({ action: "sign_fiche_medias", paths: paths })
      })
      var data = await res.json()
      if (!res.ok) return []
      var byPath = {}; (medias || []).forEach(function(m) { byPath[m.path] = m })
      return (data.medias || []).map(function(x) { return Object.assign({}, byPath[x.path] || {}, x) })
    } catch (e) { return [] }
  }

  // Affiche/masque les photos-vidéos terrain d'une fiche dans la liste admin.
  async function voirFicheMedias(fiche) {
    if (ficheMedias[fiche.id]) {
      setFicheMedias(function(prev) { var o = Object.assign({}, prev); delete o[fiche.id]; return o })
      return
    }
    if (!(fiche.medias || []).length) return
    var medias = await signMediasAdmin(fiche.medias)
    setFicheMedias(function(prev) { var o = Object.assign({}, prev); o[fiche.id] = medias; return o })
  }

  function ouvrirNouveauRapportVisite(devis, client) {
    setRapportVisiteModal({ devis, client, editingId: null })
    setRapportVisiteForm({
      dateVisite: new Date().toISOString().split('T')[0],
      adresseSite: client.adresse || devis.zone || '',
      descriptionSite: devis.prestation || '',
      nuisibles: [],
      autresNuisible: '',
      zonesInfestees: '',
      niveauInfestation: 'Moyen',
      recommandations: '',
      observations: '',
      technicien: personnelAdmin.length === 1 ? personnelAdmin[0].nom : '',
      notesTechnicien: '',
      photos: [],
      datesProposees: [],
    })
    setRapportVisitePhase('saisie')
    setRapportVisiteErreurIA(null)
    setMeteoData(null)
    setVideosVisite([])
  }

  function ouvrirRapportVisite(rapport, devis, client) {
    setRapportVisiteModal({ devis, client, editingId: rapport.id })
    setRapportVisiteForm({
      dateVisite: rapport.date_visite || '',
      adresseSite: rapport.adresse_site || '',
      descriptionSite: rapport.description_site || '',
      nuisibles: rapport.nuisibles || [],
      autresNuisible: rapport.autres_nuisible || '',
      zonesInfestees: rapport.zones_infestees || '',
      niveauInfestation: rapport.niveau_infestation || 'Moyen',
      recommandations: rapport.recommandations || '',
      observations: rapport.observations || '',
      technicien: rapport.technicien || '',
      notesTechnicien: rapport.notes_technicien || '',
      photos: rapport.photos || [],
      datesProposees: rapport.dates_proposees || [],
    })
    setRapportVisitePhase('genere')
    setRapportVisiteErreurIA(null)
    setMeteoData(null)
    setVideosVisite([])
  }

  async function uploaderPhotoRapport(file, setUploading, formSetter) {
    setUploading(true)
    var ext = file.name.split('.').pop()
    var nom = 'rapports/' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext
    var { error } = await db.storage.from('realisations').upload(nom, file, { upsert: false })
    if (error) { setUploading(false); return }
    var { data: urlData } = db.storage.from('realisations').getPublicUrl(nom)
    formSetter(function(prev) { return Object.assign({}, prev, { photos: (prev.photos || []).concat(urlData.publicUrl) }) })
    setUploading(false)
  }

  function supprimerPhotoRapport(url, formSetter) {
    formSetter(function(prev) { return Object.assign({}, prev, { photos: (prev.photos || []).filter(function(u) { return u !== url }) }) })
  }

  // Copie les photos (images) de la fiche de passage (bucket privé, URLs signées)
  // vers le bucket public des rapports, et les ajoute aux photos du rapport.
  async function importerPhotosFiche(fiche, formSetter, setUploading) {
    var imgs = (fiche.medias || []).filter(function(m) { return m && m.path && String(m.type || '').startsWith('image/') })
    if (!imgs.length) return
    setUploading(true)
    try {
      var signed = await signMediasAdmin(imgs)
      for (var i = 0; i < signed.length; i++) {
        var m = signed[i]
        if (!m.url) continue
        try {
          var resp = await fetch(m.url)
          if (!resp.ok) continue
          var blob = await resp.blob()
          var ext = (m.name && m.name.indexOf('.') >= 0) ? m.name.split('.').pop() : ((blob.type.split('/')[1]) || 'jpg')
          var file = new File([blob], (m.name || ('photo-fiche.' + ext)), { type: blob.type || 'image/jpeg' })
          await uploaderPhotoRapport(file, function() {}, formSetter)
        } catch (e) { /* une photo qui échoue ne bloque pas les autres */ }
      }
    } finally { setUploading(false) }
  }

  async function ajouterAudios(files, existants, setAudios, setUploading) {
    setUploading(true)
    try {
      var restants = AUDIO_MAX_FILES - existants.length
      if (restants <= 0) { setMsg('Maximum ' + AUDIO_MAX_FILES + ' notes vocales'); return }
      var aTraiter = Array.from(files).slice(0, restants)
      var lus = []
      for (var i = 0; i < aTraiter.length; i++) {
        var f = aTraiter[i]
        if (f.size > AUDIO_MAX_BYTES) { setMsg('Fichier trop volumineux (max 3 Mo) : ' + f.name); continue }
        lus.push(await lireAudioBase64(f))
      }
      if (lus.length) setAudios(function(prev) { return prev.concat(lus) })
    } catch (e) {
      setMsg('Erreur lecture audio : ' + (e && e.message ? e.message : 'inconnue'))
    } finally {
      setUploading(false)
    }
  }

  // Upload de la vidéo brute vers le storage (Gemini la lira côté serveur, image + son).
  // On garde aussi le File en mémoire pour extraire ensuite les frames aux instants choisis par l'IA.
  async function ajouterVideosRapport(files, setVideos, setBusy) {
    var liste = Array.from(files).slice(0, 3)
    for (var i = 0; i < liste.length; i++) {
      var f = liste[i]
      setBusy('⏳ Envoi vidéo ' + (i + 1) + '/' + liste.length)
      try {
        var ext = (f.name.split('.').pop() || 'mp4')
        var nom = 'rapports/video-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.' + ext
        var { error } = await db.storage.from('realisations').upload(nom, f, { upsert: false })
        if (error) { setMsg('Échec envoi vidéo : ' + f.name); continue }
        var { data: urlData } = db.storage.from('realisations').getPublicUrl(nom)
        ;(function(file, url) {
          setVideos(function(prev) { return prev.concat({ file: file, url: url, name: file.name }) })
        })(f, urlData.publicUrl)
      } catch (e) {
        setMsg('Échec envoi vidéo : ' + (e && e.message ? e.message : f.name))
      }
    }
    setBusy(null)
  }

  // Extrait des images fixes aux instants (secondes) désignés par l'IA et les ajoute aux photos du rapport.
  async function extraireFramesAuxInstants(file, instants, formSetter, setBusy) {
    if (!file || !Array.isArray(instants) || !instants.length) return
    var objectUrl = URL.createObjectURL(file)
    var video = document.createElement('video')
    video.src = objectUrl
    video.muted = true
    video.playsInline = true
    try {
      await new Promise(function(resolve, reject) {
        video.onloadedmetadata = resolve
        video.onerror = reject
        setTimeout(reject, 15000)
      })
      var duration = video.duration
      if (!duration || !isFinite(duration) || duration === 0) return
      var ts = instants
        .map(function(x) { return Number(x) })
        .filter(function(x) { return isFinite(x) && x >= 0 })
        .map(function(x) { return Math.min(x, Math.max(0, duration - 0.1)) })
        .slice(0, 3)
      for (var ti = 0; ti < ts.length; ti++) {
        if (setBusy) setBusy('⏳ Capture ' + (ti + 1) + '/' + ts.length)
        video.currentTime = ts[ti]
        await new Promise(function(resolve) {
          video.onseeked = resolve
          setTimeout(resolve, 3000)
        })
        var canvas = document.createElement('canvas')
        canvas.width = Math.min(video.videoWidth, 1280)
        canvas.height = Math.round(video.videoHeight * (canvas.width / video.videoWidth))
        var ctx = canvas.getContext('2d')
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
        var blob = await new Promise(function(resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.85) })
        if (!blob) continue
        var frameFile = new File([blob], 'capture-' + Math.round(ts[ti]) + 's.jpg', { type: 'image/jpeg' })
        await uploaderPhotoRapport(frameFile, function() {}, formSetter)
      }
    } catch (e) {
      // skip failed video silently
    } finally {
      URL.revokeObjectURL(objectUrl)
      if (setBusy) setBusy(null)
    }
  }

  // Extrait les frames pour toutes les vidéos à partir des instants retournés par l'IA.
  async function extraireCapturesIA(capturesVideo, videos, formSetter, setBusy) {
    var caps = Array.isArray(capturesVideo) ? capturesVideo : []
    for (var ci = 0; ci < caps.length; ci++) {
      var c = caps[ci] || {}
      var vi = (typeof c.videoIndex === 'number' && c.videoIndex >= 0) ? c.videoIndex : 0
      var vid = videos[vi]
      var instants = Array.isArray(c.instants) ? c.instants : (c.instant != null ? [c.instant] : [])
      if (vid && vid.file && instants.length) {
        await extraireFramesAuxInstants(vid.file, instants, formSetter, setBusy)
      }
    }
  }

  async function genererRapportVisiteIA() {
    if (!rapportVisiteModal) return
    setGeneratingRapportVisite(true)
    setRapportVisiteErreurIA(null)
    var { devis, client } = rapportVisiteModal
    var clientNom = clientNomComplet(client)
    try {
      var totalB64V = (audiosVisite || []).reduce(function(s, a) { return s + (a.data ? a.data.length : 0) }, 0)
      if (totalB64V > AUDIO_MAX_TOTAL_B64) {
        setRapportVisiteErreurIA('Notes vocales trop volumineuses au total (~' + Math.round(totalB64V / 1024 / 1024) + ' Mo). Réduisez la durée ou le nombre de notes (limite ~4 Mo au total).')
        setGeneratingRapportVisite(false)
        return
      }
      var res = await fetch('/api/analyze-rapport', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          type: 'visite',
          notes: rapportVisiteForm.notesTechnicien,
          photos: rapportVisiteForm.photos || [],
          audios: audiosVisite.map(function(a) { return { mimeType: a.mimeType, data: a.data } }),
          videos: videosVisite.map(function(v) { return v.url }),
          context: { clientNom, adresse: rapportVisiteForm.adresseSite, date: rapportVisiteForm.dateVisite, technicien: rapportVisiteForm.technicien, prestation: devis.prestation, audiosCount: audiosVisite.length },
        })
      })
      var data = null
      try { data = await res.json() } catch (_) { data = null }
      if (!res.ok || !data || !data.success) {
        setRapportVisiteErreurIA((data && data.error) || ('Erreur serveur (' + res.status + ') · notes vocales trop volumineuses ?'))
      } else {
        var r = data.rapport
        setRapportVisiteForm(function(prev) {
          return Object.assign({}, prev, {
            descriptionSite: r.descriptionSite || prev.descriptionSite || '',
            nuisibles: Array.isArray(r.nuisibles) ? r.nuisibles.filter(function(n) { return ['Cafards','Rats','Souris','Moustiques','Mouches','Fourmis','Termites','Punaises de lit','Serpents'].includes(n) }) : prev.nuisibles || [],
            zonesInfestees: r.zonesInfestees || prev.zonesInfestees || '',
            niveauInfestation: r.niveauInfestation || prev.niveauInfestation || 'Moyen',
            observations: r.observations || prev.observations || '',
            recommandations: r.recommandations || prev.recommandations || '',
          })
        })
        // Extraire les images fixes aux instants choisis par l'IA (captures pertinentes, pas de rideaux)
        await extraireCapturesIA(r.capturesVideo, videosVisite, setRapportVisiteForm, setExtractingFramesVisite)
        setRapportVisitePhase('genere')
        setAudiosVisite([])
        setVideosVisite([])
      }
    } catch(e) { setRapportVisiteErreurIA(e.message) }
    setGeneratingRapportVisite(false)
  }

  function imprimerRapportVisite() {
    if (!rapportVisiteModal) return
    var { client, devis } = rapportVisiteModal
    var html = buildRapportVisiteHtml(rapportVisiteForm, client, devis)
    ouvrirDocImprimable(html, 920, 1100)
  }

  async function sauvegarderRapportVisite() {
    if (!rapportVisiteModal) return
    setSavingRapportVisite(true)
    var { devis, client, editingId } = rapportVisiteModal
    var data = {
      devis_id: devis.id,
      client_id: client.id,
      date_visite: rapportVisiteForm.dateVisite || null,
      adresse_site: rapportVisiteForm.adresseSite,
      description_site: rapportVisiteForm.descriptionSite,
      nuisibles: rapportVisiteForm.nuisibles,
      autres_nuisible: rapportVisiteForm.autresNuisible,
      zones_infestees: rapportVisiteForm.zonesInfestees,
      niveau_infestation: rapportVisiteForm.niveauInfestation,
      recommandations: rapportVisiteForm.recommandations,
      observations: rapportVisiteForm.observations,
      technicien: rapportVisiteForm.technicien,
      notes_technicien: rapportVisiteForm.notesTechnicien || null,
      photos: rapportVisiteForm.photos || [],
      dates_proposees: rapportVisiteForm.datesProposees || [],
    }
    if (editingId) {
      var upd = await db.from('rapports_visite').update(data).eq('id', editingId)
      if (upd.error) { setMsg('Erreur : ' + upd.error.message); setSavingRapportVisite(false); return }
    } else {
      var now = new Date()
      var num = 'RV-' + now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0') + '-' + String(Math.floor(Math.random() * 1000)).padStart(3, '0')
      data.numero_unique = num
      var ins = await db.from('rapports_visite').insert(data)
      if (ins.error) { setMsg('Erreur : ' + ins.error.message); setSavingRapportVisite(false); return }
      // Créer automatiquement la mission dans le planning si technicien + date renseignés
      if (rapportVisiteForm.technicien && rapportVisiteForm.dateVisite) {
        var dejaPlanning = interventionsList.some(function(i) { return i.devis_id === devis.id })
        if (!dejaPlanning) {
          var techNom = rapportVisiteForm.technicien.split(',')[0].trim()
          var techPers = personnelAdmin.find(function(p) { return p.nom === techNom })
          var clientNomStr = clientNomComplet(client)
          var { data: { session: sess } } = await db.auth.getSession()
          await fetch('/api/rh-data', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (sess?.access_token || '') },
            body: JSON.stringify({
              action: 'add_intervention',
              devisId: devis.id,
              personnelId: techPers ? techPers.id : null,
              dateIntervention: rapportVisiteForm.dateVisite,
              heureDebut: '08:00',
              statut: 'planifiee',
              clientNom: clientNomStr,
              adresse: rapportVisiteForm.adresseSite || '',
              notes: 'Rapport de visite · ' + (devis.prestation || ''),
              montantPrestataire: 0
            })
          })
        }
      }
    }
    await charger()
    setSavingRapportVisite(false)
    setMsg('✓ Rapport de visite enregistré · mission ajoutée au planning')
  }

  async function supprimerRapportVisite(id) {
    if (!window.confirm('Supprimer ce rapport de visite ?')) return
    var { error } = await db.from('rapports_visite').delete().eq('id', id)
    if (error) { setMsg('Erreur suppression : ' + error.message); return }
    await charger()
  }

  function renderRapportVisiteModal() {
    if (!rapportVisiteModal) return null
    var { client, devis } = rapportVisiteModal
    var upd = function(k, v) { setRapportVisiteForm(function(prev) { return Object.assign({}, prev, { [k]: v }) }) }
    var toggleNuisible = function(n) {
      setRapportVisiteForm(function(prev) {
        var arr = prev.nuisibles || []
        return Object.assign({}, prev, { nuisibles: arr.includes(n) ? arr.filter(function(x) { return x !== n }) : arr.concat(n) })
      })
    }
    var NUISIBLES = ['Cafards', 'Rats', 'Souris', 'Moustiques', 'Mouches', 'Fourmis', 'Termites', 'Punaises de lit', 'Serpents']
    var NIVEAUX = ['Faible', 'Moyen', 'Élevé']
    var inp2 = { width: '100%', padding: '8px 10px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl2 = { display: 'block', fontSize: '11px', fontWeight: '700', color: '#888', marginBottom: '5px', textTransform: 'uppercase' }
    var section = { marginBottom: '16px' }
    return React.createElement('div', { style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000, overflowY: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px' } },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', width: '100%', maxWidth: '680px', padding: '28px' } },

        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' } },
          React.createElement('div', null,
            React.createElement('div', { style: { fontSize: '17px', fontWeight: '700', color: '#0a2e1a' } }, '🔍 Rapport de visite'),
            React.createElement('div', { style: { fontSize: '12px', color: '#888', marginTop: '2px' } }, clientNomComplet(client) + ' · ' + devis.prestation)
          ),
          React.createElement('button', { onClick: function() { setRapportVisiteModal(null) }, style: { background: 'none', border: 'none', fontSize: '22px', cursor: 'pointer', color: '#888' } }, '×')
        ),

        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '16px' } },
          React.createElement('div', null,
            React.createElement('label', { style: lbl2 }, 'Date de visite'),
            React.createElement('input', { type: 'date', value: rapportVisiteForm.dateVisite || '', onChange: function(e) { upd('dateVisite', e.target.value) }, style: inp2 })
          ),
          React.createElement('div', null,
            React.createElement('label', { style: lbl2 }, 'Technicien'),
            personnelAdmin.length > 0
              ? React.createElement('select', {
                  value: rapportVisiteForm.technicien || '',
                  onChange: function(e) { upd('technicien', e.target.value) },
                  style: inp2
                },
                React.createElement('option', { value: '' }, '· Choisir un technicien ·'),
                personnelAdmin.map(function(m) {
                  return React.createElement('option', { key: m.id, value: m.nom }, m.nom + (m.poste ? ' · ' + m.poste : ''))
                })
              )
              : React.createElement('input', { value: rapportVisiteForm.technicien || '', onChange: function(e) { upd('technicien', e.target.value) }, placeholder: 'Nom du technicien', style: inp2 })
          )
        ),

        React.createElement('div', { style: section },
          React.createElement('label', { style: lbl2 }, 'Adresse du site'),
          React.createElement('input', { value: rapportVisiteForm.adresseSite || '', onChange: function(e) { upd('adresseSite', e.target.value) }, placeholder: 'Adresse complète', style: inp2 })
        ),

        rapportVisitePhase === 'saisie' ? React.createElement(React.Fragment, null,

          React.createElement('div', { style: Object.assign({}, section, { backgroundColor: '#fffbeb', border: '2px solid #fcd34d', borderRadius: '10px', padding: '16px' }) },
            React.createElement('label', { style: Object.assign({}, lbl2, { color: '#92400e', fontSize: '12px' }) }, '📝 Notes brutes du technicien'),
            React.createElement('p', { style: { fontSize: '12px', color: '#78350f', marginBottom: '10px', lineHeight: '1.5' } }, 'Colle ici ce que le technicien t\'a envoyé. L\'IA va rédiger le rapport professionnel à partir de ces notes et des photos.'),
            React.createElement('textarea', { value: rapportVisiteForm.notesTechnicien || '', onChange: function(e) { upd('notesTechnicien', e.target.value) }, rows: 7, placeholder: 'Ex : "Appart 3ème étage, plein de cafards dans la cuisine surtout sous l\'évier et derrière le frigo, aussi quelques-uns dans les WC. Pas de rats mais des traces. Client dit que ça dure depuis 2 semaines..."', style: Object.assign({}, inp2, { resize: 'vertical', backgroundColor: '#fff', borderColor: '#fcd34d', fontSize: '13px', lineHeight: '1.6' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, '📷 Photos du terrain'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' } },
              (rapportVisiteForm.photos || []).map(function(url, i) {
                return React.createElement('div', { key: i, style: { position: 'relative' } },
                  React.createElement('img', { src: url, alt: 'Photo ' + (i+1), style: { width: '90px', height: '90px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #e0ddd6' } }),
                  React.createElement('button', { onClick: function() { supprimerPhotoRapport(url, setRapportVisiteForm) }, style: { position: 'absolute', top: '-6px', right: '-6px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 } }, '×')
                )
              })
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #bae6fd', backgroundColor: '#f0f9ff', cursor: uploadingPhotoVisite ? 'wait' : 'pointer', fontSize: '12px', color: '#0369a1', fontWeight: '600' } },
              React.createElement('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: function(e) { Array.from(e.target.files).forEach(function(f) { uploaderPhotoRapport(f, setUploadingPhotoVisite, setRapportVisiteForm) }) }, disabled: uploadingPhotoVisite }),
              uploadingPhotoVisite ? '⏳ Envoi...' : '+ Ajouter des photos'
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #bae6fd', backgroundColor: '#f0f9ff', cursor: uploadingAudioVisite ? 'wait' : 'pointer', fontSize: '12px', color: '#0369a1', fontWeight: '600', marginLeft: '8px' } },
              React.createElement('input', { type: 'file', accept: 'audio/*', multiple: true, style: { display: 'none' }, onChange: function(e) { ajouterAudios(e.target.files, audiosVisite, setAudiosVisite, setUploadingAudioVisite); e.target.value = '' }, disabled: uploadingAudioVisite }),
              uploadingAudioVisite ? '⏳ Lecture…' : '+ Ajouter note vocale'
            ),
            audiosVisite.length > 0 && React.createElement('div', { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' } },
              audiosVisite.map(function(a, i) {
                return React.createElement('div', { key: i, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#0369a1' } },
                  React.createElement('span', null, '🎤 ' + (a.name || ('Note vocale ' + (i + 1)))),
                  React.createElement('button', { type: 'button', onClick: function() { setAudiosVisite(function(prev) { return prev.filter(function(_, j) { return j !== i }) }) }, style: { border: 'none', background: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '13px', padding: 0 } }, '✕')
                )
              })
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #bbf7d0', backgroundColor: '#f0fdf4', cursor: extractingFramesVisite ? 'wait' : 'pointer', fontSize: '12px', color: '#166534', fontWeight: '600' } },
              React.createElement('input', { type: 'file', accept: 'video/*', multiple: true, style: { display: 'none' }, onChange: function(e) {
                ajouterVideosRapport(e.target.files, setVideosVisite, setExtractingFramesVisite)
                e.target.value = ''
              }, disabled: !!extractingFramesVisite }),
              extractingFramesVisite || '🎥 Ajouter des vidéos'
            ),
            videosVisite.length > 0 && React.createElement('div', { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' } },
              videosVisite.map(function(v, i) {
                return React.createElement('div', { key: i, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#166534' } },
                  React.createElement('span', null, '🎥 ' + (v.name || ('Vidéo ' + (i + 1)))),
                  React.createElement('button', { type: 'button', onClick: function() { setVideosVisite(function(prev) { return prev.filter(function(_, j) { return j !== i }) }) }, style: { border: 'none', background: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '13px', padding: 0 } }, '✕')
                )
              })
            )
          ),

          rapportVisiteErreurIA ? React.createElement('div', { style: { backgroundColor: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '6px', padding: '10px 14px', fontSize: '12px', color: '#991b1b', marginBottom: '14px' } }, '❌ ' + rapportVisiteErreurIA) : null,

          React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end', paddingTop: '8px', borderTop: '1px solid #f0ede8' } },
            React.createElement('button', { onClick: function() { setRapportVisiteModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '9px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler'),
            React.createElement('button', {
              onClick: genererRapportVisiteIA,
              disabled: generatingRapportVisite || uploadingPhotoVisite || uploadingAudioVisite || !!extractingFramesVisite || (!rapportVisiteForm.notesTechnicien && !(rapportVisiteForm.photos || []).length && !audiosVisite.length && !videosVisite.length),
              style: { backgroundColor: '#d4a920', color: '#0a2e1a', border: 'none', borderRadius: '6px', padding: '9px 20px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', opacity: (generatingRapportVisite || uploadingPhotoVisite || uploadingAudioVisite || !!extractingFramesVisite || (!rapportVisiteForm.notesTechnicien && !(rapportVisiteForm.photos || []).length && !audiosVisite.length && !videosVisite.length)) ? 0.5 : 1 }
            }, generatingRapportVisite ? '🤖 Analyse en cours...' : '🤖 Générer le rapport avec l\'IA')
          )

        ) : React.createElement(React.Fragment, null,

          React.createElement('div', { style: { backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '12px', color: '#166534', fontWeight: '600' } },
            '✅ Rapport généré par l\'IA · vérifiez et modifiez si nécessaire avant d\'enregistrer'
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Description du site'),
            React.createElement('textarea', { value: rapportVisiteForm.descriptionSite || '', onChange: function(e) { upd('descriptionSite', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Nuisibles observés'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
              NUISIBLES.map(function(n) {
                var checked = (rapportVisiteForm.nuisibles || []).includes(n)
                return React.createElement('label', { key: n, style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12px', cursor: 'pointer', padding: '5px 10px', borderRadius: '20px', border: '1px solid ' + (checked ? '#0a2e1a' : '#e0ddd6'), backgroundColor: checked ? '#f0fdf4' : '#fff', fontWeight: checked ? '600' : '400' } },
                  React.createElement('input', { type: 'checkbox', checked: checked, onChange: function() { toggleNuisible(n) }, style: { display: 'none' } }),
                  n
                )
              }),
              React.createElement('input', { value: rapportVisiteForm.autresNuisible || '', onChange: function(e) { upd('autresNuisible', e.target.value) }, placeholder: 'Autres...', style: Object.assign({}, inp2, { width: '140px', padding: '5px 8px' }) })
            )
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, "Niveau d'infestation"),
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              NIVEAUX.map(function(n) {
                var sel = rapportVisiteForm.niveauInfestation === n
                var color = n === 'Faible' ? '#16a34a' : n === 'Moyen' ? '#d97706' : '#dc2626'
                return React.createElement('button', { key: n, onClick: function() { upd('niveauInfestation', n) }, style: { padding: '7px 18px', borderRadius: '6px', border: '1.5px solid ' + (sel ? color : '#e0ddd6'), backgroundColor: sel ? color : '#fff', color: sel ? '#fff' : '#666', fontSize: '12px', fontWeight: sel ? '700' : '400', cursor: 'pointer', fontFamily: 'inherit' } }, n)
              })
            )
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Zones infestées'),
            React.createElement('textarea', { value: rapportVisiteForm.zonesInfestees || '', onChange: function(e) { upd('zonesInfestees', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Observations techniques'),
            React.createElement('textarea', { value: rapportVisiteForm.observations || '', onChange: function(e) { upd('observations', e.target.value) }, rows: 3, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Recommandations'),
            React.createElement('textarea', { value: rapportVisiteForm.recommandations || '', onChange: function(e) { upd('recommandations', e.target.value) }, rows: 3, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: { backgroundColor: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '10px', padding: '14px', marginBottom: '16px' } },
            React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' } },
              React.createElement('label', { style: Object.assign({}, lbl2, { color: '#0369a1', margin: 0 }) }, '📅 Dates d\'intervention proposées (météo)'),
              React.createElement('button', {
                onClick: function() {
                  setLoadingMeteo(true)
                  fetch('/api/meteo-cotonou')
                    .then(function(r) { return r.json() })
                    .then(function(d) { setMeteoData(d); setLoadingMeteo(false) })
                    .catch(function() { setLoadingMeteo(false) })
                },
                disabled: loadingMeteo,
                style: { background: '#0369a1', color: '#fff', border: 'none', borderRadius: '6px', padding: '6px 14px', fontSize: '11px', fontWeight: '700', cursor: loadingMeteo ? 'wait' : 'pointer', fontFamily: 'inherit', opacity: loadingMeteo ? 0.6 : 1 }
              }, loadingMeteo ? '⏳ Chargement...' : '🌤 Consulter météo 14 j')
            ),
            (rapportVisiteForm.datesProposees || []).length > 0
              ? React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' } },
                  (rapportVisiteForm.datesProposees || []).map(function(d) {
                    return React.createElement('span', { key: d, style: { display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#0369a1', color: '#fff', borderRadius: '20px', padding: '4px 12px', fontSize: '12px', fontWeight: '600' } },
                      d,
                      React.createElement('button', { onClick: function() { upd('datesProposees', (rapportVisiteForm.datesProposees || []).filter(function(x) { return x !== d })) }, style: { background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: '0 0 0 4px', fontSize: '14px', lineHeight: 1 } }, '×')
                    )
                  })
                )
              : React.createElement('p', { style: { fontSize: '12px', color: '#64748b', marginBottom: '8px' } }, 'Aucune date sélectionnée. Cliquez sur « Consulter météo » puis choisissez les créneaux favorables.'),
            meteoData && meteoData.days
              ? React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                  meteoData.days.map(function(d) {
                    var selected = (rapportVisiteForm.datesProposees || []).includes(d.dateFr)
                    var bg = selected ? '#0369a1' : d.suitable ? '#f0fdf4' : '#fef2f2'
                    var color = selected ? '#fff' : d.suitable ? '#065f46' : '#991b1b'
                    var border = selected ? '#0369a1' : d.suitable ? '#bbf7d0' : '#fecaca'
                    return React.createElement('button', {
                      key: d.date,
                      onClick: function() {
                        var dates = rapportVisiteForm.datesProposees || []
                        upd('datesProposees', selected ? dates.filter(function(x) { return x !== d.dateFr }) : dates.concat(d.dateFr))
                      },
                      title: d.label + ' · ' + d.rain + 'mm · ' + d.tempMax + '°C',
                      style: { background: bg, color: color, border: '1px solid ' + border, borderRadius: '8px', padding: '6px 8px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', textAlign: 'center', minWidth: '82px', lineHeight: '1.4' }
                    },
                      React.createElement('div', { style: { fontWeight: '700' } }, d.icon + ' ' + d.dateFr),
                      React.createElement('div', { style: { fontSize: '9px', opacity: 0.85 } }, d.rain + 'mm · ' + d.tempMax + '°C')
                    )
                  })
                )
              : null
          ),

          (rapportVisiteForm.photos || []).length > 0 ? React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, '📷 Photos (' + (rapportVisiteForm.photos || []).length + ')'),
            React.createElement('p', { style: { fontSize: '11px', color: '#888', margin: '0 0 8px' } }, 'Cliquez ✕ pour retirer une capture inutilisable avant d\'enregistrer ou d\'imprimer.'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
              (rapportVisiteForm.photos || []).map(function(url, i) {
                return React.createElement('div', { key: i, style: { position: 'relative' } },
                  React.createElement('img', { src: url, alt: 'Photo ' + (i+1), style: { width: '80px', height: '80px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #e0ddd6' } }),
                  React.createElement('button', { onClick: function() { supprimerPhotoRapport(url, setRapportVisiteForm) }, style: { position: 'absolute', top: '-6px', right: '-6px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 } }, '×')
                )
              })
            )
          ) : null,

          React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid #f0ede8', flexWrap: 'wrap' } },
            React.createElement('button', { onClick: function() { setRapportVisitePhase('saisie') }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '9px 14px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, '◀ Modifier les notes'),
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              React.createElement('button', { onClick: imprimerRapportVisite, style: { background: '#f0f9ff', border: '1px solid #bae6fd', color: '#0369a1', borderRadius: '6px', padding: '9px 16px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' } }, '🖨️ Aperçu & Imprimer'),
              React.createElement('button', { onClick: sauvegarderRapportVisite, disabled: savingRapportVisite, style: { backgroundColor: '#0a2e1a', color: '#d4a920', border: 'none', borderRadius: '6px', padding: '9px 20px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' } }, savingRapportVisite ? '⏳ Enregistrement...' : '💾 Enregistrer')
            )
          )
        )
      )
    )
  }

  var PRODUITS_DEFAUT_INTERV = 'Insecticide : IMPERA 300 CS · traitement des insectes rampants et volants par pulvérisation sur les surfaces, plinthes et zones d\'ombre.\nGel : ROCOGEL · application en points de gel dans les zones d\'infestation (cuisines, sanitaires, fissures et recoins).\nRaticide : VERTOX · mise en place de boîtes d\'appâts sécurisées dans les zones de passage et terriers des rongeurs.'

  // Dérive un pré-remplissage du rapport d'intervention à partir de la fiche de
  // passage remplie par le technicien (la fiche est la source du rapport). Renvoie
  // null si aucune fiche n'existe pour ce devis.
  function ficheVersRapport(devisId, fallbackTech) {
    var fiche = fichesList.find(function(f) { return f.devis_id === devisId })
    if (!fiche) return null
    var cd = fiche.controle_data || {}
    var labels = { insecticides: 'Insecticide', raticides: 'Raticide', desinfectants: 'Désinfectant', fumigants: 'Fumigant', phytosanitaires: 'Phytosanitaire', autres: 'Autre' }
    var prod = fiche.produits || {}
    var prodLignes = Object.keys(prod)
      .filter(function(k) { return prod[k] && String(prod[k]).trim() })
      .map(function(k) { return (labels[k] || k) + ' : ' + prod[k] })
    var dateFr = function(d) { return d ? new Date(d).toLocaleDateString('fr-FR') : '' }
    var jrs = Array.isArray(fiche.journees) ? fiche.journees : []
    var duree = ''
    if (jrs.length) {
      duree = jrs.map(function(j) { return dateFr(j.date) + ' : ' + (j.debut || '') + (j.fin ? ' à ' + j.fin : '') }).join(' ; ')
    } else if (fiche.date_fin_passage && fiche.date_fin_passage !== fiche.date_passage) {
      duree = 'du ' + dateFr(fiche.date_passage) + (fiche.duree_debut ? ' ' + fiche.duree_debut : '') +
              ' au ' + dateFr(fiche.date_fin_passage) + (fiche.duree_fin ? ' ' + fiche.duree_fin : '')
    } else if (fiche.duree_debut || fiche.duree_fin) {
      duree = [fiche.duree_debut, fiche.duree_fin].filter(Boolean).join(' à ')
    }
    var notes = []
    if ((fiche.prestations || []).length) notes.push('Prestations réalisées : ' + fiche.prestations.join(', ') + (fiche.autres_prestation ? ', ' + fiche.autres_prestation : ''))
    if ((fiche.nuisibles || []).length) notes.push('Nuisibles observés : ' + fiche.nuisibles.join(', ') + (fiche.autres_nuisible ? ', ' + fiche.autres_nuisible : ''))
    if (fiche.lieu_prestation) notes.push('Zone / lieu : ' + fiche.lieu_prestation)
    if (prodLignes.length) notes.push('Produits utilisés : ' + prodLignes.join(' ; '))
    if (duree) notes.push('Durée : ' + duree)
    if (fiche.remarques) notes.push('Observations du technicien : ' + fiche.remarques)
    var medNotes = (fiche.medias || []).filter(function(m) { return m && m.note }).map(function(m) { return '- ' + m.note })
    if (medNotes.length) notes.push('Remarques sur les photos :\n' + medNotes.join('\n'))
    if (cd.constat) notes.push('Constat : ' + cd.constat)
    if (cd.recommandations) notes.push('Recommandations terrain : ' + cd.recommandations)
    return {
      dateIntervention: fiche.date_passage || '',
      technicien: fiche.superviseur_nom || fiche.rempli_par || fallbackTech || '',
      zonesTraitees: fiche.lieu_prestation || '',
      produitsUtilises: prodLignes.length ? prodLignes.join('\n') : '',
      dureeIntervention: duree,
      recommandations: cd.recommandations || '',
      notesTechnicien: notes.join('\n'),
      albumUrl: fiche.album_token ? ((typeof window !== 'undefined' ? window.location.origin : 'https://www.phyto-benin.com') + '/album/' + fiche.album_token) : '',
      albumCount: (fiche.medias || []).length,
    }
  }

  function ouvrirNouveauRapportInterv(devis, client) {
    var technicienStr = ''
    var techNoms = interventionsList
      .filter(function(i) { return i.devis_id === devis.id && i.personnel })
      .map(function(i) { return [i.personnel.prenom, i.personnel.nom].filter(Boolean).join(' ') })
    var unique = techNoms.filter(function(n, idx, arr) { return arr.indexOf(n) === idx })
    technicienStr = unique.join(', ')
    var pre = ficheVersRapport(devis.id, technicienStr)
    setRapportIntervModal({ devis, client, editingId: null, fromFiche: !!pre })
    setRapportIntervForm({
      dateIntervention: (pre && pre.dateIntervention) || new Date().toISOString().split('T')[0],
      technicien: (pre && pre.technicien) || technicienStr,
      zonesTraitees: (pre && pre.zonesTraitees) || '',
      produitsUtilises: (pre && pre.produitsUtilises) || PRODUITS_DEFAUT_INTERV,
      methodeApplication: '',
      dureeIntervention: (pre && pre.dureeIntervention) || '',
      resultats: '',
      observations: '',
      recommandations: (pre && pre.recommandations) || '',
      notesTechnicien: (pre && pre.notesTechnicien) || '',
      photos: [],
      albumUrl: (pre && pre.albumUrl) || '',
      albumCount: (pre && pre.albumCount) || 0,
    })
    setRapportIntervPhase('saisie')
    setRapportIntervErreurIA(null)
    setVideosInterv([])
    // Les photos de la fiche (bucket privé) sont copiées vers le rapport (bucket public).
    var fiche = fichesList.find(function(f) { return f.devis_id === devis.id })
    if (fiche) importerPhotosFiche(fiche, setRapportIntervForm, setUploadingPhotoInterv)
  }

  function ouvrirRapportInterv(rapport, devis, client) {
    setRapportIntervModal({ devis, client, editingId: rapport.id })
    var _af = fichesList.find(function(f) { return f.devis_id === (devis && devis.id) })
    var _aurl = (_af && _af.album_token) ? ((typeof window !== 'undefined' ? window.location.origin : 'https://www.phyto-benin.com') + '/album/' + _af.album_token) : ''
    setRapportIntervForm({
      dateIntervention: rapport.date_intervention || '',
      technicien: rapport.technicien || '',
      zonesTraitees: rapport.zones_traitees || '',
      produitsUtilises: rapport.produits_utilises || PRODUITS_DEFAUT_INTERV,
      methodeApplication: rapport.methode_application || '',
      dureeIntervention: rapport.duree_intervention || '',
      resultats: rapport.resultats || '',
      observations: rapport.observations || '',
      recommandations: rapport.recommandations || '',
      notesTechnicien: rapport.notes_technicien || '',
      photos: rapport.photos || [],
      albumUrl: _aurl,
      albumCount: _af ? (_af.medias || []).length : 0,
    })
    setRapportIntervPhase('genere')
    setRapportIntervErreurIA(null)
    setVideosInterv([])
  }

  async function genererRapportIntervIA() {
    if (!rapportIntervModal) return
    setGeneratingRapportInterv(true)
    setRapportIntervErreurIA(null)
    var { devis, client } = rapportIntervModal
    var clientNom = clientNomComplet(client)
    try {
      var totalB64I = (audiosInterv || []).reduce(function(s, a) { return s + (a.data ? a.data.length : 0) }, 0)
      if (totalB64I > AUDIO_MAX_TOTAL_B64) {
        setRapportIntervErreurIA('Notes vocales trop volumineuses au total (~' + Math.round(totalB64I / 1024 / 1024) + ' Mo). Réduisez la durée ou le nombre de notes (limite ~4 Mo au total).')
        setGeneratingRapportInterv(false)
        return
      }
      var res = await fetch('/api/analyze-rapport', {
        method: 'POST',
        headers: await authHeaders(),
        body: JSON.stringify({
          type: 'intervention',
          notes: rapportIntervForm.notesTechnicien,
          photos: rapportIntervForm.photos || [],
          audios: audiosInterv.map(function(a) { return { mimeType: a.mimeType, data: a.data } }),
          videos: videosInterv.map(function(v) { return v.url }),
          context: { clientNom, date: rapportIntervForm.dateIntervention, technicien: rapportIntervForm.technicien, prestation: devis.prestation, audiosCount: audiosInterv.length },
        })
      })
      var data = null
      try { data = await res.json() } catch (_) { data = null }
      if (!res.ok || !data || !data.success) {
        setRapportIntervErreurIA((data && data.error) || ('Erreur serveur (' + res.status + ') · notes vocales trop volumineuses ?'))
      } else {
        var r = data.rapport
        setRapportIntervForm(function(prev) {
          return Object.assign({}, prev, {
            zonesTraitees: r.zonesTraitees || prev.zonesTraitees || '',
            produitsUtilises: prev.produitsUtilises || '',
            methodeApplication: r.methodeApplication || prev.methodeApplication || '',
            dureeIntervention: r.dureeIntervention || prev.dureeIntervention || '',
            resultats: r.resultats || prev.resultats || '',
            observations: r.observations || prev.observations || '',
            recommandations: r.recommandations || prev.recommandations || '',
          })
        })
        await extraireCapturesIA(r.capturesVideo, videosInterv, setRapportIntervForm, setExtractingFramesInterv)
        setRapportIntervPhase('genere')
        setAudiosInterv([])
        setVideosInterv([])
      }
    } catch(e) { setRapportIntervErreurIA(e.message) }
    setGeneratingRapportInterv(false)
  }

  function imprimerRapportInterv() {
    if (!rapportIntervModal) return
    var { client, devis } = rapportIntervModal
    var html = buildRapportIntervHtml(rapportIntervForm, client, devis)
    if (client && client.bilingue) html = appendEnglishPage(html, RAPPORT_INTERV_EN)
    ouvrirDocImprimable(html, 920, 1100)
  }

  async function supprimerRapportInterv() {
    var editingId = rapportIntervModal?.editingId
    if (!editingId) return
    if (!window.confirm('Supprimer ce rapport d\'intervention définitivement ?')) return
    var { error } = await db.from('rapports_intervention').delete().eq('id', editingId)
    if (error) { setMsg('Erreur suppression : ' + error.message); return }
    setRapportIntervModal(null)
    await charger()
  }

  async function supprimerRapportIntervById(id) {
    if (!window.confirm('Supprimer ce rapport d\'intervention ?')) return
    var { error } = await db.from('rapports_intervention').delete().eq('id', id)
    if (error) { setMsg('Erreur suppression : ' + error.message); return }
    await charger()
  }

  async function sauvegarderRapportInterv() {
    if (!rapportIntervModal) return
    setSavingRapportInterv(true)
    var { devis, client, editingId } = rapportIntervModal
    var data = {
      devis_id: devis.id,
      client_id: client.id,
      date_intervention: rapportIntervForm.dateIntervention || null,
      technicien: rapportIntervForm.technicien,
      zones_traitees: rapportIntervForm.zonesTraitees,
      produits_utilises: rapportIntervForm.produitsUtilises,
      methode_application: rapportIntervForm.methodeApplication,
      duree_intervention: rapportIntervForm.dureeIntervention,
      resultats: rapportIntervForm.resultats,
      observations: rapportIntervForm.observations,
      recommandations: rapportIntervForm.recommandations,
      notes_technicien: rapportIntervForm.notesTechnicien || null,
      photos: rapportIntervForm.photos || [],
    }
    if (editingId) {
      var upd = await db.from('rapports_intervention').update(data).eq('id', editingId)
      if (upd.error) { setMsg('Erreur : ' + upd.error.message); setSavingRapportInterv(false); return }
    } else {
      var now = new Date()
      var num = 'RI-' + now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0') + '-' + String(Math.floor(Math.random() * 1000)).padStart(3, '0')
      data.numero_unique = num
      var ins = await db.from('rapports_intervention').insert(data)
      if (ins.error) { setMsg('Erreur : ' + ins.error.message); setSavingRapportInterv(false); return }
    }
    await charger()
    setSavingRapportInterv(false)
    setMsg("✓ Rapport d'intervention enregistré")
  }

  function renderRapportIntervModal() {
    if (!rapportIntervModal) return null
    var { client, devis } = rapportIntervModal
    var upd = function(k, v) { setRapportIntervForm(function(prev) { return Object.assign({}, prev, { [k]: v }) }) }
    var inp2 = { width: '100%', padding: '8px 10px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl2 = { display: 'block', fontSize: '11px', fontWeight: '700', color: '#888', marginBottom: '5px', textTransform: 'uppercase' }
    var section = { marginBottom: '16px' }
    return React.createElement('div', { style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000, overflowY: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px' } },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', width: '100%', maxWidth: '680px', padding: '28px' } },

        React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' } },
          React.createElement('div', null,
            React.createElement('div', { style: { fontSize: '17px', fontWeight: '700', color: '#0a2e1a' } }, "📊 Rapport d'intervention"),
            React.createElement('div', { style: { fontSize: '12px', color: '#888', marginTop: '2px' } }, clientNomComplet(client) + ' · ' + devis.prestation)
          ),
          React.createElement('button', { onClick: function() { setRapportIntervModal(null) }, style: { background: 'none', border: 'none', fontSize: '22px', cursor: 'pointer', color: '#888' } }, '×')
        ),

        rapportIntervModal.fromFiche && React.createElement('div', { style: { background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', padding: '10px 12px', marginBottom: '16px', fontSize: '12px', color: '#065f46', lineHeight: '1.5' } },
          '✓ Pré-rempli depuis la fiche de passage du technicien (date, technicien, produits, durée, zone, observations et photos importées). Complétez puis, au besoin, lancez la rédaction par l\'IA.'
        ),

        React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '16px' } },
          React.createElement('div', null,
            React.createElement('label', { style: lbl2 }, "Date d'intervention"),
            React.createElement('input', { type: 'date', value: rapportIntervForm.dateIntervention || '', onChange: function(e) { upd('dateIntervention', e.target.value) }, style: inp2 })
          ),
          React.createElement('div', null,
            React.createElement('label', { style: lbl2 }, 'Technicien(s)'),
            personnelAdmin.length > 0 && React.createElement('select', {
              value: '',
              onChange: function(e) {
                if (!e.target.value) return
                var current = (rapportIntervForm.technicien || '').trim()
                upd('technicien', current ? current + ', ' + e.target.value : e.target.value)
                e.target.value = ''
              },
              style: Object.assign({}, inp2, { marginBottom: '6px', color: '#555' })
            },
              React.createElement('option', { value: '' }, '+ Ajouter depuis l\'équipe'),
              personnelAdmin.map(function(m) {
                return React.createElement('option', { key: m.id, value: m.nom }, m.nom + (m.poste ? ' · ' + m.poste : ''))
              })
            ),
            React.createElement('input', { value: rapportIntervForm.technicien || '', onChange: function(e) { upd('technicien', e.target.value) }, placeholder: 'Noms des techniciens', style: inp2 })
          )
        ),

        rapportIntervPhase === 'saisie' ? React.createElement(React.Fragment, null,

          React.createElement('div', { style: Object.assign({}, section, { backgroundColor: '#fff7ed', border: '2px solid #fed7aa', borderRadius: '10px', padding: '16px' }) },
            React.createElement('label', { style: Object.assign({}, lbl2, { color: '#7c2d12', fontSize: '12px' }) }, '📝 Notes brutes du technicien'),
            React.createElement('p', { style: { fontSize: '12px', color: '#9a3412', marginBottom: '10px', lineHeight: '1.5' } }, 'Colle ici le retour du technicien. L\'IA va rédiger le rapport professionnel d\'intervention à partir de ces notes et des photos.'),
            React.createElement('textarea', { value: rapportIntervForm.notesTechnicien || '', onChange: function(e) { upd('notesTechnicien', e.target.value) }, rows: 7, placeholder: 'Ex : "Zone cuisine traitée avec IMPERA 300 CS, rats dans la réserve on a posé 4 boîtes VERTOX, quelques cafards dans les WC traités au ROCOGEL. Durée 2h. Client pas là au retour mais il faut revenir vérifier dans 15j..."', style: Object.assign({}, inp2, { resize: 'vertical', backgroundColor: '#fff', borderColor: '#fed7aa', fontSize: '13px', lineHeight: '1.6' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, '📷 Photos du terrain'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' } },
              (rapportIntervForm.photos || []).map(function(url, i) {
                return React.createElement('div', { key: i, style: { position: 'relative' } },
                  React.createElement('img', { src: url, alt: 'Photo ' + (i+1), style: { width: '90px', height: '90px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #e0ddd6' } }),
                  React.createElement('button', { onClick: function() { supprimerPhotoRapport(url, setRapportIntervForm) }, style: { position: 'absolute', top: '-6px', right: '-6px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 } }, '×')
                )
              })
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #fed7aa', backgroundColor: '#fff7ed', cursor: uploadingPhotoInterv ? 'wait' : 'pointer', fontSize: '12px', color: '#c2410c', fontWeight: '600' } },
              React.createElement('input', { type: 'file', accept: 'image/*', multiple: true, style: { display: 'none' }, onChange: function(e) { Array.from(e.target.files).forEach(function(f) { uploaderPhotoRapport(f, setUploadingPhotoInterv, setRapportIntervForm) }) }, disabled: uploadingPhotoInterv }),
              uploadingPhotoInterv ? '⏳ Envoi...' : '+ Ajouter des photos'
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #bae6fd', backgroundColor: '#f0f9ff', cursor: uploadingAudioInterv ? 'wait' : 'pointer', fontSize: '12px', color: '#0369a1', fontWeight: '600', marginLeft: '8px' } },
              React.createElement('input', { type: 'file', accept: 'audio/*', multiple: true, style: { display: 'none' }, onChange: function(e) { ajouterAudios(e.target.files, audiosInterv, setAudiosInterv, setUploadingAudioInterv); e.target.value = '' }, disabled: uploadingAudioInterv }),
              uploadingAudioInterv ? '⏳ Lecture…' : '+ Ajouter note vocale'
            ),
            audiosInterv.length > 0 && React.createElement('div', { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' } },
              audiosInterv.map(function(a, i) {
                return React.createElement('div', { key: i, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#0369a1' } },
                  React.createElement('span', null, '🎤 ' + (a.name || ('Note vocale ' + (i + 1)))),
                  React.createElement('button', { type: 'button', onClick: function() { setAudiosInterv(function(prev) { return prev.filter(function(_, j) { return j !== i }) }) }, style: { border: 'none', background: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '13px', padding: 0 } }, '✕')
                )
              })
            ),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '6px', border: '1.5px dashed #bbf7d0', backgroundColor: '#f0fdf4', cursor: extractingFramesInterv ? 'wait' : 'pointer', fontSize: '12px', color: '#166534', fontWeight: '600' } },
              React.createElement('input', { type: 'file', accept: 'video/*', multiple: true, style: { display: 'none' }, onChange: function(e) {
                ajouterVideosRapport(e.target.files, setVideosInterv, setExtractingFramesInterv)
                e.target.value = ''
              }, disabled: !!extractingFramesInterv }),
              extractingFramesInterv || '🎥 Ajouter des vidéos'
            ),
            videosInterv.length > 0 && React.createElement('div', { style: { marginTop: '8px', display: 'flex', flexDirection: 'column', gap: '4px' } },
              videosInterv.map(function(v, i) {
                return React.createElement('div', { key: i, style: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', color: '#166534' } },
                  React.createElement('span', null, '🎥 ' + (v.name || ('Vidéo ' + (i + 1)))),
                  React.createElement('button', { type: 'button', onClick: function() { setVideosInterv(function(prev) { return prev.filter(function(_, j) { return j !== i }) }) }, style: { border: 'none', background: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '13px', padding: 0 } }, '✕')
                )
              })
            )
          ),

          React.createElement('div', { style: Object.assign({}, section, { backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '14px' }) },
            React.createElement('label', { style: Object.assign({}, lbl2, { color: '#166534' }) }, '🧪 Produits utilisés'),
            React.createElement('p', { style: { fontSize: '11px', color: '#166534', marginBottom: '8px' } }, 'Pré-rempli avec vos produits homologués · modifiable si besoin.'),
            React.createElement('textarea', { value: rapportIntervForm.produitsUtilises || '', onChange: function(e) { upd('produitsUtilises', e.target.value) }, rows: 5, style: Object.assign({}, inp2, { resize: 'vertical', backgroundColor: '#fff' }) })
          ),

          rapportIntervErreurIA ? React.createElement('div', { style: { backgroundColor: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '6px', padding: '10px 14px', fontSize: '12px', color: '#991b1b', marginBottom: '14px' } }, '❌ ' + rapportIntervErreurIA) : null,

          React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end', paddingTop: '8px', borderTop: '1px solid #f0ede8' } },
            React.createElement('button', { onClick: function() { setRapportIntervModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '9px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler'),
            React.createElement('button', {
              onClick: genererRapportIntervIA,
              disabled: generatingRapportInterv || uploadingPhotoInterv || uploadingAudioInterv || !!extractingFramesInterv || (!rapportIntervForm.notesTechnicien && !(rapportIntervForm.photos || []).length && !audiosInterv.length && !videosInterv.length),
              style: { backgroundColor: '#d4a920', color: '#0a2e1a', border: 'none', borderRadius: '6px', padding: '9px 20px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', opacity: (generatingRapportInterv || uploadingPhotoInterv || uploadingAudioInterv || !!extractingFramesInterv || (!rapportIntervForm.notesTechnicien && !(rapportIntervForm.photos || []).length && !audiosInterv.length && !videosInterv.length)) ? 0.5 : 1 }
            }, generatingRapportInterv ? '🤖 Analyse en cours...' : '🤖 Générer le rapport avec l\'IA')
          )

        ) : React.createElement(React.Fragment, null,

          React.createElement('div', { style: { backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px', padding: '10px 14px', marginBottom: '16px', fontSize: '12px', color: '#166534', fontWeight: '600' } },
            '✅ Rapport généré par l\'IA · vérifiez et modifiez si nécessaire avant d\'enregistrer'
          ),

          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginBottom: '16px' } },
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, "Méthode d'application"),
              React.createElement('input', { value: rapportIntervForm.methodeApplication || '', onChange: function(e) { upd('methodeApplication', e.target.value) }, style: inp2 })
            ),
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, "Durée de l'intervention"),
              React.createElement('input', { value: rapportIntervForm.dureeIntervention || '', onChange: function(e) { upd('dureeIntervention', e.target.value) }, style: inp2 })
            )
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Zones traitées'),
            React.createElement('textarea', { value: rapportIntervForm.zonesTraitees || '', onChange: function(e) { upd('zonesTraitees', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Produits utilisés'),
            React.createElement('textarea', { value: rapportIntervForm.produitsUtilises || '', onChange: function(e) { upd('produitsUtilises', e.target.value) }, rows: 5, placeholder: 'Ex: IMPERA 300 CS, ROCOGEL, VERTOX', style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Résultats obtenus'),
            React.createElement('textarea', { value: rapportIntervForm.resultats || '', onChange: function(e) { upd('resultats', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Observations'),
            React.createElement('textarea', { value: rapportIntervForm.observations || '', onChange: function(e) { upd('observations', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, 'Recommandations / suivi'),
            React.createElement('textarea', { value: rapportIntervForm.recommandations || '', onChange: function(e) { upd('recommandations', e.target.value) }, rows: 2, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          (rapportIntervForm.photos || []).length > 0 ? React.createElement('div', { style: section },
            React.createElement('label', { style: lbl2 }, '📷 Photos (' + (rapportIntervForm.photos || []).length + ')'),
            React.createElement('p', { style: { fontSize: '11px', color: '#888', margin: '0 0 8px' } }, 'Cliquez ✕ pour retirer une capture inutilisable avant d\'enregistrer ou d\'imprimer.'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
              (rapportIntervForm.photos || []).map(function(url, i) {
                return React.createElement('div', { key: i, style: { position: 'relative' } },
                  React.createElement('img', { src: url, alt: 'Photo ' + (i+1), style: { width: '80px', height: '80px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #e0ddd6' } }),
                  React.createElement('button', { onClick: function() { supprimerPhotoRapport(url, setRapportIntervForm) }, style: { position: 'absolute', top: '-6px', right: '-6px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '50%', width: '18px', height: '18px', fontSize: '11px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1 } }, '×')
                )
              })
            )
          ) : null,

          React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid #f0ede8', flexWrap: 'wrap' } },
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              React.createElement('button', { onClick: function() { setRapportIntervPhase('saisie') }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '9px 14px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, '◀ Modifier les notes'),
              rapportIntervModal?.editingId && React.createElement('button', { onClick: supprimerRapportInterv, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '6px', padding: '9px 14px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑 Supprimer')
            ),
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              React.createElement('button', { onClick: imprimerRapportInterv, style: { background: '#fff7ed', border: '1px solid #fed7aa', color: '#c2410c', borderRadius: '6px', padding: '9px 16px', fontSize: '13px', fontWeight: '600', cursor: 'pointer', fontFamily: 'inherit' } }, '🖨️ Aperçu & Imprimer'),
              React.createElement('button', { onClick: sauvegarderRapportInterv, disabled: savingRapportInterv, style: { backgroundColor: '#0a2e1a', color: '#d4a920', border: 'none', borderRadius: '6px', padding: '9px 20px', fontSize: '13px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' } }, savingRapportInterv ? '⏳ Enregistrement...' : '💾 Enregistrer')
            )
          )
        )
      )
    )
  }

  function reouvrirFicheModal(f, client) {
    setFicheForm({
      nomClient: [(client && client.prenom) || '', (client && client.nom) || ''].filter(Boolean).join(' '),
      adresse: (client && client.adresse) || '',
      tel: (client && client.telephone) || '',
      mob: '',
      typePassage: f.type_passage || '',
      prestations: f.prestations || [],
      autresPrestation: f.autres_prestation || '',
      lieuPrestation: f.lieu_prestation || '',
      nuisibles: f.nuisibles || [],
      autresNuisible: f.autres_nuisible || '',
      produits: f.produits || { insecticides: '', raticides: '', desinfectants: '', fumigants: '', phytosanitaires: '', autres: '' },
      produitsCoches: f.produits ? Object.keys(f.produits).filter(function(k) { return !!f.produits[k] }) : [],
      dureeDebut: f.duree_debut || '',
      dureeFin: f.duree_fin || '',
      remarques: f.remarques || '',
      datePassage: f.date_passage || '',
      dateFinPassage: f.date_fin_passage || '',
      journees: Array.isArray(f.journees) ? f.journees : [],
      clientSignataire: f.client_signataire || ((f.controle_data || {}).clientSignataire) || '',
      signatureClient: f.signature_client_data_url || ((f.controle_data || {}).signatureDataUrl) || '',
      signatureTech: f.signature_tech_data_url || '',
      superviseurNom: f.superviseur_nom || '',
      superviseurContact: f.superviseur_contact || '',
      controleData: (function() {
        var cd = f.controle_data || {}
        var p = cd.postes || {}
        // Repli parc client si la fiche n'a pas encore de N° d'étiquettes.
        if (!(p.etiquettes || '').trim() && client && client.etiquettes_postes) {
          return Object.assign({}, cd, { postes: Object.assign({}, p, { etiquettes: client.etiquettes_postes }) })
        }
        return cd
      })(),
    })
    setFicheModal({ client: client || {}, editingId: f.id, existingNumero: f.numero_unique, medias: f.medias || [] })
    // Signer les URLs des médias pour l'aperçu/retouche dans l'éditeur.
    if ((f.medias || []).length) {
      signMediasAdmin(f.medias).then(function(signed) {
        setFicheModal(function(prev) { return (prev && prev.editingId === f.id) ? Object.assign({}, prev, { medias: signed }) : prev })
      })
    }
  }

  // ── FICHES DE PASSAGE ──────────────────────────────
  function ouvrirFicheModal(c, devis) {
    var now = new Date()
    var yyyy = now.getFullYear()
    var mm = String(now.getMonth() + 1).padStart(2, '0')
    var dd = String(now.getDate()).padStart(2, '0')
    setFicheForm({
      nomClient: [(c.prenom || ''), c.nom].filter(Boolean).join(' '),
      adresse: c.adresse || '',
      tel: c.telephone || '',
      mob: '',
      typePassage: '',
      prestations: [],
      autresPrestation: devis ? (devis.prestation || '') : '',
      lieuPrestation: '',
      nuisibles: [],
      autresNuisible: '',
      produits: { insecticides: 'IMPERA 300 CS / ROCOGEL', raticides: 'VERTOX', desinfectants: '', fumigants: '', phytosanitaires: '', autres: '' },
      produitsCoches: [],
      dureeDebut: '',
      dureeFin: '',
      remarques: '',
      datePassage: yyyy + '-' + mm + '-' + dd,
      dateFinPassage: '',
      journees: [{ date: yyyy + '-' + mm + '-' + dd, debut: '', fin: '' }],
      clientSignataire: '',
      signatureClient: '',
      signatureTech: '',
      superviseurNom: '',
      superviseurContact: '',
      // Parc du client pré-rempli : la fiche de contrôle part des N° déjà posés.
      controleData: { postes: { etiquettes: c.etiquettes_postes || '' } },
    })
    setFicheModal({ client: c, devis: devis || null })
  }

  async function saveFichePassage() {
    setSavingFiche(true); setMsg('')
    try {
      var estControle = ficheForm.typePassage === 'Contrôle'
      var jrs = (ficheForm.journees || []).filter(function(j) { return j && (j.date || j.debut || j.fin) })
      var jr0 = jrs[0] || { date: ficheForm.datePassage, debut: ficheForm.dureeDebut, fin: ficheForm.dureeFin }
      var dpass = jr0.date || ficheForm.datePassage
      var dfin = jrs.length > 1 ? jrs[jrs.length - 1].date : (ficheForm.dateFinPassage || null)
      var ficheData = {
        type_passage: ficheForm.typePassage,
        prestations: ficheForm.prestations,
        autres_prestation: ficheForm.autresPrestation,
        lieu_prestation: ficheForm.lieuPrestation,
        nuisibles: ficheForm.nuisibles,
        autres_nuisible: ficheForm.autresNuisible,
        produits: ficheForm.produits,
        duree_debut: jr0.debut || '',
        duree_fin: jr0.fin || '',
        journees: jrs,
        remarques: ficheForm.remarques,
        date_passage: dpass,
        date_fin_passage: dfin || null,
        client_signataire: ficheForm.clientSignataire || null,
        signature_client_data_url: ficheForm.signatureClient || null,
        signature_tech_data_url: ficheForm.signatureTech || null,
        superviseur_nom: ficheForm.superviseurNom,
        superviseur_contact: ficheForm.superviseurContact,
        controle_data: estControle ? (ficheForm.controleData || {}) : null,
      }
      // Médias retouchés au bureau (légendes éditées, photos retirées). Seulement
      // en édition : on nettoie l'URL signée (éphémère), on garde path/type/name/note.
      if (ficheModal.medias) {
        ficheData.medias = ficheModal.medias.map(function(m) { return { path: m.path, type: m.type, name: m.name, note: m.note || '' } })
      }
      var ficheNumero
      var isEditing = !!ficheModal.editingId
      var opErr
      if (isEditing) {
        ficheNumero = ficheModal.existingNumero
        var upd = await db.from('fiches_passage').update(ficheData).eq('id', ficheModal.editingId)
        opErr = upd.error
      } else {
        var { data: numero } = await db.rpc('generate_fiche_numero')
        ficheNumero = numero || ('FP-GSE-' + new Date().getFullYear() + '-' + Date.now().toString().slice(-4))
        // Fiche de contrôle : préfixe FC (réutilise la même séquence que FP).
        if (estControle && ficheNumero) ficheNumero = ficheNumero.replace(/^FP/, 'FC')
        ficheData.numero_unique = ficheNumero
        ficheData.client_id = ficheModal.client.id
        if (ficheModal.devis) ficheData.devis_id = ficheModal.devis.id
        var ins = await db.from('fiches_passage').insert(ficheData).select().single()
        opErr = ins.error
      }
      if (opErr) { setMsg('Erreur: ' + opErr.message); setSavingFiche(false); return }
      // Sync parc : la fiche de contrôle reflète les N° réellement en place → on met à jour
      // le parc du client (source de vérité partagée avec le stock et la fiche client).
      if (estControle) {
        var etqFiche = (((ficheForm.controleData || {}).postes || {}).etiquettes || '').trim()
        var cidFiche = ficheModal.client && ficheModal.client.id
        if (cidFiche && etqFiche && parseEtiquettes(etqFiche).ok) {
          await db.from('clients').update({ etiquettes_postes: etqFiche }).eq('id', cidFiche)
        }
      }
      if (!isEditing && ficheModal.devis) await avancerEtapeMin(ficheModal.devis.id, 'certificat')
      var mediasSignes = await signMediasAdmin(ficheModal.medias)
      var html = estControle
        ? buildFicheControleHtml(ficheData, ficheModal.client, ficheNumero, mediasSignes, { bilingue: !!(ficheModal.client && ficheModal.client.bilingue) })
        : buildFichePassageHtml(ficheForm, ficheModal.client, ficheNumero, mediasSignes, { bilingue: !!(ficheModal.client && ficheModal.client.bilingue) })
      ouvrirDocImprimable(html, 920, 1100)
      setFicheModal(null)
      setMsg(isEditing ? '✓ Fiche mise à jour · imprimez en PDF' : '✓ Fiche ' + ficheNumero + ' créée · imprimez en PDF')
    } catch(e) { setMsg('Erreur: ' + e.message) }
    setSavingFiche(false)
  }

  function renderFicheModal() {
    if (!ficheModal) return null
    var c = ficheModal.client
    var upd = function(field, val) { setFicheForm(function(prev) { return Object.assign({}, prev, { [field]: val }) }) }
    var updProd = function(key, val) { setFicheForm(function(prev) { return Object.assign({}, prev, { produits: Object.assign({}, prev.produits, { [key]: val }) }) }) }
    var toggleArr = function(field, val) { setFicheForm(function(prev) { var arr = prev[field] || []; var next = arr.includes(val) ? arr.filter(function(x) { return x !== val }) : arr.concat(val); return Object.assign({}, prev, { [field]: next }) }) }
    var inp2 = { width: '100%', padding: '7px 10px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl2 = { display: 'block', fontSize: '10px', fontWeight: '700', color: '#888', marginBottom: '4px', textTransform: 'uppercase' }
    var chkLbl = { display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', color: '#333', cursor: 'pointer', marginRight: '14px' }
    var chkStyle = { width: '14px', height: '14px', accentColor: '#0a2e1a', cursor: 'pointer' }

    var TYPES_PASSAGE = ['Contractuel', 'Occasionnel', 'Essai', 'Contrôle']
    var TYPES_PRESTA = ['Désinsectisation', 'Désinfection', 'Dératisation', 'Fumigation', 'Traitement phytosanitaire espaces verts']
    var NUISIBLES = ['Insectes rampants', 'Insectes volants', 'Rongeurs', 'Microbes']
    var PRODUITS_CATS = [
      { key: 'insecticides', label: 'Insecticides (Rampants / Volants)' },
      { key: 'raticides', label: 'Raticides (Rats / Souris)' },
      { key: 'desinfectants', label: 'Désinfectants (Bactéries, virus, champignons)' },
      { key: 'fumigants', label: 'Fumigants' },
      { key: 'phytosanitaires', label: 'Phytosanitaires (espèces vertes)' },
      { key: 'autres', label: 'Autres (à préciser)' },
    ]

    // Mode contrôle : le type « Contrôle » bascule le modal sur les rubriques de
    // la fiche de contrôle (postes d'appâtage, infestation, constat, reco…).
    var estControle = ficheForm.typePassage === 'Contrôle'
    var NIVEAUX_CONSO = ['Nul', 'Faible', 'Moyen', 'Fort']
    var NIVEAUX_INFEST = ['Nul', 'Faible', 'Modéré', 'Élevé']
    var cd = ficheForm.controleData || {}
    var updCtrl = function(field, val) { setFicheForm(function(prev) { return Object.assign({}, prev, { controleData: Object.assign({}, prev.controleData, { [field]: val }) }) }) }
    var updPoste = function(field, val) { setFicheForm(function(prev) { var p = prev.controleData || {}; return Object.assign({}, prev, { controleData: Object.assign({}, p, { postes: Object.assign({}, p.postes, { [field]: val }) }) }) }) }
    var updInfest = function(n, val) { setFicheForm(function(prev) { var p = prev.controleData || {}; var inf = Object.assign({}, p.infestation); inf[n] = inf[n] === val ? '' : val; return Object.assign({}, prev, { controleData: Object.assign({}, p, { infestation: inf }) }) }) }
    var pillBtn = function(on) { return { fontSize: '12px', padding: '4px 10px', borderRadius: '14px', cursor: 'pointer', fontFamily: 'inherit', border: '1px solid ' + (on ? '#0a2e1a' : '#d1d5db'), backgroundColor: on ? '#0a2e1a' : '#fff', color: on ? '#fff' : '#555', fontWeight: on ? '600' : '400' } }
    // Retouche des photos au bureau : légende éditable + retrait avant génération.
    var mediasEdit = (ficheModal && ficheModal.medias) || []
    var updMediaNote = function(i, val) { setFicheModal(function(prev) { if (!prev) return prev; var arr = (prev.medias || []).slice(); arr[i] = Object.assign({}, arr[i], { note: val }); return Object.assign({}, prev, { medias: arr }) }) }
    var removeMedia = function(i) { setFicheModal(function(prev) { if (!prev) return prev; return Object.assign({}, prev, { medias: (prev.medias || []).filter(function(_, j) { return j !== i }) }) }) }

    return React.createElement('div', {
      style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 1000, overflowY: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '24px' },
      onClick: function(e) { if (e.target === e.currentTarget) setFicheModal(null) }
    },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', width: '100%', maxWidth: '720px', marginTop: '20px', overflow: 'hidden' } },

        // Header
        React.createElement('div', { style: { background: '#0a2e1a', padding: '18px 24px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
          React.createElement('div', null,
            React.createElement('div', { style: { color: '#d4a920', fontSize: '10px', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: '3px' } }, 'Global Solutions Entreprise'),
            React.createElement('div', { style: { color: '#fff', fontSize: '16px', fontWeight: '700' } }, estControle ? '🔎 Nouvelle fiche de contrôle' : '📋 Nouvelle fiche de passage')
          ),
          React.createElement('button', { onClick: function() { setFicheModal(null) }, style: { background: 'none', border: 'none', color: '#fff', fontSize: '20px', cursor: 'pointer' } }, '×')
        ),

        React.createElement('div', { style: { padding: '24px' } },

          // Client pré-rempli (lecture seule)
          React.createElement('div', { style: { background: '#f7f7f5', border: '1px solid #e8e6e0', borderRadius: '8px', padding: '12px 16px', marginBottom: '20px', fontSize: '13px', color: '#444' } },
            React.createElement('span', { style: { fontWeight: '700', color: '#0a2e1a' } }, 'Client : '),
            (c.prenom || '') + ' ' + c.nom + (c.entreprise ? ' · ' + c.entreprise : '') + (c.telephone ? ' · ' + c.telephone : '')
          ),

          // Adresse / Tel / Mob
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px', marginBottom: '16px' } },
            React.createElement('div', { style: { gridColumn: '1/-1' } },
              React.createElement('label', { style: lbl2 }, 'Adresse'),
              React.createElement('input', { value: ficheForm.adresse || '', onChange: function(e) { upd('adresse', e.target.value) }, style: inp2 })
            ),
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, 'Téléphone'),
              React.createElement('input', { value: ficheForm.tel || '', onChange: function(e) { upd('tel', e.target.value) }, style: inp2 })
            ),
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, 'Mobile'),
              React.createElement('input', { value: ficheForm.mob || '', onChange: function(e) { upd('mob', e.target.value) }, style: inp2 })
            ),
          ),

          // Journées d'intervention : date + horaires par jour
          React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, "Journées d'intervention"),
            (ficheForm.journees || []).map(function(j, i) {
              var setJ = function(field, v) { setFicheForm(function(p) { var a = (p.journees || []).slice(); a[i] = Object.assign({}, a[i], { [field]: v }); return Object.assign({}, p, { journees: a }) }) }
              return React.createElement('div', { key: i, style: { display: 'flex', gap: '8px', alignItems: 'flex-end', border: '1px solid #e5e7eb', borderRadius: '8px', padding: '8px', marginBottom: '6px', background: '#fafafa' } },
                React.createElement('div', { style: { flex: '1.4' } },
                  React.createElement('label', { style: Object.assign({}, lbl2, { fontSize: '10px' }) }, 'Jour ' + (i + 1)),
                  React.createElement('input', { type: 'date', value: j.date || '', onChange: function(e) { setJ('date', e.target.value) }, style: inp2 })
                ),
                React.createElement('div', { style: { flex: '1' } },
                  React.createElement('label', { style: Object.assign({}, lbl2, { fontSize: '10px' }) }, 'Début'),
                  React.createElement('input', { value: j.debut || '', placeholder: '08h00', onChange: function(e) { setJ('debut', e.target.value) }, style: inp2 })
                ),
                React.createElement('div', { style: { flex: '1' } },
                  React.createElement('label', { style: Object.assign({}, lbl2, { fontSize: '10px' }) }, 'Fin'),
                  React.createElement('input', { value: j.fin || '', placeholder: '17h00', onChange: function(e) { setJ('fin', e.target.value) }, style: inp2 })
                ),
                (ficheForm.journees || []).length > 1 ? React.createElement('button', { type: 'button', onClick: function() { setFicheForm(function(p) { return Object.assign({}, p, { journees: (p.journees || []).filter(function(_, k) { return k !== i }) }) }) }, style: { background: '#fff', border: '1px solid #e5b4b4', color: '#991b1b', borderRadius: '6px', padding: '7px 9px', fontSize: '12px', cursor: 'pointer' } }, '×') : null
              )
            }),
            React.createElement('button', { type: 'button', onClick: function() { setFicheForm(function(p) { var a = (p.journees || []).slice(); var last = a[a.length - 1]; var nd = ''; if (last && last.date) { var dd = new Date(last.date); dd.setDate(dd.getDate() + 1); nd = dd.toISOString().slice(0, 10) } a.push({ date: nd, debut: '', fin: '' }); return Object.assign({}, p, { journees: a }) }) }, style: { background: '#fff', border: '1px dashed #d4a920', color: '#0a2e1a', borderRadius: '6px', padding: '8px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', width: '100%' } }, '+ Ajouter une journée')
          ),

          // Type de passage
          React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, 'Type de passage'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' } },
              TYPES_PASSAGE.map(function(t) {
                return React.createElement('label', { key: t, style: chkLbl },
                  React.createElement('input', { type: 'radio', name: 'typePassage', value: t, checked: ficheForm.typePassage === t, onChange: function() { upd('typePassage', t) }, style: chkStyle }),
                  t
                )
              })
            )
          ),

          // Type de prestation (fiche de passage uniquement)
          !estControle && React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, 'Type de prestation'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' } },
              TYPES_PRESTA.map(function(t) {
                return React.createElement('div', { key: t, style: Object.assign({}, chkLbl, { userSelect: 'none' }), onClick: function() { toggleArr('prestations', t) } },
                  React.createElement('input', { type: 'checkbox', checked: (ficheForm.prestations || []).includes(t), onChange: function() {}, style: chkStyle }),
                  t
                )
              })
            ),
            React.createElement('div', { style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '6px' } },
              React.createElement('span', { style: { fontSize: '12px', color: '#666' } }, 'Autres :'),
              React.createElement('input', { value: ficheForm.autresPrestation || '', onChange: function(e) { upd('autresPrestation', e.target.value) }, placeholder: 'préciser', style: Object.assign({}, inp2, { flex: 1 }) })
            )
          ),

          // Lieu
          React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, 'Lieu de prestation'),
            React.createElement('input', { value: ficheForm.lieuPrestation || '', onChange: function(e) { upd('lieuPrestation', e.target.value) }, style: inp2 })
          ),

          // Nuisibles (fiche de passage uniquement ; en contrôle, voir infestation)
          !estControle && React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, 'Nuisibles présents'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '6px' } },
              NUISIBLES.map(function(n) {
                return React.createElement('div', { key: n, style: Object.assign({}, chkLbl, { userSelect: 'none' }), onClick: function() { toggleArr('nuisibles', n) } },
                  React.createElement('input', { type: 'checkbox', checked: (ficheForm.nuisibles || []).includes(n), onChange: function() {}, style: chkStyle }),
                  n
                )
              })
            ),
            React.createElement('div', { style: { marginTop: '8px', display: 'flex', alignItems: 'center', gap: '6px' } },
              React.createElement('span', { style: { fontSize: '12px', color: '#666' } }, 'Autres :'),
              React.createElement('input', { value: ficheForm.autresNuisible || '', onChange: function(e) { upd('autresNuisible', e.target.value) }, placeholder: 'préciser', style: Object.assign({}, inp2, { flex: 1 }) })
            )
          ),

          // Produits phytopharmaceutiques (fiche de passage uniquement)
          !estControle && React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('label', { style: lbl2 }, 'Produits phytopharmaceutiques appliqués'),
            React.createElement('div', { style: { background: '#f7f7f5', border: '1px solid #e8e6e0', borderRadius: '8px', padding: '12px', marginTop: '6px' } },
              PRODUITS_CATS.map(function(cat) {
                var coched = (ficheForm.produitsCoches || []).includes(cat.key)
                return React.createElement('div', { key: cat.key, style: { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' } },
                  React.createElement('input', { type: 'checkbox', checked: coched, onChange: function() { toggleArr('produitsCoches', cat.key) }, style: chkStyle }),
                  React.createElement('span', { style: { fontSize: '12px', color: '#444', minWidth: '260px' } }, cat.label),
                  React.createElement('input', { value: (ficheForm.produits || {})[cat.key] || '', onChange: function(e) { updProd(cat.key, e.target.value) }, placeholder: 'Nom du produit utilisé', style: Object.assign({}, inp2, { flex: 1, fontSize: '12px', padding: '5px 8px' }) })
                )
              })
            )
          ),

          // Remarques (fiche de passage uniquement)
          !estControle && React.createElement('div', { style: { marginBottom: '20px' } },
            React.createElement('label', { style: lbl2 }, 'Remarques'),
            React.createElement('textarea', { value: ficheForm.remarques || '', onChange: function(e) { upd('remarques', e.target.value) }, rows: 3, style: Object.assign({}, inp2, { resize: 'vertical' }) })
          ),

          // Rubriques fiche de CONTRÔLE (postes d'appâtage, infestation, constat…)
          estControle && React.createElement('div', { style: { marginBottom: '20px', background: '#f7faf7', border: '1px solid #dbe8db', borderRadius: '8px', padding: '14px 16px' } },
            React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#0a2e1a', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '12px' } }, '🔎 Fiche de contrôle'),

            React.createElement('label', { style: lbl2 }, "Relevé des postes d'appâtage"),
            React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '8px' } },
              React.createElement('div', null, React.createElement('div', { style: { fontSize: '11px', color: '#666', marginBottom: '3px' } }, 'Installés'), React.createElement('input', { type: 'number', value: (cd.postes && cd.postes.installes) || '', onChange: function(e) { updPoste('installes', e.target.value) }, placeholder: 'ex : 12', style: inp2 })),
              React.createElement('div', null, React.createElement('div', { style: { fontSize: '11px', color: '#666', marginBottom: '3px' } }, 'Consommés / actifs'), React.createElement('input', { type: 'number', value: (cd.postes && cd.postes.actifs) || '', onChange: function(e) { updPoste('actifs', e.target.value) }, placeholder: 'ex : 4', style: inp2 }))
            ),
            React.createElement('div', { style: { fontSize: '11px', color: '#666', margin: '4px 0 3px' } }, 'N° des étiquettes posées'),
            React.createElement('input', { value: (cd.postes && cd.postes.etiquettes) || '', onChange: function(e) { updPoste('etiquettes', e.target.value) }, placeholder: 'ex : 1-107, 109-150', style: Object.assign({}, inp2, { marginBottom: '2px' }) }),
            (function() {
              if (!((cd.postes && cd.postes.etiquettes) || '').trim()) return null
              var r = parseEtiquettes(cd.postes.etiquettes)
              if (!r.ok) return React.createElement('div', { style: { fontSize: '11px', color: '#991b1b', marginBottom: '8px' } }, '⚠ ' + r.error)
              return React.createElement('div', { style: { fontSize: '11px', color: '#1a6b38', marginBottom: '8px' } }, r.count + ' poste(s)' + (r.ranges.length > 1 ? ' · plages non contiguës' : ''))
            })(),
            React.createElement('div', { style: { fontSize: '11px', color: '#666', margin: '4px 0 3px' } }, 'Niveau de consommation'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' } },
              NIVEAUX_CONSO.map(function(v) { var on = (cd.postes && cd.postes.niveau) === v; return React.createElement('button', { key: v, type: 'button', onClick: function() { updPoste('niveau', on ? '' : v) }, style: pillBtn(on) }, v) })
            ),
            React.createElement('input', { value: (cd.postes && cd.postes.remarque) || '', onChange: function(e) { updPoste('remarque', e.target.value) }, placeholder: 'Postes déplacés / rechargés', style: Object.assign({}, inp2, { marginBottom: '14px' }) }),

            React.createElement('label', { style: lbl2 }, "Niveau d'infestation constaté"),
            NUISIBLES.map(function(n) {
              return React.createElement('div', { key: n, style: { marginBottom: '8px' } },
                React.createElement('div', { style: { fontSize: '12px', color: '#555', marginBottom: '3px' } }, n),
                React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                  NIVEAUX_INFEST.map(function(v) { var on = (cd.infestation || {})[n] === v; return React.createElement('button', { key: v, type: 'button', onClick: function() { updInfest(n, v) }, style: pillBtn(on) }, v) })
                )
              )
            }),

            React.createElement('div', { style: { marginTop: '10px' } },
              React.createElement('label', { style: lbl2 }, 'Constat'),
              React.createElement('textarea', { value: cd.constat || '', onChange: function(e) { updCtrl('constat', e.target.value) }, rows: 3, placeholder: 'Ce qui est observé sur site…', style: Object.assign({}, inp2, { resize: 'vertical' }) })
            ),
            React.createElement('div', { style: { marginTop: '10px' } },
              React.createElement('label', { style: lbl2 }, 'Recommandations / actions correctives'),
              React.createElement('textarea', { value: cd.recommandations || '', onChange: function(e) { updCtrl('recommandations', e.target.value) }, rows: 3, placeholder: 'Recommandations au client, actions à prévoir…', style: Object.assign({}, inp2, { resize: 'vertical' }) })
            ),
            React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '10px' } },
              React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'Date du prochain passage'), React.createElement('input', { type: 'date', value: cd.prochainPassage || '', onChange: function(e) { updCtrl('prochainPassage', e.target.value) }, style: inp2 })),
              React.createElement('div', null, React.createElement('label', { style: lbl2 }, 'Nom du signataire (client)'), React.createElement('input', { value: cd.clientSignataire || '', onChange: function(e) { updCtrl('clientSignataire', e.target.value) }, placeholder: 'Personne qui réceptionne', style: inp2 }))
            )
          ),

          // Photos du passage : retouche des légendes + retrait avant génération
          mediasEdit.length ? React.createElement('div', { style: { marginBottom: '24px' } },
            React.createElement('label', { style: lbl2 }, 'Photos du passage · légende éditable'),
            React.createElement('div', { style: { fontSize: '11px', color: '#888', margin: '-4px 0 8px' } }, 'Corrigez la remarque sous chaque photo (saisie brute du terrain) ou retirez une photo avant de générer.'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '12px' } },
              mediasEdit.map(function(m, i) {
                var isImg = String(m.type || '').indexOf('image') === 0
                return React.createElement('div', { key: m.path || i, style: { width: '140px', position: 'relative' } },
                  isImg
                    ? React.createElement('img', { src: m.url || '', style: { width: '140px', height: '140px', objectFit: 'cover', borderRadius: '8px', border: '1px solid #ccc', display: 'block' } })
                    : React.createElement('a', { href: m.url || '#', target: '_blank', rel: 'noreferrer', style: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: '140px', height: '140px', borderRadius: '8px', border: '1px solid #ccc', background: '#f3f4f6', color: '#0a2e1a', textDecoration: 'none', fontSize: '13px' } }, '🎬 Vidéo'),
                  React.createElement('button', { type: 'button', onClick: function() { removeMedia(i) }, title: 'Retirer cette photo', style: { position: 'absolute', top: '-8px', right: '-8px', background: '#991b1b', color: '#fff', border: 'none', borderRadius: '50%', width: '24px', height: '24px', cursor: 'pointer', fontSize: '14px', lineHeight: '1' } }, '×'),
                  React.createElement('input', { value: m.note || '', onChange: function(e) { updMediaNote(i, e.target.value) }, placeholder: 'Légende…', style: Object.assign({}, inp2, { marginTop: '4px', fontSize: '12px', padding: '6px 8px' }) })
                )
              })
            )
          ) : null,

          // Superviseur
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '24px' } },
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, 'Superviseur GSE · Nom & Prénom'),
              React.createElement('input', { value: ficheForm.superviseurNom || '', onChange: function(e) { upd('superviseurNom', e.target.value) }, style: inp2 })
            ),
            React.createElement('div', null,
              React.createElement('label', { style: lbl2 }, 'Contact superviseur'),
              React.createElement('input', { value: ficheForm.superviseurContact || '', onChange: function(e) { upd('superviseurContact', e.target.value) }, style: inp2 })
            )
          ),

          // Boutons
          React.createElement('div', { style: { display: 'flex', gap: '10px' } },
            React.createElement('button', {
              onClick: saveFichePassage,
              disabled: savingFiche,
              style: { flex: 1, background: '#0a2e1a', color: '#fff', border: 'none', borderRadius: '8px', padding: '13px', fontSize: '14px', fontWeight: '700', cursor: savingFiche ? 'not-allowed' : 'pointer', fontFamily: 'inherit', opacity: savingFiche ? 0.7 : 1 }
            }, savingFiche ? 'Enregistrement…' : '🖨️ Enregistrer & Imprimer la fiche'),
            React.createElement('button', { onClick: function() { setFicheModal(null) }, style: { background: '#fff', color: '#0a2e1a', border: '1px solid #0a2e1a', borderRadius: '8px', padding: '13px 20px', fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler')
          )
        )
      )
    )
  }
  // ── FIN FICHES DE PASSAGE ──────────────────────────

  function imprimerDevis(d) {
    var nomClient = [d.clientPrenom, d.clientNom].filter(Boolean).join(" ")
    var dateStr = new Date().toLocaleDateString("fr-FR")
    var validiteDate = new Date(Date.now() + 30 * 24 * 3600 * 1000).toLocaleDateString("fr-FR")
    var html = "<!DOCTYPE html><html lang=\"fr\"><head><meta charset=\"UTF-8\"><title>" + nomFichierDoc("Devis", d.numero, nomClient) + "</title><style>" +
      "* { box-sizing: border-box; margin: 0; padding: 0; }" +
      "body { font-family: Georgia, serif; background: #f5f5f0; }" +
      ".page { max-width: 780px; margin: 0 auto; background: #fff; position: relative; isolation: isolate; }" +
      ".page::before { content: ''; position: absolute; inset: 0; background: url('/logo-gse.png') no-repeat center 44%; background-size: min(70%, 520px); opacity: 0.06; z-index: -1; pointer-events: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }" +
      ".hdr { background: #0a2e1a; padding: 16px 28px; display: flex; justify-content: space-between; align-items: center; }" +
      ".hdr-left .sub { color: #d4a920; font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 4px; }" +
      ".hdr-left .name { color: #fff; font-size: 18px; font-weight: 700; letter-spacing: 0.03em; }" +
      ".hdr-right { text-align: right; }" +
      ".hdr-right .title { color: #fff; font-size: 14px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }" +
      ".hdr-right .ref { color: #d4a920; font-size: 12px; margin-top: 4px; }" +
      ".agr { background: #d4a920; padding: 5px 12px; font-size: 10px; color: #0a2e1a; font-weight: 700; letter-spacing: 0.06em; }" +
      ".body { padding: 36px 40px; }" +
      ".meta { display: flex; justify-content: space-between; margin-bottom: 28px; gap: 20px; }" +
      ".ml { font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 4px; }" +
      ".mv { font-size: 14px; color: #0a2e1a; font-weight: 700; }" +
      ".ms { font-size: 12px; color: #666; margin-top: 2px; }" +
      ".sec { font-size: 10px; color: #888; text-transform: uppercase; letter-spacing: 0.08em; border-bottom: 1px solid #e8e6e0; padding-bottom: 6px; margin-bottom: 14px; }" +
      ".pbox { background: #f8f7f4; border: 1px solid #e8e6e0; border-left: 4px solid #d4a920; border-radius: 6px; padding: 18px 20px; margin-bottom: 24px; }" +
      ".pname { font-size: 17px; font-weight: 700; color: #0a2e1a; margin-bottom: 6px; }" +
      ".pdesc { font-size: 13px; color: #555; line-height: 1.6; }" +
      ".calc { margin-bottom: 24px; }" +
      ".cr { display: flex; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid #f0ede8; font-size: 13px; color: #444; }" +
      ".cr.remise { color: #065f46; }" +
      ".cr.total { border-top: 2px solid #0a2e1a; border-bottom: none; padding-top: 12px; margin-top: 4px; font-size: 17px; font-weight: 700; color: #0a2e1a; }" +
      ".valid { background: #fffbeb; border: 1px solid #fde68a; border-radius: 6px; padding: 12px 16px; font-size: 12px; color: #92400e; margin-bottom: 28px; }" +
      ".sig-zone { border: 1px solid #ccc; border-radius: 6px; padding: 12px; min-height: 80px; }" +
      ".sig-title { font-size: 10px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 6px; }" +
      ".gse-footer { background: #f0ede6; border-top: 1px solid #e0ddd6; padding: 8px 28px; text-align: center; font-size: 10px; color: #888; line-height: 1.6; }" +
      ".noprint { text-align: center; padding: 16px; background: #f0fdf4; border-bottom: 1px solid #bbf7d0; }" +
      ".noprint button { background: #0a2e1a; color: #d4a920; border: none; border-radius: 6px; padding: 10px 28px; font-size: 13px; font-weight: 700; cursor: pointer; font-family: inherit; margin: 4px; }" +
      ".noprint button.sec-btn { background: #fff; color: #0a2e1a; border: 1px solid #0a2e1a; }" +
      "@media print { .noprint { display: none; } body { background: #fff; font-size: 10px; -webkit-print-color-adjust: exact; print-color-adjust: exact; } @page { size: A4 portrait; margin: 7mm 10mm; } .page { max-width: 100%; } .hdr { padding: 8px 16px; } .hdr-left .name { font-size: 14px; } .agr { padding: 3px 8px; font-size: 8px; } .body { padding: 12px 18px; } .meta { margin-bottom: 12px; } .sec { margin-bottom: 8px; padding-bottom: 4px; } .pbox { padding: 10px 14px; margin-bottom: 12px; } .pname { font-size: 14px; } .pdesc { font-size: 11px; } .calc { margin-bottom: 10px; } .cr { padding: 5px 0; font-size: 11px; } .cr.total { font-size: 14px; } .pay-grid { gap: 10px !important; margin-bottom: 10px !important; } .pay-ech { padding: 8px 10px !important; font-size: 11px !important; } .momo-block { padding: 8px 10px !important; } .mb-t { margin-bottom: 6px !important; } .mb-h { margin-bottom: 6px !important; gap: 8px !important; } .mb-ic { width: 26px !important; height: 26px !important; font-size: 14px !important; } .mb-u { padding: 6px 10px !important; } .mb-code { font-size: 13px !important; } .valid { padding: 6px 10px; margin-bottom: 10px; font-size: 10px; } .sig-zone { min-height: 40px; padding: 6px; } .sig-title { font-size: 8px; } .gse-footer { padding: 4px 16px; font-size: 8px; } .dev-table th { padding: 3px 8px !important; font-size: 8px !important; } .dev-table td { padding: 2px 8px !important; font-size: 10px !important; line-height: 1.15 !important; } .sig-zone { min-height: 30px !important; } }" +
      "</style></head><body>" +
      "<div class=\"noprint\"><button onclick=\"window.print()\">🖨️ Imprimer</button><button class=\"sec-btn\" onclick=\"window.close()\">Fermer</button></div>" +
      "<div class=\"page\">" +
      gseHeader('DEVIS', 'Réf. ' + d.numero) +
      "<div class=\"body\">" +
      "<div class=\"meta\">" +
      "<div><div class=\"ml\">Client</div><div class=\"mv\">" + nomClient + "</div>" +
      (d.clientEntreprise ? "<div class=\"ms\">" + d.clientEntreprise + "</div>" : "") +
      (d.clientEmail ? "<div class=\"ms\">" + d.clientEmail + "</div>" : "") +
      (d.clientTelephone ? "<div class=\"ms\">" + d.clientTelephone + "</div>" : "") +
      "</div>" +
      "<div style=\"text-align:right\"><div class=\"ml\">Date d'émission</div><div class=\"mv\">" + dateStr + "</div><div class=\"ms\">Valide jusqu'au " + validiteDate + "</div></div>" +
      "</div>" +
      "<div class=\"sec\">Prestation(s)</div>" +
      (function() {
        var lignes = lignesFromDevis(d).filter(function(l) { return montantLigne(l) > 0 })
        if (lignes.length === 0) {
          return "<div class=\"pbox\"><div class=\"pname\">" + (d.prestation || "Prestation") + "</div>" + (d.description ? "<div class=\"pdesc\">" + d.description + "</div>" : "") + "</div>"
        }
        var rows = lignes.map(function(l) {
          var isForfait = (parseFloat(l.forfait) || 0) > 0
          var pm2 = parseFloat(l.prixM2) || 0
          var sup = parseFloat(l.superficie) || 0
          var montP = montantLigne(l)
          return "<tr>" +
            "<td style=\"padding:8px 10px;border-bottom:1px solid #f0ede8;font-size:13px;color:#0a2e1a;font-weight:600\">" + (l.prestation || (isForfait ? "Forfait" : "")) + "</td>" +
            "<td style=\"padding:8px 10px;border-bottom:1px solid #f0ede8;font-size:12px;color:#555\">" + (l.secteur ? l.secteur : "·") + "</td>" +
            "<td style=\"padding:8px 10px;border-bottom:1px solid #f0ede8;font-size:12px;color:#888;text-align:center\">" + (isForfait ? "·" : (sup ? sup.toLocaleString("fr-FR") + " m²" : "·")) + "</td>" +
            "<td style=\"padding:8px 10px;border-bottom:1px solid #f0ede8;font-size:12px;color:#888;text-align:right\">" + (isForfait ? "Forfait" : pm2.toLocaleString("fr-FR") + " FCFA/m²") + "</td>" +
            "<td style=\"padding:8px 10px;border-bottom:1px solid #f0ede8;font-size:13px;font-weight:700;color:#0a2e1a;text-align:right\">" + montP.toLocaleString("fr-FR") + " FCFA</td>" +
            "</tr>"
        }).join("")
        return "<div class=\"pbox\" style=\"padding:0;overflow:hidden\">" +
          "<table class=\"dev-table\" style=\"width:100%;border-collapse:collapse\">" +
          "<thead><tr style=\"background:#0a2e1a\">" +
          "<th style=\"padding:8px 10px;text-align:left;font-size:10px;color:#d4a920;text-transform:uppercase;letter-spacing:0.06em\">Prestation</th>" +
          "<th style=\"padding:8px 10px;text-align:left;font-size:10px;color:#d4a920;text-transform:uppercase;letter-spacing:0.06em\">Secteur</th>" +
          "<th style=\"padding:8px 10px;text-align:center;font-size:10px;color:#d4a920;text-transform:uppercase;letter-spacing:0.06em\">Surface</th>" +
          "<th style=\"padding:8px 10px;text-align:right;font-size:10px;color:#d4a920;text-transform:uppercase;letter-spacing:0.06em\">Prix/m²</th>" +
          "<th style=\"padding:8px 10px;text-align:right;font-size:10px;color:#d4a920;text-transform:uppercase;letter-spacing:0.06em\">Montant</th>" +
          "</tr></thead><tbody>" + rows + "</tbody></table>" +
          (d.description ? "<div style=\"padding:10px 12px;font-size:12px;color:#555;border-top:1px solid #e8e6e0\">" + d.description + "</div>" : "") +
          "</div>"
      })() +
      "<div class=\"sec\">Détail financier</div>" +
      "<div class=\"calc\">" +
      "<div class=\"cr\"><span>Prix de base</span><span>" + Number(d.montantBrut).toLocaleString("fr-FR") + " FCFA</span></div>" +
      (d.remiseMontant > 0 ? "<div class=\"cr remise\"><span>Remise accordée (" + d.remiseLabel + ")</span><span>- " + d.remiseMontant.toLocaleString("fr-FR") + " FCFA</span></div>" : "") +
      "<div class=\"cr total\"><span>Montant total</span><span>" + Number(d.montantNet).toLocaleString("fr-FR") + " FCFA</span></div>" +
      "<div style=\"font-size:11px;color:#888;font-style:italic;margin-top:6px\">TVA non applicable, entreprise non assujettie. Montant net à payer.</div>" +
      "</div>" +
      (function() {
        var pA = d.pctAcompte || 60; var pS = 100 - pA
        var mA = Math.round(Number(d.montantNet) * pA / 100); var mS = Math.round(Number(d.montantNet) * pS / 100)
        return "<div class=\"sec\" style=\"margin-top:20px\">Modalités de paiement</div>" +
          "<div class=\"pay-grid\" style=\"display:flex;gap:14px;margin-bottom:18px;align-items:stretch\">" +
          "<div class=\"pay-ech\" style=\"flex:1;min-width:0;background:#f0fdf4;border:1px solid #d1fae5;border-radius:6px;padding:14px 18px;font-size:13px;color:#065f46\">" +
          "<div style=\"display:flex;justify-content:space-between;margin-bottom:8px\"><span><strong>" + pA + "% à la signature</strong> (acompte)</span><span style=\"font-weight:700\">" + mA.toLocaleString("fr-FR") + " FCFA</span></div>" +
          "<div style=\"display:flex;justify-content:space-between\"><span><strong>" + pS + "% après prestation</strong> (solde)</span><span style=\"font-weight:700\">" + mS.toLocaleString("fr-FR") + " FCFA</span></div>" +
          (d.conditionsPaiement ? "<div style=\"margin-top:10px;font-size:12px;color:#374151;border-top:1px solid #d1fae5;padding-top:10px\">" + d.conditionsPaiement + "</div>" : "") +
          "</div>" +
          (d.estParticulier ? "" :
          "<div class=\"momo-block\" style=\"flex:1;min-width:0;background:#fff8e1;border:1.5px solid #fde68a;border-radius:8px;padding:14px 16px;\">" +
          "<div class=\"mb-t\" style=\"font-size:10px;color:#b45309;font-weight:700;letter-spacing:0.12em;margin-bottom:10px;\">PAIEMENT PAR MOBILE MONEY</div>" +
          "<div class=\"mb-h\" style=\"display:flex;align-items:center;gap:10px;margin-bottom:10px;\">" +
          "<div class=\"mb-ic\" style=\"width:34px;height:34px;background:#ffcc00;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;\">📱</div>" +
          "<div><div style=\"font-size:13px;font-weight:700;color:#111;\">MTN MoMo Pay</div>" +
          "<div style=\"font-size:11px;color:#888;\">Acompte de <strong>" + mA.toLocaleString("fr-FR") + " FCFA</strong> depuis votre téléphone MTN</div></div></div>" +
          "<div class=\"mb-u\" style=\"background:#fff;border:1.5px solid #ffe082;border-radius:6px;padding:10px 12px;\">" +
          "<div style=\"font-size:9px;color:#b45309;font-weight:700;letter-spacing:0.1em;margin-bottom:5px;\">CODE USSD À COMPOSER :</div>" +
          "<div class=\"mb-code\" style=\"font-size:15px;font-weight:700;color:#111;letter-spacing:0.02em;font-family:monospace;\">*880*41*893118*<span style=\"color:#b45309;\">" + mA.toLocaleString("fr-FR") + "</span>#</div></div>" +
          "</div>") +
          "</div>"
      })() +
      "<div class=\"valid\">Ce devis est valable 30 jours · Global Solutions Entreprise · direction@phyto-benin.com</div>" +
      gseSigs() +
      "</div>" +
      gseFooter() +
      "</div></body></html>"
    if (d.bilingue) html = appendEnglishPage(html, DEVIS_EN)
    ouvrirDocImprimable(html, 820, 900)
  }

  function renduDevis(d) {
    var st = STATUTS[d.statut] || { label: d.statut, c: "#444", bg: "#f0f0f0" }
    var cl = d.clients
    var clientObj = cl || clients.find(function(c) { return c.id === d.client_id })
    return React.createElement("div", { key: d.id, style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", padding: "16px 20px", marginBottom: "8px", display: "flex", justifyContent: "space-between", alignItems: "center" } },
      React.createElement("div", { style: { flex: 1 } },
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "4px" } },
          React.createElement("span", { style: { fontSize: "11px", fontWeight: "700", color: "#d4a920" } }, d.numero),
          React.createElement("span", { style: { padding: "2px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: "600", backgroundColor: st.bg, color: st.c } }, st.label),
          d.remise_bienvenue > 0 && React.createElement("span", { style: { backgroundColor: "#d4a920", color: "#0a2e1a", fontSize: "9px", fontWeight: "800", padding: "2px 7px", borderRadius: "20px" } }, "−" + d.remise_bienvenue + "%")
        ),
        React.createElement("div", { style: { fontSize: "14px", fontWeight: "600", color: "#0a2e1a", marginBottom: "2px" } }, d.prestation),
        cl && React.createElement("div", { style: { fontSize: "12px", color: "#888" } }, [(cl.prenom || ""), cl.nom].filter(Boolean).join(" ") + (cl.entreprise ? " · " + cl.entreprise : "")),
        d.statut === "modification_demandee" && React.createElement("div", { style: { marginTop: "6px", padding: "6px 10px", backgroundColor: "#faf5ff", border: "1px solid #e9d5ff", borderRadius: "6px", fontSize: "11px", color: "#6b21a8" } },
          React.createElement("strong", null, "⚠ Modification : "), d.notes_modification
        )
      ),
      React.createElement("div", { style: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "6px", marginLeft: "20px" } },
        React.createElement("div", { style: { fontSize: "16px", fontWeight: "700", color: "#0a2e1a" } }, Number(d.montant_total).toLocaleString("fr-FR") + " FCFA"),
        React.createElement("div", { style: { fontSize: "11px", color: "#bbb" } }, new Date(d.created_at).toLocaleDateString("fr-FR")),
        React.createElement("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", justifyContent: "flex-end" } },
          clientObj && React.createElement("button", { onClick: function() { voirDevisClient(clientObj) }, style: { backgroundColor: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "📊 Dashboard"),
          d.statut === "en_cours" && React.createElement("button", { onClick: function() { validerLivraison(d.id) }, disabled: validating === d.id, style: { backgroundColor: "#d4a920", color: "#0a2e1a", border: "none", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, validating === d.id ? "..." : "✓ Valider"),
          d.statut === "modification_demandee"
            ? React.createElement("button", { onClick: function() { ouvrirEditionDevis(d) }, style: { backgroundColor: "#7c3aed", color: "#fff", border: "none", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "✏️ Modifier")
            : React.createElement("button", { onClick: function() { ouvrirEditionDevis(d) }, style: { background: "none", border: "1px solid #d1d5db", color: "#374151", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, "✏️"),
          cl && cl.email && React.createElement("button", { onClick: function() { renvoyerEmail(d) }, style: { background: "none", border: "1px solid #bfdbfe", color: "#1e40af", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, "✉"),
          React.createElement("button", { onClick: function() { supprimerDevis(d.id, d.numero) }, style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
        )
      )
    )
  }

  // Segment d'un client/affaire : « entreprise » si raison sociale, IFU ou RCCM
  // renseigné, sinon « particulier ». Marche sur les 3 formes de données du CRM :
  // client global + affaire finData (champs à plat) et devis (champs sous .clients).
  function segmentClient(c) {
    if (!c) return "particulier"
    var s = c.clients || c
    // Marqueur explicite prioritaire (défini au clic depuis la liste Clients).
    if (s.type_client === "entreprise" || s.type_client === "particulier") return s.type_client
    // Repli heuristique si non classé : raison sociale / IFU / RCCM sur la fiche,
    // ou établissement renseigné sur le devis (c = ligne devis, champs à plat).
    var pro = s.entreprise || s.ifu || s.rccm || c.etablissement_ifu || c.etablissement_rccm || c.etablissement_nom
    return pro ? "entreprise" : "particulier"
  }
  // Filtre une liste selon le segment actif du CRM (« tous » = pas de filtre).
  function segFiltre(arr) {
    if (segmentCRM === "tous") return arr || []
    return (arr || []).filter(function(x) { return segmentClient(x) === segmentCRM })
  }
  // Bascule le segment d'un client (particulier <-> entreprise) en un clic depuis
  // la liste. Écrit type_client ; maj optimiste pour un retour immédiat.
  async function basculerSegment(c) {
    var next = segmentClient(c) === "entreprise" ? "particulier" : "entreprise"
    var prevType = c.type_client  // pour rollback si la base refuse
    setClients(function(prev) { return (prev || []).map(function(x) { return x.id === c.id ? Object.assign({}, x, { type_client: next }) : x }) })
    var r
    try { r = await db.from("clients").update({ type_client: next }).eq("id", c.id) }
    catch (e) { r = { error: e } }
    if (r.error) {
      setClients(function(prev) { return (prev || []).map(function(x) { return x.id === c.id ? Object.assign({}, x, { type_client: prevType }) : x }) })
      setMsg("Erreur : mise à jour du segment client (" + r.error.message + ")")
    }
  }
  // Pastille indicateur (non cliquable) du segment, pour les cartes (contrats…).
  function segBadge(seg) {
    var ent = seg === "entreprise"
    return React.createElement("span", { style: { flexShrink: 0, fontSize: "10px", fontWeight: "700", padding: "2px 8px", borderRadius: "20px", border: "1px solid " + (ent ? "#bbf7d0" : "#e0ddd6"), background: ent ? "#f0fdf4" : "#f5f5f4", color: ent ? "#166534" : "#555" } }, ent ? "🏢 Entreprise" : "🏠 Particulier")
  }

  var filtresDevis = vue === "devis-client"
    ? devisList.filter(function(d) { return d.client_id === (clientDetail && clientDetail.id) })
    : segFiltre(devisList.filter(function(d) { return filtre === "tous" || d.statut === filtre }))

  function renderCompteurs() {
    var auj = new Date().toISOString().slice(0, 10)
    var annee = String(new Date().getFullYear())
    // Contrats signés (devis type_crm contrat / date de début), hors perdus.
    var estPerdu = function(d) { return d.etape === "perdu" || d.crm_statut === "echec" }
    var contratsSignes = devisList.filter(function(d) { return (d.type_crm === "contrat" || d.date_debut_contrat) && !estPerdu(d) })
    // En cours = actif ou à renouveler (statut calculé centralement via resumeContrat).
    var contratsEnCours = contratsSignes.filter(function(d) {
      var st = resumeContrat({ devis: d, interventions: interventionsList }, auj).statut
      return st === "actif" || st === "a_renouveler"
    }).length
    // Exécution = passage terrain réel (on exclut le jalon "rapport", coût 0).
    var estExec = function(iv) { return iv.type_passage !== "rapport" }
    var execPlanifieesAnnee = interventionsList.filter(function(iv) { return estExec(iv) && iv.statut === "planifiee" && String(iv.date_intervention || "").slice(0, 4) === annee }).length
    var execTermineAnnee = interventionsList.filter(function(iv) { return estExec(iv) && iv.statut === "terminee" && String(iv.date_intervention || "").slice(0, 4) === annee }).length
    return React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "12px", marginBottom: "24px" } },
      [["Clients", clients.length, "#0a2e1a"], ["Devis envoyés", devisList.filter(function(d) { return d.statut === "envoye" }).length, "#1e40af"], ["Contrats en cours", contratsEnCours, "#0f766e"], ["Exéc. planifiées " + annee, execPlanifieesAnnee, "#b45309"], ["Exéc. terminées " + annee, execTermineAnnee, "#065f46"]].map(function(s) {
        return React.createElement("div", { key: s[0], style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", padding: "18px", borderTop: "3px solid " + s[2] } },
          React.createElement("div", { style: { fontSize: "28px", fontWeight: "300", color: s[2] } }, s[1]),
          React.createElement("div", { style: { fontSize: "11px", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: "4px" } }, s[0])
        )
      })
    )
  }

  // Export CSV du pipeline · récupère le tableau aplati depuis le GET par défaut de
  // /api/crm-data (calculs centralisés côté serveur, aucune duplication de logique).
  async function exporterCSV() {
    try {
      setMsg("")
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var r = await fetch("/api/crm-data", { headers: { "Authorization": "Bearer " + token } })
      if (!r.ok) { setMsg("Erreur export CSV"); return }
      var data = await r.json()
      var rows = data.clients || []
      var stLabels = { contact: "Premier contact", devis: "Devis envoyé", attente: "En attente", relance: "Relance", converti: "Converti / Facturé", echec: "Échec / Perdu" }
      var hdrs = ["N°", "Client", "Provenance", "Type prestation", "Catégorie", "Zone", "Date contact", "Date devis", "Montant devis", "Statut", "Motif échec", "Attestation", "Date facture", "Montant facturé", "Paiements reçus", "Dépenses liées", "Commentaire"]
      var lignes = rows.map(function(c, i) {
        return [i + 1, c.client, c.provenance, c.typePrestation || "", c.categorie || "", c.zone || "", c.dateContact || "", c.dateDevis, c.montantDevis, (stLabels[c.statut] || c.statut || ""), c.motifEchec || "", c.attestation === "envoye" ? "Envoyé" : "Non", c.dateFacture, c.montantFacture, c.paiementsRecus, c.depenses, c.commentaire]
      })
      var csv = [hdrs].concat(lignes).map(function(row) {
        return row.map(function(v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"' }).join(",")
      }).join("\n")
      var blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8;" })
      var url = URL.createObjectURL(blob)
      var a = document.createElement("a")
      a.href = url
      a.download = "GSE_Pipeline_" + new Date().toISOString().slice(0, 10) + ".csv"
      a.click()
      URL.revokeObjectURL(url)
      setMsg("Export CSV téléchargé")
    } catch (e) { setMsg("Erreur export CSV") }
  }

  // ── G2 : Vue Finances + dépenses ───────────────────────────────────────────
  var DEP_CATS = [
    { key: "prestataire", label: "🧑‍🔧 Prestataire" },
    { key: "transport", label: "🚗 Transport" },
    { key: "produits", label: "🧪 Produits" },
    { key: "materiels", label: "🔧 Matériels" },
    { key: "investissement", label: "🏗️ Investissement (durable)" },
    { key: "autre", label: "📌 Autre" },
  ]
  var ST_META = {
    contact: { label: "Premier contact", bg: "#FAEEDA", tc: "#633806" },
    devis: { label: "Devis envoyé", bg: "#E6F1FB", tc: "#0C447C" },
    attente: { label: "En attente", bg: "#FFF0C4", tc: "#412402" },
    relance: { label: "Relance", bg: "#FBEAF0", tc: "#72243E" },
    converti: { label: "Converti / Facturé", bg: "#E1F5EE", tc: "#04342C" },
    echec: { label: "Échec / Perdu", bg: "#F1EFE8", tc: "#2C2C2A" },
  }
  var FREQ_MOIS = { mensuelle: 1, bimestrielle: 2, trimestrielle: 3, semestrielle: 6, annuelle: 12 }
  var FREQ_LABEL = { mensuelle: "Mensuelle", bimestrielle: "Bimestrielle", trimestrielle: "Trimestrielle", semestrielle: "Semestrielle", annuelle: "Annuelle" }
  function finFmt(n) { return Math.round(n || 0).toLocaleString("fr-FR") }
  function finFmtD(d) { return d ? new Date(d + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) : "·" }
  // Revenu annualisé d'un contrat : montant du contrat ramené à 12 mois.
  function arrOf(c) { var d = c.dureeContratMois || 12; return d > 0 ? Math.round((c.montantDevis || 0) * 12 / d) : (c.montantDevis || 0) }
  // Réalisé des objectifs par cellule : contrats mesurés en ARR engagé (actifs),
  // ponctuel mesuré en encaissé réel, + facturé/encaissé global pour le taux.
  function calcObjectifs(arr) {
    var out = { arrEnt: 0, arrPart: 0, ponctEnt: 0, ponctPart: 0, facture: 0, encaisse: 0 }
    ;(arr || []).forEach(function(c) {
      if (c.statut === "echec") return
      var ent = segmentClient(c) === "entreprise"
      if (c.typeContrat === "contrat") { if (ent) out.arrEnt += arrOf(c); else out.arrPart += arrOf(c) }
      else { if (ent) out.ponctEnt += (c.paiementsRecus || 0); else out.ponctPart += (c.paiementsRecus || 0) }
      out.facture += (c.montantFacture || 0)
      out.encaisse += (c.paiementsRecus || 0)
    })
    return out
  }
  function finFreqMois(k) { return FREQ_MOIS[k] || 3 }
  function finInterventionDates(c) {
    if (c.typeContrat !== "contrat" || !c.dateDebutContrat) return []
    var start = new Date(c.dateDebutContrat + "T00:00:00")
    var duree = c.dureeContratMois || 12
    var freq = finFreqMois(c.frequenceIntervention)
    var dates = []
    for (var i = 0; i < duree; i += freq) {
      var d = new Date(start)
      d.setMonth(d.getMonth() + i)
      dates.push(d.toISOString().slice(0, 10))
    }
    return dates
  }
  function finNextIntervention(c) {
    var today = new Date(); today.setHours(0, 0, 0, 0)
    return finInterventionDates(c).find(function(d) { return new Date(d + "T00:00:00") >= today }) || null
  }
  // Date de fin d'un contrat = début + durée (mois). Sert aux relances d'échéance.
  function finContratFin(c) {
    if (c.typeContrat !== "contrat" || !c.dateDebutContrat) return null
    var d = new Date(c.dateDebutContrat + "T00:00:00")
    d.setMonth(d.getMonth() + (c.dureeContratMois || 12))
    return d
  }
  function finMontantParInter(c) {
    var freq = finFreqMois(c.frequenceIntervention)
    var nb = (c.dureeContratMois || 12) / freq
    return Math.round((c.montantDevis || 0) / nb)
  }

  async function chargerFinances() {
    setFinLoading(true)
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var r = await fetch("/api/crm-data", { headers: { "Authorization": "Bearer " + token } })
      var data = await r.json()
      setFinData({ clients: data.clients || [], depenses: data.depenses || [], chargesFixes: data.chargesFixes || [], chargesFixesMensuel: data.chargesFixesMensuel || 0, chargesFixesCumul: data.chargesFixesCumul || 0 })
    } catch (e) { setFinData({ clients: [], depenses: [], chargesFixes: [], chargesFixesMensuel: 0, chargesFixesCumul: 0 }) }
    setFinLoading(false)
  }
  // Barème prime terrain (accepté par Fabrice) selon la taille de l'affaire.
  function primeBareme(m) {
    m = Number(m) || 0
    if (m < 75000) return 8000
    if (m <= 200000) return 12000
    return 15000
  }
  function openDepModal(prefillDevisId) {
    setDepForm({ editId: null, categorie: "autre", libelle: "", montant: "", date: new Date().toISOString().slice(0, 10), devisId: prefillDevisId || "", personnelId: "" })
    setDepErr("")
    setDepModal(true)
  }
  // Ouvre le modal en mode ÉDITION d'une dépense rattachée à une affaire.
  function openEditDep(item, devisId) {
    setDepForm({ editId: item.id, categorie: item.categorie || "autre", libelle: item.libelle || "", montant: item.montant != null ? String(item.montant) : "", date: item.date || "", devisId: devisId || "", personnelId: item.personnel_id || "" })
    setDepErr("")
    setDepModal(true)
  }
  async function ajouterDepense() {
    // Libellé vide => on reprend le nom de la catégorie (sans l'emoji), pour ne pas
    // bloquer silencieusement : seul le montant reste obligatoire.
    var catLabel = ((DEP_CATS.find(function(c) { return c.key === depForm.categorie }) || {}).label || depForm.categorie || "Dépense").replace(/^[^0-9A-Za-zÀ-ÿ]+/, "").trim()
    var libelle = (depForm.libelle || "").trim() || catLabel
    var montant = parseFloat(depForm.montant) || 0
    if (!montant) { setDepErr("Entre un montant supérieur à 0."); return }
    setDepErr("")
    setDepSaving(true)
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var pid = depForm.personnelId || null
      var body = depForm.editId
        ? { action: "edit_dep_client", id: depForm.editId, libelle: libelle, montant: montant, date: depForm.date || null, categorie: depForm.categorie || "autre", personnel_id: pid }
        : depForm.devisId
          ? { action: "add_dep_client", devisId: depForm.devisId, libelle: libelle, montant: montant, date: depForm.date || null, categorie: depForm.categorie || "autre", personnel_id: pid }
          : { action: "add_depense", libelle: libelle, montant: montant, date: depForm.date || null, categorie: depForm.categorie || "autre", personnel_id: pid }
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify(body) })
      var out = {}
      try { out = await res.json() } catch (e) {}
      if (!res.ok) { setDepErr(out.error || "Enregistrement impossible."); setDepSaving(false); return }
      setDepModal(false)
      await chargerFinances()
      setMsg(depForm.editId ? "Dépense modifiée." : (depForm.devisId ? "Dépense rattachée à l'affaire enregistrée." : "Dépense enregistrée."))
    } catch (e) { setMsg("Erreur enregistrement dépense") }
    setDepSaving(false)
  }
  async function supprimerDepense(id) {
    if (!confirm("Supprimer cette dépense ?")) return
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "del_depense", id: id }) })
      if (!res.ok) { var o = {}; try { o = await res.json() } catch (e2) {} ; setMsg("Erreur suppression : " + (o.error || res.status)); return }
      await chargerFinances()
      setMsg("Dépense supprimée")
    } catch (e) { setMsg("Erreur suppression") }
  }
  // Supprime une dépense RATTACHÉE À UNE AFFAIRE (depenses_devis) via del_dep_client.
  async function supprimerDepenseAffaire(id) {
    if (!confirm("Supprimer cette dépense de l'affaire ?")) return
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "del_dep_client", id: id }) })
      if (!res.ok) { var o = {}; try { o = await res.json() } catch (e2) {} ; setMsg("Erreur suppression : " + (o.error || res.status)); return }
      await chargerFinances()
      setMsg("Dépense supprimée")
    } catch (e) { setMsg("Erreur suppression") }
  }
  async function ajouterChargeFixe() {
    var libelle = (chargeForm.libelle || "").trim()
    var montant = parseFloat(chargeForm.montant) || 0
    if (!libelle || !montant) { setMsg("Charge fixe : libellé et montant mensuel requis."); return }
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "add_charge_fixe", libelle: libelle, montant_mensuel: montant, date_debut: chargeForm.dateDebut || null, date_fin: chargeForm.dateFin || null }) })
      if (!res.ok) { var o = {}; try { o = await res.json() } catch (e2) {} ; setMsg("Erreur ajout charge fixe : " + (o.error || res.status)); return }
      setChargeForm({ libelle: "", montant: "", dateDebut: "", dateFin: "" })
      await chargerFinances()
      setMsg("Charge fixe ajoutée.")
    } catch (e) { setMsg("Erreur ajout charge fixe") }
  }
  async function supprimerChargeFixe(id) {
    if (!confirm("Supprimer cette charge fixe ?")) return
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "del_charge_fixe", id: id }) })
      if (!res.ok) { var o = {}; try { o = await res.json() } catch (e2) {} ; setMsg("Erreur suppression charge fixe : " + (o.error || res.status)); return }
      await chargerFinances()
      setMsg("Charge fixe supprimée.")
    } catch (e) { setMsg("Erreur suppression") }
  }

  // ── Déplacement unifié : une carte = une `etape` (source de vérité) ────────
  // Écrit `etape` + parcours cohérent (voir action "move" API). Avancer pose les
  // coches d'exécution ; reculer les retire → plus de déplacement « sans effet ».
  async function deplacerCarte(devisId, newEtape, motif) {
    if (!newEtape) return
    var idx = ETAPE_IDS.indexOf(newEtape)
    var crm = ETAPE_CRM[newEtape] || "contact"
    var parcours = idx >= 0 ? parcoursForEtape(newEtape) : {}
    var motifVal = newEtape === "perdu" ? (motif || "Non précisé") : "·"
    // Optimiste : colUnifiee lit devisMap[c.id].etape → MAJ devisList d'abord.
    setDevisList(function(prev) { return (prev || []).map(function(d) { return d.id === devisId ? Object.assign({}, d, { etape: newEtape, parcours: parcours, crm_statut: crm }) : d }) })
    setFinData(function(prev) {
      if (!prev) return prev
      return Object.assign({}, prev, { clients: (prev.clients || []).map(function(c) {
        if (c.id !== devisId) return c
        var pr = idx >= 8 ? (c.montantFacture || c.montantDevis || 0) : (idx >= 3 ? c.paiementsRecus : 0)
        return Object.assign({}, c, { statut: crm, paiementsRecus: pr, motifEchec: motifVal })
      }) })
    })
    setMsg("Déplacé : " + (ETAPE_LABEL[newEtape] || newEtape) + (newEtape === "perdu" ? " (" + motifVal + ")" : ""))
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "move", id: devisId, etape: newEtape, motif: motif || null }) })
      // Échec serveur : l'optimiste ci-dessus ment (carte déplacée à l'écran mais pas
      // en base). On resynchronise depuis la base pour annuler l'affichage trompeur.
      if (!res.ok) {
        var out = {}; try { out = await res.json() } catch (e2) {}
        setMsg("Échec du déplacement (" + (out.error || res.status) + ") — resynchronisation…")
        await charger(); await chargerFinances()
      }
    } catch (e) { setMsg("Erreur réseau déplacement — resynchronisation…"); await charger(); await chargerFinances() }
  }
  // Passage en « Perdu » : demander le motif avant de déplacer.
  function demanderMotifPerte(devisId, clientNom, type) {
    setPerduMotif(MOTIFS_PERTE[0])
    setPerduModal({ id: devisId, client: clientNom || "", type: type || "devis" })
  }
  function confirmerPerte() {
    if (!perduModal) return
    var m = (perduMotif || "").trim() || "Non précisé"
    if (perduModal.type === "lead") { marquerLeadPerdu(perduModal.id, m) }
    else { deplacerCarte(perduModal.id, "perdu", m) }
    setPerduModal(null)
  }
  // Lead (formulaire web) marqué perdu : sort de la colonne Prospect (traité) en
  // conservant le motif · visible ensuite dans « Voir les leads traités ».
  async function marquerLeadPerdu(leadId, motif) {
    setLeads(function(prev) { return prev.filter(function(l) { return l.id !== leadId }) })
    setMsg("Lead marqué perdu : " + (motif || "Non précisé"))
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "set_lead_traite", id: leadId, traite: true, motif: motif || "Non précisé" }) })
    } catch (e) { setMsg("Erreur") }
  }
  function renderPerduModal() {
    if (!perduModal) return null
    var e = React.createElement
    var inpS = { width: "100%", padding: "9px 11px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
    return e("div", { style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }, onClick: function() { setPerduModal(null) } },
      e("div", { onClick: function(ev) { ev.stopPropagation() }, style: { background: "#fff", borderRadius: "12px", padding: "24px", width: "420px", maxWidth: "92vw" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" } },
          e("h3", { style: { margin: 0, fontSize: "16px", fontWeight: "700", color: "#111" } }, "❌ Marquer comme perdu"),
          e("button", { onClick: function() { setPerduModal(null) }, style: { background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "#888" } }, "×")
        ),
        perduModal.client ? e("div", { style: { fontSize: "12px", color: "#888", marginBottom: "14px" } }, perduModal.client) : null,
        e("label", { style: { display: "block", fontSize: "11px", fontWeight: "700", color: "#888", marginBottom: "6px", textTransform: "uppercase" } }, "Motif de la perte"),
        (function() {
          var predef = MOTIFS_PERTE.slice(0, -1)            // motifs fixes (sans « Autre »)
          var estAutre = predef.indexOf(perduMotif) === -1  // mode libre (vide ou saisi)
          return e("div", { style: { marginBottom: "14px" } },
            e("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
              MOTIFS_PERTE.map(function(m) {
                var sel = m === "Autre" ? estAutre : perduMotif === m
                return e("button", { key: m, onClick: function() { setPerduMotif(m === "Autre" ? "" : m) }, style: { textAlign: "left", padding: "9px 12px", borderRadius: "8px", border: "1.5px solid " + (sel ? "#991b1b" : "#e0ddd6"), background: sel ? "#fef2f2" : "#fff", color: sel ? "#991b1b" : "#444", fontSize: "13px", fontWeight: sel ? "700" : "400", cursor: "pointer", fontFamily: "inherit" } }, m)
              })
            ),
            estAutre ? e("input", { autoFocus: true, placeholder: "Préciser le motif…", value: perduMotif, onChange: function(ev) { setPerduMotif(ev.target.value) }, style: Object.assign({}, inpS, { marginTop: "8px" }) }) : null
          )
        })(),
        e("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } },
          e("button", { onClick: function() { setPerduModal(null) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { onClick: confirmerPerte, style: { padding: "9px 18px", border: "none", background: "#991b1b", color: "#fff", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "Confirmer la perte")
        )
      )
    )
  }
  function ouvrirDossierCommercial(devisId) {
    var d = devisList.find(function(x) { return x.id === devisId })
    if (!d) { setVue("devis"); return }
    var cl = d.clients || clients.find(function(c) { return c.id === d.client_id })
    if (cl) { setClientDetail(cl); setVue("devis-client") } else { setVue("devis") }
  }

  function openObjModal() {
    setObjForm({
      arrEnt: objectifs.arrEnt ? String(objectifs.arrEnt) : "",
      arrPart: objectifs.arrPart ? String(objectifs.arrPart) : "",
      ponctEnt: objectifs.ponctEnt ? String(objectifs.ponctEnt) : "",
      ponctPart: objectifs.ponctPart ? String(objectifs.ponctPart) : ""
    })
    setObjModal(true)
  }
  async function enregistrerObjectif() {
    var o = { arrEnt: parseFloat(objForm.arrEnt) || 0, arrPart: parseFloat(objForm.arrPart) || 0, ponctEnt: parseFloat(objForm.ponctEnt) || 0, ponctPart: parseFloat(objForm.ponctPart) || 0 }
    setObjSaving(true)
    try {
      await db.from("parametres").upsert({ cle: "objectifs", valeur: JSON.stringify(o) }, { onConflict: "cle" })
      setObjectifs(o)
      setObjModal(false)
      setMsg("Objectifs enregistrés")
    } catch (e) { setMsg("Erreur enregistrement objectifs") }
    setObjSaving(false)
  }
  function renderObjModal() {
    if (!objModal) return null
    var e = React.createElement
    var inpS = { width: "100%", padding: "9px 11px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
    function champ(key, label) {
      return e("div", { style: { marginBottom: "12px" } },
        e("label", { style: { display: "block", fontSize: "11px", fontWeight: "600", color: "#666", marginBottom: "5px" } }, label),
        e("input", { type: "number", min: "0", value: objForm[key], placeholder: "Ex: 2000000", onChange: function(ev) { var v = ev.target.value; setObjForm(function(p) { var n = Object.assign({}, p); n[key] = v; return n }) }, style: inpS })
      )
    }
    function section(titre, sous, a, b) {
      return e("div", { style: { marginBottom: "16px" } },
        e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a" } }, titre),
        e("div", { style: { fontSize: "11px", color: "#999", margin: "2px 0 10px" } }, sous),
        a, b
      )
    }
    return e("div", { style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }, onClick: function() { setObjModal(false) } },
      e("div", { onClick: function(ev) { ev.stopPropagation() }, style: { background: "#fff", borderRadius: "12px", padding: "24px", width: "460px", maxWidth: "92vw", maxHeight: "90vh", overflowY: "auto" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" } },
          e("h3", { style: { margin: 0, fontSize: "16px", fontWeight: "700", color: "#111" } }, "Objectifs annuels par segment"),
          e("button", { onClick: function() { setObjModal(false) }, style: { background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "#888" } }, "×")
        ),
        section("🔁 Le Moteur · revenu récurrent engagé (ARR)", "Valeur annualisée des contrats actifs que vous visez par segment.",
          champ("arrEnt", "Contrats Entreprises (FCFA/an)"),
          champ("arrPart", "Contrats Particuliers (FCFA/an)")
        ),
        section("💵 Le Cash · ponctuel encaissé", "Chiffre d'affaires one-shot réellement encaissé que vous visez par segment.",
          champ("ponctEnt", "Ponctuel Entreprises (FCFA)"),
          champ("ponctPart", "Ponctuel Particuliers (FCFA)")
        ),
        e("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "4px" } },
          e("button", { onClick: function() { setObjModal(false) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { onClick: enregistrerObjectif, disabled: objSaving, style: { padding: "9px 18px", border: "none", background: "#0a2e1a", color: "#d4a920", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: objSaving ? "wait" : "pointer", fontFamily: "inherit", ...roHide } }, objSaving ? "Enregistrement…" : "Enregistrer")
        )
      )
    )
  }
  // Tableau de bord objectifs : 2 blocs (Moteur ARR / Cash encaissé) + taux
  // d'encaissement. Toujours calculé sur TOUTES les affaires (vue stratégique
  // cross-segment), indépendamment du filtre segment en tête du CRM.
  function renderObjectifsBloc() {
    var e = React.createElement
    var all = (finData && finData.clients) || []
    var r = calcObjectifs(all)
    var o = objectifs
    var txEnc = r.facture > 0 ? Math.round(r.encaisse / r.facture * 100) : 0
    // Conversion par segment (converti / total affaires du segment).
    function convSeg(seg) {
      var a = all.filter(function(c) { return segmentClient(c) === seg })
      var cv = a.filter(function(c) { return c.statut === "converti" }).length
      return { total: a.length, conv: cv, pct: a.length ? Math.round(cv / a.length * 100) : 0 }
    }
    var cvEnt = convSeg("entreprise"), cvPart = convSeg("particulier")
    // Renouvellements : contrats actifs dont la fin tombe dans <= 90 jours (ou échus).
    var today0 = new Date(); today0.setHours(0, 0, 0, 0)
    var renew = all.filter(function(c) { return c.typeContrat === "contrat" && c.statut !== "echec" && finContratFin(c) })
      .map(function(c) { var fin = finContratFin(c); return { c: c, fin: fin, jours: Math.round((fin - today0) / 86400000) } })
      .filter(function(x) { return x.jours <= 90 })
      .sort(function(a, b) { return a.jours - b.jours })
    function ligne(label, real, obj, col) {
      var pct = obj > 0 ? Math.round(real / obj * 100) : 0
      return e("div", { style: { marginBottom: "12px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: "3px" } },
          e("span", { style: { fontWeight: "600", color: "#333" } }, label),
          obj > 0
            ? e("span", { style: { color: "#888" } }, finFmt(real) + " / " + finFmt(obj) + " F · ", e("b", { style: { color: pct >= 100 ? "#1D9E75" : col } }, pct + "%"))
            : e("span", { style: { color: "#999" } }, finFmt(real) + " F · ", e("span", { style: { color: "#bbb" } }, "objectif non défini"))
        ),
        e("div", { style: { background: "#f0efe9", borderRadius: "5px", height: "14px", overflow: "hidden" } },
          e("div", { style: { width: Math.min(pct, 100) + "%", background: col, height: "100%", transition: "width .3s" } })
        )
      )
    }
    function bloc(titre, sous, a, b) {
      return e("div", { style: { flex: 1, minWidth: "280px", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px 18px" } },
        e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a", marginBottom: "2px" } }, titre),
        e("div", { style: { fontSize: "11px", color: "#999", marginBottom: "12px" } }, sous),
        a, b
      )
    }
    return e("div", { style: { marginBottom: "24px" } },
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" } },
        e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, "🎯 Objectifs annuels"),
        e("button", { onClick: openObjModal, style: { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, "Modifier")
      ),
      e("div", { style: { display: "flex", gap: "16px", flexWrap: "wrap" } },
        bloc("🔁 Le Moteur", "Revenu récurrent engagé (contrats actifs, annualisé)",
          ligne("Entreprises", r.arrEnt, o.arrEnt, "#1a6b38"),
          ligne("Particuliers", r.arrPart, o.arrPart, "#1a6b38")
        ),
        bloc("💵 Le Cash", "Ponctuel encaissé (one-shot réellement payé)",
          ligne("Entreprises", r.ponctEnt, o.ponctEnt, "#185FA5"),
          ligne("Particuliers", r.ponctPart, o.ponctPart, "#185FA5")
        )
      ),
      e("div", { style: { marginTop: "12px", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" } },
        e("span", { style: { fontSize: "12px", color: "#555" } }, "Taux d'encaissement global ", e("span", { style: { color: "#999" } }, "(encaissé / facturé : " + finFmt(r.encaisse) + " / " + finFmt(r.facture) + " F)")),
        e("span", { style: { fontSize: "15px", fontWeight: "700", color: txEnc >= 80 ? "#1D9E75" : txEnc >= 50 ? "#BA7517" : "#E24B4A" } }, txEnc + "%")
      ),
      e("div", { style: { display: "flex", gap: "16px", flexWrap: "wrap", marginTop: "12px" } },
        bloc("📈 Conversion par segment", "Part des affaires converties, pour arbitrer où pousser l'effort commercial.",
          convRow("Entreprises", cvEnt),
          convRow("Particuliers", cvPart)
        ),
        bloc("🔔 Renouvellements à venir", "Contrats actifs dont l'échéance tombe dans 90 jours : à relancer avant qu'ils ne tombent.",
          renew.length === 0
            ? e("div", { style: { fontSize: "12px", color: "#999", padding: "6px 0" } }, "Aucun renouvellement dans les 90 jours.")
            : e("div", null, renew.map(function(x) {
                var echu = x.jours < 0
                return e("div", { key: (x.c.id || x.c.client) + "-r", style: { display: "flex", alignItems: "center", gap: "8px", padding: "7px 0", borderBottom: "1px solid #f0efe9" } },
                  segBadge(segmentClient(x.c)),
                  e("div", { style: { flex: 1, minWidth: 0 } },
                    e("div", { style: { fontSize: "12px", fontWeight: "600", color: "#333", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, x.c.client),
                    e("div", { style: { fontSize: "10px", color: "#999" } }, "Fin le " + x.fin.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) + " · " + finFmt(arrOf(x.c)) + " F/an")
                  ),
                  e("span", { style: { flexShrink: 0, fontSize: "10px", fontWeight: "700", padding: "2px 8px", borderRadius: "20px", background: echu ? "#fde8e8" : x.jours <= 30 ? "#fff0c4" : "#eef4fb", color: echu ? "#c0392b" : x.jours <= 30 ? "#8a6d00" : "#185FA5" } }, echu ? "échu +" + Math.abs(x.jours) + "j" : "dans " + x.jours + "j")
                )
              }))
        )
      )
    )
    function convRow(label, d) {
      return e("div", { style: { marginBottom: "12px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: "3px" } },
          e("span", { style: { fontWeight: "600", color: "#333" } }, label),
          e("span", { style: { color: "#888" } }, d.conv + "/" + d.total + " · ", e("b", { style: { color: d.pct >= 20 ? "#1D9E75" : "#BA7517" } }, d.pct + "%"))
        ),
        e("div", { style: { background: "#f0efe9", borderRadius: "5px", height: "14px", overflow: "hidden" } },
          e("div", { style: { width: Math.min(d.pct, 100) + "%", background: d.pct >= 20 ? "#1D9E75" : "#BA7517", height: "100%", transition: "width .3s" } })
        )
      )
    }
  }

  function renderDepModal() {
    if (!depModal) return null
    var e = React.createElement
    var inpS = { width: "100%", padding: "9px 11px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
    var lblS = { display: "block", fontSize: "11px", fontWeight: "600", color: "#666", marginBottom: "5px" }
    return e("div", { style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }, onClick: function() { setDepModal(false) } },
      e("div", { onClick: function(ev) { ev.stopPropagation() }, style: { background: "#fff", borderRadius: "12px", padding: "24px", width: "440px", maxWidth: "92vw" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "18px" } },
          e("h3", { style: { margin: 0, fontSize: "16px", fontWeight: "700", color: "#111" } }, depForm.editId ? "Modifier la dépense" : "Nouvelle dépense"),
          e("button", { onClick: function() { setDepModal(false) }, style: { background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "#888" } }, "×")
        ),
        e("div", { style: { marginBottom: "12px" } },
          e("label", { style: lblS }, "Catégorie"),
          e("select", { value: depForm.categorie, onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { categorie: v }) }) }, style: Object.assign({}, inpS, { cursor: "pointer" }) },
            DEP_CATS.map(function(c) { return e("option", { key: c.key, value: c.key }, c.label) })
          )
        ),
        depForm.editId ? (function() {
          var aff = (finData.clients || []).find(function(c) { return c.id === depForm.devisId })
          return e("div", { style: { marginBottom: "12px" } },
            e("label", { style: lblS }, "Affaire liée"),
            e("div", { style: Object.assign({}, inpS, { background: "#f6f5f1", color: "#555" }) }, aff ? aff.client : "Affaire")
          )
        })() : e("div", { style: { marginBottom: "12px" } },
          e("label", { style: lblS }, "Affaire liée (optionnel · rattache la dépense à un devis)"),
          e("select", { value: depForm.devisId || "", onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { devisId: v }) }) }, style: Object.assign({}, inpS, { cursor: "pointer" }) },
            e("option", { value: "" }, "· Dépense générale (non rattachée) ·"),
            (finData.clients || []).map(function(c) { return e("option", { key: c.id, value: c.id }, c.client + " · " + finFmt(c.montantDevis) + " FCFA") })
          )
        ),
        depForm.categorie === "prestataire" ? (function() {
          var aff = (finData.clients || []).find(function(c) { return c.id === depForm.devisId })
          var suggestion = aff ? primeBareme(aff.montantDevis) : null
          return e("div", { style: { marginBottom: "12px", padding: "10px 12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px" } },
            e("div", { style: { fontSize: "10px", fontWeight: "700", color: "#065f46", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "6px" } }, "Barème prime terrain"),
            e("div", { style: { fontSize: "11px", color: "#065f46", lineHeight: "1.5" } }, "< 75 000 → 8 000  ·  75 000 à 200 000 → 12 000  ·  > 200 000 → 15 000"),
            suggestion ? e("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginTop: "8px", flexWrap: "wrap" } },
              e("span", { style: { fontSize: "12px", color: "#065f46", fontWeight: "600" } }, "Suggéré pour cette affaire : " + finFmt(suggestion) + " FCFA"),
              e("button", { onClick: function() { setDepForm(function(p) { return Object.assign({}, p, { montant: String(suggestion), libelle: (p.libelle || "").trim() || "Prestation (prime terrain)" }) }) }, style: { background: "#065f46", color: "#fff", border: "none", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "Appliquer")
            ) : e("div", { style: { fontSize: "11px", color: "#7a8a80", marginTop: "6px", fontStyle: "italic" } }, "Choisis une affaire ci-dessus pour obtenir le montant suggéré.")
          )
        })() : null,
        e("div", { style: { marginBottom: "12px" } },
          e("label", { style: lblS }, "Libellé"),
          e("input", { type: "text", value: depForm.libelle, placeholder: "Ex: Carburant Cotonou, Perméthrine 5L…", onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { libelle: v }) }) }, style: inpS })
        ),
        e("div", { style: { marginBottom: "12px" } },
          e("label", { style: lblS }, "Technicien concerné (optionnel · imputation du coût par identifiant)"),
          e("select", { value: depForm.personnelId || "", onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { personnelId: v }) }) }, style: Object.assign({}, inpS, { cursor: "pointer" }) },
            e("option", { value: "" }, "· Aucun (charge non imputée) ·"),
            personnelAdmin.map(function(m) { return e("option", { key: m.id, value: m.id }, m.nom + (m.poste ? " · " + m.poste : "")) })
          )
        ),
        e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "20px" } },
          e("div", null,
            e("label", { style: lblS }, "Montant (FCFA)"),
            e("input", { type: "number", min: "0", value: depForm.montant, onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { montant: v }) }) }, style: inpS })
          ),
          e("div", null,
            e("label", { style: lblS }, "Date"),
            e("input", { type: "date", value: depForm.date, onChange: function(ev) { var v = ev.target.value; setDepForm(function(p) { return Object.assign({}, p, { date: v }) }) }, style: inpS })
          )
        ),
        depErr ? e("div", { style: { marginBottom: "12px", padding: "8px 11px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px", fontSize: "12px", color: "#991b1b" } }, depErr) : null,
        e("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px" } },
          e("button", { onClick: function() { setDepModal(false) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { onClick: ajouterDepense, disabled: depSaving, style: { padding: "9px 18px", border: "none", background: "#0a2e1a", color: "#d4a920", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: depSaving ? "wait" : "pointer", fontFamily: "inherit", ...roHide } }, depSaving ? "Enregistrement…" : "Enregistrer")
        )
      )
    )
  }

  function renderVueFinances() {
    var e = React.createElement
    if (finLoading || !finData) return e("div", { style: { padding: "40px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement des finances…")
    var cls = segFiltre(finData.clients || [])
    var depGlob = finData.depenses || []
    var tp = cls.reduce(function(s, c) { return s + (c.paiementsRecus || 0) }, 0)
    // Investissement (matériel durable) : suivi à part, HORS résultat d'exploitation.
    var investOf = function(c) { return (c.depensesItems || []).reduce(function(s, i) { return s + (i.categorie === "investissement" ? (i.montant || 0) : 0) }, 0) }
    var tdInvestAff = cls.reduce(function(s, c) { return s + investOf(c) }, 0)
    var tdgInvest = depGlob.reduce(function(s, d) { return s + (d.categorie === "investissement" ? (d.montant || 0) : 0) }, 0)
    var totalInvest = tdInvestAff + tdgInvest
    var investRows = []
    cls.forEach(function(c) { (c.depensesItems || []).forEach(function(i) { if (i.categorie === "investissement") investRows.push({ client: c.client, libelle: i.libelle, montant: i.montant || 0, date: i.date }) }) })
    depGlob.forEach(function(d) { if (d.categorie === "investissement") investRows.push({ client: "· (général)", libelle: d.libelle, montant: d.montant || 0, date: d.date }) })
    var tdc = cls.reduce(function(s, c) { return s + (c.depenses || 0) }, 0) - tdInvestAff
    var tdp = cls.reduce(function(s, c) { return s + (c.depensesPrestataires || 0) }, 0)
    var tdg = depGlob.reduce(function(s, d) { return s + (d.montant || 0) }, 0) - tdgInvest
    var cf = finData.chargesFixes || []
    var cfMensuel = finData.chargesFixesMensuel || 0
    var cfCumul = finData.chargesFixesCumul || 0
    var td = tdc + tdp + tdg + cfCumul
    var tf = cls.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
    var tfa = cls.reduce(function(s, c) { return s + (c.montantFacture || 0) }, 0)
    var r = tp - td // Résultat net = encaissé (réellement reçu) − dépenses, pour que les 3 KPIs se réconcilient (facturé ≠ encaissé)

    var thS = { textAlign: "left", padding: "8px 10px", fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e8e6e0", whiteSpace: "nowrap" }
    var tdS = { padding: "8px 10px", fontSize: "12px", borderBottom: "1px solid #f0efe9", whiteSpace: "nowrap" }
    var secS = { fontSize: "13px", fontWeight: "700", color: "#0a2e1a", margin: "0 0 12px" }
    function kpiCard(lbl, val, color) {
      return e("div", { style: { flex: 1, background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px" } },
        e("div", { style: { fontSize: "11px", color: "#888", marginBottom: "6px" } }, lbl),
        e("div", { style: { fontSize: "22px", fontWeight: "700", color: color } }, val)
      )
    }

    var maxV = Math.max(tf, tfa, tp, td, 1)
    var barsData = [["Devis total", tf, "#85B7EB"], ["Facturé", tfa, "#5DCAA5"], ["Encaissé", tp, "#1D9E75"], ["Dépenses", td, "#E24B4A"]]

    var contrats = cls.filter(function(c) { return c.typeContrat === "contrat" && c.statut !== "echec" })
    var recurringBlock
    if (!contrats.length) {
      recurringBlock = e("div", { style: { padding: "18px", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", color: "#888", textAlign: "center", fontSize: "13px" } }, "Aucun contrat récurrent · ouvrez une fiche client et choisissez « Contrat récurrent ».")
    } else {
      var today = new Date()
      var months = []
      for (var mi = 0; mi < 12; mi++) { var dm = new Date(today.getFullYear(), today.getMonth() + mi, 1); months.push({ ym: dm.toISOString().slice(0, 7), label: dm.toLocaleDateString("fr-FR", { month: "short", year: "2-digit" }) }) }
      var mCA = months.map(function(m) { return contrats.reduce(function(s, c) { var mpi = finMontantParInter(c); var hit = finInterventionDates(c).some(function(d) { return d.slice(0, 7) === m.ym }); return s + (hit ? mpi : 0) }, 0) })
      var totalCA = mCA.reduce(function(a, b) { return a + b }, 0)
      var caAn = contrats.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
      recurringBlock = e("div", null,
        e("div", { style: { display: "flex", gap: "24px", flexWrap: "wrap", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px", marginBottom: "14px" } },
          e("div", null, e("div", { style: { fontSize: "11px", color: "#888" } }, "CA récurrent total"), e("div", { style: { fontSize: "18px", fontWeight: "700", color: "#1a6b38" } }, finFmt(caAn) + " FCFA")),
          e("div", null, e("div", { style: { fontSize: "11px", color: "#888" } }, "Projection 12 mois"), e("div", { style: { fontSize: "18px", fontWeight: "700", color: "#185FA5" } }, finFmt(totalCA) + " FCFA")),
          e("div", null, e("div", { style: { fontSize: "11px", color: "#888" } }, "Contrats actifs"), e("div", { style: { fontSize: "18px", fontWeight: "700" } }, contrats.length))
        ),
        e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px" } },
          e("table", { style: { width: "100%", borderCollapse: "collapse" } },
            e("thead", null, e("tr", null,
              e("th", { style: thS }, "Client"), e("th", { style: thS }, "Fréquence"), e("th", { style: thS }, "Montant/inter."),
              months.map(function(m) { return e("th", { key: m.ym, style: Object.assign({}, thS, { textAlign: "center", minWidth: "52px" }) }, m.label) })
            )),
            e("tbody", null,
              contrats.map(function(c) {
                var mpi = finMontantParInter(c); var ni = finNextIntervention(c)
                return e("tr", { key: c.id || c.client },
                  e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }) }, c.client, ni ? e("div", { style: { fontSize: "10px", color: "#999", fontWeight: "400" } }, "Prochain : " + finFmtD(ni)) : null),
                  e("td", { style: Object.assign({}, tdS, { fontSize: "12px" }) }, FREQ_LABEL[c.frequenceIntervention] || "Trimestrielle"),
                  e("td", { style: Object.assign({}, tdS, { color: "#1a6b38", fontWeight: "500" }) }, finFmt(mpi)),
                  months.map(function(m) {
                    var hit = finInterventionDates(c).some(function(d) { return d.slice(0, 7) === m.ym })
                    return e("td", { key: m.ym, style: Object.assign({}, tdS, { textAlign: "center", background: hit ? "rgba(29,158,117,0.09)" : "transparent", color: hit ? "#1a6b38" : "#ccc", fontWeight: hit ? "600" : "400" }) }, hit ? finFmt(mpi) : "·")
                  })
                )
              }),
              e("tr", { style: { fontWeight: "600", borderTop: "2px solid #e0ddd6" } },
                e("td", { style: Object.assign({}, tdS, { color: "#555" }), colSpan: 3 }, "CA récurrent mensuel"),
                mCA.map(function(v, idx) { return e("td", { key: idx, style: Object.assign({}, tdS, { textAlign: "center", color: v > 0 ? "#1a6b38" : "#ccc" }) }, v > 0 ? finFmt(v) : "·") })
              )
            )
          )
        )
      )
    }

    return e("div", null,
      renderObjModal(),
      e("div", { style: { display: "flex", gap: "12px", marginBottom: "24px", flexWrap: "wrap" } },
        kpiCard("Encaissements", finFmt(tp) + " FCFA", "#1D9E75"),
        kpiCard("Dépenses d'exploitation", finFmt(td) + " FCFA", "#E24B4A"),
        kpiCard("Résultat net (exploitation)", (r >= 0 ? "+" : "") + finFmt(r) + " FCFA", r >= 0 ? "#1D9E75" : "#E24B4A"),
        kpiCard("Investissements (durable)", finFmt(totalInvest) + " FCFA", "#185FA5")
      ),
      renderObjectifsBloc(),
      e("div", { style: secS }, "Suivi financier par client"),
      e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
        e("table", { style: { width: "100%", borderCollapse: "collapse" } },
          e("thead", null, e("tr", null, ["Client", "Statut", "Devis", "Facturé", "Reçu", "Dépenses", "Résultat"].map(function(hh) { return e("th", { key: hh, style: thS }, hh) }))),
          e("tbody", null, cls.map(function(c) {
            var meta = ST_META[c.statut] || ST_META.contact
            var depTotal = ((c.depenses || 0) - investOf(c)) + (c.depensesPrestataires || 0)
            var res = (c.paiementsRecus || 0) - depTotal
            return e("tr", { key: c.id || c.client },
              e("td", { style: Object.assign({}, tdS, { fontWeight: "500" }) }, c.client),
              e("td", { style: tdS }, e("span", { style: { background: meta.bg, color: meta.tc, borderRadius: "20px", padding: "2px 8px", fontSize: "11px", fontWeight: "600" } }, meta.label)),
              e("td", { style: tdS }, finFmt(c.montantDevis)),
              e("td", { style: Object.assign({}, tdS, { color: c.montantFacture ? "#1D9E75" : "#bbb" }) }, c.montantFacture ? finFmt(c.montantFacture) : "·"),
              e("td", { style: Object.assign({}, tdS, { color: c.paiementsRecus ? "#1D9E75" : "#bbb" }) }, c.paiementsRecus ? finFmt(c.paiementsRecus) : "·"),
              e("td", { style: Object.assign({}, tdS, { color: depTotal ? "#E24B4A" : "#bbb" }) }, depTotal ? finFmt(depTotal) : "·"),
              e("td", { style: Object.assign({}, tdS, { fontWeight: "500", color: res > 0 ? "#1D9E75" : res < 0 ? "#E24B4A" : "#bbb" }) }, res === 0 ? "·" : (res > 0 ? "+" : "") + finFmt(res))
            )
          }))
        )
      ),
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
        e("div", { style: Object.assign({}, secS, { margin: 0 }) }, "Investissements (matériel durable)"),
        e("span", { style: { fontSize: "12px", color: "#888" } }, "Hors résultat d'exploitation · total " + finFmt(totalInvest) + " FCFA")
      ),
      e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
        e("table", { style: { width: "100%", borderCollapse: "collapse" } },
          e("thead", null, e("tr", null, ["Affaire / origine", "Libellé", "Date", "Montant"].map(function(hh, i) { return e("th", { key: i, style: thS }, hh) }))),
          e("tbody", null,
            investRows.map(function(iv, i) {
              return e("tr", { key: i },
                e("td", { style: Object.assign({}, tdS, { fontWeight: "500" }) }, iv.client),
                e("td", { style: Object.assign({}, tdS, { whiteSpace: "normal" }) }, iv.libelle),
                e("td", { style: tdS }, finFmtD(iv.date)),
                e("td", { style: Object.assign({}, tdS, { color: "#185FA5", fontWeight: "600" }) }, finFmt(iv.montant) + " FCFA")
              )
            }),
            investRows.length === 0 ? e("tr", null, e("td", { style: Object.assign({}, tdS, { color: "#999", textAlign: "center" }), colSpan: 4 }, "Aucun investissement. Catégorise en « Investissement (durable) » le matériel réutilisable (pulvérisateur, postes d'appâtage…).")) : null,
            investRows.length > 0 ? e("tr", { style: { fontWeight: "600" } }, e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }), colSpan: 3 }, "Total investissements"), e("td", { style: Object.assign({}, tdS, { color: "#185FA5", fontWeight: "700" }) }, finFmt(totalInvest) + " FCFA")) : null
          )
        )
      ),
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
        e("div", { style: Object.assign({}, secS, { margin: 0 }) }, "Charges fixes (mensuelles)"),
        e("span", { style: { fontSize: "12px", color: "#888" } }, finFmt(cfMensuel) + " FCFA / mois · cumul comptabilisé " + finFmt(cfCumul) + " FCFA")
      ),
      e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
        e("table", { style: { width: "100%", borderCollapse: "collapse" } },
          e("thead", null, e("tr", null, ["Libellé", "Montant / mois", "Depuis", "Jusqu'à", "Mois", "Cumul", ""].map(function(hh, i) { return e("th", { key: i, style: thS }, hh) }))),
          e("tbody", null,
            cf.map(function(c) {
              return e("tr", { key: c.id, style: c.actif ? null : { opacity: 0.5 } },
                e("td", { style: Object.assign({}, tdS, { whiteSpace: "normal", fontWeight: "500" }) }, c.libelle),
                e("td", { style: Object.assign({}, tdS, { color: "#E24B4A", fontWeight: "500" }) }, finFmt(c.montantMensuel) + " FCFA"),
                e("td", { style: tdS }, finFmtD(c.dateDebut)),
                e("td", { style: tdS }, c.dateFin ? finFmtD(c.dateFin) : "en cours"),
                e("td", { style: tdS }, c.mois),
                e("td", { style: Object.assign({}, tdS, { color: "#E24B4A", fontWeight: "600" }) }, finFmt(c.cumul) + " FCFA"),
                e("td", { style: tdS }, e("button", { onClick: function() { supprimerChargeFixe(c.id) }, style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "3px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑"))
              )
            }),
            cf.length === 0 ? e("tr", null, e("td", { style: Object.assign({}, tdS, { color: "#999", textAlign: "center" }), colSpan: 7 }, "Aucune charge fixe. Ajoute par exemple le salaire de Fabrice (50 000 / mois).")) : null,
            e("tr", { style: { background: "#faf9f6" } },
              e("td", { style: tdS }, e("input", { type: "text", value: chargeForm.libelle, placeholder: "Ex : Salaire Fabrice", onChange: function(ev) { var v = ev.target.value; setChargeForm(function(p) { return Object.assign({}, p, { libelle: v }) }) }, style: { width: "100%", padding: "6px 8px", border: "1px solid #d8d5cc", borderRadius: "5px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" } })),
              e("td", { style: tdS }, e("input", { type: "number", value: chargeForm.montant, placeholder: "50000", onChange: function(ev) { var v = ev.target.value; setChargeForm(function(p) { return Object.assign({}, p, { montant: v }) }) }, style: { width: "100%", padding: "6px 8px", border: "1px solid #d8d5cc", borderRadius: "5px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" } })),
              e("td", { style: tdS }, e("input", { type: "date", title: "Date de début", value: chargeForm.dateDebut, onChange: function(ev) { var v = ev.target.value; setChargeForm(function(p) { return Object.assign({}, p, { dateDebut: v }) }) }, style: { width: "100%", padding: "6px 8px", border: "1px solid #d8d5cc", borderRadius: "5px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" } })),
              e("td", { style: tdS }, e("input", { type: "date", title: "Date de fin (laisser vide si en cours)", value: chargeForm.dateFin, onChange: function(ev) { var v = ev.target.value; setChargeForm(function(p) { return Object.assign({}, p, { dateFin: v }) }) }, style: { width: "100%", padding: "6px 8px", border: "1px solid #d8d5cc", borderRadius: "5px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" } })),
              e("td", { style: tdS, colSpan: 3 }, e("button", { onClick: ajouterChargeFixe, style: { width: "100%", background: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "7px 10px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "+ Ajouter"))
            )
          )
        )
      ),
      (function() {
        var rows = []
        cls.forEach(function(c) { (c.depensesItems || []).forEach(function(it) {
          rows.push({ id: it.id, affaireId: c.id, affaire: c.client, date: it.date || "", libelle: it.libelle || "", categorie: it.categorie || "autre", montant: it.montant || 0, inv: isInvestissement(it.categorie) })
        }) })
        var qq = depAffSearch.trim().toLowerCase()
        var filtered = rows.filter(function(x) {
          if (qq && (x.affaire + " " + x.libelle).toLowerCase().indexOf(qq) === -1) return false
          if (depAffNature === "charge" && x.inv) return false
          if (depAffNature === "invest" && !x.inv) return false
          if (depAffCat !== "toutes" && x.categorie !== depAffCat) return false
          if (depAffFrom && (!x.date || x.date < depAffFrom)) return false
          if (depAffTo && (!x.date || x.date > depAffTo)) return false
          return true
        })
        filtered.sort(function(a, b) { return (b.date || "").localeCompare(a.date || "") })
        var totF = filtered.reduce(function(s, x) { return s + x.montant }, 0)
        var selS = { padding: "7px 9px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit", background: "#fff", cursor: "pointer" }
        var dtS = { padding: "6px 8px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit" }
        return e("div", { style: { marginBottom: "24px" } },
          e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px", flexWrap: "wrap", gap: "8px" } },
            e("div", { style: Object.assign({}, secS, { margin: 0 }) }, "Dépenses par affaire"),
            e("button", { onClick: function() { openDepModal() }, style: { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "+ Ajouter")
          ),
          e("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" } },
            e("input", { type: "search", value: depAffSearch, onChange: function(ev) { setDepAffSearch(ev.target.value) }, placeholder: "Rechercher une affaire, un client, un libellé…", style: { flex: "1 1 220px", minWidth: "160px", padding: "7px 10px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" } }),
            e("select", { value: depAffNature, onChange: function(ev) { setDepAffNature(ev.target.value) }, style: selS },
              e("option", { value: "tous" }, "Charges + investissements"),
              e("option", { value: "charge" }, "Charges seulement"),
              e("option", { value: "invest" }, "Investissements seulement")
            ),
            e("select", { value: depAffCat, onChange: function(ev) { setDepAffCat(ev.target.value) }, style: selS },
              e("option", { value: "toutes" }, "Toutes catégories"),
              DEP_CATS.map(function(c) { return e("option", { key: c.key, value: c.key }, c.label) })
            ),
            e("input", { type: "date", title: "Du", value: depAffFrom, onChange: function(ev) { setDepAffFrom(ev.target.value) }, style: dtS }),
            e("input", { type: "date", title: "Au", value: depAffTo, onChange: function(ev) { setDepAffTo(ev.target.value) }, style: dtS }),
            (depAffSearch || depAffNature !== "tous" || depAffCat !== "toutes" || depAffFrom || depAffTo)
              ? e("button", { onClick: function() { setDepAffSearch(""); setDepAffNature("tous"); setDepAffCat("toutes"); setDepAffFrom(""); setDepAffTo("") }, style: { padding: "7px 12px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Réinitialiser")
              : null
          ),
          e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px" } },
            e("table", { style: { width: "100%", borderCollapse: "collapse" } },
              e("thead", null, e("tr", null, ["Affaire / client", "Date", "Libellé", "Catégorie", "Nature", "Montant", ""].map(function(hh, i) { return e("th", { key: i, style: thS }, hh) }))),
              e("tbody", null,
                filtered.map(function(x) {
                  var cat = DEP_CATS.find(function(k) { return k.key === x.categorie }) || { label: x.categorie }
                  return e("tr", { key: x.id },
                    e("td", { style: Object.assign({}, tdS, { whiteSpace: "normal", fontWeight: "600", color: "#0a2e1a" }) }, x.affaire),
                    e("td", { style: tdS }, finFmtD(x.date)),
                    e("td", { style: Object.assign({}, tdS, { whiteSpace: "normal" }) }, x.libelle),
                    e("td", { style: tdS }, cat.label),
                    e("td", { style: tdS }, e("span", { style: { fontSize: "10px", fontWeight: "700", color: x.inv ? "#185FA5" : "#7a6f5d", backgroundColor: x.inv ? "#e6f0fb" : "#f0ede6", borderRadius: "20px", padding: "2px 10px" } }, x.inv ? "Investissement" : "Charge")),
                    e("td", { style: Object.assign({}, tdS, { color: x.inv ? "#185FA5" : "#E24B4A", fontWeight: "600" }) }, finFmt(x.montant) + " FCFA"),
                    e("td", { style: tdS }, e("div", { style: { display: "flex", gap: "6px" } },
                      e("button", { onClick: function() { openEditDep(x, x.affaireId) }, title: "Modifier", style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "3px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "✏️"),
                      e("button", { onClick: function() { supprimerDepenseAffaire(x.id) }, title: "Supprimer", style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "3px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
                    ))
                  )
                }),
                filtered.length === 0 ? e("tr", null, e("td", { style: Object.assign({}, tdS, { color: "#999", textAlign: "center" }), colSpan: 7 }, rows.length === 0 ? "Aucune dépense rattachée à une affaire." : "Aucune dépense ne correspond aux filtres.")) : null,
                filtered.length > 0 ? e("tr", { style: { fontWeight: "600" } }, e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }), colSpan: 5 }, "Total (" + filtered.length + ")"), e("td", { style: Object.assign({}, tdS, { fontWeight: "700" }) }, finFmt(totF) + " FCFA"), e("td", { style: tdS }, "")) : null
              )
            )
          )
        )
      })(),

      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
        e("div", { style: Object.assign({}, secS, { margin: 0 }) }, "Dépenses générales"),
        e("button", { onClick: function() { openDepModal() }, style: { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "+ Ajouter")
      ),
      e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
        e("table", { style: { width: "100%", borderCollapse: "collapse" } },
          e("thead", null, e("tr", null, ["Catégorie", "Libellé", "Date", "Montant", ""].map(function(hh, i) { return e("th", { key: i, style: thS }, hh) }))),
          e("tbody", null,
            depGlob.map(function(d) {
              var cat = DEP_CATS.find(function(x) { return x.key === d.categorie }) || DEP_CATS[4]
              return e("tr", { key: d.id },
                e("td", { style: tdS }, cat.label),
                e("td", { style: Object.assign({}, tdS, { whiteSpace: "normal" }) }, d.libelle),
                e("td", { style: tdS }, finFmtD(d.date)),
                e("td", { style: Object.assign({}, tdS, { color: "#E24B4A", fontWeight: "500" }) }, finFmt(d.montant) + " FCFA"),
                e("td", { style: tdS }, e("button", { onClick: function() { supprimerDepense(d.id) }, style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "3px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑"))
              )
            }),
            depGlob.length === 0 ? e("tr", null, e("td", { style: Object.assign({}, tdS, { color: "#999", textAlign: "center" }), colSpan: 5 }, "Aucune dépense générale.")) : null,
            e("tr", { style: { fontWeight: "600" } }, e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }), colSpan: 3 }, "Total"), e("td", { style: Object.assign({}, tdS, { color: "#E24B4A", fontWeight: "600" }) }, finFmt(tdg) + " FCFA"), e("td", { style: tdS }, ""))
          )
        )
      ),
      (function() {
        // Coûts imputés par technicien (identifiant personnel_id). Vue Finances =
        // déjà réservée admin/lecture (habilitation finances) : aucune fuite vers un
        // commercial. Agrégation PURE (lib/couts-techniciens), aucune règle de calcul
        // modifiée. Source : dépenses d'affaire + dépenses générales portant un technicien.
        var allDepDevis = (finData.clients || []).reduce(function(a, c) { return a.concat(c.depensesItems || []) }, [])
        var ct = coutsParTechnicien(personnelAdmin, allDepDevis, depGlob)
        return e("div", null,
          e("div", { style: secS }, "Coûts par technicien"),
          e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
            ct.length === 0
              ? e("div", { style: { padding: "16px", color: "#888", fontSize: "12px" } }, "Aucune charge imputée à un technicien. Renseigne « Technicien concerné » à la saisie d'une dépense (prime terrain, déplacement…) pour suivre les coûts par technicien.")
              : e("table", { style: { width: "100%", borderCollapse: "collapse" } },
                  e("thead", null, e("tr", null, ["Technicien", "Fonction", "Lignes", "Charges", "Investissements"].map(function(hh, i) { return e("th", { key: i, style: thS }, hh) }))),
                  e("tbody", null,
                    ct.map(function(t) {
                      return e("tr", { key: t.id },
                        e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }) }, t.nom),
                        e("td", { style: Object.assign({}, tdS, { color: "#777" }) }, t.poste || "—"),
                        e("td", { style: tdS }, String(t.nb)),
                        e("td", { style: Object.assign({}, tdS, { color: "#E24B4A", fontWeight: "500" }) }, finFmt(t.charges) + " FCFA"),
                        e("td", { style: Object.assign({}, tdS, { color: "#185FA5" }) }, t.investissements ? finFmt(t.investissements) + " FCFA" : "·")
                      )
                    })
                  )
                )
          )
        )
      })(),
      e("div", { style: secS }, "Vue d'ensemble"),
      e("div", { style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "18px", marginBottom: "24px" } },
        barsData.map(function(b) {
          return e("div", { key: b[0], style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "10px" } },
            e("div", { style: { width: "110px", fontSize: "12px", color: "#555" } }, b[0]),
            e("div", { style: { flex: 1, background: "#f0efe9", borderRadius: "5px", height: "22px", overflow: "hidden" } }, e("div", { style: { width: Math.round(b[1] / maxV * 100) + "%", background: b[2], height: "100%" } })),
            e("div", { style: { width: "140px", textAlign: "right", fontSize: "12px", fontWeight: "600", color: "#333" } }, finFmt(b[1]) + " FCFA")
          )
        })
      ),
      e("div", { style: secS }, "Contrats récurrents"),
      recurringBlock
    )
  }

  // ── G1a : Vue Analyse · KPIs analytiques + insights (hors graphes) ──────────
  function renderVueAnalyse() {
    var e = React.createElement
    if (finLoading || !finData) return e("div", { style: { padding: "40px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement de l'analyse…")
    var cls = segFiltre(finData.clients || [])
    var depGlob = finData.depenses || []
    var total = cls.length
    var conv = cls.filter(function(c) { return c.statut === "converti" })
    var echecs = cls.filter(function(c) { return c.statut === "echec" })
    var actifs = cls.filter(function(c) { return c.statut !== "converti" && c.statut !== "echec" })
    var txConv = total ? Math.round(conv.length / total * 100) : 0
    var txEchec = total ? Math.round(echecs.length / total * 100) : 0
    var totalDevis = cls.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
    var totalFacture = cls.reduce(function(s, c) { return s + (c.montantFacture || 0) }, 0)
    var totalEncaisse = cls.reduce(function(s, c) { return s + (c.paiementsRecus || 0) }, 0)
    var txRecouvr = totalFacture ? Math.round(totalEncaisse / totalFacture * 100) : 100
    var wt = { contact: 0.10, devis: 0.30, attente: 0.40, relance: 0.20, converti: 1, echec: 0 }
    var pipeW = cls.reduce(function(s, c) { return s + (c.montantDevis || 0) * (wt[c.statut] || 0) }, 0)
    var convF = conv.filter(function(c) { return c.dateDevis && c.dateFacture })
    var delaiDF = convF.length ? Math.round(convF.reduce(function(s, c) { return s + (new Date(c.dateFacture) - new Date(c.dateDevis)) / 864e5 }, 0) / convF.length) : null
    var delaiAll = cls.filter(function(c) { return c.dateContact && c.dateDevis })
    var delaiMoyenContact = delaiAll.length ? Math.round(delaiAll.reduce(function(s, c) { return s + (new Date(c.dateDevis) - new Date(c.dateContact)) / 864e5 }, 0) / delaiAll.length) : null
    var bySrc = {}
    cls.forEach(function(c) { var k = c.provenance || "·"; if (!bySrc[k]) bySrc[k] = { count: 0, montant: 0, conv: 0 }; bySrc[k].count++; bySrc[k].montant += (c.montantDevis || 0); if (c.statut === "converti") bySrc[k].conv++ })
    var srcList = Object.entries(bySrc).sort(function(a, b) { return b[1].montant - a[1].montant })
    var maxSrcMontant = Math.max.apply(null, srcList.map(function(s) { return s[1].montant }).concat([1]))
    var byPrest = {}
    cls.forEach(function(c) { var k = c.typePrestation || "Non renseigné"; if (!byPrest[k]) byPrest[k] = { count: 0, montant: 0 }; byPrest[k].count++; byPrest[k].montant += (c.montantDevis || 0) })
    var byCat = {}
    cls.forEach(function(c) { var k = c.categorie || "Non renseigné"; if (!byCat[k]) byCat[k] = { count: 0, montant: 0 }; byCat[k].count++; byCat[k].montant += (c.montantDevis || 0) })
    var seg = { petit: 0, moyen: 0, grand: 0 }, segM = { petit: 0, moyen: 0, grand: 0 }
    cls.forEach(function(c) { var m = c.montantDevis || 0; if (m < 50000) { seg.petit++; segM.petit += m } else if (m < 200000) { seg.moyen++; segM.moyen += m } else { seg.grand++; segM.grand += m } })
    var sorted = cls.slice().sort(function(a, b) { return (b.montantDevis || 0) - (a.montantDevis || 0) })
    var top2 = sorted.slice(0, 2).reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
    var concPct = totalDevis ? Math.round(top2 / totalDevis * 100) : 0
    var objR = calcObjectifs((finData && finData.clients) || [])
    var objTotal = objectifs.arrEnt + objectifs.arrPart + objectifs.ponctEnt + objectifs.ponctPart
    var objReal = objR.arrEnt + objR.arrPart + objR.ponctEnt + objR.ponctPart
    var progPct = objTotal > 0 ? Math.min(Math.round(objReal / objTotal * 100), 100) : 0
    var stOrder = ["contact", "devis", "attente", "relance", "converti", "echec"]
    var stCounts = stOrder.map(function(k) { var meta = ST_META[k] || {}; var arr = cls.filter(function(c) { return c.statut === k }); return { key: k, label: meta.label, bg: meta.bg, tc: meta.tc, count: arr.length, montant: arr.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0) } })
    var maxCount = Math.max.apply(null, stCounts.map(function(s) { return s.count }).concat([1]))
    var byMotif = {}
    echecs.forEach(function(c) { var k = c.motifEchec || "·"; if (!byMotif[k]) byMotif[k] = 0; byMotif[k]++ })
    // Perdues APRÈS visite/intervention : coûteuses (déplacement, temps technicien
    // engagés pour rien). Dérivé de la présence d'un artefact terrain (rapport de
    // visite, fiche de passage, intervention planifiée, certificat) lié au devis ·
    // ces lignes survivent au passage en « perdu » (tables séparées).
    function aEuVisite(c) {
      return (rapportsVisite || []).some(function(r) { return r.devis_id === c.id }) ||
             (fichesList || []).some(function(f) { return f.devis_id === c.id }) ||
             (interventionsList || []).some(function(i) { return i.devis_id === c.id }) ||
             (certsList || []).some(function(k) { return k.devis_id === c.id })
    }
    var echecsApresVisite = echecs.filter(aEuVisite)
    var montantApresVisite = echecsApresVisite.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
    // Leads perdus (formulaire web) : objet distinct des devis, compté à part pour
    // ne pas fausser le taux de conversion. Un lead perdu = traité avec un motif.
    var leadsPerdus = (leadsTraites || []).filter(function(l) { return l.motif })
    var byMotifLead = {}
    leadsPerdus.forEach(function(l) { var k = l.motif || "·"; byMotifLead[k] = (byMotifLead[k] || 0) + 1 })
    var depCatTotals = { transport: 0, produits: 0, materiels: 0, autre: 0 }
    cls.forEach(function(c) { (c.depensesItems || []).forEach(function(i) { var k = i.categorie || "autre"; if (depCatTotals[k] !== undefined) depCatTotals[k] += i.montant || 0 }) })
    depGlob.forEach(function(d) { var k = d.categorie || "autre"; if (depCatTotals[k] !== undefined) depCatTotals[k] += d.montant || 0 })
    var totalDepCat = Object.values(depCatTotals).reduce(function(s, v) { return s + v }, 0)
    var depPrestaTotal = cls.reduce(function(s, c) { return s + (c.depensesPrestataires || 0) }, 0)
    var PALETTE = ["#1D9E75", "#185FA5", "#BA7517", "#993556", "#5F5E5A", "#854F0B"]

    var insights = []
    if (txConv < 20) insights.push({ type: "warn", ico: "⚠️", title: "Taux de conversion : " + txConv + "%", txt: "Seulement " + conv.length + " client" + (conv.length > 1 ? "s" : "") + " converti" + (conv.length > 1 ? "s" : "") + " sur " + total + ". Un taux < 20 % indique des leviers à activer : relances, révision tarifaire ou ciblage." })
    else insights.push({ type: "good", ico: "✅", title: "Bon taux de conversion : " + txConv + "%", txt: conv.length + " client" + (conv.length > 1 ? "s" : "") + " converti" + (conv.length > 1 ? "s" : "") + " sur " + total + ". Capitalisez sur les canaux et profils qui fonctionnent." })
    if (concPct >= 60) insights.push({ type: "warn", ico: "⚡", title: "Concentration élevée : " + concPct + "% sur 2 clients", txt: "Les 2 plus gros dossiers représentent " + concPct + "% de votre pipeline. Un risque de dépendance · diversifier le portefeuille." })
    var bestSrc = srcList[0]
    if (bestSrc) insights.push({ type: "info", ico: "📡", title: "Meilleur canal : " + bestSrc[0], txt: "Source la plus productive avec " + finFmt(bestSrc[1].montant) + " FCFA en devis et " + bestSrc[1].count + " prospect" + (bestSrc[1].count > 1 ? "s" : "") + ". Renforcer les actions sur ce canal." })
    if (actifs.length >= 4) insights.push({ type: "info", ico: "🔄", title: actifs.length + " dossiers actifs en cours", txt: "Pipeline en cours estimé à " + finFmt(pipeW) + " FCFA (valeur pondérée). Prioriser les relances sur les dossiers \"En attente\"." })
    if (delaiDF !== null) insights.push({ type: "good", ico: "⏱️", title: "Délai devis → facture : " + delaiDF + " jour" + (delaiDF > 1 ? "s" : ""), txt: "Cycle court sur les clients convertis. Objectif : maintenir sous 7 jours pour optimiser la trésorerie." })
    if (objTotal > 0 && progPct < 50) insights.push({ type: "warn", ico: "🎯", title: "Objectifs annuels : " + progPct + "%", txt: finFmt(objReal) + " FCFA réalisés (ARR engagé + ponctuel encaissé) sur " + finFmt(objTotal) + " FCFA visés. Il reste " + finFmt(Math.max(objTotal - objReal, 0)) + " FCFA." })
    else if (objTotal > 0 && progPct >= 50) insights.push({ type: "good", ico: "🎯", title: "Objectifs annuels : " + progPct + "%", txt: finFmt(objReal) + " FCFA réalisés sur " + finFmt(objTotal) + " FCFA · bonne trajectoire." })
    // Alertes d'encaissement : un passage de contrat dû/proche et non réglé.
    cls.filter(function(c) { return c.typeContrat === "contrat" || c.dateDebutContrat }).forEach(function(c) {
      var dv = devisList.find(function(x) { return x.id === c.id })
      if (!dv) return
      var rc = resumeContrat({ devis: dv, interventions: interventionsList }, new Date().toISOString().slice(0, 10))
      ;(rc.alertesPaiement || []).forEach(function(a) {
        insights.push({ type: "warn", ico: "⚠️", title: "Paiement à régler avant un passage", txt: c.client + " · passage du " + finFmtD(a.date) + " : " + finFmt(a.reste) + " FCFA non réglés." })
      })
    })

    // Alerte : fiche terrain reçue (soumise par le technicien) pas encore
    // transformée en rapport d'intervention. S'efface d'elle-même dès qu'un rapport
    // daté >= la fiche existe pour l'affaire. Bornée aux ~60 derniers jours pour ne
    // pas remonter d'anciennes fiches jamais rapportées.
    var ilyaLimite = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10)
    var fichesAttente = (fichesList || []).filter(function(f) {
      if (!f.date_passage || f.date_passage < ilyaLimite) return false
      var aRapport = (rapportsInterv || []).some(function(r) { return r.devis_id === f.devis_id && r.date_intervention && r.date_intervention >= f.date_passage })
      return !aRapport
    })
    if (fichesAttente.length) {
      var plur = fichesAttente.length > 1 ? "s" : ""
      var listeFA = fichesAttente.slice(0, 8).map(function(f) {
        var dv = devisList.find(function(x) { return x.id === f.devis_id }) || {}
        var nomCli = dv.client || dv.entreprise || f.client_signataire || "Client"
        var ctrl = f.type_passage === "Contrôle" || !!f.controle_data
        return nomCli + " (" + (ctrl ? "contrôle" : "passage") + " du " + finFmtD(f.date_passage) + ")"
      }).join(" · ")
      insights.unshift({ type: "warn", ico: "📋", title: fichesAttente.length + " fiche" + plur + " terrain en attente de rapport", txt: "Reçue" + plur + " du technicien, pas encore transformée" + plur + " en rapport : " + listeFA + ". Ouvrez l'affaire du client (CRM), puis « 📊 Rapport interv. » (le formulaire est pré-rempli depuis la fiche)." })
    }

    var thS = { textAlign: "left", padding: "8px 10px", fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.04em", borderBottom: "1px solid #e8e6e0", whiteSpace: "nowrap" }
    var tdS = { padding: "8px 10px", fontSize: "12px", borderBottom: "1px solid #f0efe9", whiteSpace: "nowrap" }
    var secLblS = { fontSize: "12px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", margin: "0 0 12px" }
    function anCard(title, children) { return e("div", { style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px" } }, e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", marginBottom: "14px" } }, title), children) }
    function grid2(a, b) { return e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px", marginBottom: "16px" } }, a, b) }
    function anKpi(val, lbl, sub, color) { return e("div", { style: { flex: "1", minWidth: "150px", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px 16px" } }, e("div", { style: { fontSize: "22px", fontWeight: "700", color: color } }, val), e("div", { style: { fontSize: "11px", color: "#555", marginTop: "4px", fontWeight: "600" } }, lbl), e("div", { style: { fontSize: "10px", color: "#999", marginTop: "2px" } }, sub)) }
    function barRow(label, right, pct, color, sub) {
      return e("div", { style: { marginBottom: "14px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", marginBottom: "4px" } }, e("span", { style: { fontSize: "12px", fontWeight: "500" } }, label), e("span", { style: { fontSize: "11px", color: "#777" } }, right)),
        e("div", { style: { height: "8px", background: "#f0efe9", borderRadius: "99px", overflow: "hidden" } }, e("div", { style: { width: Math.max(pct, 2) + "%", height: "100%", background: color, borderRadius: "99px" } })),
        sub ? e("div", { style: { fontSize: "11px", color: "#777", marginTop: "3px" } }, sub) : null
      )
    }

    // G1b : graphes recharts
    var donutStData = stCounts.filter(function(s) { return s.montant > 0 }).map(function(s) { return { name: s.label, value: s.montant } })
    var prestDonutData = Object.entries(byPrest).sort(function(a, b) { return b[1].montant - a[1].montant }).map(function(entry) { return { name: entry[0], value: entry[1].montant } })
    var segBarData = [{ name: "< 50 000", value: seg.petit }, { name: "50k·200k", value: seg.moyen }, { name: "> 200 000", value: seg.grand }]
    var segColors = ["#5DCAA5", "#185FA5", "#BA7517"]
    function chartDonut(data) {
      if (!data.length) return null
      return e("div", { style: { height: "200px", marginBottom: "12px" } },
        e(ResponsiveContainer, { width: "100%", height: "100%" },
          e(PieChart, null,
            e(Pie, { data: data, dataKey: "value", nameKey: "name", cx: "50%", cy: "50%", innerRadius: 45, outerRadius: 78, paddingAngle: 2, stroke: "#fff", strokeWidth: 2 },
              data.map(function(d, i) { return e(Cell, { key: i, fill: PALETTE[i % PALETTE.length] }) })
            ),
            e(Tooltip, { formatter: function(v) { return finFmt(v) + " FCFA" } })
          )
        )
      )
    }
    function chartSegBar() {
      return e("div", { style: { height: "180px", marginBottom: "12px" } },
        e(ResponsiveContainer, { width: "100%", height: "100%" },
          e(BarChart, { data: segBarData, margin: { top: 8, right: 8, left: -18, bottom: 0 } },
            e(XAxis, { dataKey: "name", tick: { fontSize: 11 }, axisLine: false, tickLine: false }),
            e(YAxis, { allowDecimals: false, tick: { fontSize: 11 }, axisLine: false, tickLine: false }),
            e(Tooltip, { cursor: { fill: "rgba(0,0,0,0.04)" } }),
            e(Bar, { dataKey: "value", radius: [6, 6, 0, 0] }, segBarData.map(function(d, i) { return e(Cell, { key: i, fill: segColors[i % segColors.length] }) }))
          )
        )
      )
    }

    return e("div", null,
      renderObjModal(),
      // KPIs
      e("div", { style: { display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "24px" } },
        anKpi(txConv + "%", "Taux de conversion", conv.length + "/" + total + " clients", "#1D9E75"),
        anKpi(finFmt(pipeW), "Pipeline pondéré (FCFA)", "Probabilité réelle", "#185FA5"),
        anKpi(txRecouvr + "%", "Taux de recouvrement", finFmt(totalEncaisse) + " / " + finFmt(totalFacture) + " FCFA", txRecouvr >= 100 ? "#1D9E75" : "#BA7517"),
        anKpi(delaiDF !== null ? delaiDF + "j" : "·", "Délai devis → facture", delaiMoyenContact !== null ? "Contact→devis : " + delaiMoyenContact + "j" : "Sur clients convertis", delaiDF === null ? "#999" : "#1D9E75"),
        anKpi(txEchec + "%", "Taux d'échec", echecs.length + " dossier" + (echecs.length > 1 ? "s" : "") + " perdu" + (echecs.length > 1 ? "s" : ""), "#E24B4A")
      ),
      // Insights
      e("div", { style: secLblS }, "Insights automatiques"),
      e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "24px" } },
        insights.map(function(it, i) {
          var bg = it.type === "good" ? "#E1F5EE" : it.type === "warn" ? "#FFF0C4" : "#E6F1FB"
          return e("div", { key: i, style: { background: bg, borderRadius: "10px", padding: "14px", display: "flex", gap: "10px" } },
            e("div", { style: { fontSize: "18px", flexShrink: 0 } }, it.ico),
            e("div", { style: { fontSize: "12px", color: "#333", lineHeight: "1.4" } }, e("strong", { style: { display: "block", marginBottom: "2px" } }, it.title), it.txt)
          )
        })
      ),
      // Objectifs annuels (bloc stratégique) + Funnel
      renderObjectifsBloc(),
      e("div", { style: { marginBottom: "16px" } }, anCard("Funnel pipeline", e("div", null, stCounts.map(function(s) {
          return e("div", { key: s.key, style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" } },
            e("div", { style: { width: "110px", fontSize: "11px", color: "#555", flexShrink: 0 } }, s.label),
            e("div", { style: { flex: 1 } }, e("div", { style: { background: s.bg, color: s.tc, width: Math.max(s.count / maxCount * 100, 8) + "%", borderRadius: "5px", padding: "3px 8px", fontSize: "11px", fontWeight: "600", whiteSpace: "nowrap" } }, s.count + " · " + finFmt(s.montant) + " F"))
          )
        })))),
      // Canal + Répartition pipeline (légende)
      grid2(
        anCard("Performance par canal d'acquisition", e("div", null, srcList.map(function(entry) {
          var src = entry[0], d = entry[1]
          var tx = d.count ? Math.round(d.conv / d.count * 100) : 0
          var pct = maxSrcMontant ? Math.round(d.montant / maxSrcMontant * 100) : 0
          return e("div", { key: src }, barRow(src, d.count + " prospect" + (d.count > 1 ? "s" : "") + " · tx conv. " + tx + "%", pct, "#1a6b38", finFmt(d.montant) + " FCFA · " + finFmt(d.montant / d.count) + " FCFA moy."))
        }))),
        anCard("Répartition pipeline par montant", e("div", null, chartDonut(donutStData), stCounts.filter(function(s) { return s.montant > 0 }).map(function(s, i) {
          var pct = totalDevis ? Math.round(s.montant / totalDevis * 100) : 0
          return e("div", { key: s.key, style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "8px" } },
            e("div", { style: { width: "10px", height: "10px", borderRadius: "3px", background: PALETTE[i % PALETTE.length], flexShrink: 0 } }),
            e("div", { style: { flex: 1, fontSize: "12px" } }, s.label),
            e("div", { style: { fontSize: "12px", fontWeight: "600" } }, finFmt(s.montant) + " F · " + pct + "%")
          )
        })))
      ),
      // Segmentation + Prestation
      grid2(
        anCard("Segmentation par taille de devis", e("div", null,
          chartSegBar(),
          [{ lbl: "Petits (< 50 000 F)", n: seg.petit, m: segM.petit, c: "#5DCAA5" }, { lbl: "Moyens (50k·200k F)", n: seg.moyen, m: segM.moyen, c: "#185FA5" }, { lbl: "Grands (> 200 000 F)", n: seg.grand, m: segM.grand, c: "#BA7517" }].map(function(s, i) {
            return e("div", { key: i, style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" } },
              e("div", { style: { fontSize: "11px", width: "130px", flexShrink: 0 } }, s.lbl),
              e("div", { style: { fontSize: "13px", fontWeight: "700", width: "24px" } }, s.n),
              e("div", { style: { flex: 1, height: "8px", background: "#f0efe9", borderRadius: "99px", overflow: "hidden" } }, e("div", { style: { width: (total ? Math.round(s.n / total * 100) : 0) + "%", height: "100%", background: s.c, borderRadius: "99px" } })),
              e("div", { style: { fontSize: "11px", fontWeight: "600", width: "90px", textAlign: "right" } }, finFmt(s.m) + " F")
            )
          })
        )),
        anCard("Répartition par type de prestation", e("div", null,
          chartDonut(prestDonutData),
          Object.entries(byPrest).sort(function(a, b) { return b[1].montant - a[1].montant }).map(function(entry, i) {
            return e("div", { key: entry[0], style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "10px" } },
              e("div", { style: { width: "10px", height: "10px", borderRadius: "3px", background: PALETTE[i % PALETTE.length], flexShrink: 0 } }),
              e("div", { style: { flex: 1, fontSize: "11px" } }, entry[0]),
              e("div", { style: { fontSize: "11px", fontWeight: "500" } }, entry[1].count + " · " + finFmt(entry[1].montant) + " F")
            )
          })
        ))
      ),
      // Catégories + Motifs
      grid2(
        anCard("Catégories clients", e("div", null, Object.entries(byCat).sort(function(a, b) { return b[1].montant - a[1].montant }).map(function(entry, i) {
          var v = entry[1]; var pct = total ? Math.round(v.count / total * 100) : 0
          return e("div", { key: entry[0] }, barRow(entry[0], v.count + " client" + (v.count > 1 ? "s" : "") + " · " + pct + "%", pct, PALETTE[i % PALETTE.length], finFmt(v.montant) + " FCFA de devis"))
        }))),
        anCard("Analyse des échecs & motifs", echecs.length === 0
          ? e("div", { style: { color: "#999", fontSize: "12px", textAlign: "center", padding: "24px 0" } }, "🙂 Aucun dossier perdu à ce jour.")
          : e("div", null,
              echecsApresVisite.length > 0 ? e("div", { style: { background: "#FEF2F2", border: "1px solid #fecaca", borderRadius: "8px", padding: "10px 12px", marginBottom: "12px" } },
                e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#991b1b" } }, "🔻 " + echecsApresVisite.length + " perdue" + (echecsApresVisite.length > 1 ? "s" : "") + " APRÈS visite/intervention"),
                e("div", { style: { fontSize: "11px", color: "#b45252", marginTop: "2px" } }, finFmt(montantApresVisite) + " FCFA de devis + visites non rentabilisées (déplacement et temps engagés). À suivre de près : ce sont les pertes les plus coûteuses.")
              ) : null,
              e("div", { style: { marginBottom: "12px" } }, Object.entries(byMotif).map(function(entry) { return e("div", { key: entry[0], style: { display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid #f0efe9" } }, e("span", { style: { fontSize: "12px" } }, entry[0]), e("span", { style: { fontSize: "12px", fontWeight: "600", color: "#E24B4A" } }, entry[1] + " cas")) })),
              e("div", { style: { borderTop: "1px solid #e8e6e0", paddingTop: "10px" } }, echecs.map(function(c) { var av = aEuVisite(c); return e("div", { key: c.id || c.client, style: { display: "flex", justifyContent: "space-between", padding: "4px 0" } }, e("span", { style: { fontSize: "12px", fontWeight: "500" } }, (av ? "🔻 " : "") + c.client), e("span", { style: { fontSize: "11px", color: "#777" } }, finFmt(c.montantDevis) + " FCFA · " + finFmtD(c.dateDevis))) }))
            )
        )
      ),
      // Leads perdus (formulaire web) · distinct des devis, ne compte pas dans le funnel
      e("div", { style: secLblS }, "Leads perdus (formulaire web)"),
      e("div", { style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px", marginBottom: "24px" } },
        leadsPerdus.length === 0
          ? e("div", { style: { color: "#999", fontSize: "12px", textAlign: "center", padding: "24px 0" } }, "🙂 Aucun lead perdu à ce jour.")
          : e("div", null,
              e("div", { style: { fontSize: "12px", color: "#777", marginBottom: "12px" } }, leadsPerdus.length + " lead" + (leadsPerdus.length > 1 ? "s" : "") + " perdu" + (leadsPerdus.length > 1 ? "s" : "") + " (contacts web non transformés, hors taux de conversion des devis)"),
              Object.entries(byMotifLead).sort(function(a, b) { return b[1] - a[1] }).map(function(entry) {
                return e("div", { key: entry[0], style: { display: "flex", justifyContent: "space-between", padding: "5px 0", borderBottom: "1px solid #f0efe9" } },
                  e("span", { style: { fontSize: "12px" } }, entry[0]),
                  e("span", { style: { fontSize: "12px", fontWeight: "600", color: "#E24B4A" } }, entry[1] + " cas")
                )
              })
            )
      ),
      // Dépenses par catégorie
      e("div", { style: secLblS }, "Répartition des dépenses par catégorie"),
      e("div", { style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px", marginBottom: "24px" } },
        (totalDepCat === 0 && depPrestaTotal === 0)
          ? e("div", { style: { color: "#999", fontSize: "12px", textAlign: "center", padding: "24px 0" } }, "Aucune dépense détaillée renseignée.")
          : e("div", null,
              [{ key: "transport", label: "🚗 Transport", color: "#185FA5" }, { key: "produits", label: "🧪 Produits", color: "#1D9E75" }, { key: "materiels", label: "🔧 Matériels", color: "#BA7517" }, { key: "autre", label: "📌 Autre", color: "#6366F1" }].map(function(cat) {
                var v = depCatTotals[cat.key] || 0; var denom = totalDepCat + depPrestaTotal; var pct = denom ? Math.round(v / denom * 100) : 0
                return e("div", { key: cat.key, style: { marginBottom: "10px" } },
                  e("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: "3px" } }, e("span", null, cat.label), e("span", { style: { fontWeight: "600" } }, finFmt(v) + " FCFA (" + pct + "%)")),
                  e("div", { style: { height: "6px", borderRadius: "3px", background: "#f0efe9", overflow: "hidden" } }, e("div", { style: { height: "100%", width: pct + "%", background: cat.color, borderRadius: "3px" } }))
                )
              }),
              depPrestaTotal > 0 ? (function() { var denom = totalDepCat + depPrestaTotal; var pct = denom ? Math.round(depPrestaTotal / denom * 100) : 0; return e("div", { style: { marginBottom: "10px" } }, e("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "12px", marginBottom: "3px" } }, e("span", null, "👷 Prestataires"), e("span", { style: { fontWeight: "600" } }, finFmt(depPrestaTotal) + " FCFA (" + pct + "%)")), e("div", { style: { height: "6px", borderRadius: "3px", background: "#f0efe9", overflow: "hidden" } }, e("div", { style: { height: "100%", width: pct + "%", background: "#8B5CF6", borderRadius: "3px" } }))) })() : null,
              e("div", { style: { borderTop: "1px solid #e8e6e0", paddingTop: "8px", display: "flex", justifyContent: "space-between", fontSize: "12px", fontWeight: "600" } }, e("span", null, "Total dépenses"), e("span", { style: { color: "#E24B4A" } }, finFmt(totalDepCat + depPrestaTotal) + " FCFA"))
            )
      ),
      // Classement clients
      e("div", { style: secLblS }, "Classement clients par valeur de devis"),
      e("div", { style: { overflowX: "auto", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", marginBottom: "24px" } },
        e("table", { style: { width: "100%", borderCollapse: "collapse" } },
          e("thead", null, e("tr", null, ["#", "Client", "Zone", "Catégorie", "Canal", "Prestation", "Devis", "Statut", "Cycle (j)", "Résultat"].map(function(h, i) { return e("th", { key: i, style: thS }, h) }))),
          e("tbody", null, sorted.map(function(c, i) {
            var meta = ST_META[c.statut] || ST_META.contact
            var cycleJ = c.dateContact && c.dateDevis ? Math.round((new Date(c.dateDevis) - new Date(c.dateContact)) / 864e5) : null
            var res = (c.paiementsRecus || 0) - (c.depenses || 0)
            return e("tr", { key: c.id || i },
              e("td", { style: Object.assign({}, tdS, { color: "#999", fontWeight: "600" }) }, i + 1),
              e("td", { style: Object.assign({}, tdS, { fontWeight: "500" }) }, c.client),
              e("td", { style: Object.assign({}, tdS, { color: "#777" }) }, c.zone || "·"),
              e("td", { style: tdS }, c.categorie || "·"),
              e("td", { style: tdS }, c.provenance),
              e("td", { style: Object.assign({}, tdS, { color: "#777", fontSize: "11px" }) }, c.typePrestation || "·"),
              e("td", { style: Object.assign({}, tdS, { fontWeight: "600" }) }, finFmt(c.montantDevis)),
              e("td", { style: tdS }, e("span", { style: { background: meta.bg, color: meta.tc, borderRadius: "20px", padding: "2px 8px", fontSize: "11px", fontWeight: "600" } }, meta.label)),
              e("td", { style: Object.assign({}, tdS, { textAlign: "center", color: "#999" }) }, cycleJ !== null ? cycleJ + "j" : "·"),
              e("td", { style: Object.assign({}, tdS, { fontWeight: "500", color: res > 0 ? "#1D9E75" : res < 0 ? "#E24B4A" : "#999" }) }, res === 0 ? "·" : (res > 0 ? "+" : "") + finFmt(res))
            )
          }))
        )
      )
    )
  }

  // ── Pipeline UNIFIÉ (vente + exécution en un seul kanban) ───────────────────
  function renderVuePipeline(lane) {
    var e = React.createElement
    if (finLoading || !finData) return e("div", { style: { padding: "40px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement du pipeline…")
    var estCommercial = lane !== "execution"
    // Options « Déplacer vers » restreintes à la lane courante (+ Perdu côté commercial),
    // pour éviter les sauts incohérents. La bascule converti→visite passe par « Avancer ».
    var movesForLane = estCommercial
      ? ETAPES.filter(function(x) { return x.lane === "commercial" }).concat([ETAPE_PERDU])
      : ETAPES.filter(function(x) { return x.lane === "execution" }).concat([ETAPE_PERDU])
    var cls = segFiltre(finData.clients || [])
    var devisMap = {}
    devisList.forEach(function(d) { devisMap[d.id] = d })

    var COLS = [
      { id: "prospect",     label: "📞 Prospect",     bg: "#FAEEDA", tc: "#633806" },
      { id: "devis",        label: "📄 Devis envoyé", bg: "#E6F1FB", tc: "#0C447C" },
      { id: "relance",      label: "🔔 Relance",      bg: "#FBEAF0", tc: "#72243E" },
      { id: "converti",     label: "✅ Converti",      bg: "#E1F5EE", tc: "#04342C" },
      { id: "visite",       label: "🔍 Visite",       bg: "#F3E8FF", tc: "#6b21a8" },
      { id: "intervention", label: "🔧 Intervention", bg: "#E0E7FF", tc: "#3730a3" },
      { id: "certificat",   label: "📋 Certificat",   bg: "#FEF3C7", tc: "#92400e" },
      { id: "encaissement", label: "💳 Encaissement", bg: "#DCFCE7", tc: "#166534" },
      { id: "cloture",      label: "🏁 Clôturé",      bg: "#D1FAE5", tc: "#065f46" },
      { id: "perdu",        label: "❌ Perdu",        bg: "#F1EFE8", tc: "#2C2C2A" },
    ]
    // Source de vérité unique : le champ `etape` du devis. Filet `etapeParDefaut`
    // pour un devis ancien sans etape (le backfill l'a normalement rempli).
    function colUnifiee(c) {
      var rd = devisMap[c.id] || {}
      return rd.etape || etapeParDefaut(c.statut)
    }
    // Une affaire perdue est « après visite » si un artefact terrain existe (rapport
    // visite / fiche de passage / intervention / certificat) : sert à ranger les pertes
    // dans la bonne colonne Perdu (Exécution = après visite ; Prospection = à froid).
    function aEuVisite(c) {
      return (rapportsVisite || []).some(function(r) { return r.devis_id === c.id }) ||
             (fichesList || []).some(function(f) { return f.devis_id === c.id }) ||
             (interventionsList || []).some(function(i) { return i.devis_id === c.id }) ||
             (certsList || []).some(function(k) { return k.devis_id === c.id })
    }

    function marquerEncaisse(c) {
      var rd = devisMap[c.id]
      if (!rd) return
      var p = Object.assign({}, rd.parcours || {})
      p.encaissement = { done: true, date: new Date().toISOString().split("T")[0] }
      saveParcours(c.id, p)
      setMsg("✓ Encaissement enregistré · reflété dans les Finances")
    }

    var byCol = {}
    COLS.forEach(function(col) { byCol[col.id] = [] })
    cls.forEach(function(c) { var k = colUnifiee(c); if (byCol[k]) byCol[k].push(c) })

    // Export PDF de la liste des prospects (colonne Prospect + leads du formulaire
    // web) pour Fabrice · suit le prospect au lieu de dérouler le kanban. Réutilise
    // le pipeline d'impression des devis/certificats (blob → window.print → PDF).
    function imprimerProspects() {
      function esc(v) { return String(v == null ? "" : v).replace(/[&<>]/g, function(ch) { return ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;" }) }
      var td = 'style="border:1px solid #ddd;padding:6px 8px;vertical-align:top;font-size:12px"'
      var rows = (byCol.prospect || []).map(function(c, i) {
        return "<tr>" +
          "<td " + td + ">" + (i + 1) + "</td>" +
          "<td " + td + "><strong>" + esc(c.client) + "</strong>" + (c.entreprise ? "<br><span style='color:#888'>" + esc(c.entreprise) + "</span>" : "") + "</td>" +
          "<td " + td + ">" + esc(c.telephone || "·") + (c.email ? "<br><span style='color:#888'>" + esc(c.email) + "</span>" : "") + "</td>" +
          "<td " + td + ">" + esc(c.provenance || "·") + "</td>" +
          "<td " + td + ">" + esc(c.categorie || "·") + (c.typePrestation && c.typePrestation !== "·" ? "<br><span style='color:#888'>" + esc(c.typePrestation) + "</span>" : "") + "</td>" +
          "<td " + td + ">" + esc(c.zone || "·") + "</td>" +
          "<td " + td + ">" + finFmtD(c.dateContact) + "</td>" +
          "<td " + td + ">" + esc(c.commentaire || "") + "</td>" +
          "</tr>"
      })
      var rowsLeads = (leads || []).map(function(lead, i) {
        return "<tr style='background:#fffdf7'>" +
          "<td " + td + ">" + ((byCol.prospect || []).length + i + 1) + "</td>" +
          "<td " + td + "><strong>" + esc(lead.nom) + "</strong> <span style='font-size:10px;color:#8a6d1a'>🌱 lead</span></td>" +
          "<td " + td + ">" + esc(lead.telephone || "·") + "</td>" +
          "<td " + td + ">Formulaire web</td>" +
          "<td " + td + ">" + esc(lead.nuisible || "·") + "</td>" +
          "<td " + td + ">" + esc(lead.ville || "·") + "</td>" +
          "<td " + td + ">" + (lead.created_at ? finFmtD(lead.created_at.split("T")[0]) : "·") + "</td>" +
          "<td " + td + "></td>" +
          "</tr>"
      })
      var total = (byCol.prospect || []).length + (leads || []).length
      if (total === 0) { setMsg("Aucun prospect à exporter"); return }
      var th = 'style="border:1px solid #0a2e1a;padding:7px 8px;background:#0a2e1a;color:#fff;font-size:11px;text-align:left;text-transform:uppercase;letter-spacing:0.04em"'
      var html = '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>' + nomFichierDoc("Prospects_GSE", new Date().toISOString().slice(0, 10)) + '</title>' +
        GSE_DOC_STYLES + '</style></head><body>' +
        '<div class="noprint"><button onclick="window.print()">🖨️ Imprimer / PDF</button><button class="sec" onclick="window.close()">Fermer</button></div>' +
        '<div class="page">' +
        gseHeader("LISTE DES PROSPECTS", new Date().toLocaleDateString("fr-FR")) +
        '<div class="body">' +
        '<div style="font-size:12px;color:#555;margin-bottom:14px">' + total + ' prospect' + (total > 1 ? 's' : '') + ' à suivre · édité le ' + new Date().toLocaleDateString("fr-FR") + '</div>' +
        '<table style="width:100%;border-collapse:collapse">' +
        '<thead><tr>' +
        '<th ' + th + '>N°</th><th ' + th + '>Prospect</th><th ' + th + '>Contact</th><th ' + th + '>Source</th><th ' + th + '>Catégorie / Prestation</th><th ' + th + '>Zone</th><th ' + th + '>1er contact</th><th ' + th + '>Commentaire</th>' +
        '</tr></thead><tbody>' + rows.join("") + rowsLeads.join("") + '</tbody></table>' +
        '</div>' + gseFooter() + '</div></body></html>'
      ouvrirDocImprimable(html, 1100, 800)
    }

    function renderCard(c, colId) {
      var ni = finNextIntervention(c)
      var niSoon = ni && (new Date(ni + "T00:00:00") - new Date()) < 30 * 864e5
      var etapeIdx = ETAPE_IDS.indexOf(colId)
      var estPerdu = colId === "perdu"
      var prochaine = PROCHAINE_ETAPE[colId]
      // Mode compact : carte repliée = nom + montant, dépliable au clic. On voit
      // beaucoup plus de dossiers par colonne sans dérouler.
      var replie = pipeCompact && !pipeOpen[c.id]
      if (replie) {
        return e("div", { key: c.id, onClick: function() { setPipeOpen(function(p) { var n = Object.assign({}, p); n[c.id] = true; return n }) },
          title: "Cliquer pour déplier",
          style: { background: estPerdu ? "#fdfaf9" : "#fff", border: "1px solid " + (estPerdu ? "#f0d5d5" : "#e8e6e0"), borderLeft: estPerdu ? "3px solid #991b1b" : "3px solid #d4a920", borderRadius: "6px", padding: "6px 8px", marginBottom: "5px", cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "6px" } },
          e("span", { style: { fontWeight: "600", fontSize: "12px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, (niSoon ? "⚠ " : "") + (estPerdu ? "❌ " : "") + c.client),
          e("span", { style: { fontSize: "11px", fontWeight: "700", color: "#0a2e1a", flexShrink: 0 } }, finFmt(c.montantDevis))
        )
      }
      // Contrat d'entretien : la question se pose dès que l'affaire est convertie.
      // Le modal existait déjà mais n'était accessible que depuis le tableau de bord
      // client (renderVueDevisClient), une vue qu'on ne traverse pas en travaillant
      // dans le pipeline · donc introuvable en pratique. Affiché à partir de
      // « Converti » (et non uniquement dessus) : un devis déjà passé en Visite ou
      // en Intervention doit rester éligible.
      var devisCarte = devisMap[c.id]
      var contratCarte = contratsList.find(function(ct) { return ct.devis_id === c.id })
      // Un contrat déjà généré (PDF tracé) est visible sur la carte QUELLE QUE SOIT
      // l'étape : sinon un devis passé en contrat mais resté en étape commerciale
      // n'affichait aucun document. « Proposer un contrat » (création) reste réservé
      // aux affaires converties.
      var peutProposer = !estPerdu && devisCarte && etapeIdx >= ETAPE_IDS.indexOf("converti")
      var boutonContrat = (contratCarte || peutProposer)
        ? e("button", {
            onClick: function() {
              if (contratCarte) { ouvrirContratExistant(contratCarte); return }
              setContratModal(devisCarte)
              setContratAnalyse(null)
              setContratErreur(null)
              setContratRapport(null); setContratQuestions(null); setContratReponses({}); setOffreChoisie(null)
              setContratForm({ typeEtablissement: "", demandeClient: "trimestriel sur un an", notes: "", prixNegocie: "", inclureNoteDevis: false })
            },
            title: contratCarte ? "Ouvrir / réimprimer le contrat " + contratCarte.reference : "Préparer un contrat d'entretien à partir de ce devis",
            style: { width: "100%", marginTop: "6px", background: "#faf5ff", border: "1px solid #e9d5ff", color: "#6b21a8", borderRadius: "6px", padding: "6px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
          }, contratCarte ? "📄 Voir le contrat" : "📄 Proposer un contrat")
        : null
      // Mini-stepper : où en est le client dans le parcours (barres = étapes).
      var motifPerte = estPerdu && c.motifEchec && c.motifEchec !== "·" ? c.motifEchec : null
      var stepper = estPerdu
        ? e("div", { style: { marginBottom: "6px" } },
            e("span", { style: { display: "inline-block", fontSize: "10px", color: "#fff", background: "#991b1b", fontWeight: "700", borderRadius: "10px", padding: "1px 8px" } }, "❌ Perdu"),
            motifPerte ? e("div", { style: { fontSize: "11px", color: "#991b1b", fontWeight: "600", marginTop: "4px" } }, "Motif : " + motifPerte) : null
          )
        : e("div", { style: { display: "flex", gap: "2px", marginBottom: "7px" }, title: "Étape : " + (ETAPE_LABEL[colId] || colId) },
            ETAPE_IDS.map(function(id, i) {
              var bg = i < etapeIdx ? "#0a2e1a" : (i === etapeIdx ? "#d4a920" : "#e6e3dc")
              return e("div", { key: id, style: { flex: 1, height: "4px", borderRadius: "2px", background: bg } })
            })
          )
      return e("div", { key: c.id, style: { background: estPerdu ? "#fdfaf9" : "#fff", border: "1px solid " + (estPerdu ? "#f0d5d5" : "#e8e6e0"), borderLeft: estPerdu ? "3px solid #991b1b" : "1px solid #e8e6e0", borderRadius: "8px", padding: "9px", marginBottom: "6px" } },
        pipeCompact ? e("div", { onClick: function() { setPipeOpen(function(p) { var n = Object.assign({}, p); delete n[c.id]; return n }) }, style: { textAlign: "right", fontSize: "10px", color: "#999", cursor: "pointer", marginBottom: "4px" } }, "▲ Réduire") : null,
        stepper,
        e("div", { style: { fontWeight: "600", fontSize: "13px", marginBottom: "3px" } }, c.client),
        e("div", { style: { fontSize: "11px", color: "#888", marginBottom: "4px" } }, "📍 " + c.provenance + " · " + finFmtD(c.dateDevis)),
        e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, finFmt(c.montantDevis) + " FCFA" + (c.typeContrat === "contrat" ? " / " + (c.dureeContratMois || 12) + "m" : "")),
        c.typeContrat === "contrat" ? e("div", { style: { display: "inline-block", background: "#f0f8f3", color: "#1a6b38", borderRadius: "5px", padding: "2px 7px", fontSize: "11px", marginTop: "4px", fontWeight: "500" } }, "🔁 Contrat · " + (FREQ_LABEL[c.frequenceIntervention] || "Trimestrielle")) : null,
        ni ? e("div", { style: { fontSize: "11px", marginTop: "4px", color: niSoon ? "#BA7517" : "#888" } }, (niSoon ? "⚠ " : "") + "Intervention : " + finFmtD(ni)) : null,
        c.commentaire ? e("div", { style: { fontSize: "11px", color: "#777", marginTop: "4px", fontStyle: "italic", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }, title: c.commentaire }, c.commentaire) : null,
        prochaine ? e("button", { onClick: function() { deplacerCarte(c.id, prochaine) }, style: { width: "100%", marginTop: "8px", background: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "6px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", ...roHide } }, ACTION_LABEL[colId] || ("Avancer → " + (ETAPE_LABEL[prochaine] || prochaine))) : null,
        boutonContrat,
        e("div", { style: { display: "flex", gap: "6px", marginTop: "8px", alignItems: "center" } },
          e("select", { value: "", onChange: function(ev) { var v = ev.target.value; if (v === "perdu") { demanderMotifPerte(c.id, c.client) } else { deplacerCarte(c.id, v) } }, style: { flex: 1, fontSize: "11px", padding: "5px 6px", border: "1px solid #e0ddd6", borderRadius: "6px", fontFamily: "inherit", cursor: "pointer", background: "#fff", ...roHide } },
            [e("option", { key: "_", value: "" }, "Déplacer vers…")].concat(movesForLane.map(function(m) { return e("option", { key: m.id, value: m.id }, m.label) }))
          ),
          e("button", { onClick: function() { ouvrirDossierCommercial(c.id) }, title: "Ouvrir le dossier (documents, rapports)", style: { flexShrink: 0, background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, "📁 Dossier")
        )
      )
    }

    function renderColonne(col) {
      var cards = byCol[col.id] || []
      // Perdu réparti : Exécution montre les pertes APRÈS visite, Prospection les
      // pertes à froid. Chaque affaire perdue n'apparaît que sur une seule page.
      if (col.id === "perdu") cards = cards.filter(function(c) { return estCommercial ? !aEuVisite(c) : aEuVisite(c) })
      var tot = cards.reduce(function(s, c) { return s + (c.montantDevis || 0) }, 0)
      var colLeads = col.id === "prospect" ? leads : []
      var leadEls = colLeads.map(function(lead) {
        return e("div", { key: "lead-" + lead.id, style: { background: "#fffdf7", border: "1px dashed #d4a920", borderRadius: "8px", padding: "10px", marginBottom: "8px" } },
          e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "3px", gap: "6px" } },
            e("div", { style: { fontWeight: "600", fontSize: "13px" } }, lead.nom),
            e("span", { style: { fontSize: "9px", fontWeight: "700", background: "#fdf6e3", color: "#8a6d1a", border: "1px solid #ecd9a0", borderRadius: "10px", padding: "1px 6px", flexShrink: 0, whiteSpace: "nowrap" } }, "🌱 LEAD")
          ),
          e("div", { style: { fontSize: "11px", color: "#888", marginBottom: "2px" } }, [lead.telephone, lead.nuisible, lead.ville].filter(Boolean).join(" · ")),
          lead.created_at ? e("div", { style: { fontSize: "10px", color: "#b0885a", marginBottom: "6px" } }, "📅 " + finFmtD(lead.created_at.split("T")[0])) : null,
          e("div", { style: { display: "flex", gap: "6px" } },
            e("button", { onClick: function() { convertirLead(lead) }, style: { flex: 1, background: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "6px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "Convertir →"),
            e("button", { onClick: function() { demanderMotifPerte(lead.id, lead.nom, "lead") }, title: "Marquer ce lead comme perdu (avec motif)", style: { flexShrink: 0, background: "#fff", color: "#991b1b", border: "1px solid #f0d5d5", borderRadius: "6px", padding: "6px 10px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "❌ Perdu")
          )
        )
      })
      var nb = cards.length + colLeads.length
      return e("div", { key: col.id, style: { minWidth: "225px", width: "225px", flexShrink: 0, background: "#faf9f6", borderRadius: "10px", padding: "8px" } },
        // En-tête figé : nom + compteur (toujours visible même colonne pleine).
        e("div", { style: { background: col.bg, color: col.tc, borderRadius: "6px", padding: "6px 10px", fontSize: "12px", fontWeight: "700", display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" } }, e("span", null, col.label), e("span", { style: { background: "rgba(255,255,255,0.5)", borderRadius: "10px", padding: "0 7px", fontSize: "11px" } }, nb)),
        tot > 0 ? e("div", { style: { fontSize: "11px", color: col.tc, fontWeight: "600", marginBottom: "8px", paddingLeft: "2px" } }, finFmt(tot) + " FCFA") : null,
        // Zone des cartes : défile à l'intérieur de la colonne (hauteur bornée),
        // pour que le board tienne à l'écran au lieu de faire défiler la page.
        e("div", { style: { maxHeight: "58vh", overflowY: nb > 0 ? "auto" : "visible", paddingRight: nb > 0 ? "3px" : "0" } },
          leadEls,
          (cards.length === 0 && colLeads.length === 0) ? e("div", { style: { textAlign: "center", color: "#bbb", fontSize: "11px", padding: "18px 0" } }, "·") : cards.map(function(c) { return renderCard(c, col.id) })
        )
      )
    }

    var laneRow = { display: "flex", gap: "12px", overflowX: "auto", paddingBottom: "8px" }
    function colsDe(ids) { return COLS.filter(function(x) { return ids.indexOf(x.id) > -1 }) }
    var colsAffichees = estCommercial
      ? colsDe(["prospect", "devis", "relance", "converti", "perdu"])
      : colsDe(["visite", "intervention", "certificat", "encaissement", "cloture", "perdu"])
    var intro = estCommercial
      ? "Suivi commercial : du premier contact à l'affaire gagnée. « Marquer gagné » puis « Planifier la visite » fait passer le dossier en Exécution."
      : "Suivi opérationnel des affaires gagnées : visite, intervention, certificat, encaissement, clôture."

    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", marginBottom: "16px" } },
        e("div", { style: { fontSize: "12px", color: "#888" } }, intro),
        e("div", { style: { display: "flex", gap: "8px", flexShrink: 0 } },
          estCommercial ? e("button", { onClick: imprimerProspects, title: "Exporter la liste des prospects en PDF (à transmettre)",
            style: { background: "#fff", color: "#555", border: "1px solid #e0ddd6", borderRadius: "20px", padding: "6px 14px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" } },
            "📄 Prospects PDF") : null,
          e("button", { onClick: function() { setPipeCompact(function(v) { return !v }); setPipeOpen({}) }, title: pipeCompact ? "Afficher les cartes détaillées" : "Réduire les cartes pour tout voir d'un coup",
            style: { background: pipeCompact ? "#0a2e1a" : "#fff", color: pipeCompact ? "#d4a920" : "#555", border: "1px solid " + (pipeCompact ? "#0a2e1a" : "#e0ddd6"), borderRadius: "20px", padding: "6px 14px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", whiteSpace: "nowrap" } },
            pipeCompact ? "🔎 Vue détaillée" : "☰ Vue compacte")
        )
      ),
      e("div", { style: laneRow }, colsAffichees.map(renderColonne))
    )
  }


  // Sélecteur de segment en tête du CRM : deux encarts Particuliers / Entreprises
  // (+ « Tous » pour la vue globale). Pilote segmentCRM, qui filtre toutes les vues.
  function renderSegmentCRM() {
    var e = React.createElement
    var nbPart = (clients || []).filter(function(c) { return segmentClient(c) === "particulier" }).length
    var nbEnt = (clients || []).filter(function(c) { return segmentClient(c) === "entreprise" }).length
    var opt = function(key, emoji, titre, sousTitre) {
      var on = segmentCRM === key
      var mini = key === "tous"
      return e("button", { key: key, onClick: function() { setSegmentCRM(key); setPageClients(1) },
        style: { flex: mini ? "0 0 auto" : "1", minWidth: mini ? "auto" : "150px", textAlign: "left", cursor: "pointer", fontFamily: "inherit",
          border: "2px solid " + (on ? "#0a2e1a" : "#e8e6e0"), background: on ? "#0a2e1a" : "#fff", color: on ? "#fff" : "#0a2e1a",
          borderRadius: "10px", padding: mini ? "10px 16px" : "12px 18px", display: "flex", alignItems: "center", gap: "10px" } },
        e("span", { style: { fontSize: mini ? "15px" : "22px" } }, emoji),
        e("span", null,
          e("div", { style: { fontSize: mini ? "13px" : "15px", fontWeight: "800" } }, titre),
          sousTitre ? e("div", { style: { fontSize: "11px", fontWeight: "600", opacity: on ? 0.85 : 0.55, marginTop: "1px" } }, sousTitre) : null
        )
      )
    }
    // Tant que les clients ne sont pas chargés (get_clients ~ qq s), afficher « … »
    // plutôt que « 0 client » : un « 0 » ne doit vouloir dire qu'un vrai zéro.
    var sousPart = clientsLoaded ? nbPart + " client" + (nbPart > 1 ? "s" : "") : "…"
    var sousEnt = clientsLoaded ? nbEnt + " client" + (nbEnt > 1 ? "s" : "") : "…"
    return e("div", { style: { display: "flex", gap: "10px", marginBottom: "18px", flexWrap: "wrap", alignItems: "stretch" } },
      opt("particulier", "🏠", "Particuliers", sousPart),
      opt("entreprise", "🏢", "Entreprises", sousEnt),
      opt("tous", "▣", "Tous", null)
    )
  }

  function badgeStatut(st) {
    var c = { brouillon: ["#f1efe8", "#555"], soumise: ["#fff0c4", "#8a6d1b"], a_corriger: ["#fde9d6", "#9a4a06"], validee: ["#e1f5ee", "#04342c"], rejetee: ["#fbeaf0", "#991b1b"] }[st] || ["#eee", "#555"]
    return React.createElement("span", { style: { fontSize: "10px", fontWeight: "700", background: c[0], color: c[1], borderRadius: "20px", padding: "2px 10px" } }, LABELS_STATUT[st] || st)
  }
  function nomTech(id) { var m = personnelAdmin.find(function(p) { return p.id === id }); return m ? m.nom : "" }
  function renderMesDepenses() {
    var e = React.createElement
    var inpS = { width: "100%", padding: "9px 11px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
    var lblS = { display: "block", fontSize: "11px", fontWeight: "600", color: "#666", marginBottom: "5px" }
    var setF = function(k, v) { setSoumForm(function(p) { return Object.assign({}, p, (function(){ var o={}; o[k]=v; return o })()) }) }
    var list = mesDepenses || []
    var isPrest = !!(soumForm && soumForm.categorie_soumission === "personnel")
    var rep = (soumForm && soumForm.repartition) || []
    var repTotal = rep.reduce(function(s, x){ return s + (parseFloat(x.montant) || 0) }, 0)
    var pill = function(sel){ return { padding: "7px 12px", borderRadius: "18px", border: "1px solid " + (sel ? "#1a6b38" : "#d8d5cc"), background: sel ? "#f0f8f3" : "#fff", color: sel ? "#0a2e1a" : "#555", fontSize: "12px", fontWeight: sel ? "700" : "500", cursor: "pointer", fontFamily: "inherit" } }
    var setRep = function(fn){ setSoumForm(function(p){ var r = (p.repartition || []).slice().map(function(x){ return Object.assign({}, x) }); r = fn(r) || r; var t = r.reduce(function(s, x){ return s + (parseFloat(x.montant) || 0) }, 0); return Object.assign({}, p, { repartition: r, montant: String(t) }) }) }
    var toggleTech = function(id){ setRep(function(r){ var i = r.findIndex(function(x){ return x.personnel_id === id }); if (i >= 0) r.splice(i, 1); else r.push({ personnel_id: id, montant: "" }); return r }) }
    var setTechMontant = function(id, v){ setRep(function(r){ var en = r.find(function(x){ return x.personnel_id === id }); if (en) en.montant = v; return r }) }
    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px" } },
        e("h3", { style: { margin: 0, fontSize: "18px", fontWeight: "700", color: "#111" } }, "🧾 Mes dépenses"),
        e("button", { onClick: function() { setSoumMsg(""); setSoumForm(soumForm ? null : Object.assign({}, DEP_SOUM_VIDE)) }, style: { background: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "9px 16px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, soumForm ? "Fermer" : "+ Nouvelle dépense")
      ),
      e("p", { style: { fontSize: "12px", color: "#888", margin: "0 0 18px" } }, "Saisis une dépense et soumets-la au DG. Elle n'est comptabilisée qu'après validation."),
      soumForm ? e("div", { style: { background: "#fafaf8", border: "2px solid #0a2e1a", borderRadius: "10px", padding: "18px", marginBottom: "20px" } },
        e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } },
          e("div", null, e("label", { style: lblS }, "Catégorie de dépense"),
            e("select", { value: soumForm.categorie_soumission, onChange: function(ev){ var v = ev.target.value; var nat = { personnel: "prestataire", produits: "produits", intervention: "transport" }[v] || "autre"; setSoumForm(function(p){ return Object.assign({}, p, { categorie_soumission: v, categorie: nat, repartition: [], personnel_ids: [], personnel_id: "", montant: "" }) }) }, style: inpS }, CATEGORIES_SOUMISSION.map(function(c){ return e("option", { key: c.cle, value: c.cle }, c.label) }))),
          e("div", null, e("label", { style: lblS }, "Nature (comptable)"),
            e("select", { value: soumForm.categorie, onChange: function(ev){ setF("categorie", ev.target.value) }, style: inpS }, DEP_CATS.map(function(c){ return e("option", { key: c.key, value: c.key }, c.label) })))
        ),
        e("div", { style: { marginBottom: "12px" } }, e("label", { style: lblS }, "Libellé"),
          e("input", { type: "text", value: soumForm.libelle, placeholder: "Ex: Carburant Cotonou, Perméthrine 5L, prime terrain…", onChange: function(ev){ setF("libelle", ev.target.value) }, style: inpS })),
        isPrest
          ? e("div", { style: { marginBottom: "12px" } }, e("label", { style: lblS }, "Date"), e("input", { type: "date", value: soumForm.date, onChange: function(ev){ setF("date", ev.target.value) }, style: inpS }))
          : e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } },
              e("div", null, e("label", { style: lblS }, "Montant (FCFA)"), e("input", { type: "number", min: "0", value: soumForm.montant, onChange: function(ev){ setF("montant", ev.target.value) }, style: inpS })),
              e("div", null, e("label", { style: lblS }, "Date"), e("input", { type: "date", value: soumForm.date, onChange: function(ev){ setF("date", ev.target.value) }, style: inpS }))
            ),
        isPrest
          ? e("div", { style: { marginBottom: "12px", background: "#f9f8f5", border: "1px solid #e8e6e0", borderRadius: "8px", padding: "12px" } },
              e("label", { style: lblS }, "Prestataires concernés — un montant par technicien"),
              e("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: rep.length ? "10px" : "0" } },
                (personnelAdmin || []).length === 0 ? e("span", { style: { fontSize: "12px", color: "#999" } }, "Aucun technicien au référentiel.") : null,
                personnelAdmin.map(function(m){ var sel = rep.some(function(x){ return x.personnel_id === m.id }); return e("button", { type: "button", key: m.id, onClick: function(){ toggleTech(m.id) }, style: pill(sel) }, (sel ? "✓ " : "") + m.nom) })),
              rep.length ? e("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
                rep.map(function(entry){ var m = (personnelAdmin || []).find(function(p){ return p.id === entry.personnel_id }); return e("div", { key: entry.personnel_id, style: { display: "flex", alignItems: "center", gap: "8px" } },
                  e("span", { style: { flex: "1", fontSize: "12px", color: "#444" } }, m ? m.nom : entry.personnel_id),
                  e("input", { type: "number", min: "0", placeholder: "Montant", value: entry.montant, onChange: function(ev){ setTechMontant(entry.personnel_id, ev.target.value) }, style: Object.assign({}, inpS, { maxWidth: "150px" }) }),
                  e("span", { style: { fontSize: "11px", color: "#999" } }, "FCFA")) })) : null,
              rep.length ? e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", marginTop: "8px", textAlign: "right" } }, "Total : " + repTotal.toLocaleString("fr-FR") + " FCFA") : null)
          : e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } },
              e("div", null, e("label", { style: lblS }, "Technicien concerné (optionnel)"),
                e("select", { value: soumForm.personnel_id || "", onChange: function(ev){ setF("personnel_id", ev.target.value) }, style: inpS }, e("option", { value: "" }, "· Aucun ·"), personnelAdmin.map(function(m){ return e("option", { key: m.id, value: m.id }, m.nom) }))),
              e("div", null, e("label", { style: lblS }, "Fournisseur (optionnel)"), e("input", { type: "text", value: soumForm.fournisseur, onChange: function(ev){ setF("fournisseur", ev.target.value) }, style: inpS }))
            ),
        isPrest ? e("div", { style: { marginBottom: "12px" } }, e("label", { style: lblS }, "Fournisseur (optionnel)"), e("input", { type: "text", value: soumForm.fournisseur, onChange: function(ev){ setF("fournisseur", ev.target.value) }, style: inpS })) : null,
        e("div", { style: { marginBottom: "14px" } }, e("label", { style: lblS }, "Affaire liée (optionnel)"),
          e("select", { value: soumForm.devis_id, onChange: function(ev){ setF("devis_id", ev.target.value) }, style: inpS }, e("option", { value: "" }, "· Dépense générale ·"), (devisList || []).map(function(d){ var cl = (clients || []).find(function(c){ return c.id === d.client_id }) || {}; var nom = cl.nom || cl.entreprise || d.client_nom || "Client"; return e("option", { key: d.id, value: d.id }, nom + (d.numero ? " · " + d.numero : "")) }))),
        e("div", { style: { marginBottom: "12px" } }, e("label", { style: lblS }, "Justificatif (optionnel · image ou PDF)"),
          e("input", { type: "file", accept: "image/*,application/pdf", onChange: async function(ev){ var f = ev.target.files && ev.target.files[0]; if (!f) return; var buf = await f.arrayBuffer(); var b64 = btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); var r = await fetch("/api/depenses", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "upload_justificatif", filename: f.name, contentType: f.type, base64: b64 }) }); var d = await r.json(); if (r.ok) { setF("justificatif_path", d.path); setSoumMsg("Justificatif joint.") } else setSoumMsg(d.error || "Upload refusé.") }, style: { fontSize: "12px" } }),
          soumForm.justificatif_path ? e("span", { style: { fontSize: "11px", color: "#1a6b38", marginLeft: "8px" } }, "✓ joint") : null),
        soumMsg ? e("div", { style: { fontSize: "12px", color: /refus|erreur|requis/i.test(soumMsg) ? "#991b1b" : "#166534", marginBottom: "10px" } }, soumMsg) : null,
        e("div", { style: { display: "flex", gap: "10px", justifyContent: "flex-end" } },
          e("button", { onClick: function(){ setSoumForm(null) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { onClick: function(){ soumettreDepense(true) }, disabled: soumBusy, style: { padding: "9px 16px", border: "1px solid #0a2e1a", background: "#fff", color: "#0a2e1a", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "Enregistrer brouillon"),
          e("button", { onClick: function(){ soumettreDepense(false) }, disabled: soumBusy, style: { padding: "9px 18px", border: "none", background: "#0a2e1a", color: "#d4a920", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: soumBusy ? "wait" : "pointer", fontFamily: "inherit" } }, soumBusy ? "…" : "Soumettre au DG")
        )
      ) : null,
      e("div", { style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", overflow: "hidden" } },
        mesDepenses == null ? e("div", { style: { padding: "20px", color: "#888", fontSize: "13px" } }, "Chargement…")
        : list.length === 0 ? e("div", { style: { padding: "20px", color: "#888", fontSize: "13px" } }, "Aucune dépense soumise pour l'instant.")
        : e("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "13px" } },
            e("thead", null, e("tr", null, ["Date", "Catégorie", "Libellé", "Montant", "Technicien", "Statut", "Motif DG", ""].map(function(h,i){ return e("th", { key: i, style: { textAlign: "left", padding: "9px 10px", fontSize: "11px", color: "#888", textTransform: "uppercase", borderBottom: "1px solid #eee" } }, h) }))),
            e("tbody", null, list.map(function(x){
              return e("tr", { key: x.id, style: { borderBottom: "1px solid #f2f0ea" } },
                e("td", { style: { padding: "9px 10px" } }, finFmtD(x.date)),
                e("td", { style: { padding: "9px 10px" } }, (CATEGORIES_SOUMISSION.find(function(c){return c.cle===x.categorie_soumission})||{}).label || x.categorie_soumission),
                e("td", { style: { padding: "9px 10px" } }, x.libelle || "—"),
                e("td", { style: { padding: "9px 10px", fontWeight: "600" } }, finFmt(x.montant) + " F"),
                e("td", { style: { padding: "9px 10px", color: "#777" } }, nomTech(x.personnel_id) || "—"),
                e("td", { style: { padding: "9px 10px" } }, badgeStatut(x.statut)),
                e("td", { style: { padding: "9px 10px", color: "#9a4a06", fontSize: "12px" } }, (x.statut === "a_corriger" || x.statut === "rejetee") ? (x.motif || "—") : ""),
                e("td", { style: { padding: "9px 10px" } }, editableParSoumetteur(x.statut) ? e("button", { onClick: function(){ setSoumMsg(""); setSoumForm({ id: x.id, categorie_soumission: x.categorie_soumission, categorie: x.categorie, libelle: x.libelle || "", montant: x.montant != null ? String(x.montant) : "", date: x.date || "", personnel_id: x.personnel_id || "", devis_id: x.devis_id || "", fournisseur: x.fournisseur || "", justificatif_path: x.justificatif_path || "" }) }, style: { fontSize: "11px", border: "1px solid #cfe0f0", color: "#1e40af", background: "none", borderRadius: "6px", padding: "4px 10px", cursor: "pointer", fontFamily: "inherit" } }, x.statut === "a_corriger" ? "Corriger" : "Modifier") : null)
              )
            }))
          )
      )
    )
  }
  function renderValidationDepenses() {
    var e = React.createElement
    var list = depValider || []
    var enAttente = list.filter(function(x){ return x.statut === "soumise" })
    var decidees = list.filter(function(x){ return x.statut !== "soumise" })
    var carte = function(x, actions) {
      return e("div", { key: x.id, style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px 16px", marginBottom: "10px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "12px" } },
          e("div", null,
            e("div", { style: { fontSize: "14px", fontWeight: "700", color: "#111" } }, (x.libelle || "Dépense") + " · " + finFmt(x.montant) + " FCFA"),
            e("div", { style: { fontSize: "12px", color: "#777", marginTop: "3px" } }, (CATEGORIES_SOUMISSION.find(function(c){return c.cle===x.categorie_soumission})||{}).label + " · " + finFmtD(x.date) + (nomTech(x.personnel_id) ? " · " + nomTech(x.personnel_id) : "") + (x.fournisseur ? " · " + x.fournisseur : "")),
            e("div", { style: { fontSize: "11px", color: "#999", marginTop: "3px" } }, "Soumis par " + x.soumis_par + (x.decideur ? " · décidé par " + x.decideur : ""))
          ),
          e("div", { style: { textAlign: "right" } }, badgeStatut(x.statut), x.motif ? e("div", { style: { fontSize: "11px", color: "#9a4a06", marginTop: "4px", maxWidth: "200px" } }, x.motif) : null)
        ),
        e("div", { style: { display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" } },
          x.justificatif_path ? e("button", { onClick: function(){ voirJustificatif(x.id) }, style: { fontSize: "11px", border: "1px solid #e0ddd6", background: "none", color: "#555", borderRadius: "6px", padding: "5px 10px", cursor: "pointer", fontFamily: "inherit" } }, "📎 Justificatif") : null,
          actions
        )
      )
    }
    var btn = function(label, color, bg, onClick) { return e("button", { onClick: onClick, style: { fontSize: "12px", fontWeight: "700", border: "1px solid " + color, background: bg, color: color, borderRadius: "6px", padding: "6px 12px", cursor: "pointer", fontFamily: "inherit" } }, label) }
    return e("div", null,
      e("h3", { style: { margin: "0 0 4px", fontSize: "18px", fontWeight: "700", color: "#111" } }, "✅ Dépenses à valider"),
      e("p", { style: { fontSize: "12px", color: "#888", margin: "0 0 18px" } }, enAttente.length + " en attente de votre validation. Seules les dépenses validées alimentent les consolidations financières."),
      depValider == null ? e("div", { style: { color: "#888", fontSize: "13px" } }, "Chargement…")
      : e("div", null,
          enAttente.length === 0 ? e("div", { style: { color: "#888", fontSize: "13px", marginBottom: "18px" } }, "Aucune dépense en attente.") : enAttente.map(function(x){ return carte(x, e("span", { style: { display: "flex", gap: "8px" } },
            btn("Valider", "#04342c", "#e1f5ee", function(){ deciderDepense(x.id, "valider") }),
            btn("Demander correction", "#9a4a06", "#fde9d6", function(){ deciderDepense(x.id, "corriger") }),
            btn("Rejeter", "#991b1b", "#fbeaf0", function(){ deciderDepense(x.id, "rejeter") })
          )) }),
          decidees.length ? e("div", { style: { marginTop: "22px" } }, e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "10px" } }, "Historique des décisions"), decidees.map(function(x){ return carte(x, null) })) : null
        )
    )
  }
  function appBadge(etat) { var c = APP_ALERTE_COL[etat] || ["#eee", "#777"]; return React.createElement("span", { style: { fontSize: "10px", fontWeight: "700", background: c[0], color: c[1], borderRadius: "20px", padding: "2px 8px" } }, APP_ALERTE_LBL[etat] || etat) }
  function renderAppatage() {
    var e = React.createElement
    var now = new Date().toISOString()
    var list = appatageList || []
    var c = appatageCompteurs(list, now)
    var kpi = function(titre, o, col) {
      return e("div", { style: { flex: "1", minWidth: "150px", background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "12px 14px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "8px" } }, titre),
        e("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", fontSize: "12px" } },
          e("span", { style: { color: "#991b1b", fontWeight: "700" } }, "⚠ " + o.retard + " retard"),
          e("span", { style: { color: "#8a6d1b", fontWeight: "700" } }, "● " + o.aujourdhui + " auj."),
          e("span", { style: { color: "#555" } }, o.a_venir + " à venir"),
          e("span", { style: { color: "#04342c" } }, o.effectuees + " faites")
        ))
    }
    var f = appatageFiltre
    var visibles = list.filter(function(s) {
      if (f.statut === "ouverts" && !["en_cours", "recuperation_partielle", "prolonge"].includes(s.statut)) return false
      if (f.statut !== "ouverts" && f.statut !== "tous" && s.statut !== f.statut) return false
      if (f.echeance !== "tous") {
        var a = appatageAlertes(s, now)
        if (f.echeance === "retard" && a.inspection !== "retard" && a.recuperation !== "retard") return false
        if (f.echeance === "inspection" && !["retard", "aujourdhui", "proche"].includes(a.inspection)) return false
        if (f.echeance === "recuperation" && !["retard", "aujourdhui", "proche"].includes(a.recuperation)) return false
      }
      return true
    })
    var selStyle = { padding: "7px 10px", borderRadius: "6px", border: "1px solid #e0ddd6", fontSize: "12px", fontFamily: "inherit" }
    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "8px" } },
        e("h3", { style: { margin: 0, fontSize: "18px", fontWeight: "700", color: "#111" } }, "📦 Suivi des boîtes d'appâtage"),
        e("button", { onClick: function() { setAppatageForm({ mode: "new", date_mise_dispo: new Date().toISOString().slice(0, 10), nb_boites: 1, client_nom: "", telephone: "", adresse: "", numeros_boites: "", technicien_id: "", observations_initiales: "" }) }, style: { background: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "9px 16px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "+ Nouvelle installation")
      ),
      e("p", { style: { fontSize: "12px", color: "#888", margin: "0 0 14px" } }, "Particuliers sans contrat. Inspection à J+15, récupération à J+30 (calculées automatiquement, modifiables)."),
      e("div", { style: { display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "16px" } }, kpi("Inspections", c.inspection), kpi("Récupérations", c.recuperation)),
      e("div", { style: { display: "flex", gap: "10px", marginBottom: "14px", flexWrap: "wrap" } },
        e("select", { value: f.statut, onChange: function(ev) { var v = ev.target.value; setAppatageFiltre(function(p) { return Object.assign({}, p, { statut: v }) }) }, style: selStyle },
          e("option", { value: "ouverts" }, "En cours (ouverts)"), e("option", { value: "tous" }, "Tous statuts"),
          APPATAGE_STATUTS.map(function(s) { return e("option", { key: s, value: s }, APP_STATUT_LBL[s] || s) })),
        e("select", { value: f.echeance, onChange: function(ev) { var v = ev.target.value; setAppatageFiltre(function(p) { return Object.assign({}, p, { echeance: v }) }) }, style: selStyle },
          e("option", { value: "tous" }, "Toutes échéances"), e("option", { value: "retard" }, "En retard"),
          e("option", { value: "inspection" }, "Inspection due"), e("option", { value: "recuperation" }, "Récupération due"))
      ),
      appatageList == null ? e("div", { style: { color: "#888", fontSize: "13px", padding: "16px" } }, "Chargement…")
      : visibles.length === 0 ? e("div", { style: { color: "#888", fontSize: "13px", padding: "16px", background: "#fff", borderRadius: "10px", border: "1px solid #e8e6e0" } }, "Aucune installation pour ce filtre.")
      : e("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: "12px" } },
          visibles.map(function(s) {
            var a = appatageAlertes(s, now)
            return e("div", { key: s.id, onClick: function() { ouvrirDetailAppatage(s.id) }, style: { background: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px", cursor: "pointer" } },
              e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: "8px" } },
                e("div", { style: { fontSize: "14px", fontWeight: "700", color: "#111" } }, s.client_nom || "Particulier"),
                e("span", { style: { fontSize: "10px", fontWeight: "700", background: "#f0ede6", color: "#555", borderRadius: "20px", padding: "2px 8px" } }, APP_STATUT_LBL[s.statut] || s.statut)),
              e("div", { style: { fontSize: "12px", color: "#777", margin: "4px 0 10px" } }, (s.adresse || "—") + " · " + (s.nb_boites || 0) + " boîtes"),
              e("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", fontSize: "11px", color: "#666" } },
                e("span", null, "Inspection ", appBadge(a.inspection), " " + finFmtD(s.date_inspection)),
                e("span", null, "Récup. ", appBadge(a.recuperation), " " + finFmtD(s.date_recuperation)))
            )
          })
        )
    )
  }
  function renderAppatageModals() {
    var e = React.createElement
    if (!appatageForm && !appatageDetail) return null
    var inpS = { width: "100%", padding: "9px 11px", border: "1px solid #d8d5cc", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
    var lblS = { display: "block", fontSize: "11px", fontWeight: "600", color: "#666", marginBottom: "4px", marginTop: "10px" }
    var setFF = function(k, v) { setAppatageForm(function(p) { return Object.assign({}, p, (function(){ var o={}; o[k]=v; return o })()) }) }
    var wrap = function(titre, children, onClose) {
      return e("div", { style: { position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1100, padding: "12px" }, onClick: onClose },
        e("div", { onClick: function(ev) { ev.stopPropagation() }, style: { background: "#fff", borderRadius: "12px", padding: "22px", width: "460px", maxWidth: "96vw", maxHeight: "92vh", overflowY: "auto" } },
          e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
            e("h3", { style: { margin: 0, fontSize: "16px", fontWeight: "700", color: "#111" } }, titre),
            e("button", { onClick: onClose, style: { background: "none", border: "none", fontSize: "20px", cursor: "pointer", color: "#888" } }, "×")),
          children))
    }
    // Formulaire : nouvelle installation
    if (appatageForm && appatageForm.mode === "new") {
      var fo = appatageForm
      return wrap("Nouvelle installation", e("div", null,
        e("label", { style: lblS }, "Client / particulier"), e("input", { style: inpS, value: fo.client_nom, onChange: function(ev) { setFF("client_nom", ev.target.value) } }),
        e("label", { style: lblS }, "Téléphone"), e("input", { style: inpS, value: fo.telephone, onChange: function(ev) { setFF("telephone", ev.target.value) } }),
        e("label", { style: lblS }, "Adresse du site"), e("input", { style: inpS, value: fo.adresse, onChange: function(ev) { setFF("adresse", ev.target.value) } }),
        e("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
          e("div", null, e("label", { style: lblS }, "Date mise à disposition"), e("input", { type: "date", style: inpS, value: fo.date_mise_dispo, onChange: function(ev) { setFF("date_mise_dispo", ev.target.value) } })),
          e("div", null, e("label", { style: lblS }, "Nombre de boîtes"), e("input", { type: "number", min: "0", style: inpS, value: fo.nb_boites, onChange: function(ev) { setFF("nb_boites", ev.target.value) } }))),
        e("div", { style: { fontSize: "11px", color: "#1a6b38", marginTop: "6px" } }, (function() { var ec = appatageEcheances(fo.date_mise_dispo); return "→ Inspection " + finFmtD(ec.date_inspection) + " · Récupération " + finFmtD(ec.date_recuperation) })()),
        e("label", { style: lblS }, "N° des boîtes (optionnel)"), e("input", { style: inpS, value: fo.numeros_boites, onChange: function(ev) { setFF("numeros_boites", ev.target.value) } }),
        e("label", { style: lblS }, "Technicien responsable"), e("select", { style: inpS, value: fo.technicien_id, onChange: function(ev) { setFF("technicien_id", ev.target.value) } }, e("option", { value: "" }, "· Aucun ·"), personnelAdmin.map(function(m) { return e("option", { key: m.id, value: m.id }, m.nom) })),
        e("label", { style: lblS }, "Observations initiales"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "54px" }), value: fo.observations_initiales, onChange: function(ev) { setFF("observations_initiales", ev.target.value) } }),
        e("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "16px" } },
          e("button", { onClick: function() { setAppatageForm(null) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { disabled: appatageBusy, onClick: function() { var tn = (personnelAdmin.find(function(m) { return m.id === fo.technicien_id }) || {}).nom || null; actionAppatage({ action: "create_installation", client_nom: fo.client_nom, telephone: fo.telephone, adresse: fo.adresse, date_mise_dispo: fo.date_mise_dispo, nb_boites: fo.nb_boites, numeros_boites: fo.numeros_boites, technicien_id: fo.technicien_id || null, technicien_nom: tn, observations_initiales: fo.observations_initiales }, "Installation enregistrée.") }, style: { padding: "9px 18px", border: "none", background: "#0a2e1a", color: "#d4a920", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, appatageBusy ? "…" : "Enregistrer")
        )
      ), function() { setAppatageForm(null) })
    }
    // Formulaires d'action (inspection / reappro / recuperation / prolongation / conservation)
    if (appatageForm && appatageForm.mode) {
      var m = appatageForm.mode, fa = appatageForm
      var titres = { inspection: "Inspection (J+15)", reappro: "Réapprovisionnement", recuperation: "Récupération (J+30)", prolongation: "Prolongation", conservation: "Conservation par le client (DG)" }
      var champs = null
      if (m === "inspection") champs = e("div", null,
        e("label", { style: lblS }, "Date réelle"), e("input", { type: "date", style: inpS, value: fa.date_reelle || "", onChange: function(ev) { setFF("date_reelle", ev.target.value) } }),
        e("label", { style: lblS }, "État des boîtes"), e("input", { style: inpS, value: fa.etat_boites || "", onChange: function(ev) { setFF("etat_boites", ev.target.value) } }),
        e("label", { style: lblS }, "Consommation des appâts"), e("input", { style: inpS, value: fa.consommation || "", onChange: function(ev) { setFF("consommation", ev.target.value) } }),
        e("label", { style: lblS }, "Activité constatée"), e("input", { style: inpS, value: fa.activite || "", onChange: function(ev) { setFF("activite", ev.target.value) } }),
        e("label", { style: lblS }, "Boîtes à réapprovisionner"), e("input", { type: "number", min: "0", style: inpS, value: fa.nb_a_reapprovisionner || "", onChange: function(ev) { setFF("nb_a_reapprovisionner", ev.target.value) } }),
        e("label", { style: lblS }, "Observations"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "48px" }), value: fa.observations || "", onChange: function(ev) { setFF("observations", ev.target.value) } }))
      else if (m === "reappro") champs = e("div", null,
        e("label", { style: lblS }, "Date réelle"), e("input", { type: "date", style: inpS, value: fa.date_reelle || "", onChange: function(ev) { setFF("date_reelle", ev.target.value) } }),
        e("label", { style: lblS }, "Boîtes réapprovisionnées"), e("input", { type: "number", min: "0", style: inpS, value: fa.nb_boites || "", onChange: function(ev) { setFF("nb_boites", ev.target.value) } }),
        e("label", { style: lblS }, "Quantité d'appâts"), e("input", { style: inpS, value: fa.qte_appats || "", onChange: function(ev) { setFF("qte_appats", ev.target.value) } }),
        e("label", { style: lblS }, "Observations"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "48px" }), value: fa.observations || "", onChange: function(ev) { setFF("observations", ev.target.value) } }))
      else if (m === "recuperation") champs = e("div", null,
        e("label", { style: lblS }, "Date réelle"), e("input", { type: "date", style: inpS, value: fa.date_reelle || "", onChange: function(ev) { setFF("date_reelle", ev.target.value) } }),
        e("label", { style: lblS }, "Boîtes récupérées"), e("input", { type: "number", min: "0", style: inpS, value: fa.nb_boites_recuperees || "", onChange: function(ev) { setFF("nb_boites_recuperees", ev.target.value) } }),
        e("label", { style: lblS }, "Boîtes manquantes/endommagées"), e("input", { type: "number", min: "0", style: inpS, value: fa.nb_boites_manquantes || "", onChange: function(ev) { setFF("nb_boites_manquantes", ev.target.value) } }),
        e("label", { style: lblS }, "Récupérée par"), e("input", { style: inpS, value: fa.par || "", onChange: function(ev) { setFF("par", ev.target.value) } }),
        e("label", { style: { display: "flex", alignItems: "center", gap: "8px", marginTop: "12px", fontSize: "13px", color: "#111" } }, e("input", { type: "checkbox", checked: !!fa.confirmer_cloture, onChange: function(ev) { setFF("confirmer_cloture", ev.target.checked) } }), "Confirmer la clôture (si tout est récupéré)"),
        e("label", { style: lblS }, "Observations"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "48px" }), value: fa.observations || "", onChange: function(ev) { setFF("observations", ev.target.value) } }))
      else if (m === "prolongation") champs = e("div", null,
        e("label", { style: lblS }, "Nouvelle date de récupération"), e("input", { type: "date", style: inpS, value: fa.nouvelle_date_recuperation || "", onChange: function(ev) { setFF("nouvelle_date_recuperation", ev.target.value) } }),
        e("label", { style: lblS }, "Motif"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "48px" }), value: fa.motif || "", onChange: function(ev) { setFF("motif", ev.target.value) } }))
      else if (m === "conservation") champs = e("div", null,
        e("p", { style: { fontSize: "12px", color: "#8a6d3b", background: "#fcf8ee", border: "1px solid #f0e3c0", borderRadius: "8px", padding: "9px 11px" } }, "Décision réservée à la Direction Générale : le particulier conserve le matériel."),
        e("label", { style: lblS }, "Motif / décision"), e("textarea", { style: Object.assign({}, inpS, { minHeight: "48px" }), value: fa.motif || "", onChange: function(ev) { setFF("motif", ev.target.value) } }))
      var submit = function() {
        var p = { id: fa.id }
        if (m === "inspection") Object.assign(p, { action: "record_inspection", date_reelle: fa.date_reelle || null, etat_boites: fa.etat_boites, consommation: fa.consommation, activite: fa.activite, nb_a_reapprovisionner: fa.nb_a_reapprovisionner, observations: fa.observations })
        else if (m === "reappro") Object.assign(p, { action: "record_reappro", date_reelle: fa.date_reelle || null, nb_boites: fa.nb_boites, qte_appats: fa.qte_appats, observations: fa.observations })
        else if (m === "recuperation") Object.assign(p, { action: "record_recuperation", date_reelle: fa.date_reelle || null, nb_boites_recuperees: fa.nb_boites_recuperees, nb_boites_manquantes: fa.nb_boites_manquantes, par: fa.par, confirmer_cloture: !!fa.confirmer_cloture, observations: fa.observations })
        else if (m === "prolongation") Object.assign(p, { action: "prolonger_suivi", nouvelle_date_recuperation: fa.nouvelle_date_recuperation, motif: fa.motif })
        else if (m === "conservation") Object.assign(p, { action: "decision_conservation", motif: fa.motif })
        actionAppatage(p, "Action enregistrée.")
      }
      return wrap(titres[m] || "Action", e("div", null, champs,
        e("div", { style: { display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "16px" } },
          e("button", { onClick: function() { setAppatageForm(null) }, style: { padding: "9px 16px", border: "1px solid #e0ddd6", background: "none", borderRadius: "6px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit", color: "#555" } }, "Annuler"),
          e("button", { disabled: appatageBusy, onClick: submit, style: { padding: "9px 18px", border: "none", background: "#0a2e1a", color: "#d4a920", borderRadius: "6px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, appatageBusy ? "…" : "Enregistrer")
        )
      ), function() { setAppatageForm(null) })
    }
    // Détail d'un suivi + historique
    if (appatageDetail) {
      var s = appatageDetail.suivi, evs = appatageDetail.evenements, now2 = new Date().toISOString(), al = appatageAlertes(s, now2)
      var openAct = function(mode) { setAppatageForm(Object.assign({ mode: mode, id: s.id, date_reelle: new Date().toISOString().slice(0, 10) }, mode === "recuperation" ? { nb_boites_recuperees: s.nb_boites } : {})) }
      var abtn = function(label, mode, col) { return e("button", { onClick: function() { openAct(mode) }, style: { fontSize: "12px", fontWeight: "700", border: "1px solid " + (col || "#0a2e1a"), background: "#fff", color: col || "#0a2e1a", borderRadius: "6px", padding: "6px 12px", cursor: "pointer", fontFamily: "inherit" } }, label) }
      var TYPE_LBL = { creation: "Création", inspection: "Inspection", reapprovisionnement: "Réapprovisionnement", recuperation: "Récupération", prolongation: "Prolongation", decision_conservation: "Conservation (DG)", modif_echeance: "Report d'échéance" }
      return wrap(s.client_nom || "Fiche de suivi", e("div", null,
        e("div", { style: { fontSize: "12px", color: "#555", lineHeight: "1.7" } },
          e("div", null, (s.adresse || "—") + (s.telephone ? " · " + s.telephone : "")),
          e("div", null, (s.nb_boites || 0) + " boîtes" + (s.numeros_boites ? " (" + s.numeros_boites + ")" : "") + (s.technicien_nom ? " · " + s.technicien_nom : "")),
          e("div", null, "Mise à dispo " + finFmtD(s.date_mise_dispo) + " · Statut : ", e("b", null, APP_STATUT_LBL[s.statut] || s.statut)),
          e("div", { style: { marginTop: "6px" } }, "Inspection ", appBadge(al.inspection), " " + finFmtD(s.date_inspection) + "  ·  Récupération ", appBadge(al.recuperation), " " + finFmtD(s.date_recuperation)),
          (s.nb_boites_recuperees != null) ? e("div", null, "Récupérées : " + s.nb_boites_recuperees + (s.nb_boites_manquantes ? " · manquantes : " + s.nb_boites_manquantes : "")) : null),
        e("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", margin: "14px 0" } },
          abtn("Inspection", "inspection"), abtn("Réappro", "reappro"), abtn("Récupération", "recuperation"), abtn("Prolonger", "prolongation", "#9a4a06"),
          canWrite !== false ? abtn("Conservation (DG)", "conservation", "#185FA5") : null),
        e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", margin: "6px 0" } }, "Historique"),
        e("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } },
          (evs || []).length === 0 ? e("div", { style: { fontSize: "12px", color: "#999" } }, "Aucun événement.") : (evs || []).map(function(ev2) {
            return e("div", { key: ev2.id, style: { fontSize: "12px", color: "#444", borderLeft: "2px solid #e0ddd6", paddingLeft: "10px" } },
              e("b", null, TYPE_LBL[ev2.type] || ev2.type), " · " + (ev2.date_reelle ? finFmtD(ev2.date_reelle) + " · " : "") + (ev2.auteur || "") ,
              ev2.details && Object.keys(ev2.details).length ? e("div", { style: { color: "#888", fontSize: "11px" } }, Object.entries(ev2.details).filter(function(kv) { return kv[1] != null && kv[1] !== "" }).map(function(kv) { return kv[0] + ": " + kv[1] }).join(" · ")) : null)
          }))
      ), function() { setAppatageDetail(null) })
    }
    return null
  }
  function renderOnglets() {
    var docsEnAttente = certsList.filter(function(c) { return !c.envoye }).length + fichesList.filter(function(f) { return !f.envoye }).length
    return React.createElement("div", { style: { display: "flex", flexWrap: "wrap", rowGap: "4px", gap: "4px", marginBottom: "24px", borderBottom: "2px solid #e8e6e0", paddingBottom: "0" } },
      [["centre", "✅ À faire"], ["prospection", "🎯 Prospection"], ["execution", "🔧 Exécution"], ["clients", "Clients"], ["portefeuille", "📈 Portefeuille"], ["contrats", "Contrats"], ["devis", "Devis"], ["analyse", "Analyse"], ["documents", "Documents"], ["appatage", "📦 Boîtes d'appâtage"], ["mes-depenses", "🧾 Mes dépenses"], ["depenses-validation", depValiderCount > 0 ? "✅ Dépenses à valider (" + depValiderCount + ")" : "✅ Dépenses à valider"], ["finances", "Finances"]].filter(function(t) {
        if (t[0] === "depenses-validation") return canWrite !== false   // DG uniquement
        return vueAutorisee(t[0])
      }).map(function(t) {
        var active = vue === t[0] || (vue === "devis-client" && t[0] === "clients")
        var badge = t[0] === "documents" && docsEnAttente > 0
          ? React.createElement("span", { style: { marginLeft: "6px", background: "#e65c00", color: "#fff", borderRadius: "10px", padding: "1px 6px", fontSize: "10px", fontWeight: "700" } }, docsEnAttente)
          : null
        return React.createElement("button", { key: t[0], onClick: function() { setVue(t[0]); setClientDetail(null); setMsg("") }, style: { padding: "10px 20px", border: "none", borderBottom: active ? "2px solid #0a2e1a" : "2px solid transparent", marginBottom: "-2px", background: "none", fontSize: "13px", fontWeight: active ? "700" : "400", color: active ? "#0a2e1a" : "#888", cursor: "pointer", fontFamily: "inherit", display: "flex", alignItems: "center" } },
          t[1], badge
        )
      }),
      React.createElement("a", { key: "demarchage", href: "/admin/prospection", title: "Prospects froids (démarchage) : liste, WhatsApp/appel 1 clic, relances", style: { marginLeft: "auto", marginBottom: "6px", background: "#0a2e1a", border: "1px solid #0a2e1a", color: "#fff", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit", alignSelf: "center", textDecoration: "none", fontWeight: "600", ...roHide } }, "🌱 Démarchage"),
      React.createElement("button", { key: "export-csv", onClick: exporterCSV, title: "Exporter le pipeline en CSV", style: { marginLeft: "10px", marginBottom: "6px", background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit", alignSelf: "center", ...roHide } }, "⬇ Export CSV")
    )
  }

  function renderFormDevis() {
    if (!editingDevis) return null
    return React.createElement("div", { style: { backgroundColor: "#fafaf8", border: "2px solid #0a2e1a", borderRadius: "10px", padding: "24px", marginBottom: "24px" } },
      React.createElement("h4", { style: { margin: "0 0 16px", fontSize: "15px", fontWeight: "700", color: "#0a2e1a" } }, "Modifier " + editingDevis.numero),
      (function() {
        var setF = function(champ, val) { setFormDevis(function(prev) { return Object.assign({}, prev, (function(){ var o={}; o[champ]=val; return o })()) }) }
        var inpE = { width: "100%", padding: "8px 10px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
        return React.createElement("div", { style: { backgroundColor: "#f4f7f4", border: "1px solid #dfe7df", borderRadius: "8px", padding: "14px", marginBottom: "16px" } },
          React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#1a6b38", marginBottom: "10px", textTransform: "uppercase" } }, "🏢 Établissement / site (facultatif · vide = infos du client)"),
          React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } },
            React.createElement("div", { style: { gridColumn: "1/-1" } }, React.createElement("label", { style: lbl }, "Nom du site (ex. Annexe Hèvié Houinmè)"), React.createElement("input", { value: formDevis.etabNom || "", onChange: function(e) { setF("etabNom", e.target.value) }, style: inpE })),
            React.createElement("div", null, React.createElement("label", { style: lbl }, "N° IFU du site"), React.createElement("input", { value: formDevis.etabIfu || "", onChange: function(e) { setF("etabIfu", e.target.value) }, style: inpE })),
            React.createElement("div", null, React.createElement("label", { style: lbl }, "RCCM du site"), React.createElement("input", { value: formDevis.etabRccm || "", onChange: function(e) { setF("etabRccm", e.target.value) }, style: inpE })),
            React.createElement("div", { style: { gridColumn: "1/-1" } }, React.createElement("label", { style: lbl }, "Adresse / situation du site"), React.createElement("input", { value: formDevis.etabAdresse || "", onChange: function(e) { setF("etabAdresse", e.target.value) }, style: inpE }))
          )
        )
      })(),
      React.createElement("div", { style: { marginBottom: "14px" } },
        React.createElement("label", { style: lbl }, "Lignes du devis * · une ligne par prestation (précise la cible dans le détail ; renseigne Surface + Prix/m², OU un Forfait)"),
        React.createElement("div", { style: { border: "1.5px solid #e0ddd6", borderRadius: "8px", overflow: "hidden" } },
          React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1.3fr 1.3fr 0.7fr 0.8fr 0.9fr 0.9fr 30px", gap: "6px", padding: "8px 10px", backgroundColor: "#0a2e1a", fontSize: "10px", fontWeight: "700", color: "#d4a920", textTransform: "uppercase", letterSpacing: "0.06em" } },
            React.createElement("span", null, "Prestation"),
            React.createElement("span", null, "Détail / cible"),
            React.createElement("span", { style: { textAlign: "right" } }, "Surface"),
            React.createElement("span", { style: { textAlign: "right" } }, "Prix/m²"),
            React.createElement("span", { style: { textAlign: "right" } }, "Forfait"),
            React.createElement("span", { style: { textAlign: "right" } }, "Montant"),
            React.createElement("span", null, "")
          ),
          (formDevis.lignes || []).map(function(l, idx) {
            var m = montantLigne(l)
            var setLigne = function(champ, val) {
              setFormDevis(function(prev) {
                var arr = (prev.lignes || []).map(function(x, i) { return i === idx ? Object.assign({}, x, (function(){ var o={}; o[champ]=val; return o })()) : x })
                var total = arr.reduce(function(s, x) { return s + montantLigne(x) }, 0)
                return Object.assign({}, prev, { lignes: arr, montantBrut: total > 0 ? String(total) : prev.montantBrut })
              })
            }
            var estForfait = (parseFloat(l.forfait) || 0) > 0
            return React.createElement("div", { key: idx, style: { display: "grid", gridTemplateColumns: "1.3fr 1.3fr 0.7fr 0.8fr 0.9fr 0.9fr 30px", gap: "6px", padding: "8px 10px", alignItems: "center", borderTop: "1px solid #f0ede8", backgroundColor: "#fff" } },
              React.createElement("select", { value: l.prestation || "", onChange: function(e) { setLigne("prestation", e.target.value) }, style: Object.assign({}, inp, { padding: "7px 8px" }) },
                React.createElement("option", { value: "" }, "· choisir ·"),
                (l.prestation && !PRESTATIONS.includes(l.prestation) ? [l.prestation].concat(PRESTATIONS) : PRESTATIONS).map(function(p) { return React.createElement("option", { key: p, value: p }, p) })
              ),
              React.createElement("input", { type: "text", value: l.secteur || "", onChange: function(e) { setLigne("secteur", e.target.value) }, placeholder: "Cible / zone (ex : cafards, rats, termites, cuisine…)", style: Object.assign({}, inp, { padding: "7px 8px" }) }),
              React.createElement("input", { type: "number", value: l.superficie || "", disabled: estForfait, onChange: function(e) { setLigne("superficie", e.target.value) }, placeholder: "m²", title: estForfait ? "Ignoré : un forfait est saisi" : "", style: Object.assign({}, inp, { padding: "7px 8px", textAlign: "right", backgroundColor: estForfait ? "#f3f4f6" : "#fff" }) }),
              React.createElement("input", { type: "number", value: l.prixM2 || "", disabled: estForfait, onChange: function(e) { setLigne("prixM2", e.target.value) }, placeholder: "FCFA", title: estForfait ? "Ignoré : un forfait est saisi" : "", style: Object.assign({}, inp, { padding: "7px 8px", textAlign: "right", backgroundColor: estForfait ? "#f3f4f6" : "#fff" }) }),
              React.createElement("input", { type: "number", value: l.forfait || "", onChange: function(e) { setLigne("forfait", e.target.value) }, placeholder: "FCFA", title: "Montant forfaitaire (prime sur surface × prix)", style: Object.assign({}, inp, { padding: "7px 8px", textAlign: "right" }) }),
              React.createElement("span", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", textAlign: "right" } }, m > 0 ? m.toLocaleString("fr-FR") : "·"),
              React.createElement("button", { type: "button", title: "Supprimer la ligne", onClick: function() {
                setFormDevis(function(prev) {
                  var arr = (prev.lignes || []).filter(function(x, i) { return i !== idx })
                  if (arr.length === 0) arr = [{ prestation: "", secteur: "", superficie: "", prixM2: "" }]
                  var total = arr.reduce(function(s, x) { return s + montantLigne(x) }, 0)
                  return Object.assign({}, prev, { lignes: arr, montantBrut: total > 0 ? String(total) : "" })
                })
              }, style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
            )
          }),
          React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 10px", borderTop: "1px solid #e0ddd6", backgroundColor: "#f8f7f4" } },
            React.createElement("button", { type: "button", onClick: function() {
              setFormDevis(function(prev) { return Object.assign({}, prev, { lignes: (prev.lignes || []).concat([{ prestation: "", secteur: "", superficie: "", prixM2: "" }]) }) })
            }, style: { background: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "+ Ajouter une ligne"),
            React.createElement("span", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, "Total brut : " + ((formDevis.lignes || []).reduce(function(s, x) { return s + montantLigne(x) }, 0)).toLocaleString("fr-FR") + " FCFA")
          )
        )
      ),
      ((formDevis.lignes || []).reduce(function(s, x) { return s + montantLigne(x) }, 0) === 0) && React.createElement("div", { style: { marginBottom: "12px" } },
        React.createElement("label", { style: lbl }, "Prix de base FCFA * · saisie manuelle (aucune ligne chiffrée)"),
        React.createElement("input", { type: "number", value: formDevis.montantBrut, onChange: function(e) { var v = e.target.value; setFormDevis(function(prev) { return Object.assign({}, prev, { montantBrut: v }) }) }, placeholder: "200000", style: inp })
      ),
      React.createElement("div", { style: { marginBottom: "12px" } },
        React.createElement("label", { style: lbl }, "Remise accordée (optionnel)"),
        React.createElement("div", { style: { display: "flex", gap: "8px", alignItems: "stretch" } },
          React.createElement("div", { style: { display: "flex", borderRadius: "6px", overflow: "hidden", border: "1.5px solid #e0ddd6", flexShrink: 0 } },
            React.createElement("button", { type: "button", onClick: function() { setFormDevis(function(prev) { return Object.assign({}, prev, { remiseType: "pct" }) }) }, style: { padding: "8px 14px", border: "none", backgroundColor: formDevis.remiseType === "pct" ? "#0a2e1a" : "#fff", color: formDevis.remiseType === "pct" ? "#fff" : "#666", cursor: "pointer", fontFamily: "inherit", fontSize: "12px", fontWeight: "700" } }, "%"),
            React.createElement("button", { type: "button", onClick: function() { setFormDevis(function(prev) { return Object.assign({}, prev, { remiseType: "fixe" }) }) }, style: { padding: "8px 14px", border: "none", backgroundColor: formDevis.remiseType === "fixe" ? "#0a2e1a" : "#fff", color: formDevis.remiseType === "fixe" ? "#fff" : "#666", cursor: "pointer", fontFamily: "inherit", fontSize: "12px", fontWeight: "700" } }, "FCFA")
          ),
          React.createElement("input", { type: "number", value: formDevis.remise, onChange: function(e) { var v = e.target.value; setFormDevis(function(prev) { return Object.assign({}, prev, { remise: v }) }) }, placeholder: formDevis.remiseType === "pct" ? "Ex: 10  (= 10%)" : "Ex: 5000", style: Object.assign({}, inp, { flex: 1 }) })
        )
      ),
      (function() {
        var brut = baseDevis(formDevis)
        var remiseVal = formDevis.remise ? parseFloat(formDevis.remise) : 0
        var remiseMontant = formDevis.remiseType === "pct" ? Math.round(brut * remiseVal / 100) : Math.round(remiseVal)
        var montantNetCalc = Math.max(0, brut - remiseMontant)
        var enLigne = formDevis.modeTransmission === "email"
        var montantTotalCalc = montantNetCalc // plus de surcharge FedaPay
        if (!brut) return null
        return React.createElement("div", { style: { marginBottom: "14px", padding: "16px", backgroundColor: "#f8f7f4", border: "1px solid #e0ddd6", borderRadius: "8px" } },
          React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "13px", color: "#555", marginBottom: "4px" } }, React.createElement("span", null, "Prix de base"), React.createElement("span", null, brut.toLocaleString("fr-FR") + " FCFA")),
          remiseMontant > 0 && React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "13px", color: "#065f46", marginBottom: "4px" } },
            React.createElement("span", null, "Remise (" + (formDevis.remiseType === "pct" ? remiseVal + "%" : remiseMontant.toLocaleString("fr-FR") + " FCFA") + ")"),
            React.createElement("span", null, "− " + remiseMontant.toLocaleString("fr-FR") + " FCFA")
          ),
          React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "13px", color: "#555", marginBottom: "4px", borderTop: "1px solid #e0ddd6", paddingTop: "8px", marginTop: "4px" } }, React.createElement("span", null, "Montant net (GSE reçoit)"), React.createElement("span", { style: { fontWeight: "700" } }, montantNetCalc.toLocaleString("fr-FR") + " FCFA")),
          React.createElement("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "15px", fontWeight: "700", color: "#0a2e1a", borderTop: "1px solid #e0ddd6", paddingTop: "8px", marginTop: "8px" } }, React.createElement("span", null, "Total client"), React.createElement("span", null, montantTotalCalc.toLocaleString("fr-FR") + " FCFA")),
          enLigne && (function() {
            var pctA = Math.min(100, Math.max(1, parseInt(formDevis.pctAcompte) || 60))
            var pctS = 100 - pctA
            return React.createElement("div", { style: { display: "flex", gap: "12px", marginTop: "6px", fontSize: "12px", color: "#888" } },
              React.createElement("span", null, pctA + "% acompte = " + Math.round(montantTotalCalc * pctA / 100).toLocaleString("fr-FR") + " FCFA"),
              React.createElement("span", null, pctS + "% solde = " + Math.round(montantTotalCalc * pctS / 100).toLocaleString("fr-FR") + " FCFA")
            )
          })()
        )
      })(),
      React.createElement("div", { style: { marginBottom: "16px" } },
        React.createElement("label", { style: lbl }, "Mode de remise au client"),
        React.createElement("div", { style: { display: "flex", gap: "10px" } },
          React.createElement("button", { type: "button", onClick: function() { setFormDevis(function(prev) { return Object.assign({}, prev, { modeTransmission: "email" }) }) }, style: { flex: 1, padding: "12px 14px", borderRadius: "6px", border: formDevis.modeTransmission === "email" ? "2px solid #0a2e1a" : "2px solid #e0ddd6", backgroundColor: formDevis.modeTransmission === "email" ? "#f0fdf4" : "#fff", cursor: "pointer", fontFamily: "inherit", textAlign: "left" } },
            React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: formDevis.modeTransmission === "email" ? "#0a2e1a" : "#555" } }, "✉ Envoyer par email"),
            React.createElement("div", { style: { fontSize: "11px", color: "#888", marginTop: "2px" } }, "Accès espace client · déclaration du règlement")
          ),
          React.createElement("button", { type: "button", onClick: function() { setFormDevis(function(prev) { return Object.assign({}, prev, { modeTransmission: "impression" }) }) }, style: { flex: 1, padding: "12px 14px", borderRadius: "6px", border: formDevis.modeTransmission === "impression" ? "2px solid #0a2e1a" : "2px solid #e0ddd6", backgroundColor: formDevis.modeTransmission === "impression" ? "#f0fdf4" : "#fff", cursor: "pointer", fontFamily: "inherit", textAlign: "left" } },
            React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: formDevis.modeTransmission === "impression" ? "#0a2e1a" : "#555" } }, "🖨️ Imprimer le devis"),
            React.createElement("div", { style: { fontSize: "11px", color: "#888", marginTop: "2px" } }, "Remise en main · paiement libre")
          )
        )
      ),
      React.createElement("div", { style: { marginBottom: "18px", padding: "16px", backgroundColor: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px" } },
        React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#065f46", letterSpacing: "0.08em", marginBottom: "12px" } }, "MODALITÉS DE PAIEMENT"),
        React.createElement("div", { style: { marginBottom: "12px" } },
          React.createElement("label", { style: lbl }, "Répartition acompte / solde"),
          React.createElement("div", { style: { display: "flex", gap: "6px", marginBottom: "10px", flexWrap: "wrap" } },
            [[60, "60 / 40"], [50, "50 / 50"], [100, "100 %"]].map(function(p) {
              var actif = (parseInt(formDevis.pctAcompte) || 60) === p[0]
              return React.createElement("button", {
                key: p[0], type: "button",
                onClick: function() { setFormDevis(function(prev) { return Object.assign({}, prev, { pctAcompte: String(p[0]) }) }) },
                style: { padding: "6px 12px", borderRadius: "999px", border: actif ? "1.5px solid #0a2e1a" : "1.5px solid #bbf7d0", backgroundColor: actif ? "#0a2e1a" : "#fff", color: actif ? "#fff" : "#065f46", cursor: "pointer", fontFamily: "inherit", fontSize: "12px", fontWeight: "700" }
              }, p[1])
            })
          ),
          React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px" } },
            React.createElement("div", { style: { flex: 1 } },
              React.createElement("div", { style: { fontSize: "11px", color: "#065f46", marginBottom: "4px", fontWeight: "600" } }, "Acompte à la signature"),
              React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
                React.createElement("input", {
                  type: "number", min: "0", max: "100",
                  value: formDevis.pctAcompte || "60",
                  onChange: function(e) {
                    var v = Math.min(100, Math.max(0, parseInt(e.target.value) || 0))
                    setFormDevis(function(prev) { return Object.assign({}, prev, { pctAcompte: String(v) }) })
                  },
                  style: Object.assign({}, inp, { width: "70px", textAlign: "center", fontSize: "20px", fontWeight: "700", color: "#0a2e1a", padding: "8px" })
                }),
                React.createElement("span", { style: { fontSize: "18px", color: "#065f46", fontWeight: "700" } }, "%")
              )
            ),
            React.createElement("div", { style: { fontSize: "22px", color: "#aaa", padding: "16px 4px 0" } }, "+"),
            React.createElement("div", { style: { flex: 1 } },
              React.createElement("div", { style: { fontSize: "11px", color: "#065f46", marginBottom: "4px", fontWeight: "600" } }, "Solde après prestation"),
              React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "6px" } },
                React.createElement("div", { style: Object.assign({}, inp, { width: "70px", textAlign: "center", fontSize: "20px", fontWeight: "700", color: "#0a2e1a", padding: "8px", backgroundColor: "#e8f5e9", cursor: "default" }) },
                  100 - (parseInt(formDevis.pctAcompte) || 60)
                ),
                React.createElement("span", { style: { fontSize: "18px", color: "#065f46", fontWeight: "700" } }, "%")
              )
            )
          ),
          (function() {
            var brutR = baseDevis(formDevis)
            var remiseR = formDevis.remise ? parseFloat(formDevis.remise) : 0
            var netR = Math.max(0, brutR - (formDevis.remiseType === "pct" ? Math.round(brutR * remiseR / 100) : Math.round(remiseR)))
            if (!netR) return null
            var pA = Math.min(100, Math.max(0, parseInt(formDevis.pctAcompte) || 60))
            var pS = 100 - pA
            return React.createElement("div", { style: { display: "flex", justifyContent: "space-between", marginTop: "10px", paddingTop: "10px", borderTop: "1px solid #bbf7d0", fontSize: "13px", color: "#065f46", fontWeight: "700" } },
              React.createElement("span", null, "Acompte " + pA + "% = " + Math.round(netR * pA / 100).toLocaleString("fr-FR") + " F"),
              React.createElement("span", null, "Solde " + pS + "% = " + Math.round(netR * pS / 100).toLocaleString("fr-FR") + " F")
            )
          })()
        ),
        React.createElement("div", null,
          React.createElement("label", { style: lbl }, "Conditions de paiement (affiché sur le devis)"),
          React.createElement("textarea", { value: formDevis.conditionsPaiement, rows: 2, onChange: function(e) { var v = e.target.value; setFormDevis(function(prev) { return Object.assign({}, prev, { conditionsPaiement: v }) }) }, placeholder: "Ex: Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention.", style: Object.assign({}, inp, { resize: "vertical", fontSize: "13px" }) })
        )
      ),
      React.createElement("div", { style: { marginBottom: "18px" } },
        React.createElement("label", { style: lbl }, "Description"),
        React.createElement("textarea", { value: formDevis.description, rows: 3, onChange: function(e) { var v = e.target.value; setFormDevis(function(prev) { return Object.assign({}, prev, { description: v }) }) }, placeholder: "Surface, zones, délais...", style: Object.assign({}, inp, { resize: "vertical" }) })
      ),
      React.createElement("div", { style: { display: "flex", gap: "10px" } },
        React.createElement("button", { onClick: creerDevis, disabled: savingDevis, style: { backgroundColor: "#7c3aed", color: "#fff", border: "none", borderRadius: "6px", padding: "10px 22px", fontSize: "13px", fontWeight: "700", cursor: savingDevis ? "wait" : "pointer", fontFamily: "inherit", opacity: savingDevis ? 0.7 : 1 } },
          savingDevis ? "Enregistrement…" : (formDevis.modeTransmission === "email" ? "✏️ Modifier et renvoyer" : "✏️ Modifier et imprimer")
        ),
        React.createElement("button", { onClick: function() { setEditingDevis(null); setFormDevis({ clientId: "", prenom: "", nom: "", email: "", telephone: "", entreprise: "", prestation: "", prestations: [], lignes: [{ prestation: "", secteur: "", superficie: "", prixM2: "" }], superficie: "", prixM2: "", prixParPrestation: {}, superficieParPrestation: {}, description: "", montantBrut: "", remise: "", remiseType: "pct", modeTransmission: "email", pctAcompte: "60", conditionsPaiement: "Le règlement du solde peut se faire jusqu'à 2 semaines après l'intervention." }); if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" }) }, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "10px 18px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit" } }, "Annuler")
      )
    )
  }

  // ── Phase 3 Inc.4A : pilotage du portefeuille (lecture seule) ──────────────
  async function chargerPilotage() {
    setPiloLoading(true); setPiloErr("")
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_cycle_vie_pilotage" }) })
      var d = await res.json()
      if (!res.ok) { setPiloErr(d.error || "Lecture impossible"); setPiloLoading(false); return }
      setPiloData({ historique: d.historique || [], prospects: d.prospects || [], devis: d.devis || [] })
    } catch (e) { setPiloErr("Erreur réseau.") }
    setPiloLoading(false)
  }
  // Phase 3 Inc.4B : charge les données brutes pour le calcul LIVE des suggestions.
  async function chargerSuggestions() {
    setSugLoading(true); setSugErr("")
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_suggestions_statut_data" }) })
      var d = await res.json()
      if (!res.ok) { setSugErr(d.error || "Lecture impossible"); setSugLoading(false); return }
      setSugData({ clients: d.clients || [], devis: d.devis || [], interventions: d.interventions || [], seuilInactifMois: d.seuilInactifMois || 12 })
    } catch (e) { setSugErr("Erreur réseau.") }
    setSugLoading(false)
  }
  // Validation admin d'une suggestion « prospect qualifié ». Re-contrôle sur données
  // FRAÎCHES avant écriture (le client est-il toujours prospect ? la condition tient-elle
  // encore ?), puis réutilise EXCLUSIVEMENT l'action set_client_statut (admin-only,
  // trace auteur+historique). Aucune nouvelle méthode d'écriture de statut.
  async function accepterSuggestion(clientId) {
    setSugSaving(clientId)
    try {
      // 1-4. Recharger + recalculer sur données actuelles ; refuser si la condition a disparu.
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_suggestions_statut_data" }) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "lecture")); setSugSaving(null); return }
      var cli = (d.clients || []).find(function(c) { return c.id === clientId })
      var frais = calculerSuggestions({ clients: d.clients || [], devis: d.devis || [], interventions: d.interventions || [], }, { seuilMois: d.seuilInactifMois || 12, inclureTest: true })
      var toujours = frais.find(function(s) { return s.client_id === clientId && s.type === "prospect_qualifie" })
      if (!cli || cli.statut !== "prospect" || !toujours) {
        alert("Suggestion obsolète : le client n'est plus un prospect qualifié. La liste est actualisée.")
        setSugData({ clients: d.clients || [], devis: d.devis || [], interventions: d.interventions || [], seuilInactifMois: d.seuilInactifMois || 12 })
        setSugSaving(null); return
      }
      if (!window.confirm("Passer « " + toujours.nom + " » au statut Actif ?")) { setSugSaving(null); return }
      // 5-6. Écriture via le mécanisme existant (historique + auteur de session).
      var wr = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "set_client_statut", client_id: clientId, statut: "actif", note: "Suggestion 4B — prospect qualifié validé" }) })
      var wd = await wr.json()
      if (!wr.ok) { alert("Erreur : " + (wd.error || "changement de statut")); setSugSaving(null); return }
      // 7. Recharger clients + suggestions + pilotage : la suggestion disparaît (live-only).
      await charger()
      await chargerSuggestions()
      await chargerPilotage()
    } catch (e) { alert("Erreur réseau") }
    setSugSaving(null)
  }
  function renderSuggestions() {
    var e = React.createElement
    if (sugErr) return e("div", { style: { padding: "14px", color: "#991b1b", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", marginBottom: "16px", fontSize: "13px" } }, sugErr)
    if (!sugData) return sugLoading ? e("div", { style: { padding: "16px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement des suggestions…") : null
    var sugs = calculerSuggestions({ clients: sugData.clients, devis: sugData.devis, interventions: sugData.interventions }, { seuilMois: sugData.seuilInactifMois, inclureTest: piloInclureTest })
    var fdt = function(iso) { if (!iso) return ""; try { return new Date(iso + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) } catch (x) { return iso } }
    var preuveTxt = function(p) { return p.label + (p.date ? " (" + fdt(p.date) + ")" : "") }
    var qualifies = sugs.filter(function(s) { return s.type === "prospect_qualifie" })
    var dormants = sugs.filter(function(s) { return s.type === "actif_dormant" })
    var carte = function(s) {
      var action
      if (s.type === "prospect_qualifie") {
        action = canWrite !== false
          ? e("button", { disabled: sugSaving === s.client_id, onClick: function() { accepterSuggestion(s.client_id) }, style: { fontSize: "12px", fontWeight: "700", padding: "7px 14px", borderRadius: "6px", border: "none", cursor: sugSaving === s.client_id ? "wait" : "pointer", fontFamily: "inherit", background: "#166534", color: "#fff", flexShrink: 0 } }, sugSaving === s.client_id ? "…" : "Valider → Actif")
          : null
      } else {
        action = e("button", { onClick: function() { var full = (clients || []).find(function(c) { return c.id === s.client_id }); if (full) voirDevisClient(full) }, style: { fontSize: "12px", fontWeight: "600", padding: "7px 14px", borderRadius: "6px", border: "1px solid #e0ddd6", cursor: "pointer", fontFamily: "inherit", background: "#fff", color: "#555", flexShrink: 0 } }, "Examiner la fiche")
      }
      var accent = s.type === "prospect_qualifie" ? "#166534" : "#b45309"
      var bg = s.type === "prospect_qualifie" ? "#f0fdf4" : "#fffbeb"
      return e("div", { key: s.client_id, style: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", background: bg, border: "1px solid " + (s.type === "prospect_qualifie" ? "#bbf7d0" : "#fde68a"), borderLeft: "3px solid " + accent, borderRadius: "8px", padding: "10px 14px", marginBottom: "8px" } },
        e("div", { style: { flex: 1, minWidth: "200px" } },
          e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#111", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } }, e("span", null, s.nom), badgeStatut(s.statut_actuel || null)),
          e("div", { style: { fontSize: "12px", color: "#555", marginTop: "3px" } }, s.raison),
          s.preuves && s.preuves.length ? e("div", { style: { fontSize: "11px", color: "#888", marginTop: "3px" } }, "Preuves : " + s.preuves.map(preuveTxt).join(" · ")) : null
        ),
        action
      )
    }
    return e("div", { style: { marginBottom: "16px" } },
      e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "10px" } }, "💡 Suggestions de révision" + (sugLoading ? " (actualisation…)" : "")),
      (qualifies.length === 0 && dormants.length === 0)
        ? e("div", { style: { fontSize: "12px", color: "#aaa", padding: "4px 0" } }, "Aucune suggestion active actuellement.")
        : e("div", null,
            qualifies.length ? e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#166534", margin: "4px 0 6px" } }, "Prospects qualifiés — passage en actif à valider") : null,
            qualifies.map(carte),
            dormants.length ? e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#b45309", margin: "10px 0 6px" } }, "Clients actifs sans activité récente — vigilance") : null,
            dormants.map(carte)
          )
    )
  }
  // Phase 3 Inc.6A : centre de pilotage « À faire ». Centralisation EN LECTURE de
  // signaux existants (relances clients, contrats, suggestions 4B). Aucune nouvelle
  // donnée, aucune écriture propre : réutilise traiterRelance / accepterSuggestion.
  function ouvrirFicheParId(cid) { var full = (clients || []).find(function(c) { return c.id === cid }); if (full) voirDevisClient(full) }
  // Phase 3 Inc.6C-1 : performance commerciale collective (lecture seule).
  async function chargerPerf() {
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_performance_commerciale" }) })
      var d = await res.json()
      setPerfData(res.ok ? { prospects: d.prospects || [], devis: d.devis || [] } : { prospects: [], devis: [] })
    } catch (e) { setPerfData({ prospects: [], devis: [] }) }
  }
  function renderPerfCommerciale() {
    var e = React.createElement
    if (!perfData) return e("div", { style: { padding: "12px", color: "#888", fontSize: "13px" } }, "Chargement de l'activité commerciale…")
    var periodeValide = piloPeriode !== "perso" || (piloDebut && piloFin)
    var bornes = bornesPeriode(piloPeriode, undefined, piloDebut, piloFin)
    var perf = performanceCollective(perfData, periodeValide ? bornes : null)
    var LABEL_PERIODE = { mois: "Ce mois-ci", trimestre: "Ce trimestre", annee: "Cette année", perso: "Période" }
    var fmtF = function(n) { return Number(n || 0).toLocaleString("fr-FR") + " F" }
    var STP = { a_contacter: ["À contacter", "#9db69d"], contacte: ["Contacté", "#5ea0e0"], qualification: ["Qualification", "#6bb0b0"], relance: ["Relancé", "#e0b32a"], rdv: ["RDV", "#c07be0"], devis_transmis: ["Devis transmis", "#d9a441"], negociation: ["Négociation", "#cf8a5a"], gagne: ["Gagné", "#33c06a"], perdu: ["Perdu", "#e0685e"] }
    var card = function(label, value, sub, accent) {
      return e("div", { key: label, style: { backgroundColor: "#fff", border: "1px solid #f0f0f0", borderLeft: "3px solid " + accent, borderRadius: "10px", padding: "16px 18px", minHeight: "86px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", letterSpacing: "0.06em", textTransform: "uppercase", color: "#b0aca3", marginBottom: "8px" } }, label),
        e("div", { style: { fontSize: "24px", fontWeight: "800", color: "#0a2e1a", lineHeight: 1.1 } }, value == null ? "—" : value),
        sub ? e("div", { style: { fontSize: "12px", color: "#888", marginTop: "6px" } }, sub) : null)
    }
    var rep = perf.repartition
    var maxRep = Math.max.apply(null, Object.keys(STP).map(function(k) { return rep[k] || 0 }).concat([1]))
    return e("div", { style: { marginTop: "18px" } },
      e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "10px" } }, "📣 Activité commerciale (prospects) · " + (LABEL_PERIODE[piloPeriode] || "Période")),
      perfData.prospects.length < 10 ? e("div", { style: { fontSize: "12px", color: "#8a6d3b", background: "#fcf8ee", border: "1px solid #f0e3c0", borderRadius: "8px", padding: "9px 12px", marginBottom: "12px" } }, "ℹ️ Volume de conversions encore faible : lire ces indicateurs avec prudence. La performance par commercial n'est pas affichée faute d'affectations renseignées.") : null,
      e("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: "10px", marginBottom: "14px" } },
        card("Nouveaux prospects", periodeValide ? perf.nouveauxProspects : "—", LABEL_PERIODE[piloPeriode], "#0C447C"),
        card("Conversions", periodeValide ? perf.conversions : "—", LABEL_PERIODE[piloPeriode] + " · prospects gagnés (date du devis)", "#166534"),
        card("Devis générés", periodeValide ? perf.devisGeneres.nombre : "—", LABEL_PERIODE[piloPeriode], "#7c3aed"),
        card("Valeur des devis générés", periodeValide ? fmtF(perf.devisGeneres.valeur) : "—", "net · ≠ facturé ≠ encaissé", "#b45309"),
        card("Taux clôturé", perf.tauxCloture.taux == null ? "—" : (perf.tauxCloture.taux + " %"), perf.tauxCloture.gagne + " gagné(s) / " + perf.tauxCloture.perdu + " perdu(s) · portefeuille clôturé actuel", "#1a6b38")
      ),
      e("div", { style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px 18px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "12px" } }, "Répartition actuelle des prospects (" + rep.total + ")"),
        Object.keys(STP).map(function(k) {
          var n = rep[k] || 0; var pct = rep.total ? Math.round(n / rep.total * 100) : 0
          return e("div", { key: k, style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "7px" } },
            e("span", { style: { fontSize: "12px", fontWeight: "700", color: "#444", width: "110px", flexShrink: 0 } }, STP[k][0]),
            e("div", { style: { flex: 1, background: "#f3f2ee", borderRadius: "6px", height: "15px", overflow: "hidden" } },
              e("div", { style: { width: (n / maxRep * 100) + "%", height: "100%", background: STP[k][1], opacity: 0.8 } })),
            e("span", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", width: "64px", textAlign: "right", flexShrink: 0 } }, n + " · " + pct + "%"))
        }),
        e("div", { style: { fontSize: "11px", color: "#aaa", marginTop: "8px" } }, "Snapshot actuel. L'évolution passée du pipeline n'est pas reconstituable (statuts non historisés).")
      )
    )
  }
  function renderVueCentre() {
    var e = React.createElement
    var CLASSE = {
      echu: { c: "#991b1b", bg: "#fef2f2", label: "Échu" },
      aujourdhui: { c: "#b45309", bg: "#fffbeb", label: "Aujourd'hui" },
      avenir: { c: "#0C447C", bg: "#eef4fb", label: "À venir" },
      attente: { c: "#6b7280", bg: "#f3f4f6", label: "En attente" },
    }
    var prete = relancesGlob != null && sugData != null
    var suggestions = sugData ? calculerSuggestions({ clients: sugData.clients, devis: sugData.devis, interventions: sugData.interventions }, { seuilMois: sugData.seuilInactifMois, inclureTest: false }) : []
    var centre = calculerCentre({ devis: devisList, interactions: relancesGlob || [], suggestions: suggestions, clients: clients }, { plafondJours: 90 })
    var echeancesVues = filtrerFenetre(centre.echeances, centreFiltre)
    var fj = function(iso) { if (!iso) return ""; try { return new Date(iso + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) } catch (x) { return iso } }
    var compteur = function(label, val, accent) {
      return e("div", { key: label, style: { backgroundColor: "#fff", border: "1px solid #f0f0f0", borderLeft: "3px solid " + accent, borderRadius: "10px", padding: "14px 16px", minHeight: "70px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", letterSpacing: "0.05em", textTransform: "uppercase", color: "#b0aca3", marginBottom: "6px" } }, label),
        e("div", { style: { fontSize: "22px", fontWeight: "800", color: "#0a2e1a" } }, val))
    }
    var fBtn = function(j, lbl) {
      var on = centreFiltre === j
      return e("button", { key: j, onClick: function() { setCentreFiltre(j) }, style: { fontSize: "12px", fontWeight: on ? "700" : "600", padding: "5px 12px", borderRadius: "20px", cursor: "pointer", fontFamily: "inherit", border: "1px solid " + (on ? "#0a2e1a" : "#e0ddd6"), background: on ? "#0a2e1a" : "#fff", color: on ? "#fff" : "#555" } }, lbl)
    }
    var ligne = function(it, idx, total) {
      var m = CLASSE[it.classe] || CLASSE.attente
      var actions = []
      if (canWrite !== false && it.sousType === "relance_client") {
        var cl = (clients || []).find(function(c) { return c.id === it.client_id }) || { id: it.client_id }
        actions.push(e("button", { key: "ok", onClick: function() { traiterRelance(cl, { id: it.source_id, prochaine_relance: it.echeance }, "effectuee") }, style: { fontSize: "11px", fontWeight: "700", padding: "5px 10px", borderRadius: "6px", border: "1px solid #bbf7d0", background: "#f0fdf4", color: "#166534", cursor: "pointer", fontFamily: "inherit" } }, "✓ Effectuée"))
        actions.push(e("button", { key: "rep", onClick: function() { traiterRelance(cl, { id: it.source_id, prochaine_relance: it.echeance }, "reportee") }, style: { fontSize: "11px", fontWeight: "600", padding: "5px 10px", borderRadius: "6px", border: "1px solid #e0ddd6", background: "#fff", color: "#555", cursor: "pointer", fontFamily: "inherit" } }, "⏭ Reporter"))
      }
      if (canWrite !== false && it.sousType === "suggestion_prospect" && it.statut_propose) {
        actions.push(e("button", { key: "val", disabled: sugSaving === it.client_id, onClick: function() { accepterSuggestion(it.client_id) }, style: { fontSize: "11px", fontWeight: "700", padding: "5px 10px", borderRadius: "6px", border: "none", background: "#166534", color: "#fff", cursor: sugSaving === it.client_id ? "wait" : "pointer", fontFamily: "inherit" } }, sugSaving === it.client_id ? "…" : "Valider → Actif"))
      }
      actions.push(e("button", { key: "open", onClick: function() { ouvrirFicheParId(it.client_id) }, style: { fontSize: "11px", fontWeight: "600", padding: "5px 10px", borderRadius: "6px", border: "1px solid #e0ddd6", background: "#fff", color: "#555", cursor: "pointer", fontFamily: "inherit" } }, "Ouvrir la fiche"))
      return e("div", { key: it.sousType + ":" + (it.source_id || idx), style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "9px 0", borderBottom: idx < total - 1 ? "1px solid #f0ede6" : "none" } },
        e("span", { style: { fontSize: "11px", fontWeight: "700", color: m.c, background: m.bg, borderRadius: "20px", padding: "2px 9px", width: "84px", textAlign: "center", flexShrink: 0 } }, m.label + (it.echeance ? " · " + fj(it.echeance) : "")),
        e("div", { style: { flex: 1, minWidth: "160px" } },
          e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#111" } }, it.nom),
          e("div", { style: { fontSize: "12px", color: "#666", marginTop: "2px" } }, it.detail)),
        e("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", flexShrink: 0 } }, actions))
    }
    var section = function(titre, items, videMsg) {
      return e("div", { style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px 16px", marginBottom: "14px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: items.length ? "10px" : "0" } }, titre + (items.length ? " · " + items.length : "")),
        items.length === 0
          ? e("div", { style: { fontSize: "12px", color: "#aaa" } }, videMsg)
          : e("div", null, items.map(function(it, i) { return ligne(it, i, items.length) })))
    }
    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "10px" } },
        e("strong", { style: { fontSize: "15px", color: "#111" } }, "✅ À faire — centre de pilotage"),
        e("button", { onClick: function() { chargerRelancesGlob(); chargerSuggestions() }, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "7px 12px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "↺ Actualiser")),
      e("div", { style: { fontSize: "12px", color: "#8a6d3b", background: "#fcf8ee", border: "1px solid #f0e3c0", borderRadius: "8px", padding: "9px 12px", marginBottom: "14px" } },
        "ℹ️ Centralisation en lecture des signaux existants (relances clients, contrats, suggestions). Aucune décision n'est prise automatiquement : une échéance dépassée est à vérifier, pas à renouveler d'office."),
      !prete ? e("div", { style: { padding: "12px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement du centre…") : null,
      e("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: "10px", marginBottom: "14px" } },
        compteur("Actions à traiter", centre.compteurs.aTraiter, "#991b1b"),
        compteur("Échéances à surveiller", centre.compteurs.echeances, "#0C447C"),
        compteur("Points d'attention", centre.compteurs.attention, "#6b7280"),
        compteur("Total échu", centre.compteurs.echusTotal, "#b45309")),
      section("🔔 Actions à traiter", centre.aTraiter, "Rien à traiter pour le moment."),
      e("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", margin: "4px 0 10px" } },
        e("span", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em" } }, "Fenêtre :"),
        fBtn(7, "7 j"), fBtn(30, "30 j"), fBtn(90, "90 j"),
        e("span", { style: { fontSize: "11px", color: "#aaa" } }, "(les échéances dépassées et sans date restent affichées)")),
      section("📆 Échéances à surveiller", echeancesVues, "Aucune échéance dans la fenêtre."),
      section("👁 Points d'attention", centre.attention, "Aucun point d'attention.")
    )
  }
  function renderVuePortefeuille() {
    var e = React.createElement
    var META = Object.assign({ a_qualifier: { c: "#9a3412", bg: "#fff7ed", label: "À qualifier" } }, STATUT_META)
    var ORDRE = ["actif", "prospect", "inactif", "ancien", "a_qualifier"]
    var clientsBase = filtrerClients(clients, piloInclureTest)
    var rep = repartitionStatuts(clientsBase)
    var bornes = bornesPeriode(piloPeriode, undefined, piloDebut, piloFin)
    var periodeValide = piloPeriode !== "perso" || (piloDebut && piloFin)
    var nouveaux = periodeValide ? compterNouveauxClients(clientsBase, bornes) : null
    var devisIdx = piloData ? indexDevisParId(piloData.devis) : {}
    var es = (piloData && periodeValide) ? entreesSortiesActif(piloData.historique, bornes) : { entrees: null, sorties: null }
    var conversions = (piloData && periodeValide) ? compterConversions(piloData.prospects, devisIdx, bornes) : null
    var tx = piloData ? tauxConversion(piloData.prospects) : { gagne: 0, perdu: 0, taux: null }
    var fdate = function(iso) { try { return new Date(iso + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) } catch (x) { return iso } }
    var LABEL_PERIODE = { mois: "Ce mois-ci", trimestre: "Ce trimestre", annee: "Cette année", perso: "Période" }
    var card = function(label, value, sub, accent) {
      return e("div", { key: label, style: { backgroundColor: "#fff", border: "1px solid #f0f0f0", borderLeft: "3px solid " + (accent || "#1a6b38"), borderRadius: "10px", padding: "16px 18px", minHeight: "86px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", letterSpacing: "0.06em", textTransform: "uppercase", color: "#b0aca3", marginBottom: "8px" } }, label),
        e("div", { style: { fontSize: "24px", fontWeight: "800", color: "#0a2e1a", lineHeight: 1.1 } }, value == null ? "—" : value),
        sub ? e("div", { style: { fontSize: "12px", color: "#888", marginTop: "6px" } }, sub) : null
      )
    }
    var pBtn = function(v, lbl) {
      var actif = piloPeriode === v
      return e("button", { key: v, onClick: function() { setPiloPeriode(v) }, style: { fontSize: "12px", fontWeight: actif ? "700" : "600", padding: "6px 14px", borderRadius: "20px", cursor: "pointer", fontFamily: "inherit", border: "1px solid " + (actif ? "#0a2e1a" : "#e0ddd6"), background: actif ? "#0a2e1a" : "#fff", color: actif ? "#fff" : "#555" } }, lbl)
    }
    var maxRep = Math.max.apply(null, ORDRE.map(function(k) { return rep[k] }).concat([1]))

    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "6px", flexWrap: "wrap", gap: "10px" } },
        e("strong", { style: { fontSize: "15px", color: "#111" } }, "📈 Portefeuille clients"),
        e("button", { onClick: function() { chargerPilotage(); chargerSuggestions() }, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "7px 12px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "↺ Actualiser")
      ),
      e("div", { style: { fontSize: "12px", color: "#8a6d3b", background: "#fcf8ee", border: "1px solid #f0e3c0", borderRadius: "8px", padding: "9px 12px", marginBottom: "16px" } },
        "ℹ️ Suivi du cycle de vie démarré le " + fdate(DEBUT_SUIVI) + ". L'évolution (entrées/sorties) n'est comptée qu'à partir de cette date ; l'historique antérieur n'est pas reconstituable. L'événement de backfill initial est exclu des comptages."),
      piloErr ? e("div", { style: { padding: "20px", color: "#991b1b", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", marginBottom: "16px" } }, piloErr) : null,
      piloLoading ? e("div", { style: { padding: "30px", textAlign: "center", color: "#888", fontSize: "13px" } }, "Chargement du pilotage…") : null,
      // Contrôles période + comptes de test
      e("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", marginBottom: "14px" } },
        e("span", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em" } }, "Période :"),
        pBtn("mois", "Mois"), pBtn("trimestre", "Trimestre"), pBtn("annee", "Année"), pBtn("perso", "Personnalisée"),
        piloPeriode === "perso" ? e("input", { type: "date", value: piloDebut, onChange: function(ev) { setPiloDebut(ev.target.value) }, style: { fontSize: "12px", padding: "5px 8px", border: "1px solid #e0ddd6", borderRadius: "6px", fontFamily: "inherit" } }) : null,
        piloPeriode === "perso" ? e("span", { style: { fontSize: "12px", color: "#888" } }, "→") : null,
        piloPeriode === "perso" ? e("input", { type: "date", value: piloFin, onChange: function(ev) { setPiloFin(ev.target.value) }, style: { fontSize: "12px", padding: "5px 8px", border: "1px solid #e0ddd6", borderRadius: "6px", fontFamily: "inherit" } }) : null,
        e("label", { style: { marginLeft: "auto", display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#555", cursor: "pointer" } },
          e("input", { type: "checkbox", checked: piloInclureTest, onChange: function(ev) { setPiloInclureTest(ev.target.checked) }, style: { width: "15px", height: "15px", cursor: "pointer" } }),
          "Inclure les comptes de test")
      ),
      piloPeriode === "perso" && !periodeValide ? e("div", { style: { fontSize: "12px", color: "#b45309", marginBottom: "12px" } }, "Choisissez une date de début et de fin.") : null,
      // Phase 3 Inc.4B : suggestions de révision de statut (additif, live-only)
      renderSuggestions(),
      // KPI cards
      e("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", marginBottom: "16px" } },
        card("Total clients" + (piloInclureTest ? "" : " (hors test)"), rep.total, rep.a_qualifier ? rep.a_qualifier + " à qualifier" : null, "#0a2e1a"),
        card("Clients actifs", rep.actif, "aujourd'hui", "#166534"),
        card("Nouveaux clients", nouveaux, LABEL_PERIODE[piloPeriode], "#0C447C"),
        card("Entrées / sorties actif", es.entrees == null ? "—" : (es.entrees + " / " + es.sorties), LABEL_PERIODE[piloPeriode] + " · hors backfill", "#7c3aed"),
        card("Conversions prospects", conversions, LABEL_PERIODE[piloPeriode] + " · prospects gagnés", "#b45309"),
        card("Taux de conversion", tx.taux == null ? "—" : (tx.taux + " %"), tx.gagne + " gagné(s) / " + tx.perdu + " perdu(s)", "#1a6b38")
      ),
      // Répartition par statut
      e("div", { style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "16px 18px" } },
        e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "12px" } }, "Répartition par statut de relation"),
        ORDRE.map(function(k) {
          var m = META[k]; var n = rep[k]; var pct = rep.total ? Math.round(n / rep.total * 100) : 0
          return e("div", { key: k, style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" } },
            e("span", { style: { fontSize: "12px", fontWeight: "700", color: m.c, background: m.bg, borderRadius: "20px", padding: "3px 10px", width: "100px", textAlign: "center", flexShrink: 0 } }, m.label),
            e("div", { style: { flex: 1, background: "#f3f2ee", borderRadius: "6px", height: "16px", overflow: "hidden" } },
              e("div", { style: { width: (n / maxRep * 100) + "%", height: "100%", background: m.c, opacity: 0.75 } })),
            e("span", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a", width: "70px", textAlign: "right", flexShrink: 0 } }, n + " · " + pct + "%")
          )
        }),
        e("div", { style: { fontSize: "11px", color: "#aaa", marginTop: "6px" } }, "« À qualifier » = statut non renseigné (NULL) ; ce n'est pas un statut métier.")
      ),
      renderPerfCommerciale()
    )
  }

  function renderVueClients() {
    var STATUT_FILTRES = [
      { v: "tous", label: "Tous les statuts" },
      { v: "prospect", label: "Prospect" },
      { v: "actif", label: "Actif" },
      { v: "inactif", label: "Inactif" },
      { v: "ancien", label: "Ancien" },
      { v: "a_qualifier", label: "À qualifier" },
    ]
    var clientsSeg = segFiltre(clients)
    var q = rechercheClient.trim()
    // Segment -> recherche -> (comptage par statut) -> filtre statut -> pagination.
    var clientsRech = q ? clientsSeg.filter(function(c) { return clientMatchesQuery(c, rechercheClient) }) : clientsSeg
    var tally = { tous: clientsRech.length, prospect: 0, actif: 0, inactif: 0, ancien: 0, a_qualifier: 0 }
    clientsRech.forEach(function(c) { var k = c.statut || "a_qualifier"; if (tally[k] != null) tally[k]++ })
    var clientsFiltres = clientsRech.filter(function(c) { return clientMatchStatut(c.statut, filtreStatut) })
    var statutLabelCourant = (STATUT_FILTRES.find(function(f) { return f.v === filtreStatut }) || {}).label || "Tous les statuts"
    // Pagination côté client (toute la liste est déjà en mémoire). La page est clampée
    // au rendu : si le nombre de résultats baisse (suppression/filtre), on retombe sur
    // la dernière page valide, sans setState (pas de rendu superflu).
    var totalClients = clientsFiltres.length
    var sizeClients = pageSizeClients
    var totalPagesClients = Math.max(1, Math.ceil(totalClients / sizeClients))
    var pageCur = Math.min(Math.max(1, pageClients), totalPagesClients)
    var startIdx = (pageCur - 1) * sizeClients
    var clientsPage = clientsFiltres.slice(startIdx, startIdx + sizeClients)
    return React.createElement("div", null,
      React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" } },
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
          React.createElement("strong", { style: { fontSize: "15px", color: "#111" } }, clientsFiltres.length + (q ? " / " + clientsSeg.length : "") + " client(s)"),
          (relancesGlob && compterClientsRelancesDues(relancesGlob, undefined) > 0)
            ? React.createElement("span", { title: "Clients avec une relance à traiter", style: { fontSize: "12px", fontWeight: "700", color: "#b45309", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "20px", padding: "3px 10px" } }, "⏰ " + compterClientsRelancesDues(relancesGlob, undefined) + " relance(s) client à faire")
            : null
        ),
        React.createElement("div", { style: { display: "flex", gap: "8px" } },
          React.createElement("button", { onClick: charger, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "↺"),
          React.createElement("button", { onClick: ouvrirAjoutClient, style: { backgroundColor: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "10px 20px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "+ Nouveau client")
        )
      ),
      React.createElement("div", { style: { position: "relative", marginBottom: "16px" } },
        React.createElement("span", { style: { position: "absolute", left: "14px", top: "50%", transform: "translateY(-50%)", fontSize: "14px", color: "#aaa", pointerEvents: "none" } }, "🔍"),
        React.createElement("input", {
          type: "search",
          value: rechercheClient,
          onChange: function(e) { setRechercheClient(e.target.value); setPageClients(1) },
          placeholder: "Rechercher par nom, téléphone ou établissement…",
          "aria-label": "Rechercher un client",
          style: { width: "100%", boxSizing: "border-box", padding: "11px 38px 11px 38px", fontSize: "13px", fontFamily: "inherit", border: "1px solid #e0ddd6", borderRadius: "8px", backgroundColor: "#fff", outline: "none" }
        }),
        q ? React.createElement("button", { onClick: function() { setRechercheClient(""); setPageClients(1) }, "aria-label": "Effacer la recherche", style: { position: "absolute", right: "10px", top: "50%", transform: "translateY(-50%)", background: "none", border: "none", fontSize: "16px", color: "#999", cursor: "pointer", lineHeight: 1, padding: "4px" } }, "×") : null
      ),
      React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } },
        React.createElement("span", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginRight: "2px" } }, "Statut :"),
        STATUT_FILTRES.map(function(f) {
          var actif = filtreStatut === f.v
          return React.createElement("button", {
            key: f.v,
            onClick: function() { setFiltreStatut(f.v); setPageClients(1) },
            "aria-pressed": actif,
            title: "Filtrer : " + f.label,
            style: { fontSize: "12px", fontWeight: actif ? "700" : "600", padding: "5px 12px", borderRadius: "20px", cursor: "pointer", fontFamily: "inherit", border: "1px solid " + (actif ? "#0a2e1a" : "#e0ddd6"), background: actif ? "#0a2e1a" : "#fff", color: actif ? "#fff" : "#555" }
          }, f.label + " (" + (tally[f.v] || 0) + ")")
        }),
        filtreStatut !== "tous" ? React.createElement("button", { onClick: function() { setFiltreStatut("tous"); setPageClients(1) }, title: "Revenir à tous les statuts", style: { fontSize: "12px", color: "#991b1b", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit", textDecoration: "underline" } }, "× Tout afficher") : null
      ),
      showFormClient && React.createElement("div", { style: { backgroundColor: "#fafaf8", border: "2px solid #0a2e1a", borderRadius: "10px", padding: "24px", marginBottom: "20px" } },
        React.createElement("h4", { style: { margin: "0 0 4px", fontSize: "15px", fontWeight: "700", color: "#0a2e1a" } }, editingClient ? "Modifier le client" : (leadEnConversion ? "Convertir le lead en client" : "Ajouter un client")),
        leadEnConversion ? React.createElement("p", { style: { margin: "0 0 16px", fontSize: "12px", color: "#b0885a" } }, "🌱 Lead « " + leadEnConversion.nom + " » · il sera archivé automatiquement après enregistrement.") : React.createElement("div", { style: { height: "12px" } }),
        React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } },
          React.createElement("div", null, React.createElement("label", { style: lbl }, "Prénom"), React.createElement("input", { value: formClient.prenom, onChange: function(e) { setFormClient(Object.assign({}, formClient, { prenom: e.target.value })) }, placeholder: "Jean", style: inp })),
          React.createElement("div", null, React.createElement("label", { style: lbl }, "Nom *"), React.createElement("input", { value: formClient.nom, onChange: function(e) { setFormClient(Object.assign({}, formClient, { nom: e.target.value })) }, placeholder: "Dupont", style: inp })),
          React.createElement("div", null, React.createElement("label", { style: lbl }, "Email"), React.createElement("input", { type: "email", value: formClient.email, onChange: function(e) { setFormClient(Object.assign({}, formClient, { email: e.target.value })) }, placeholder: "jean@email.com (optionnel)", style: inp })),
          React.createElement("div", null, React.createElement("label", { style: lbl }, "Téléphone"), React.createElement("input", { value: formClient.telephone, onChange: function(e) { setFormClient(Object.assign({}, formClient, { telephone: e.target.value })) }, placeholder: "+229 01...", style: inp })),
          React.createElement("div", { style: { gridColumn: "1/-1" } }, React.createElement("label", { style: lbl }, "Entreprise"), React.createElement("input", { value: formClient.entreprise, onChange: function(e) { setFormClient(Object.assign({}, formClient, { entreprise: e.target.value })) }, placeholder: "Nom entreprise (optionnel)", style: inp })),
          React.createElement("div", null, React.createElement("label", { style: lbl }, "IFU"), React.createElement("input", { value: formClient.ifu || "", onChange: function(e) { setFormClient(Object.assign({}, formClient, { ifu: e.target.value })) }, placeholder: "N° IFU (entreprise)", style: inp })),
          React.createElement("div", null, React.createElement("label", { style: lbl }, "RCCM"), React.createElement("input", { value: formClient.rccm || "", onChange: function(e) { setFormClient(Object.assign({}, formClient, { rccm: e.target.value })) }, placeholder: "N° RCCM (entreprise)", style: inp })),
          React.createElement("div", { style: { gridColumn: "1/-1" } }, React.createElement("label", { style: lbl }, "Adresse"), React.createElement("input", { value: formClient.adresse, onChange: function(e) { setFormClient(Object.assign({}, formClient, { adresse: e.target.value })) }, placeholder: "Ex: Cadjehoun, Cotonou", style: inp })),
          React.createElement("div", { style: { gridColumn: "1/-1" } },
            React.createElement("label", { style: lbl }, "Étiquettes des postes d'appâtage posés (N°)"),
            React.createElement("input", { value: formClient.etiquettes_postes || "", onChange: function(e) { setFormClient(Object.assign({}, formClient, { etiquettes_postes: e.target.value })) }, placeholder: "Ex: 1-107, 109-150", style: inp }),
            (function() {
              if (!(formClient.etiquettes_postes || "").trim()) return null
              var r = parseEtiquettes(formClient.etiquettes_postes)
              return React.createElement("div", { style: { fontSize: "11px", color: r.ok ? "#1a6b38" : "#991b1b", marginTop: "4px" } }, r.ok ? (r.count + " poste(s)" + (r.ranges.length > 1 ? " · plages non contiguës (étiquettes manquantes)" : "")) : ("⚠ " + r.error))
            })()
          ),
          React.createElement("label", { style: { gridColumn: "1/-1", display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", color: "#333", cursor: "pointer", padding: "4px 0" } },
            React.createElement("input", { type: "checkbox", checked: !!formClient.bilingue, onChange: function(e) { setFormClient(Object.assign({}, formClient, { bilingue: e.target.checked })) }, style: { width: "16px", height: "16px", cursor: "pointer" } }),
            "Documents bilingues (FR + EN) — client anglophone")
        ),
        React.createElement("div", { style: { display: "flex", gap: "10px" } },
          React.createElement("button", { onClick: sauvegarderClient, disabled: submittingClient, style: { backgroundColor: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "10px 22px", fontSize: "13px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, submittingClient ? "..." : (editingClient ? "Mettre à jour" : "Ajouter")),
          React.createElement("button", { onClick: function() { setShowFormClient(false); setEditingClient(null); setLeadEnConversion(null) }, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "10px 18px", fontSize: "13px", cursor: "pointer", fontFamily: "inherit" } }, "Annuler")
        )
      ),
      loading
        ? React.createElement("div", { style: { textAlign: "center", padding: "40px", color: "#888" } }, "Chargement...")
        : clientsFiltres.length === 0
          ? React.createElement("div", { style: { textAlign: "center", padding: "40px", backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", color: "#888" } },
              filtreStatut !== "tous"
                ? ("Aucun client « " + statutLabelCourant + " »" + (q ? " pour « " + q + " »" : "") + ".")
                : (q ? "Aucun client ne correspond à « " + q + " »." : "Aucun client."))
          : React.createElement("div", null, clientsPage.map(function(c) {
              var nbDevis = devisList.filter(function(d) { return d.client_id === c.id }).length
              var nbDocs = certsList.filter(function(cert) { return cert.client_id === c.id }).length + fichesList.filter(function(f) { return f.client_id === c.id }).length
              return React.createElement("div", { key: c.id, style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", padding: "14px 20px", marginBottom: "8px", display: "flex", justifyContent: "space-between", alignItems: "center" } },
                React.createElement("div", null,
                  React.createElement("div", { style: { fontWeight: "600", color: "#0a2e1a", fontSize: "15px", marginBottom: "3px" } }, [(c.prenom || ""), c.nom].filter(Boolean).join(" ") + (c.entreprise ? " · " + c.entreprise : "")),
                  React.createElement("div", { style: { fontSize: "12px", color: "#888", display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center" } },
                    (function() {
                      var ent = segmentClient(c) === "entreprise"
                      return React.createElement("span", { onClick: function(ev) { ev.stopPropagation(); basculerSegment(c) }, title: "Cliquer pour changer : particulier / entreprise",
                        style: { cursor: "pointer", fontWeight: "700", fontSize: "11px", padding: "2px 9px", borderRadius: "20px", border: "1px solid " + (ent ? "#bbf7d0" : "#e0ddd6"), background: ent ? "#f0fdf4" : "#f5f5f4", color: ent ? "#166534" : "#555", userSelect: "none" } },
                        ent ? "🏢 Entreprise" : "🏠 Particulier")
                    })(),
                    c.email ? React.createElement("span", null, c.email) : null,
                    c.telephone ? React.createElement("span", null, c.telephone) : null,
                    React.createElement("span", { style: { color: "#0a2e1a", fontWeight: "600" } }, nbDevis + " devis · " + nbDocs + " docs")
                  )
                ),
                React.createElement("div", { style: { display: "flex", gap: "6px" } },
                  React.createElement("button", { onClick: function() { voirDevisClient(c) }, style: { backgroundColor: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "📊 Tableau de bord"),
                  React.createElement("button", { onClick: function() { ouvrirEditionClient(c) }, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "7px 12px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "✏️"),
                  React.createElement("button", { onClick: function() { supprimerClient(c) }, style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "7px 12px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
                )
              )
            })),
      (!loading && totalClients > 0) ? (function() {
        var firstShown = startIdx + 1
        var lastShown = Math.min(startIdx + sizeClients, totalClients)
        var pBtn = function(disabled) { return { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "7px 14px", fontSize: "12px", fontFamily: "inherit", color: disabled ? "#bbb" : "#0a2e1a", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.6 : 1 } }
        return React.createElement("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginTop: "12px" } },
          React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", fontSize: "12px", color: "#888" } },
            React.createElement("span", null, firstShown + "-" + lastShown + " sur " + totalClients),
            React.createElement("select", { value: String(sizeClients), onChange: function(ev) { setPageSizeClients(parseInt(ev.target.value, 10)); setPageClients(1) }, style: { border: "1px solid #e0ddd6", borderRadius: "6px", padding: "6px 8px", fontSize: "12px", fontFamily: "inherit", background: "#fff", cursor: "pointer" } },
              ["25", "50", "100"].map(function(n) { return React.createElement("option", { key: n, value: n }, n + " / page") })
            )
          ),
          totalPagesClients > 1 ? React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px" } },
            React.createElement("button", { onClick: function() { setPageClients(Math.max(1, pageCur - 1)) }, disabled: pageCur <= 1, style: pBtn(pageCur <= 1) }, "‹ Précédent"),
            React.createElement("span", { style: { fontSize: "12px", color: "#555" } }, "Page " + pageCur + " / " + totalPagesClients),
            React.createElement("button", { onClick: function() { setPageClients(Math.min(totalPagesClients, pageCur + 1)) }, disabled: pageCur >= totalPagesClients, style: pBtn(pageCur >= totalPagesClients) }, "Suivant ›")
          ) : null
        )
      })() : null
    )
  }

  // ── Phase 2 : établissements/sites (CRUD via /api/crm-data) ────────────────
  async function chargerSites(clientId) {
    if (!clientId) { setSites([]); return }
    setSitesLoading(true)
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_sites", client_id: clientId }) })
      var d = await res.json()
      setSites(res.ok ? (d.sites || []) : [])
    } catch (e) { setSites([]) }
    setSitesLoading(false)
  }
  function ouvrirAjoutSite(cl) {
    setSiteForm({ nom: "", type_site: "", adresse: "", ville: "", superficie: "", contact_nom: "", contact_tel: "", infos: "", statut: "actif" })
    setSiteModal({ mode: "add", clientId: cl.id })
  }
  function ouvrirEditSite(s) {
    setSiteForm({ nom: s.nom || "", type_site: s.type_site || "", adresse: s.adresse || "", ville: s.ville || "", superficie: s.superficie != null ? String(s.superficie) : "", contact_nom: s.contact_nom || "", contact_tel: s.contact_tel || "", infos: s.infos || "", statut: s.statut || "actif" })
    setSiteModal({ mode: "edit", site: s })
  }
  async function sauvegarderSite() {
    if (!siteForm.nom || !siteForm.nom.trim()) { alert("Nom du site requis"); return }
    setSiteSaving(true)
    var payload = Object.assign({ action: "save_site" }, siteForm)
    if (siteModal.mode === "edit") payload.id = siteModal.site.id
    else payload.client_id = siteModal.clientId
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify(payload) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "enregistrement du site")); setSiteSaving(false); return }
      setSiteModal(null)
      await chargerSites(clientDetail && clientDetail.id)
    } catch (e) { alert("Erreur réseau") }
    setSiteSaving(false)
  }
  async function supprimerSite(s) {
    if (!window.confirm("Supprimer l'établissement « " + s.nom + " » ?")) return
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "delete_site", id: s.id }) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "suppression")); return }
      await chargerSites(clientDetail && clientDetail.id)
    } catch (e) { alert("Erreur réseau") }
  }
  function renderSitesSection(cl) {
    var puce = function(st) {
      var m = { actif: ['#166534', '#f0fdf4', 'Actif'], inactif: ['#92400e', '#fffbeb', 'Inactif'], archive: ['#6b7280', '#f3f4f6', 'Archivé'] }
      var x = m[st] || m.actif
      return React.createElement('span', { style: { fontSize: '10px', fontWeight: '700', padding: '2px 8px', borderRadius: '20px', color: x[0], background: x[1] } }, x[2])
    }
    return React.createElement('div', { style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' } },
      React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' } },
        React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' } }, '🏢 Établissements / sites' + (sites.length ? ' (' + sites.length + ')' : '')),
        React.createElement('button', { onClick: function() { ouvrirAjoutSite(cl) }, style: { backgroundColor: '#f4f7f4', color: '#1a6b38', border: '1.5px solid #bcd6c3', borderRadius: '6px', padding: '6px 12px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', ...roHide } }, '+ Site')
      ),
      sitesLoading
        ? React.createElement('div', { style: { fontSize: '12px', color: '#888' } }, 'Chargement…')
        : sites.length === 0
          ? React.createElement('div', { style: { fontSize: '12px', color: '#aaa' } }, 'Aucun établissement enregistré. Un client peut en avoir plusieurs (ex. Agla et Hévié).')
          : React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: '10px' } },
              sites.map(function(s) {
                return React.createElement('div', { key: s.id, style: { border: '1px solid #e8e6e0', borderRadius: '8px', padding: '10px 12px', background: '#faf9f6' } },
                  React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '4px' } },
                    React.createElement('span', { style: { fontSize: '13px', fontWeight: '700', color: '#0a2e1a' } }, s.nom),
                    puce(s.statut)
                  ),
                  React.createElement('div', { style: { fontSize: '11px', color: '#666', lineHeight: 1.5 } },
                    ((s.type_site || '') + (s.type_site && (s.ville || s.adresse) ? ' · ' : '') + (s.ville || s.adresse || '')) || '—',
                    s.superficie != null ? React.createElement('div', null, 'Superficie : ' + s.superficie + ' m²') : null,
                    (s.contact_nom || s.contact_tel) ? React.createElement('div', null, '👤 ' + [s.contact_nom, s.contact_tel].filter(Boolean).join(' · ')) : null,
                    s.infos ? React.createElement('div', { style: { color: '#888', marginTop: '2px' } }, s.infos) : null
                  ),
                  React.createElement('div', { style: { display: 'flex', gap: '6px', marginTop: '8px', ...roHide } },
                    React.createElement('button', { onClick: function() { ouvrirEditSite(s) }, style: { background: 'none', border: '1px solid #cfe0f0', color: '#1e40af', borderRadius: '6px', padding: '4px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' } }, '✏ Modifier'),
                    React.createElement('button', { onClick: function() { supprimerSite(s) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '6px', padding: '4px 10px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑 Suppr.')
                  )
                )
              })
            )
    )
  }
  function renderSiteModal() {
    if (!siteModal) return null
    var inp = { width: '100%', padding: '9px 12px', border: '1.5px solid #e0ddd6', borderRadius: '6px', fontSize: '13px', fontFamily: 'inherit', boxSizing: 'border-box' }
    var lbl = { display: 'block', fontSize: '11px', fontWeight: '700', color: '#888', marginBottom: '5px', textTransform: 'uppercase' }
    var set = function(k, v) { setSiteForm(function(p) { return Object.assign({}, p, { [k]: v }) }) }
    var champ = function(k, label, ph, type) {
      return React.createElement('div', null,
        React.createElement('label', { style: lbl }, label),
        React.createElement('input', { type: type || 'text', value: siteForm[k] || '', onChange: function(e) { set(k, e.target.value) }, placeholder: ph || '', style: inp })
      )
    }
    return React.createElement('div', { style: { position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }, onClick: function(e) { if (e.target === e.currentTarget) setSiteModal(null) } },
      React.createElement('div', { style: { backgroundColor: '#fff', borderRadius: '12px', padding: '26px', width: '100%', maxWidth: '520px', maxHeight: '90vh', overflowY: 'auto' } },
        React.createElement('div', { style: { fontSize: '16px', fontWeight: '700', color: '#0a2e1a', marginBottom: '16px' } }, siteModal.mode === 'edit' ? "✏️ Modifier l'établissement" : '🏢 Nouvel établissement'),
        React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px' } },
          champ('nom', 'Nom du site *', 'Ex: Agla, Hévié, Bâtiment A'),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
            champ('type_site', 'Type de site', 'Hôtel, entrepôt, siège…'),
            React.createElement('div', null,
              React.createElement('label', { style: lbl }, 'Statut'),
              React.createElement('select', { value: siteForm.statut || 'actif', onChange: function(e) { set('statut', e.target.value) }, style: inp },
                React.createElement('option', { value: 'actif' }, 'Actif'),
                React.createElement('option', { value: 'inactif' }, 'Inactif'),
                React.createElement('option', { value: 'archive' }, 'Archivé')
              )
            )
          ),
          champ('adresse', 'Adresse', 'Rue, quartier…'),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
            champ('ville', 'Ville', 'Cotonou, Abomey-Calavi…'),
            champ('superficie', 'Superficie (m²)', 'Ex: 700', 'number')
          ),
          React.createElement('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' } },
            champ('contact_nom', 'Contact sur place', 'Nom'),
            champ('contact_tel', 'Téléphone contact', '01…')
          ),
          React.createElement('div', null,
            React.createElement('label', { style: lbl }, 'Infos utiles aux interventions'),
            React.createElement('textarea', { rows: 3, value: siteForm.infos || '', onChange: function(e) { set('infos', e.target.value) }, placeholder: 'Accès, horaires, zones sensibles…', style: Object.assign({}, inp, { resize: 'vertical' }) })
          )
        ),
        React.createElement('div', { style: { display: 'flex', gap: '10px', justifyContent: 'flex-end', marginTop: '18px' } },
          React.createElement('button', { onClick: function() { setSiteModal(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '10px 18px', fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' } }, 'Annuler'),
          React.createElement('button', { onClick: sauvegarderSite, disabled: siteSaving, style: { backgroundColor: '#0a2e1a', color: '#d4a920', border: 'none', borderRadius: '6px', padding: '10px 22px', fontSize: '13px', fontWeight: '700', cursor: siteSaving ? 'default' : 'pointer', fontFamily: 'inherit' } }, siteSaving ? '…' : '💾 Enregistrer')
        )
      )
    )
  }

  // ── Phase 3 : cycle de vie client (statut + historique des changements) ────
  // Réutilise les actions API get_client_statut / set_client_statut et la table
  // client_statut_historique (Inc.1). L'écriture est réservée à l'admin côté
  // serveur (verifyAdminWrite) ; ici on masque aussi le contrôle pour la lecture.
  const STATUT_META = {
    prospect: { c: '#92400e', bg: '#fffbeb', label: 'Prospect' },
    actif: { c: '#166534', bg: '#f0fdf4', label: 'Actif' },
    inactif: { c: '#6b7280', bg: '#f3f4f6', label: 'Inactif' },
    ancien: { c: '#991b1b', bg: '#fef2f2', label: 'Ancien' },
  }
  const STATUT_ORDRE = ['prospect', 'actif', 'inactif', 'ancien']
  async function chargerStatut(clientId) {
    if (!clientId) { setStatutClient(null); setStatutHist([]); return }
    setStatutLoading(true)
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_client_statut", client_id: clientId }) })
      var d = await res.json()
      if (res.ok) { setStatutClient(d.statut || null); setStatutHist(d.historique || []) }
      else { setStatutClient(null); setStatutHist([]) }
    } catch (e) { setStatutClient(null); setStatutHist([]) }
    setStatutLoading(false)
  }
  async function changerStatut(cl, nouveau) {
    if (!cl || !nouveau || nouveau === statutClient) return
    var lib = (STATUT_META[nouveau] && STATUT_META[nouveau].label) || nouveau
    if (!window.confirm("Changer le statut de relation du client en « " + lib + " » ?")) return
    setStatutSaving(true)
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "set_client_statut", client_id: cl.id, statut: nouveau }) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "changement de statut")); setStatutSaving(false); return }
      await chargerStatut(cl.id)
    } catch (e) { alert("Erreur réseau") }
    setStatutSaving(false)
  }
  function badgeStatut(st) {
    var m = st ? STATUT_META[st] : null
    if (!m) return React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', padding: '3px 12px', borderRadius: '20px', color: '#9a3412', background: '#fff7ed', border: '1px dashed #fdba74' } }, 'À qualifier')
    return React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', padding: '3px 12px', borderRadius: '20px', color: m.c, background: m.bg } }, m.label)
  }
  function renderStatutSection(cl) {
    var fdt = function(s) { try { var dt = new Date(s); return dt.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: '2-digit' }) + ' ' + dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) } catch (e) { return s } }
    return React.createElement('div', { style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' } },
      React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: statutHist.length ? '12px' : '0' } },
        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } },
          React.createElement('span', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' } }, '🔄 Statut de relation'),
          statutLoading ? React.createElement('span', { style: { fontSize: '12px', color: '#aaa' } }, '…') : badgeStatut(statutClient)
        ),
        canWrite !== false ? React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
          React.createElement('span', { style: { fontSize: '11px', color: '#888' } }, 'Changer :'),
          React.createElement('select', { value: statutClient || '', disabled: statutSaving || statutLoading, onChange: function(e) { changerStatut(cl, e.target.value) }, style: { fontSize: '12px', padding: '5px 8px', border: '1px solid #e0ddd6', borderRadius: '6px', fontFamily: 'inherit', cursor: statutSaving ? 'wait' : 'pointer', background: '#fff' } },
            React.createElement('option', { value: '', disabled: true }, 'À qualifier'),
            STATUT_ORDRE.map(function(s) { return React.createElement('option', { key: s, value: s }, STATUT_META[s].label) })
          ),
          statutSaving ? React.createElement('span', { style: { fontSize: '11px', color: '#aaa' } }, 'enreg…') : null
        ) : null
      ),
      statutHist.length > 0 ? React.createElement('div', { style: { borderTop: '1px solid #f0ede6', paddingTop: '10px' } },
        React.createElement('div', { style: { fontSize: '10px', fontWeight: '700', color: '#aaa', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' } }, 'Historique des statuts'),
        statutHist.map(function(h, i) {
          return React.createElement('div', { key: h.id || i, style: { display: 'flex', gap: '8px', alignItems: 'center', fontSize: '12px', color: '#555', padding: '3px 0', flexWrap: 'wrap' } },
            badgeStatut(h.ancien_statut),
            React.createElement('span', { style: { color: '#aaa' } }, '→'),
            badgeStatut(h.nouveau_statut),
            React.createElement('span', { style: { color: '#888' } }, '· ' + fdt(h.created_at)),
            h.user_email ? React.createElement('span', { style: { color: '#aaa' } }, '· ' + h.user_email) : null,
            h.note ? React.createElement('span', { style: { color: '#888', fontStyle: 'italic' } }, '· ' + h.note) : null
          )
        })
      ) : null
    )
  }

  // ── Phase 3 Inc.5 : journal d'interactions & relances client ───────────────
  async function chargerInteractions(clientId) {
    if (!clientId) { setInterClient([]); return }
    setInterLoading(true)
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_client_interactions", client_id: clientId }) })
      var d = await res.json()
      setInterClient(res.ok ? (d.interactions || []) : [])
    } catch (e) { setInterClient([]) }
    setInterLoading(false)
  }
  async function chargerRelancesGlob() {
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify({ action: "get_client_interactions" }) })
      var d = await res.json()
      setRelancesGlob(res.ok ? (d.interactions || []) : [])
    } catch (e) { setRelancesGlob([]) }
  }
  async function ajouterInteraction(cl) {
    if (!cl || interSaving) return
    setInterSaving(true)
    try {
      var payload = { action: "add_client_interaction", client_id: cl.id, type: interForm.type, note: interForm.note || null, prochaine_relance: interForm.prochaine_relance || null }
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify(payload) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "ajout de l'interaction")); setInterSaving(false); return }
      setInterForm({ type: "appel", note: "", prochaine_relance: "" })
      await chargerInteractions(cl.id)
      await chargerRelancesGlob()
    } catch (e) { alert("Erreur réseau") }
    setInterSaving(false)
  }
  async function traiterRelance(cl, i, statut) {
    var patch = { action: "update_relance", id: i.id, relance_statut: statut }
    if (statut === "reportee") {
      var nd = window.prompt("Reporter la relance à (AAAA-MM-JJ) :", i.prochaine_relance || "")
      if (!nd) return
      patch.prochaine_relance = nd
    }
    try {
      var res = await fetch("/api/crm-data", { method: "POST", headers: await authHeaders(), body: JSON.stringify(patch) })
      var d = await res.json()
      if (!res.ok) { alert("Erreur : " + (d.error || "mise à jour de la relance")); return }
      await chargerInteractions(cl.id)
      await chargerRelancesGlob()
    } catch (e) { alert("Erreur réseau") }
  }
  function renderInteractionsSection(cl) {
    var e = React.createElement
    var fj = function(s) { try { return new Date(s + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) } catch (x) { return s } }
    var relances = interClient.filter(function(i) { return !!i.prochaine_relance })
    var relChip = function(i) {
      var due = relanceDue(i, undefined)
      var col = i.relance_statut === "effectuee" ? "#6b7280" : (due ? "#b45309" : "#166534")
      var bg = i.relance_statut === "effectuee" ? "#f3f4f6" : (due ? "#fffbeb" : "#f0fdf4")
      return e("span", { style: { fontSize: "11px", fontWeight: "700", color: col, background: bg, borderRadius: "20px", padding: "2px 9px" } }, "⏰ " + (LABEL_RELANCE[i.relance_statut] || "À faire") + " · " + fj(i.prochaine_relance) + (due ? " (échue)" : ""))
    }
    var inp = { fontSize: "12px", padding: "7px 9px", border: "1px solid #e0ddd6", borderRadius: "6px", fontFamily: "inherit" }
    return e("div", { style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "14px 16px", marginBottom: "16px" } },
      e("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "12px" } }, "📇 Interactions & relances" + (relances.length ? " · " + relances.length + " relance(s)" : "")),
      // Formulaire d'ajout (admin seulement)
      canWrite !== false ? e("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "flex-end", marginBottom: relances.length || interClient.length ? "14px" : "0", paddingBottom: "14px", borderBottom: "1px solid #f0ede6" } },
        e("div", null,
          e("label", { style: { display: "block", fontSize: "10px", color: "#888", marginBottom: "3px" } }, "Type"),
          e("select", { value: interForm.type, onChange: function(ev) { setInterForm(Object.assign({}, interForm, { type: ev.target.value })) }, style: Object.assign({ background: "#fff", cursor: "pointer" }, inp) },
            ["appel", "visite", "email", "note"].map(function(t) { return e("option", { key: t, value: t }, LABEL_TYPE[t]) }))
        ),
        e("div", { style: { flex: 1, minWidth: "180px" } },
          e("label", { style: { display: "block", fontSize: "10px", color: "#888", marginBottom: "3px" } }, "Contenu de l'échange"),
          e("input", { type: "text", value: interForm.note, onChange: function(ev) { setInterForm(Object.assign({}, interForm, { note: ev.target.value })) }, placeholder: "Résumé (optionnel)", style: Object.assign({ width: "100%", boxSizing: "border-box" }, inp) })
        ),
        e("div", null,
          e("label", { style: { display: "block", fontSize: "10px", color: "#888", marginBottom: "3px" } }, "Prochaine relance"),
          e("input", { type: "date", value: interForm.prochaine_relance, onChange: function(ev) { setInterForm(Object.assign({}, interForm, { prochaine_relance: ev.target.value })) }, style: inp })
        ),
        e("button", { disabled: interSaving, onClick: function() { ajouterInteraction(cl) }, style: { fontSize: "12px", fontWeight: "700", padding: "8px 16px", borderRadius: "6px", border: "none", cursor: interSaving ? "wait" : "pointer", fontFamily: "inherit", background: "#0a2e1a", color: "#fff" } }, interSaving ? "…" : "Enregistrer")
      ) : null,
      // Relances programmées avec actions de traitement explicite
      relances.length === 0
        ? e("div", { style: { fontSize: "12px", color: "#aaa" } }, "Aucune relance programmée.")
        : e("div", null, relances.map(function(i) {
            return e("div", { key: i.id, style: { display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", padding: "8px 0", borderBottom: "1px solid #f6f4ef" } },
              relChip(i),
              e("span", { style: { fontSize: "12px", color: "#555", flex: 1, minWidth: "120px" } }, (LABEL_TYPE[i.type] || i.type) + (i.note ? " · " + i.note : "")),
              (canWrite !== false && i.relance_statut !== "effectuee") ? e("button", { onClick: function() { traiterRelance(cl, i, "effectuee") }, style: { fontSize: "11px", fontWeight: "700", padding: "5px 10px", borderRadius: "6px", border: "1px solid #bbf7d0", background: "#f0fdf4", color: "#166534", cursor: "pointer", fontFamily: "inherit" } }, "✓ Effectuée") : null,
              (canWrite !== false && i.relance_statut !== "effectuee") ? e("button", { onClick: function() { traiterRelance(cl, i, "reportee") }, style: { fontSize: "11px", fontWeight: "600", padding: "5px 10px", borderRadius: "6px", border: "1px solid #e0ddd6", background: "#fff", color: "#555", cursor: "pointer", fontFamily: "inherit" } }, "⏭ Reporter") : null
            )
          }))
    )
  }
  // ── Phase 2 : historique client consolidé (agrégation LECTURE SEULE) ───────
  function renderHistoriqueSection(cl) {
    var ids = devisList.filter(function(d) { return d.client_id === cl.id }).map(function(d) { return d.id })
    var inIds = function(x) { return ids.indexOf(x.devis_id) > -1 }
    var devisById = {}; devisList.forEach(function(d) { devisById[d.id] = d })
    var events = construireHistorique({
      devis: devisList.filter(function(d) { return d.client_id === cl.id }),
      contrats: contratsList.filter(inIds),
      interventions: interventionsList.filter(inIds),
      rapportsVisite: rapportsVisite.filter(inIds),
      rapportsInterv: rapportsInterv.filter(inIds),
      certificats: certsList.filter(inIds),
      fiches: fichesList.filter(inIds),
      journal: journalDossier,
    })
    // Inc.5 : fusionner les interactions du client dans la timeline unifiée.
    events = fusionnerTimeline(events, interClient)
    var ICON = { devis: '📄', facture: '💰', contrat: '📑', intervention: '🔧', rapport_visite: '🔍', rapport_interv: '📊', certificat: '🏆', fiche: '📋', journal: '💬', interaction: '📇' }
    var RELCOL = { a_faire: '#b45309', reportee: '#b45309', effectuee: '#6b7280' }
    var fmt = function(n) { return Number(n || 0).toLocaleString('fr-FR') + ' FCFA' }
    var fj = function(s) { try { return new Date(s + 'T00:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: '2-digit' }) } catch (e) { return s } }
    function voirDoc(e) {
      if (e.kind === 'rapport_visite') { var r = rapportsVisite.find(function(x) { return x.id === e.rid }); if (r) ouvrirRapportVisite(r, devisById[r.devis_id], cl) }
      else if (e.kind === 'rapport_interv') { var r2 = rapportsInterv.find(function(x) { return x.id === e.rid }); if (r2) ouvrirRapportInterv(r2, devisById[r2.devis_id], cl) }
    }
    return React.createElement('div', { style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' } },
      React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '12px' } }, '🕑 Historique client' + (events.length ? ' (' + events.length + ')' : '')),
      events.length === 0
        ? React.createElement('div', { style: { fontSize: '12px', color: '#aaa' } }, 'Aucun événement daté pour ce client.')
        : React.createElement('div', { style: { display: 'flex', flexDirection: 'column' } },
            events.map(function(e, i) {
              var openable = (e.kind === 'rapport_visite' || e.kind === 'rapport_interv')
              return React.createElement('div', { key: e.kind + ':' + (e.rid || i), style: { display: 'flex', gap: '12px', padding: '9px 0', borderBottom: i < events.length - 1 ? '1px solid #f0ede6' : 'none' } },
                React.createElement('div', { style: { fontSize: '15px', width: '22px', textAlign: 'center', flexShrink: 0 } }, ICON[e.kind] || '•'),
                React.createElement('div', { style: { flex: 1, minWidth: 0 } },
                  React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' } },
                    React.createElement('span', { style: { fontSize: '13px', fontWeight: '600', color: '#0a2e1a' } }, e.nature + (e.ref ? ' · ' + e.ref : '')),
                    React.createElement('span', { style: { fontSize: '11px', color: '#888', flexShrink: 0 } }, fj(e.date))
                  ),
                  React.createElement('div', { style: { fontSize: '11px', color: '#666', marginTop: '2px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } },
                    e.site ? React.createElement('span', { style: { background: '#f0f8f3', color: '#166534', borderRadius: '10px', padding: '1px 7px' } }, '🏢 ' + e.site) : null,
                    e.montant != null ? React.createElement('span', null, fmt(e.montant)) : null,
                    (e.kind !== 'interaction' && e.statut) ? React.createElement('span', { style: { color: '#888' } }, '· ' + e.statut) : null,
                    e.detail ? React.createElement('span', { style: { color: '#555' } }, e.detail) : null,
                    (e.kind === 'interaction' && e.statut) ? React.createElement('span', { style: { color: '#aaa' } }, '· ' + e.statut) : null,
                    (e.kind === 'interaction' && e.relance_statut) ? React.createElement('span', { style: { fontWeight: '700', color: (RELCOL[e.relance_statut] || '#888') } }, '⏰ ' + (LABEL_RELANCE[e.relance_statut] || '') + (e.prochaine_relance ? ' ' + fj(e.prochaine_relance) : '')) : null,
                    openable ? React.createElement('button', { onClick: function() { voirDoc(e) }, style: { background: 'none', border: '1px solid #cfe0f0', color: '#1e40af', borderRadius: '6px', padding: '2px 8px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '👁 Voir') : null
                  )
                )
              )
            })
          )
    )
  }

  function renderVueDevisClient() {
    if (!clientDetail) return null
    var cl = clientDetail
    var devisClient = devisList.filter(function(d) { return d.client_id === cl.id })
    // Synthèse financière 360 du client (somme sur ses dossiers). finData peut être
    // en cours de chargement → tuiles à 0 en attendant.
    var devisIds360 = devisClient.map(function(d) { return d.id })
    var fcRows360 = ((finData && finData.clients) || []).filter(function(fc) { return devisIds360.indexOf(fc.id) > -1 })
    var totDevis360 = fcRows360.reduce(function(s, fc) { return s + (fc.montantDevis || 0) }, 0)
    var totFacture360 = fcRows360.reduce(function(s, fc) { return s + (fc.montantFacture || 0) }, 0)
    var totEncaisse360 = fcRows360.reduce(function(s, fc) { return s + (fc.paiementsRecus || 0) }, 0)
    var solde360 = totFacture360 - totEncaisse360

    var ETAPES_DB = [
      { id: 'contact',              label: 'Contact',              icon: '📞', auto: true },
      { id: 'visite',               label: 'Visite de site',       icon: '🔍', auto: false },
      { id: 'rapport_visite',       label: 'Rapport synthèse',     icon: '📝', auto: true },
      { id: 'devis',                label: 'Devis',                icon: '📄', auto: true },
      { id: 'facture',              label: 'Facture',              icon: '💰', auto: false },
      { id: 'intervention',         label: 'Intervention',         icon: '🔧', auto: false },
      { id: 'fiche',                label: 'Fiche de passage',     icon: '📋', auto: true },
      { id: 'rapport_intervention', label: "Rapport d'interv.",    icon: '📊', auto: true },
      { id: 'certificat',           label: 'Certificat GSE',       icon: '🏆', auto: true },
      { id: 'encaissement',         label: 'Encaissement',         icon: '💳', auto: false },
    ]

    function etapeDone(d, etapeId) {
      var p = d.parcours || {}
      if (p[etapeId] && p[etapeId].override !== undefined) return p[etapeId].override
      if (etapeId === 'contact' || etapeId === 'devis') return true
      if (etapeId === 'fiche') return fichesList.some(function(f) { return f.devis_id === d.id })
      if (etapeId === 'certificat') return certsList.some(function(c) { return c.devis_id === d.id })
      if (etapeId === 'rapport_visite') return rapportsVisite.some(function(r) { return r.devis_id === d.id })
      if (etapeId === 'rapport_intervention') return rapportsInterv.some(function(r) { return r.devis_id === d.id })
      return !!(p[etapeId] && p[etapeId].done)
    }

    function progressDossier(d) {
      return Math.round(ETAPES_DB.filter(function(e) { return etapeDone(d, e.id) }).length / ETAPES_DB.length * 100)
    }

    function toggleDB(d, etapeId) {
      var currentDone = etapeDone(d, etapeId)
      var p = Object.assign({}, d.parcours || {})
      var isAuto = ETAPES_DB.find(function(e) { return e.id === etapeId && e.auto })
      if (isAuto) {
        p[etapeId] = { override: !currentDone, date: !currentDone ? new Date().toISOString().split('T')[0] : null }
      } else {
        p[etapeId] = { done: !currentDone, date: !currentDone ? new Date().toISOString().split('T')[0] : null }
      }
      saveParcours(d.id, p)
    }

    function renderDossier(d) {
      var st = STATUTS[d.statut] || { label: d.statut, c: '#444', bg: '#f0f0f0' }
      var progress = progressDossier(d)
      var certsDevis    = certsList.filter(function(c) { return c.devis_id === d.id })
      var fichesDevis   = fichesList.filter(function(f) { return f.devis_id === d.id })
      var contratDevis  = contratsList.find(function(ct) { return ct.devis_id === d.id })
      var rapVisiteDevis = rapportsVisite.filter(function(r) { return r.devis_id === d.id })
      var rapIntervDevis = rapportsInterv.filter(function(r) { return r.devis_id === d.id })
      var intervDevis   = interventionsList.filter(function(i) { return i.devis_id === d.id }).sort(function(a, b) { return (a.date_intervention || "").localeCompare(b.date_intervention || "") })
      var histoDevis    = journalDossier.filter(function(h) { return h.devis_id === d.id })
      var p = d.parcours || {}

      return React.createElement('div', { key: d.id, style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', marginBottom: '16px', overflow: 'hidden' } },

        React.createElement('div', { style: { backgroundColor: '#f8f7f4', padding: '14px 20px', borderBottom: '1px solid #e8e6e0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
          React.createElement('div', null,
            React.createElement('span', { style: { fontSize: '11px', fontWeight: '700', color: '#d4a920' } }, d.numero),
            React.createElement('span', { style: { marginLeft: '8px', padding: '2px 10px', borderRadius: '20px', fontSize: '10px', fontWeight: '600', backgroundColor: st.bg, color: st.c } }, st.label),
            React.createElement('div', { style: { fontSize: '14px', fontWeight: '600', color: '#0a2e1a', marginTop: '4px' } }, d.prestation)
          ),
          React.createElement('div', { style: { textAlign: 'right' } },
            React.createElement('div', { style: { fontSize: '18px', fontWeight: '700', color: '#0a2e1a' } }, Number(d.montant_total).toLocaleString('fr-FR') + ' FCFA'),
            React.createElement('div', { style: { fontSize: '11px', color: '#aaa' } }, new Date(d.created_at).toLocaleDateString('fr-FR'))
          )
        ),

        React.createElement('div', { style: { padding: '16px 20px' } },

          React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '5px' } },
              React.createElement('span', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' } }, 'Progression'),
              React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', color: progress === 100 ? '#16a34a' : '#0a2e1a' } }, progress + '%')
            ),
            React.createElement('div', { style: { height: '5px', backgroundColor: '#e8e6e0', borderRadius: '3px' } },
              React.createElement('div', { style: { width: progress + '%', height: '100%', backgroundColor: progress === 100 ? '#16a34a' : '#0a2e1a', borderRadius: '3px', transition: 'width 0.4s' } })
            )
          ),

          React.createElement('div', { style: { marginBottom: '16px' } },
            React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '10px' } }, 'Parcours client'),
            React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px' } },
              ETAPES_DB.map(function(etape) {
                var done = etapeDone(d, etape.id)
                var isManualOverride = etape.auto && p[etape.id] && p[etape.id].override !== undefined
                var date = p[etape.id] && p[etape.id].date ? p[etape.id].date : null
                return React.createElement('div', { key: etape.id,
                  onClick: function() { toggleDB(d, etape.id) },
                  title: done ? 'Cliquer pour annuler' : 'Cliquer pour valider',
                  style: { backgroundColor: done ? '#f0fdf4' : '#f8f7f4', border: '1px solid ' + (done ? '#bbf7d0' : '#e8e6e0'), borderRadius: '8px', padding: '8px 4px', textAlign: 'center', cursor: 'pointer' }
                },
                  React.createElement('div', { style: { fontSize: '15px', marginBottom: '3px' } }, done ? '✅' : '⬜'),
                  React.createElement('div', { style: { fontSize: '9px', color: done ? '#065f46' : '#888', fontWeight: done ? '700' : '400', lineHeight: 1.3 } }, etape.label),
                  date ? React.createElement('div', { style: { fontSize: '8px', color: '#aaa', marginTop: '2px' } }, date) : null,
                  etape.auto && !isManualOverride ? React.createElement('div', { style: { fontSize: '8px', color: '#bbb', marginTop: '2px' } }, 'auto') : null,
                  isManualOverride ? React.createElement('div', { style: { fontSize: '8px', color: '#d4a920', marginTop: '2px', fontWeight: '700' } }, 'manuel') : null
                )
              })
            )
          ),

          (function() {
            var estContrat = d.type_crm === "contrat" || d.date_debut_contrat
            if (!estContrat) return null
            var rc = resumeContrat({ devis: d, interventions: interventionsList }, new Date().toISOString().slice(0, 10))
            if (!rc.passages.length) return null
            var COULP = { inclus: "#9ca3af", a_venir: "#9ca3af", facture: "#2563eb", partiel: "#d4a920", regle: "#16a34a", alerte: "#dc2626" }
            var EMO = { inclus: "", a_venir: "⚪", facture: "🔵", partiel: "🟠", regle: "🟢", alerte: "🔴" }
            var fj = function(x) { return x ? new Date(x + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) : "·" }
            var fm = function(n) { return Number(n || 0).toLocaleString("fr-FR") }
            var pct = rc.duTotal > 0 ? Math.min(100, Math.round(rc.encaisse / rc.duTotal * 100)) : 0
            return React.createElement('div', { style: { marginBottom: '16px' } },
              React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', marginBottom: '5px' } },
                React.createElement('span', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' } }, 'Encaissement du contrat'),
                React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', color: '#0a2e1a' } }, fm(rc.encaisse) + ' / ' + fm(rc.duTotal) + ' FCFA (' + pct + '%)')
              ),
              React.createElement('div', { style: { height: '5px', backgroundColor: '#e8e6e0', borderRadius: '3px', marginBottom: '8px' } },
                React.createElement('div', { style: { width: pct + '%', height: '100%', backgroundColor: '#16a34a', borderRadius: '3px' } })
              ),
              React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px' } },
                rc.passages.filter(function(pp) { return (pp.montantDu || 0) > 0 }).map(function(pp, ix) {
                  return React.createElement('span', { key: pp.id || ix, title: 'dû ' + fm(pp.montantDu) + ' / payé ' + fm(pp.montantPaye) + (pp.dateFacture ? ' · facturé le ' + fj(pp.dateFacture) : ' · non facturé'),
                    style: { fontSize: '11px', padding: '3px 8px', borderRadius: '12px', border: '1px solid ' + (COULP[pp.statutPaiement] || '#d1d5db'), color: COULP[pp.statutPaiement] || '#555', backgroundColor: '#fff' } },
                    (EMO[pp.statutPaiement] || '') + ' ' + fj(pp.date) + ' · ' + fm(pp.montantPaye) + '/' + fm(pp.montantDu))
                })
              ),
              (rc.alertesPaiement && rc.alertesPaiement.length > 0) ? React.createElement('div', { style: { fontSize: '11px', color: '#991b1b', fontWeight: '700', marginTop: '6px' } }, '⚠ ' + rc.alertesPaiement.length + ' paiement(s) à régler avant un passage') : null,
              React.createElement('div', { style: { fontSize: '10px', color: '#aaa', marginTop: '4px' } }, 'Saisie des montants dans l\'onglet Contrats.')
            )
          })(),

          (certsDevis.length > 0 || fichesDevis.length > 0 || rapVisiteDevis.length > 0 || rapIntervDevis.length > 0) && React.createElement('div', { style: { marginBottom: '14px' } },
            React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' } }, 'Documents'),
            React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } },
              rapVisiteDevis.map(function(r) {
                return React.createElement('div', { key: r.id, style: { display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid #bae6fd', backgroundColor: '#f0f9ff', borderRadius: '8px', padding: '8px 12px' } },
                  React.createElement('span', null, '🔍'),
                  React.createElement('div', null,
                    React.createElement('div', { style: { fontWeight: '600', color: '#0a2e1a', fontSize: '11px' } }, r.numero_unique || 'Rapport visite'),
                    React.createElement('div', { style: { fontSize: '10px', color: '#888' } }, r.date_visite ? new Date(r.date_visite).toLocaleDateString('fr-FR') : 'Rapport de visite')
                  ),
                  React.createElement('button', { onClick: function() { ouvrirRapportVisite(r, d, cl) }, style: { background: 'none', border: '1px solid #bae6fd', color: '#0369a1', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '👁 Voir'),
                  React.createElement('button', { onClick: function() { supprimerRapportVisite(r.id) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑')
                )
              }),
              rapIntervDevis.map(function(r) {
                return React.createElement('div', { key: r.id, style: { display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid #fed7aa', backgroundColor: '#fff7ed', borderRadius: '8px', padding: '8px 12px' } },
                  React.createElement('span', null, '📊'),
                  React.createElement('div', null,
                    React.createElement('div', { style: { fontWeight: '600', color: '#0a2e1a', fontSize: '11px' } }, r.numero_unique || "Rapport intervention"),
                    React.createElement('div', { style: { fontSize: '10px', color: '#888' } }, r.date_intervention ? new Date(r.date_intervention).toLocaleDateString('fr-FR') : "Rapport d'intervention")
                  ),
                  React.createElement('button', { onClick: function() { ouvrirRapportInterv(r, d, cl) }, style: { background: 'none', border: '1px solid #fed7aa', color: '#c2410c', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '👁 Voir'),
                  React.createElement('button', { onClick: function() { supprimerRapportIntervById(r.id) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑')
                )
              }),
              certsDevis.map(function(cert) {
                return React.createElement('div', { key: cert.id, style: { display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid ' + (cert.envoye ? '#bbf7d0' : '#e0ddd6'), backgroundColor: cert.envoye ? '#f0fdf4' : '#fafaf8', borderRadius: '8px', padding: '8px 12px' } },
                  React.createElement('span', null, cert.type === 'desinsect' ? '🪲' : cert.type === 'double' ? '🪲🐭' : '🐭'),
                  React.createElement('div', null,
                    React.createElement('div', { style: { fontWeight: '600', color: '#0a2e1a', fontSize: '11px' } }, cert.numero_unique),
                    React.createElement('div', { style: { fontSize: '10px', color: '#888' } }, cert.type === 'desinsect' ? 'Certificat désinsect.' : cert.type === 'double' ? 'Certificat combiné' : 'Certificat dératisation')
                  ),
                  React.createElement('button', { onClick: function() { toggleCertEnvoye(cert) }, style: { background: cert.envoye ? '#0a2e1a' : '#fff', color: cert.envoye ? '#fff' : '#999', border: '1px solid ' + (cert.envoye ? '#0a2e1a' : '#ccc'), borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '700' } }, cert.envoye ? '✓ Envoyé' : 'Marquer envoyé'),
                  React.createElement('button', { onClick: function() { rouvrirCertModal(cert, d, cl) }, style: { background: 'none', border: '1px solid #e0ddd6', color: '#555', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '👁 Voir'),
                  React.createElement('button', { onClick: function() { supprimerCertificat(cert.id) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑')
                )
              }),
              fichesDevis.map(function(fiche) {
                var _medias = ficheMedias[fiche.id]
                var _nbMed = (fiche.medias || []).length
                return React.createElement('div', { key: fiche.id },
                  React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', border: '1px solid ' + (fiche.envoye ? '#bbf7d0' : '#e0ddd6'), backgroundColor: fiche.envoye ? '#f0fdf4' : '#fafaf8', borderRadius: _medias ? '8px 8px 0 0' : '8px', padding: '8px 12px' } },
                  React.createElement('span', null, '📋'),
                  React.createElement('div', null,
                    React.createElement('div', { style: { fontWeight: '600', color: '#0a2e1a', fontSize: '11px' } }, fiche.numero_unique),
                    React.createElement('div', { style: { fontSize: '10px', color: '#888' } }, 'Fiche de passage')
                  ),
                  React.createElement('button', { onClick: function() { toggleFicheEnvoye(fiche) }, style: { background: fiche.envoye ? '#0a2e1a' : '#fff', color: fiche.envoye ? '#fff' : '#999', border: '1px solid ' + (fiche.envoye ? '#0a2e1a' : '#ccc'), borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '700' } }, fiche.envoye ? '✓ Remis' : 'Marquer remis'),
                  React.createElement('button', { onClick: function() { reouvrirFicheModal(fiche, cl) }, style: { background: 'none', border: '1px solid #e0ddd6', color: '#555', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '👁 Voir'),
                  _nbMed ? React.createElement('button', { onClick: function() { voirFicheMedias(fiche) }, title: 'Photos / vidéos du terrain', style: { background: _medias ? '#0a2e1a' : '#eff6ff', color: _medias ? '#fff' : '#1e40af', border: '1px solid ' + (_medias ? '#0a2e1a' : '#bfdbfe'), borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '700' } }, '📷 ' + _nbMed) : null,
                  React.createElement('button', { onClick: function() { supprimerFiche(fiche.id) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑')
                ),
                _medias ? React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', padding: '10px 12px', border: '1px solid ' + (fiche.envoye ? '#bbf7d0' : '#e0ddd6'), borderTop: 'none', borderRadius: '0 0 8px 8px', background: '#fff' } },
                  _medias.length ? _medias.map(function(m, mi) {
                    var isImg = (m.type || '').indexOf('image') === 0
                    return React.createElement('a', { key: mi, href: m.url || '#', target: '_blank', rel: 'noreferrer', title: m.name || m.path, style: { textDecoration: 'none' } },
                      isImg
                        ? React.createElement('img', { src: m.url, alt: '', style: { width: '76px', height: '76px', objectFit: 'cover', borderRadius: '6px', border: '1px solid #e0ddd6', display: 'block' } })
                        : React.createElement('div', { style: { width: '76px', height: '76px', borderRadius: '6px', border: '1px solid #e0ddd6', background: '#f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '26px' } }, '🎬')
                    )
                  }) : React.createElement('span', { style: { fontSize: '11px', color: '#888' } }, 'Aucun média.')
                ) : null
                )
              }),
              contratDevis && React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid #e9d5ff', backgroundColor: '#faf5ff', borderRadius: '8px', padding: '8px 12px' } },
                React.createElement('span', null, '📄'),
                React.createElement('div', { style: { flex: 1 } },
                  React.createElement('div', { style: { fontWeight: '600', color: '#6b21a8', fontSize: '11px' } }, contratDevis.reference),
                  React.createElement('div', { style: { fontSize: '10px', color: '#888' } }, 'Contrat d\'entretien · ' + (contratDevis.date_generation ? new Date(contratDevis.date_generation).toLocaleDateString('fr-FR') : '·'))
                ),
                React.createElement('button', { onClick: function() { ouvrirContratExistant(contratDevis) }, style: { background: '#fff', border: '1px solid #e9d5ff', color: '#6b21a8', borderRadius: '20px', padding: '3px 10px', fontSize: '10px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '🖨️ Réimprimer')
              )
            )
          ),

          intervDevis.length > 0 && React.createElement('div', { style: { marginBottom: '14px' } },
            React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' } }, 'Interventions'),
            React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              intervDevis.map(function(iv) {
                var m = ({ planifiee: { l: 'Planifiée', c: '#0C447C', bg: '#E6F1FB' }, terminee: { l: 'Terminée', c: '#166534', bg: '#DCFCE7' }, annulee: { l: 'Annulée', c: '#991b1b', bg: '#fef2f2' } })[iv.statut] || { l: iv.statut || '·', c: '#555', bg: '#f0ede6' }
                // Type de passage : distingue intervention / rapport / contrôle / audit.
                var tp = ({ intervention: { l: '🔧 Intervention', c: '#0a2e1a', bg: '#eef3ee' }, rapport: { l: '📊 Rapport', c: '#1e40af', bg: '#eff4ff' }, controle: { l: '🔍 Contrôle', c: '#6b21a8', bg: '#f6effb' }, audit: { l: '📋 Audit', c: '#92400e', bg: '#fdf4e3' } })[iv.type_passage] || { l: '🔧 Intervention', c: '#0a2e1a', bg: '#eef3ee' }
                return React.createElement('div', { key: iv.id, style: { display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid #e8e6e0', borderRadius: '8px', padding: '8px 12px' } },
                  React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', color: '#0a2e1a', flexShrink: 0 } }, iv.date_intervention ? new Date(iv.date_intervention + 'T00:00:00').toLocaleDateString('fr-FR') : '·'),
                  React.createElement('span', { style: { fontSize: '10px', fontWeight: '700', color: tp.c, backgroundColor: tp.bg, borderRadius: '20px', padding: '2px 10px', flexShrink: 0 } }, tp.l),
                  React.createElement('span', { style: { fontSize: '10px', fontWeight: '700', color: m.c, backgroundColor: m.bg, borderRadius: '20px', padding: '2px 10px', flexShrink: 0 } }, m.l),
                  React.createElement('span', { style: { fontSize: '11px', color: '#777', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, [iv.adresse, iv.notes].filter(Boolean).join(' · '))
                )
              })
            )
          ),

          (function() {
            var affFin = ((finData && finData.clients) || []).find(function(x) { return x.id === d.id })
            var depItems = (affFin && affFin.depensesItems) || []
            var synth = synthDepenses(depItems)
            var chip = function(label, val, color) {
              return React.createElement('div', { key: label, style: { border: '1px solid #e8e6e0', borderRadius: '8px', padding: '6px 12px', background: '#faf9f6' } },
                React.createElement('div', { style: { fontSize: '9px', fontWeight: '700', color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em' } }, label),
                val ? React.createElement('div', { style: { fontSize: '13px', fontWeight: '700', color: color } }, val) : null
              )
            }
            return React.createElement('div', { style: { marginBottom: '14px' } },
              React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' } },
                React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em' } }, 'Charges & investissements'),
                React.createElement('button', { onClick: function() { openDepModal(d.id) }, style: { background: 'none', border: '1px solid #e0ddd6', color: '#555', borderRadius: '6px', padding: '5px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', ...roHide } }, '+ Ajouter une charge ou un investissement')
              ),
              React.createElement('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' } },
                chip('Charges', finFmt(synth.totalCharges) + ' FCFA', '#E24B4A'),
                chip('Investissements', finFmt(synth.totalInvest) + ' FCFA', '#185FA5'),
                chip(synth.nb + ' ligne(s)', '', '#555')
              ),
              depItems.length === 0
                ? React.createElement('div', { style: { fontSize: '12px', color: '#999', padding: '4px 0' } }, 'Aucune charge enregistrée pour cette affaire.')
                : React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    depItems.map(function(it) {
                      var inv = isInvestissement(it.categorie)
                      var cat = DEP_CATS.find(function(x) { return x.key === it.categorie }) || { label: it.categorie || 'Autre' }
                      return React.createElement('div', { key: it.id, style: { display: 'flex', alignItems: 'center', gap: '10px', border: '1px solid ' + (inv ? '#cfe0f0' : '#e8e6e0'), background: inv ? '#f5f9fd' : '#fff', borderRadius: '8px', padding: '8px 12px' } },
                        React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', color: '#0a2e1a', flexShrink: 0 } }, it.date ? new Date(it.date + 'T00:00:00').toLocaleDateString('fr-FR') : '·'),
                        React.createElement('span', { style: { fontSize: '10px', fontWeight: '700', color: inv ? '#185FA5' : '#7a6f5d', backgroundColor: inv ? '#e6f0fb' : '#f0ede6', borderRadius: '20px', padding: '2px 10px', flexShrink: 0 } }, cat.label),
                        React.createElement('span', { style: { fontSize: '12px', color: '#555', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, it.libelle || ''),
                        React.createElement('span', { style: { fontSize: '12px', fontWeight: '700', color: inv ? '#185FA5' : '#E24B4A', flexShrink: 0 } }, finFmt(it.montant) + ' FCFA'),
                        React.createElement('button', { onClick: function() { openEditDep(it, d.id) }, title: 'Modifier', style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, ...roHide } }, '✏️'),
                        React.createElement('button', { onClick: function() { supprimerDepenseAffaire(it.id) }, title: 'Supprimer', style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '6px', padding: '3px 8px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, ...roHide } }, '🗑')
                      )
                    })
                  )
            )
          })(),

          histoDevis.length > 0 && React.createElement('div', { style: { marginBottom: '14px' } },
            React.createElement('div', { style: { fontSize: '11px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '8px' } }, 'Historique'),
            React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              histoDevis.map(function(h) {
                var dt = new Date(h.created_at)
                return React.createElement('div', { key: h.id, style: { display: 'flex', gap: '10px', alignItems: 'baseline', fontSize: '11px' } },
                  React.createElement('span', { style: { color: '#aaa', flexShrink: 0, minWidth: '92px' } }, dt.toLocaleDateString('fr-FR') + ' ' + dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })),
                  React.createElement('span', { style: { color: '#555', flex: 1 } }, h.details || h.action),
                  React.createElement('span', { style: { color: '#1a6b38', flexShrink: 0 } }, h.user_nom || h.user_email)
                )
              })
            )
          ),

          React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', paddingTop: '12px', borderTop: '1px solid #f0ede8' } },
            d.statut === 'en_cours' && React.createElement('button', { onClick: function() { validerLivraison(d.id) }, disabled: validating === d.id, style: { backgroundColor: '#d4a920', color: '#0a2e1a', border: 'none', borderRadius: '6px', padding: '7px 14px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit' } }, validating === d.id ? '...' : '✓ Valider livraison'),
            React.createElement('button', { onClick: function() { ouvrirEditionDevis(d) }, style: { background: 'none', border: '1px solid #d1d5db', color: '#374151', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' } }, '✏️ Modifier devis'),
            cl.email && React.createElement('button', { onClick: function() { renvoyerEmail(d) }, style: { background: 'none', border: '1px solid #bfdbfe', color: '#1e40af', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' } }, '✉ Renvoyer devis'),
            React.createElement('button', { onClick: function() { ouvrirNouveauRapportVisite(d, cl) }, style: { background: '#f0f9ff', border: '1px solid #bae6fd', color: '#0369a1', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '🔍 Rapport visite'),
            React.createElement('button', { onClick: function() { ouvrirNouveauRapportInterv(d, cl) }, style: { background: '#fff7ed', border: '1px solid #fed7aa', color: '#c2410c', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '📊 Rapport interv.'),
            React.createElement('button', { onClick: function() { ouvrirFicheModal(cl, d) }, style: { background: '#f5f3ff', border: '1px solid #ddd6fe', color: '#5b21b6', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '📋 Fiche de passage'),
            d.statut !== 'annule' && React.createElement('button', { onClick: function() { openCertModal('desinsect', d) }, style: { background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#065f46', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '🪲 Certificat désinsect.'),
            d.statut !== 'annule' && React.createElement('button', { onClick: function() { openCertModal('derat', d) }, style: { background: '#fefce8', border: '1px solid #fde68a', color: '#92400e', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '🐭 Certificat dératis.'),
            d.statut !== 'annule' && React.createElement('button', { onClick: function() { openCertModal('double', d) }, style: { background: '#f0fdf4', border: '1px solid #6ee7b7', color: '#064e3b', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '🪲🐭 Désinsect. + Dératis.'),
            React.createElement('button', { onClick: function() { setContratModal(d); setContratAnalyse(null); setContratErreur(null); setContratRapport(null); setContratQuestions(null); setContratReponses({}); setOffreChoisie(null); setContratForm({ typeEtablissement: '', demandeClient: 'trimestriel sur un an', notes: '', prixNegocie: '', inclureNoteDevis: false }) }, style: { background: '#faf5ff', border: '1px solid #e9d5ff', color: '#6b21a8', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit', fontWeight: '600' } }, '📄 Contrat'),
            React.createElement('button', { onClick: function() { supprimerDevis(d.id, d.numero) }, style: { background: 'none', border: '1px solid #fecaca', color: '#991b1b', borderRadius: '6px', padding: '7px 12px', fontSize: '11px', cursor: 'pointer', fontFamily: 'inherit' } }, '🗑 Supprimer')
          )
        )
      )
    }

    return React.createElement('div', null,
      React.createElement('div', { style: { display: 'flex', alignItems: 'flex-start', gap: '16px', marginBottom: '24px' } },
        React.createElement('button', { onClick: function() { setVue('clients'); setClientDetail(null) }, style: { background: 'none', border: '1px solid #e0ddd6', borderRadius: '6px', padding: '6px 14px', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit', flexShrink: 0, marginTop: '4px' } }, '← Retour'),
        React.createElement('div', { style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', padding: '16px 20px', flex: 1 } },
          React.createElement('div', { style: { fontSize: '18px', fontWeight: '700', color: '#0a2e1a', marginBottom: '4px' } }, [(cl.prenom || ''), cl.nom].filter(Boolean).join(' ') + (cl.entreprise ? ' · ' + cl.entreprise : '')),
          React.createElement('div', { style: { fontSize: '12px', color: '#666', display: 'flex', gap: '16px', flexWrap: 'wrap' } },
            cl.email ? React.createElement('span', null, '✉ ' + cl.email) : null,
            cl.telephone ? React.createElement('span', null, '📱 ' + cl.telephone) : null,
            cl.adresse ? React.createElement('span', null, '📍 ' + cl.adresse) : null,
            cl.etiquettes_postes ? React.createElement('span', { style: { fontWeight: '600', color: '#0a2e1a' } }, '🏷 Postes N° ' + cl.etiquettes_postes + ' (' + parseEtiquettes(cl.etiquettes_postes).count + ')') : null
          )
        )
      ),
      React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', marginBottom: '18px' } },
        [
          { l: 'CA (devis)', v: totDevis360, c: '#0a2e1a' },
          { l: 'Facturé', v: totFacture360, c: '#0C447C' },
          { l: 'Encaissé', v: totEncaisse360, c: '#166534' },
          { l: 'Solde dû', v: solde360, c: solde360 > 0 ? '#991b1b' : '#166534' }
        ].map(function(t) {
          return React.createElement('div', { key: t.l, style: { backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '10px', padding: '12px 14px' } },
            React.createElement('div', { style: { fontSize: '10px', fontWeight: '700', color: '#888', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '5px' } }, t.l),
            React.createElement('div', { style: { fontSize: '16px', fontWeight: '700', color: t.c } }, finFmt(t.v) + ' F')
          )
        })
      ),
      renderStatutSection(cl),
      renderInteractionsSection(cl),
      renderSitesSection(cl),
      renderHistoriqueSection(cl),
      React.createElement('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' } },
        React.createElement('div', { style: { fontSize: '13px', fontWeight: '700', color: '#0a2e1a' } }, devisClient.length + ' dossier(s)'),
        React.createElement('div', { style: { display: 'flex', gap: '8px' } },
          devisClient.length > 0 && React.createElement('button', {
            onClick: function() { ajouterEtablissement(cl) },
            title: "Créer un nouveau site (établissement) sous ce client, pré-rempli depuis son dernier contrat",
            style: { backgroundColor: '#f4f7f4', color: '#1a6b38', border: '1.5px solid #bcd6c3', borderRadius: '6px', padding: '8px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', ...roHide }
          }, '🏢 + Ajouter un établissement'),
          React.createElement('button', {
            onClick: function() { setShowNouveauDevis(function(v) { return !v }); setNouveauDevisPresta([]) },
            style: { backgroundColor: '#0a2e1a', color: '#d4a920', border: 'none', borderRadius: '6px', padding: '8px 16px', fontSize: '12px', fontWeight: '700', cursor: 'pointer', fontFamily: 'inherit', ...roHide }
          }, showNouveauDevis ? '× Annuler' : '+ Nouveau devis')
        )
      ),
      showNouveauDevis && React.createElement('div', { style: { backgroundColor: '#f0fdf4', border: '2px solid #0a2e1a', borderRadius: '10px', padding: '20px', marginBottom: '20px' } },
        React.createElement('div', { style: { fontSize: '13px', fontWeight: '700', color: '#0a2e1a', marginBottom: '12px' } }, 'Sélectionnez les prestations pour ce devis'),
        React.createElement('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' } },
          PRESTATIONS.map(function(p) {
            var checked = nouveauDevisPresta.includes(p)
            return React.createElement('div', {
              key: p,
              onClick: function() { setNouveauDevisPresta(function(prev) { return prev.includes(p) ? prev.filter(function(x) { return x !== p }) : prev.concat([p]) }) },
              style: { display: 'flex', alignItems: 'center', gap: '7px', padding: '8px 12px', borderRadius: '6px', cursor: 'pointer', userSelect: 'none', backgroundColor: checked ? '#0a2e1a' : '#fff', border: '1.5px solid ' + (checked ? '#0a2e1a' : '#d1d5db'), color: checked ? '#d4a920' : '#374151', fontSize: '13px', fontWeight: checked ? '700' : '400', transition: 'all 0.12s' }
            },
              React.createElement('span', { style: { fontSize: '15px' } }, checked ? '☑' : '☐'),
              p
            )
          })
        ),
        nouveauDevisPresta.length > 0 && React.createElement('div', { style: { fontSize: '12px', color: '#065f46', marginBottom: '12px', fontWeight: '600' } },
          'Sélectionnées : ' + nouveauDevisPresta.join(' + ')
        ),
        React.createElement('button', {
          onClick: function() { creerNouveauDevisClient(cl) },
          disabled: nouveauDevisPresta.length === 0,
          style: { backgroundColor: nouveauDevisPresta.length === 0 ? '#ccc' : '#d4a920', color: '#0a2e1a', border: 'none', borderRadius: '6px', padding: '10px 24px', fontSize: '13px', fontWeight: '700', cursor: nouveauDevisPresta.length === 0 ? 'default' : 'pointer', fontFamily: 'inherit' }
        }, 'Créer le devis →')
      ),
      devisClient.length === 0 && !showNouveauDevis
        ? React.createElement('div', { style: { textAlign: 'center', padding: '40px', backgroundColor: '#fff', border: '1px solid #e8e6e0', borderRadius: '8px', color: '#888' } }, 'Aucun devis pour ce client.')
        : devisClient.map(function(d) { return renderDossier(d) }),
      React.createElement(DocumentsClient, { key: 'docs-' + cl.id, db: db, clientId: cl.id, canWrite: canWrite })
    )
  }

  // Sur un dossier sans rapport de visite, on demande d'abord à l'IA ce qui lui
  // manque. Les réponses sont facultatives: l'analyse reste lançable sans elles.
  async function demanderQuestionsContrat() {
    if (!contratModal) return
    setAnalysingContrat(true)
    setContratErreur(null)
    try {
      var res = await fetch("/api/analyze-contract", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          devisId: contratModal.id,
          phase: "questions",
          typeEtablissement: contratForm.typeEtablissement,
          demandeClient: contratForm.demandeClient,
          notes: contratForm.notes
        })
      })
      var data = await res.json()
      if (data.success) {
        setContratQuestions(data.questions || [])
        // Ne pas jeter numero/date/niveau déjà connus localement : la route
        // renvoie parfois seulement l'origine (rapport absent ou illisible),
        // et contratRapport prime ensuite sur la source locale pour toute
        // la session du modal. data.rapport (rapport trouvé côté serveur)
        // reste prioritaire quand il est fourni.
        setContratRapport(data.rapport || Object.assign({}, rapportLocalPourDevis(contratModal), { origine: data.rapportOrigine }))
      } else {
        setContratErreur("Erreur : " + (data.error || "inconnue"))
      }
    } catch (e) {
      setContratErreur("Erreur réseau : " + e.message)
    }
    setAnalysingContrat(false)
  }

  async function lancerAnalyseContrat() {
    if (!contratModal) return
    setAnalysingContrat(true)
    setContratAnalyse(null)
    setContratErreur(null)
    try {
      var res = await fetch("/api/analyze-contract", {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          devisId: contratModal.id,
          phase: "analyse",
          typeEtablissement: contratForm.typeEtablissement,
          demandeClient: contratForm.demandeClient,
          notes: contratForm.notes,
          reponsesTechniques: contratReponses
        })
      })
      var data = await res.json()
      if (data.success) {
        setContratAnalyse(data.analyse)
        setContratRapport(data.rapport || { origine: data.rapportOrigine })
      } else {
        var errMsg = data.error || "Erreur inconnue"
        if (errMsg.includes("quota") || errMsg.includes("RESOURCE_EXHAUSTED")) {
          setContratErreur("Limite API atteinte · réessaie dans 30 secondes.")
        } else {
          setContratErreur("Erreur : " + errMsg)
        }
      }
    } catch(e) {
      setContratErreur("Erreur réseau : " + e.message)
    }
    setAnalysingContrat(false)
  }

  // Source locale du rapport de visite pour un devis, disponible dès l'ouverture
  // du modal (avant tout appel API). Reproduit la logique de
  // /api/analyze-contract (lignes 71 à 99) : le rapport le plus récent du devis
  // fait référence ; à défaut, le plus récent du même client sur un autre
  // dossier ; à défaut, aucun rapport. Une fois l'analyse IA effectuée, la
  // réponse de l'API (contratRapport) prime sur cette source locale.
  function rapportLocalPourDevis(dv) {
    var parDateDesc = function(a, b) { return new Date(b.date_visite || 0) - new Date(a.date_visite || 0) }
    var rvDevis = rapportsVisite.filter(function(r) { return r.devis_id === dv.id }).sort(parDateDesc)
    if (rvDevis.length > 0) {
      var r = rvDevis[0]
      return { numero: r.numero_unique, date: r.date_visite, niveau: r.niveau_infestation, origine: "devis" }
    }
    var rvClient = rapportsVisite.filter(function(r) { return r.client_id === dv.client_id }).sort(parDateDesc)
    if (rvClient.length > 0) {
      var rc = rvClient[0]
      return { numero: rc.numero_unique, date: rc.date_visite, niveau: rc.niveau_infestation, origine: "autre_dossier" }
    }
    return { origine: "aucun" }
  }

  function renderContratModal() {
    if (!contratModal) return null
    var d = contratModal
    var cl = d.clients
    var nomClient = [(cl && cl.prenom) || "", (cl && cl.nom) || ""].filter(Boolean).join(" ")
    var a = contratAnalyse

    // Formules d'engagement proposées par l'IA. La sélection de l'utilisateur
    // prime sur la recommandation, et c'est elle qui alimente la génération du
    // contrat : sans ça, choisir une formule à l'écran n'aurait aucun effet sur
    // le document produit.
    var offresContrat = (a && Array.isArray(a.offres)) ? a.offres.filter(function(o) { return Number(o.prixTotal) > 0 }) : []
    var dureeSelectionnee = offreChoisie || (a && a.offreRecommandee) || (a && a.dureeContrat) || 12
    var offreSelectionnee = offresContrat.filter(function(o) { return Number(o.dureeMois) === Number(dureeSelectionnee) })[0] || null
    var prixRetenu = offreSelectionnee ? Number(offreSelectionnee.prixTotal) : Number(a && a.prixSuggere) || 0
    var passagesSurDuree = Math.max(1, Math.round((Number(a && a.frequencePassages) || 4) * Number(dureeSelectionnee) / 12))
    // Remise commerciale appliquée APRÈS la proposition de l'IA, sur toutes les
    // formules à la fois (le contrat reste cohérent : Article 4 + paiement).
    var remiseGlobale = Math.min(90, Math.max(0, parseFloat(contratForm.remiseGlobale) || 0))
    var prixRetenuNet = Math.round(prixRetenu * (1 - remiseGlobale / 100))
    var prixParPeriode = Math.round(prixRetenuNet / passagesSurDuree)
    // La réponse de l'API (après analyse) fait autorité ; avant tout appel, on
    // retombe sur la source locale calculée depuis rapportsVisite (déjà chargé).
    var rapportAffiche = contratRapport || rapportLocalPourDevis(d)

    var niveauColor = { "CRITIQUE": "#991b1b", "ÉLEVÉ": "#92400e", "MOYEN": "#1e40af", "FAIBLE": "#065f46" }
    var niveauBg    = { "CRITIQUE": "#fee2e2", "ÉLEVÉ": "#fef3c7", "MOYEN": "#dbeafe", "FAIBLE": "#d1fae5" }

    return React.createElement("div", { style: { position: "fixed", inset: 0, backgroundColor: "rgba(0,0,0,0.5)", zIndex: 1000, display: "flex", alignItems: "flex-start", justifyContent: "center", overflowY: "auto", padding: "40px 20px" } },
      React.createElement("div", { style: { backgroundColor: "#fff", borderRadius: "12px", padding: "32px", width: "100%", maxWidth: "680px", position: "relative" } },

        // Entête modal
        React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "24px" } },
          React.createElement("div", null,
            React.createElement("div", { style: { fontSize: "11px", color: "#d4a920", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.1em", marginBottom: "4px" } }, "Préparer un contrat"),
            React.createElement("div", { style: { fontSize: "17px", fontWeight: "700", color: "#0a2e1a" } }, d.numero + " · " + nomClient),
            React.createElement("div", { style: { fontSize: "12px", color: "#888", marginTop: "2px" } }, Number(d.montant_total).toLocaleString("fr-FR") + " FCFA · " + (d.prestation || ""))
          ),
          React.createElement("button", { onClick: function() { setContratModal(null); setContratAnalyse(null); setContratErreur(null); setContratRapport(null); setContratQuestions(null); setContratReponses({}); setOffreChoisie(null) }, style: { background: "none", border: "none", fontSize: "22px", cursor: "pointer", color: "#888", lineHeight: 1 } }, "×")
        ),

        rapportAffiche ? (function() {
          var org = rapportAffiche.origine
          // "indisponible" (erreur de lecture) n'est pas la même chose que
          // "aucun rapport" (visite réellement jamais faite) : afficher un
          // texte propre à chaque cas plutôt que de les confondre.
          var indisponible = org === "indisponible"
          var absent = !rapportAffiche.numero && !indisponible
          var degrade = absent || indisponible
          var texte = indisponible
            ? "Le constat terrain n'a pas pu être lu (erreur de lecture) : ne rien en conclure sur l'état du site."
            : absent
              ? "Aucun rapport de visite. Analyse fondée sur le devis et vos réponses."
              : "Rapport " + rapportAffiche.numero + " du " + (rapportAffiche.date ? new Date(rapportAffiche.date).toLocaleDateString("fr-FR") : "date inconnue") + ", niveau " + rapportAffiche.niveau +
                (org === "autre_dossier" ? " (relevé sur un autre dossier du même client)" : "")
          return React.createElement("div", {
            style: {
              display: "flex", alignItems: "center", gap: "8px", marginBottom: "18px",
              padding: "9px 13px", borderRadius: "8px", fontSize: "12px",
              backgroundColor: degrade ? "#fffbeb" : "#f0fdf4",
              border: "1px solid " + (degrade ? "#fde68a" : "#bbf7d0"),
              color: degrade ? "#92400e" : "#065f46"
            }
          }, React.createElement("span", null, degrade ? "⚠️" : "📋"), React.createElement("span", null, texte))
        })() : null,

        // Formulaire contexte
        !a && React.createElement("div", null,
          React.createElement("div", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "14px" } }, "Contexte complémentaire"),
          React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } },
            React.createElement("div", null,
              React.createElement("label", { style: { display: "block", fontSize: "11px", fontWeight: "700", color: "#888", marginBottom: "6px", textTransform: "uppercase" } }, "Type d'établissement"),
              React.createElement("input", { value: contratForm.typeEtablissement, onChange: function(e) { setContratForm(Object.assign({}, contratForm, { typeEtablissement: e.target.value })) }, placeholder: "Ex : boulangerie, bureau, hôtel…", style: { width: "100%", padding: "9px 12px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" } })
            ),
            React.createElement("div", null,
              React.createElement("label", { style: { display: "block", fontSize: "11px", fontWeight: "700", color: "#888", marginBottom: "6px", textTransform: "uppercase" } }, "Demande du client"),
              React.createElement("input", { value: contratForm.demandeClient, onChange: function(e) { setContratForm(Object.assign({}, contratForm, { demandeClient: e.target.value })) }, placeholder: "Ex : trimestriel sur un an", style: { width: "100%", padding: "9px 12px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" } })
            )
          ),
          React.createElement("div", { style: { marginBottom: "12px" } },
            React.createElement("label", { style: { display: "block", fontSize: "11px", fontWeight: "700", color: "#888", marginBottom: "6px", textTransform: "uppercase" } }, "Notes libres"),
            React.createElement("textarea", { value: contratForm.notes, onChange: function(e) { setContratForm(Object.assign({}, contratForm, { notes: e.target.value })) }, placeholder: "Ex : infestation active signalée, client négocie, production alimentaire à haut risque…", rows: 3, style: { width: "100%", padding: "9px 12px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box", resize: "vertical" } })
          ),
          React.createElement("div", { style: { marginBottom: "20px", backgroundColor: "#f0fdf4", borderRadius: "8px", padding: "12px 14px", border: "1px solid #bbf7d0" } },
            React.createElement("label", { style: { display: "block", fontSize: "11px", fontWeight: "700", color: "#065f46", marginBottom: "6px", textTransform: "uppercase" } }, "Prix déjà négocié (FCFA/an) · optionnel"),
            React.createElement("input", { value: contratForm.prixNegocie, onChange: function(e) { setContratForm(Object.assign({}, contratForm, { prixNegocie: e.target.value })) }, placeholder: "Ex : 200000 · laisser vide pour laisser l'IA proposer", type: "number", style: { width: "100%", padding: "9px 12px", border: "1.5px solid #bbf7d0", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" } }),
            React.createElement("div", { style: { fontSize: "11px", color: "#065f46", marginTop: "5px" } }, "Si renseigné, un bouton de génération directe apparaîtra · sans passer par l'IA.")
          ),
          contratErreur && React.createElement("div", { style: { backgroundColor: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "8px", padding: "12px 14px", marginBottom: "12px", fontSize: "13px", color: "#92400e", display: "flex", justifyContent: "space-between", alignItems: "center" } },
            contratErreur,
            React.createElement("span", { onClick: function() { setContratErreur(null) }, style: { cursor: "pointer", opacity: 0.5, marginLeft: "8px" } }, "×")
          ),
          contratForm.prixNegocie && parseInt(contratForm.prixNegocie) > 0 && React.createElement("button", {
            onClick: function() {
              var prixAn = parseInt(contratForm.prixNegocie)
              var t = (contratForm.demandeClient || '').toLowerCase()
              var freq = { passages: 4, paiement: 'trimestriel_avance', controles: 8 }
              if (/\b1\s*passage|\bune?\s*fois|\bannuel|\b1\s*fois/.test(t)) freq = { passages: 1, paiement: 'annuel', controles: 0 }
              else if (/\b2\s*passages?|\bsemestriel|\bdeux\s*fois|\bdeux\s*passages?|\b2\s*fois/.test(t)) freq = { passages: 2, paiement: 'semestriel', controles: 0 }
              else if (/\b4\s*passages?|\btrimestriel|\bquatre\s*fois|\b4\s*fois/.test(t)) freq = { passages: 4, paiement: 'trimestriel_avance', controles: 8 }
              else if (/\b12\s*passages?|\bmensuel|\bchaque\s*mois|\btous\s*les\s*mois/.test(t)) freq = { passages: 12, paiement: 'mensuel', controles: 0 }
              var params = new URLSearchParams({
                devisId: d.id,
                prixAnnuel: prixAn,
                prixTrimestre: Math.round(prixAn / freq.passages),
                formule: "Formule Intégrale",
                passages: freq.passages,
                controles: freq.controles,
                duree: 12,
                paiement: freq.paiement,
                typeEtablissement: contratForm.typeEtablissement,
                remise: d.remise_bienvenue || 0,
                sansNoteDevis: contratForm.inclureNoteDevis ? "0" : "1"
              })
              ouvrirContrat("/api/generate-contract?" + params.toString())
            },
            style: { width: "100%", backgroundColor: "#d4a920", color: "#0a2e1a", border: "none", borderRadius: "8px", padding: "14px", fontSize: "14px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit", marginBottom: "10px" }
          }, "⚡ Générer directement · " + parseInt(contratForm.prixNegocie || 0).toLocaleString("fr-FR") + " FCFA/an"),
          (function() {
            var inpS = { width: "100%", padding: "8px 10px", border: "1.5px solid #bbf7d0", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
            var setF = function(k, v) { setContratForm(Object.assign({}, contratForm, (function() { var o = {}; o[k] = v; return o })())) }
            var field = function(label, key, ph) {
              return React.createElement("div", null,
                React.createElement("label", { style: { display: "block", fontSize: "10px", fontWeight: "700", color: "#065f46", textTransform: "uppercase", marginBottom: "3px" } }, label),
                React.createElement("input", { type: "number", value: contratForm[key] || "", onChange: function(e) { setF(key, e.target.value) }, placeholder: ph, style: inpS })
              )
            }
            var passages = parseInt(contratForm.manPassages) || 4
            var mep = parseInt(contratForm.manMisePlace) || 0
            var ent = parseInt(contratForm.manEntretien) || 0
            var annuel = mep + Math.max(0, passages - 1) * ent
            return React.createElement("div", { style: { marginBottom: "16px", padding: "14px 16px", backgroundColor: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px" } },
              React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#065f46", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "10px" } }, "Paramétrage manuel (sans IA) · j'ai déjà les montants"),
              React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "8px", marginBottom: "8px" } },
                field("Nb passages (total)", "manPassages", "4"),
                field("Durée tarifée (mois)", "manDuree", "12"),
                field("Engagement ferme (mois)", "manEngagement", "12")
              ),
              React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", marginBottom: "8px" } },
                field("Prix mise en place (FCFA)", "manMisePlace", "1200000"),
                field("Prix par entretien (FCFA)", "manEntretien", "850000")
              ),
              React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "8px", marginBottom: "8px" } },
                field("Prix / m² (FCFA) · explique le tarif dans le contrat", "manPrixM2", "120")
              ),
              React.createElement("div", { style: { marginBottom: "10px" } },
                React.createElement("label", { style: { display: "block", fontSize: "10px", fontWeight: "700", color: "#065f46", textTransform: "uppercase", marginBottom: "3px" } }, "Périodicité de paiement"),
                React.createElement("select", { value: contratForm.manPaiement || "trimestriel_avance", onChange: function(e) { setF("manPaiement", e.target.value) }, style: inpS },
                  React.createElement("option", { value: "trimestriel_avance" }, "Trimestriel"),
                  React.createElement("option", { value: "mensuel" }, "Mensuel"),
                  React.createElement("option", { value: "semestriel" }, "Semestriel"),
                  React.createElement("option", { value: "annuel" }, "Annuel (règlement unique)")
                )
              ),
              React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: "#065f46", margin: "2px 0 10px" } }, "Total contrat : " + annuel.toLocaleString("fr-FR") + " FCFA (" + passages + " passage" + (passages > 1 ? "s" : "") + ")"),
              React.createElement("button", {
                onClick: function() {
                  if (mep <= 0) { setMsg("Paramétrage manuel : renseigne au moins le prix de mise en place."); return }
                  var duree = parseInt(contratForm.manDuree) || 12
                  var engagementMois = parseInt(contratForm.manEngagement) || duree
                  var prixM2 = parseInt(contratForm.manPrixM2) || 0
                  var params = new URLSearchParams({ devisId: d.id, manuel: "1", misePlace: mep, prixEntretien: ent, prixAnnuel: annuel, passages: passages, duree: duree, engagementMois: engagementMois, prixM2: prixM2, paiement: contratForm.manPaiement || "trimestriel_avance", formule: "Formule sur mesure", controles: 0, typeEtablissement: contratForm.typeEtablissement || "", sansNoteDevis: "1" })
                  ouvrirContrat("/api/generate-contract?" + params.toString())
                },
                style: { width: "100%", backgroundColor: "#065f46", color: "#fff", border: "none", borderRadius: "8px", padding: "13px", fontSize: "14px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
              }, "📄 Générer le contrat (montants manuels)")
            )
          })(),
          contratQuestions && contratQuestions.length > 0 ? React.createElement("div", {
            style: { marginBottom: "16px", padding: "14px 16px", backgroundColor: "#fffbeb", border: "1px solid #fde68a", borderRadius: "8px" }
          },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#92400e", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "10px" } },
              "Questions techniques (réponses facultatives)"),
            contratQuestions.map(function(q) {
              return React.createElement("div", { key: q.id, style: { marginBottom: "12px" } },
                React.createElement("label", { style: { display: "block", fontSize: "13px", color: "#1c1917", marginBottom: "3px", fontWeight: "600" } }, q.question),
                q.pourquoi ? React.createElement("div", { style: { fontSize: "11px", color: "#a16207", marginBottom: "5px", fontStyle: "italic" } }, q.pourquoi) : null,
                React.createElement("input", {
                  value: contratReponses[q.id] || "",
                  onChange: function(e) {
                    var v = e.target.value
                    setContratReponses(function(prev) { var o = Object.assign({}, prev); o[q.id] = v; return o })
                  },
                  placeholder: "Laisser vide si vous ne savez pas",
                  style: { width: "100%", padding: "8px 11px", border: "1.5px solid #fde68a", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit", boxSizing: "border-box" }
                })
              )
            })
          ) : null,
          (!contratQuestions && !rapportAffiche.numero) ? React.createElement("button", {
            onClick: demanderQuestionsContrat,
            disabled: analysingContrat,
            style: { width: "100%", marginBottom: "8px", background: "#fff", color: "#92400e", border: "1px solid #fde68a", borderRadius: "8px", padding: "11px", fontSize: "13px", fontWeight: "700", cursor: analysingContrat ? "wait" : "pointer", fontFamily: "inherit" }
          }, analysingContrat ? "…" : "Ce dossier n'a pas de rapport de visite : demander les questions techniques") : null,
          React.createElement("button", { onClick: lancerAnalyseContrat, disabled: analysingContrat, style: { width: "100%", backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "8px", padding: "14px", fontSize: "14px", fontWeight: "700", cursor: analysingContrat ? "wait" : "pointer", fontFamily: "inherit" } },
            analysingContrat ? "Analyse en cours par l'IA…" : "Analyser avec l'IA"
          )
        ),

        // Résultat analyse
        a && React.createElement("div", null,
          // Badge niveau de risque
          React.createElement("div", { style: { display: "flex", gap: "10px", alignItems: "center", marginBottom: "20px", flexWrap: "wrap" } },
            React.createElement("span", { style: { padding: "4px 14px", borderRadius: "20px", fontSize: "11px", fontWeight: "700", backgroundColor: niveauBg[a.niveauRisque] || "#f0ede6", color: niveauColor[a.niveauRisque] || "#444" } }, "Risque " + a.niveauRisque),
            React.createElement("span", { style: { padding: "4px 14px", borderRadius: "20px", fontSize: "11px", fontWeight: "700", backgroundColor: "#f0fdf4", color: "#065f46" } }, a.formuleRecommandee),
            React.createElement("button", { onClick: function() { setContratAnalyse(null) }, style: { marginLeft: "auto", background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "3px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", color: "#888" } }, "↺ Modifier le contexte")
          ),

          // Profil + justification
          React.createElement("div", { style: { backgroundColor: "#f8f7f4", borderRadius: "8px", padding: "16px", marginBottom: "16px", borderLeft: "4px solid #0a2e1a" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "6px" } }, "Profil client"),
            React.createElement("div", { style: { fontSize: "13px", color: "#333" } }, a.profil),
            React.createElement("div", { style: { fontSize: "12px", color: "#666", marginTop: "6px", fontStyle: "italic" } }, a.justificationRisque)
          ),

          // Score commercial et niveau de contrat, arrêtés par le code
          (a.scoreCommercial != null) && React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px", padding: "10px 14px", backgroundColor: "#faf5ff", border: "1px solid #e9d5ff", borderRadius: "8px" } },
            React.createElement("div", { style: { fontSize: "20px", fontWeight: "700", color: "#6b21a8" } }, a.scoreCommercial + "/100"),
            React.createElement("div", null,
              React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: "#6b21a8" } }, a.niveauContrat || ""),
              a.detailScore ? React.createElement("div", { style: { fontSize: "10px", color: "#7e5aa2", marginTop: "2px" } },
                "surface " + a.detailScore.superficie + " · infestation " + a.detailScore.infestation + " · client " + a.detailScore.typeClient + " · fréquence " + a.detailScore.frequence + " · fidélisation " + a.detailScore.fidelisation) : null
            )
          ),

          // Les trois formules d'engagement, sélectionnables
          offresContrat.length > 0 && React.createElement("div", { style: { marginBottom: "16px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "8px" } }, "Formules d'engagement"),
            React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(" + offresContrat.length + ",1fr)", gap: "8px" } },
              offresContrat.map(function(o) {
                var actif = Number(o.dureeMois) === Number(dureeSelectionnee)
                return React.createElement("div", {
                  key: o.dureeMois,
                  onClick: function() { setOffreChoisie(Number(o.dureeMois)) },
                  style: { cursor: "pointer", borderRadius: "8px", padding: "12px", textAlign: "center", border: "2px solid " + (actif ? "#0a2e1a" : "#e8e6e0"), backgroundColor: actif ? "#0a2e1a" : "#fff" }
                },
                  React.createElement("div", { style: { fontSize: "10px", textTransform: "uppercase", color: actif ? "#d4a920" : "#888", fontWeight: "700" } }, o.dureeMois + " mois"),
                  React.createElement("div", { style: { fontSize: "17px", fontWeight: "300", color: actif ? "#fff" : "#0a2e1a", marginTop: "4px" } }, Number(o.prixTotal).toLocaleString("fr-FR")),
                  React.createElement("div", { style: { fontSize: "10px", color: actif ? "#aaa" : "#999", marginTop: "2px" } }, Math.round(Number(o.prixTotal) / Number(o.dureeMois)).toLocaleString("fr-FR") + " / mois")
                )
              })
            ),
            offreSelectionnee && offreSelectionnee.argumentaire ? React.createElement("div", { style: { fontSize: "12px", color: "#555", marginTop: "8px", fontStyle: "italic" } }, offreSelectionnee.argumentaire) : null
          ),

          // Remise commerciale (facultative) appliquée sur la proposition de l'IA
          React.createElement("div", { style: { marginBottom: "14px", backgroundColor: "#faf5ff", borderRadius: "8px", padding: "12px 14px", border: "1px solid #e9d5ff", display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" } },
            React.createElement("label", { style: { fontSize: "11px", fontWeight: "700", color: "#6b21a8", textTransform: "uppercase" } }, "Remise (%)"),
            React.createElement("input", { type: "number", min: "0", max: "90", value: contratForm.remiseGlobale || "", onChange: function(e) { setContratForm(Object.assign({}, contratForm, { remiseGlobale: e.target.value })) }, placeholder: "Ex : 10", style: { width: "90px", padding: "8px 11px", border: "1.5px solid #e9d5ff", borderRadius: "6px", fontSize: "13px", fontFamily: "inherit" } }),
            remiseGlobale > 0 ? React.createElement("span", { style: { fontSize: "12px", color: "#6b21a8" } }, "− " + (Number(prixRetenu) - prixRetenuNet).toLocaleString("fr-FR") + " FCFA sur " + Number(prixRetenu).toLocaleString("fr-FR")) : React.createElement("span", { style: { fontSize: "11px", color: "#a78bda" } }, "Laisser vide = prix proposé par l'IA")
          ),

          // Grille prix / structure
          React.createElement("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px", marginBottom: "16px" } },
            React.createElement("div", { style: { backgroundColor: "#0a2e1a", borderRadius: "8px", padding: "14px", textAlign: "center" } },
              React.createElement("div", { style: { fontSize: "22px", fontWeight: "300", color: "#d4a920" } }, Number(prixRetenuNet).toLocaleString("fr-FR")),
              React.createElement("div", { style: { fontSize: "9px", color: "#aaa", textTransform: "uppercase", marginTop: "4px" } }, "FCFA / " + dureeSelectionnee + " mois")
            ),
            React.createElement("div", { style: { backgroundColor: "#f0fdf4", borderRadius: "8px", padding: "14px", textAlign: "center" } },
              React.createElement("div", { style: { fontSize: "22px", fontWeight: "300", color: "#065f46" } }, Number(prixParPeriode).toLocaleString("fr-FR")),
              React.createElement("div", { style: { fontSize: "9px", color: "#888", textTransform: "uppercase", marginTop: "4px" } }, "FCFA / " + (a.paiementRecommande === "semestriel" ? "semestre" : a.paiementRecommande === "mensuel" ? "mois" : a.paiementRecommande === "annuel" ? "an" : "trimestre"))
            ),
            React.createElement("div", { style: { backgroundColor: "#fef9ee", borderRadius: "8px", padding: "14px", textAlign: "center" } },
              React.createElement("div", { style: { fontSize: "22px", fontWeight: "300", color: "#92400e" } }, passagesSurDuree),
              React.createElement("div", { style: { fontSize: "9px", color: "#888", textTransform: "uppercase", marginTop: "4px" } }, passagesSurDuree > 1 ? "passages inclus" : "passage inclus")
            )
          ),

          // Prestations incluses
          React.createElement("div", { style: { backgroundColor: "#f8f7f4", borderRadius: "8px", padding: "14px", marginBottom: "14px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "8px" } }, "Structure recommandée"),
            React.createElement("div", { style: { fontSize: "12px", color: "#333", display: "flex", gap: "16px", flexWrap: "wrap" } },
              React.createElement("span", null, "× " + a.frequencePassages + " passages D+D / an"),
              a.controlesMensuels > 0 && React.createElement("span", null, "× " + a.controlesMensuels + " contrôles mensuels"),
              a.auditAnnuel && React.createElement("span", null, "✓ Audit annuel")
            ),
            React.createElement("div", { style: { fontSize: "12px", color: "#555", marginTop: "6px", fontStyle: "italic" } }, a.justificationFormule)
          ),

          // Clauses spécifiques
          a.clausesSpecifiques && a.clausesSpecifiques.length > 0 && React.createElement("div", { style: { marginBottom: "14px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#888", textTransform: "uppercase", marginBottom: "8px" } }, "Clauses spécifiques recommandées"),
            a.clausesSpecifiques.map(function(c, i) {
              return React.createElement("div", { key: i, style: { fontSize: "12px", color: "#333", padding: "4px 0", borderBottom: "1px solid #f0ede6" } }, "→ " + c)
            })
          ),

          // Points d'attention
          a.pointsAttention && a.pointsAttention.length > 0 && React.createElement("div", { style: { backgroundColor: "#fff7ed", border: "1px solid #fed7aa", borderRadius: "8px", padding: "12px 14px", marginBottom: "14px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#92400e", textTransform: "uppercase", marginBottom: "6px" } }, "Points d'attention"),
            a.pointsAttention.map(function(p, i) {
              return React.createElement("div", { key: i, style: { fontSize: "12px", color: "#92400e", padding: "2px 0" } }, "⚠ " + p)
            })
          ),

          // Argument commercial
          React.createElement("div", { style: { backgroundColor: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", padding: "12px 14px", marginBottom: "20px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", color: "#065f46", textTransform: "uppercase", marginBottom: "6px" } }, "Argument commercial"),
            React.createElement("div", { style: { fontSize: "12px", color: "#065f46", fontStyle: "italic" } }, a.argumentCommercial)
          ),

          // Bouton générer
          React.createElement("button", {
            onClick: function() {
              var params = new URLSearchParams({
                devisId: d.id,
                prixAnnuel: prixRetenuNet,
                prixTrimestre: prixParPeriode,
                formule: a.formuleRecommandee,
                passages: a.frequencePassages,
                controles: a.controlesMensuels || 0,
                duree: dureeSelectionnee,
                paiement: a.paiementRecommande || "trimestriel_avance",
                typeEtablissement: contratForm.typeEtablissement,
                remise: a.remiseContrat || d.remise_bienvenue || 0,
                remiseGlobale: remiseGlobale,
                sansNoteDevis: contratForm.inclureNoteDevis ? "0" : "1"
              })
              ouvrirContrat("/api/generate-contract?" + params.toString())
            },
            style: { width: "100%", backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "8px", padding: "14px", fontSize: "14px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
          }, "📄 Générer le contrat")
        )
      )
    )
  }

  function ouvrirContratExistant(contrat) {
    if (!contrat.params) return
    var p = contrat.params
    var params = new URLSearchParams({
      devisId:           contrat.devis_id,
      prixAnnuel:        p.prixAnnuel || 200000,
      prixTrimestre:     p.prixTrim   || 50000,
      formule:           p.formule    || "Formule Intégrale",
      passages:          p.passages   || 4,
      controles:         p.controles  || 0,
      duree:             p.duree      || 12,
      engagementMois:    p.engagementMois || p.duree || 12,
      prixM2:            p.prixM2 || 0,
      paiement:          p.paiement   || "trimestriel_avance",
      typeEtablissement: p.typeEtablissement || "",
      remise:            p.remisePassed || 0,
      // Un contrat réédité prend le dessus sur le devis : jamais la note
      // « intervention initiale facturée séparément » (double facturation, la
      // grille du contrat est déjà dérivée du devis). Opt-in réservé à la
      // 1re proposition via la case du modal.
      sansNoteDevis:     "1"
    })
    ouvrirContrat("/api/generate-contract?" + params.toString())
  }

  // ── Onglet Contrats : suivi des engagements signés ────────────────────────
  // Le contrat signé vit sur le devis (type_crm, date_debut_contrat, durée,
  // fréquence). La table contrats ne trace que les PDF générés : un PDF généré
  // ne veut pas dire signé, d'où les deux sections distinctes.
  async function marquerContratSigne(devisId) {
    var f = signForm[devisId] || {}
    if (!f.dateDebut) { setMsg("Erreur : indiquez la date de début du contrat."); return }
    setSignEnCours(devisId)
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({
          action: "marquer_contrat_signe",
          devisId: devisId,
          dateDebut: f.dateDebut,
          dureeMois: parseInt(f.dureeMois) || 12,
          frequence: f.frequence || "trimestrielle"
        })
      })
      var data = await res.json()
      if (!res.ok || !data.ok) { setMsg("Erreur : " + (data.error || "signature impossible")) }
      else if (data.passagesExistants > 0) { setMsg("✓ Contrat marqué signé. Planning conservé : " + data.passagesExistants + " passages déjà en place.") }
      else { setMsg("✓ Contrat marqué signé, " + data.passagesCrees + " passages planifiés.") }
      await charger()
    } catch (e) { setMsg("Erreur réseau : " + e.message) }
    setSignEnCours(null)
  }

  // Corriger/renseigner la date de début d'un contrat déjà signé (actif). Réutilise
  // l'action signée : elle met à jour date_debut_contrat sans toucher au planning
  // s'il existe déjà, et le génère depuis la nouvelle date s'il est vide.
  async function majDebutContrat(d, dateDebut) {
    if (!dateDebut) return
    setSignEnCours(d.id)
    try {
      var sess = await db.auth.getSession()
      var token = (sess.data.session && sess.data.session.access_token) || ""
      var res = await fetch("/api/crm-data", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token },
        body: JSON.stringify({
          action: "marquer_contrat_signe",
          devisId: d.id,
          dateDebut: dateDebut,
          dureeMois: d.duree_contrat_mois || 12,
          frequence: d.frequence_intervention || "trimestrielle",
          forceReplan: true
        })
      })
      var data = await res.json()
      if (!res.ok || !data.ok) { setMsg("Erreur : " + (data.error || "maj impossible")) }
      else if (data.engage) { setMsg("⚠ Début fixé au " + dateDebut + ", mais planning CONSERVÉ : des passages sont déjà faits/payés/affectés. Ajustez les dates à la main pour ne rien perdre.") }
      else if (data.replanifie) { setMsg("✓ Début fixé au " + dateDebut + " · planning recalculé depuis la règle (" + (data.passagesCrees || 0) + " passages).") }
      else { setMsg("✓ Début fixé au " + dateDebut + ", " + (data.passagesCrees || 0) + " passages planifiés.") }
      await charger()
    } catch (e) { setMsg("Erreur réseau : " + e.message) }
    setSignEnCours(null)
  }

  function renderVueContrats() {
    var e = React.createElement
    var auj = new Date().toISOString().slice(0, 10)
    // Un devis marqué perdu (etape perdu / crm echec) n'est plus un contrat : il
    // sort des deux sections et part au pipeline Perdu + compté dans l'Analyse.
    var estPerduD = function(d) { return !!d && (d.etape === "perdu" || d.crm_statut === "echec") }
    var perduIds = {}
    devisList.forEach(function(d) { if (estPerduD(d)) perduIds[d.id] = true })
    // Filtre segment (particulier/entreprise) : les contrats suivent le segment actif.
    var devisListSeg = segFiltre(devisList)
    var segIds = {}
    devisListSeg.forEach(function(d) { segIds[d.id] = true })
    var signes = devisListSeg.filter(function(d) { return (d.type_crm === "contrat" || d.date_debut_contrat) && !estPerduD(d) })
    // PDF générés dont le devis n'est pas marqué signé : ils ne sont pas des contrats.
    var idsSignes = {}
    signes.forEach(function(d) { idsSignes[d.id] = true })
    var aSigner = (contratsList || []).filter(function(c) { return !idsSignes[c.devis_id] && !perduIds[c.devis_id] && (segmentCRM === "tous" || segIds[c.devis_id]) })

    var ST_CONTRAT = {
      actif:        { libelle: "Actif",         bg: "#f0fdf4", tc: "#065f46", bord: "#bbf7d0" },
      a_renouveler: { libelle: "À renouveler",  bg: "#fffbeb", tc: "#92400e", bord: "#fde68a" },
      a_venir:      { libelle: "À venir",       bg: "#eff6ff", tc: "#1e40af", bord: "#bfdbfe" },
      termine:      { libelle: "Terminé",       bg: "#f5f5f4", tc: "#57534e", bord: "#e7e5e4" },
      sans_date:    { libelle: "Sans date",     bg: "#fef2f2", tc: "#991b1b", bord: "#fecaca" },
    }
    var fmtJ = function(iso) { return iso ? new Date(iso + "T00:00:00").toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "2-digit" }) : "·" }

    function renderFrise(d) {
      var cl = d.clients || clients.find(function(c) { return c.id === d.client_id })
      var r = resumeContrat({ devis: d, interventions: interventionsList }, auj)
      var st = ST_CONTRAT[r.statut] || ST_CONTRAT.actif
      var COUL_PAIE = { inclus: "#9ca3af", a_venir: "#9ca3af", facture: "#2563eb", partiel: "#d4a920", regle: "#16a34a", alerte: "#dc2626" }
      var fmtM = function(n) { return Number(n || 0).toLocaleString("fr-FR") }
      var t0 = r.debut ? new Date(r.debut + "T00:00:00").getTime() : null
      var t1 = r.fin ? new Date(r.fin + "T00:00:00").getTime() : null
      var span = (t0 && t1 && t1 > t0) ? (t1 - t0) : null
      var pctAuj = span ? Math.min(100, Math.max(0, (new Date(auj + "T00:00:00").getTime() - t0) / span * 100)) : null

      var ouvert = !!contratOuvert[d.id]
      var nomAff = ((cl && cl.nom) || "Client inconnu") + (d.etablissement_nom ? " · " + d.etablissement_nom : "")
      var nbRetard = (r.enRetard && r.enRetard.length) || 0
      var resumeLigne = r.faits + "/" + r.total + " passages" + (r.prochain ? " · prochain " + fmtJ(r.prochain.date) : "") + (nbRetard > 0 ? " · ⚠ " + nbRetard + " en retard" : "")
      return e("div", { key: d.id, style: { backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: ouvert ? "18px 20px" : "12px 16px", marginBottom: "10px" } },
        // En-tête cliquable : replie/déplie la carte (compact par défaut).
        e("div", { onClick: function() { setContratOuvert(function(p) { var n = Object.assign({}, p); n[d.id] = !p[d.id]; return n }) }, style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", cursor: "pointer" } },
          e("div", { style: { minWidth: 0 } },
            e("div", { style: { fontSize: "14px", fontWeight: "700", color: "#0a2e1a", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
              e("span", null, (ouvert ? "▾ " : "▸ ") + nomAff), segBadge(segmentClient(d))),
            e("div", { style: { fontSize: "12px", color: "#888", marginTop: "2px" } },
              d.numero + " · " + (d.frequence_intervention || "trimestrielle") + " · " + Number(d.montant_net || 0).toLocaleString("fr-FR") + " FCFA"),
            !ouvert ? e("div", { style: { fontSize: "11px", color: nbRetard > 0 ? "#991b1b" : "#555", marginTop: "3px" } }, resumeLigne) : null
          ),
          e("span", { style: { flexShrink: 0, backgroundColor: st.bg, color: st.tc, border: "1px solid " + st.bord, borderRadius: "20px", padding: "3px 12px", fontSize: "11px", fontWeight: "700" } }, st.libelle)
        ),

        // Alerte réévaluation/renouvellement : la période se termine bientôt
        // (préavis réglable, 32 j par défaut) → refaire/renégocier le contrat.
        r.alerteRenouvellement ? e("div", { style: { marginTop: "8px", padding: "8px 12px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", fontSize: "12px", color: "#991b1b", fontWeight: "600" } },
          "⏰ Fin de période dans " + r.joursAvantFin + " j (" + fmtJ(r.fin) + ") : refaire / renégocier le contrat"
        ) : null,

        ouvert ? e("div", { style: { fontSize: "12px", color: "#555", margin: "10px 0 14px" } }, d.prestation || "") : null,

        // Frise : barre de durée + jalons de passage
        (ouvert && span) ? e("div", { style: { position: "relative", height: "38px", marginBottom: "10px" } },
          e("div", { style: { position: "absolute", top: "16px", left: 0, right: 0, height: "4px", backgroundColor: "#e8e6e0", borderRadius: "2px" } }),
          pctAuj != null ? e("div", { style: { position: "absolute", top: "16px", left: 0, width: pctAuj + "%", height: "4px", backgroundColor: "#0a2e1a", borderRadius: "2px" } }) : null,
          r.passages.map(function(p, i) {
            var pct = Math.min(100, Math.max(0, (new Date(p.date + "T00:00:00").getTime() - t0) / span * 100))
            var fait = p.statut === "terminee"
            var ctrl = p.type === "controle"
            var aud = p.type === "audit"
            var rap = p.type === "rapport"
            var retard = !fait && p.date < auj
            return e("div", {
              key: i,
              onClick: p.id ? function() { togglePassage(p.id, p.statut) } : null,
              title: fmtJ(p.date) + " · " + (aud ? "audit annuel" : ctrl ? "contrôle" : rap ? "rapport d'intervention" : "intervention") + " · " + (fait ? "terminé · clic pour annuler" : (retard ? "EN RETARD · clic pour marquer fait" : "prévu · clic pour marquer fait")) + ((ctrl || aud || rap) ? "" : " · dû " + fmtM(p.montantDu) + " / payé " + fmtM(p.montantPaye) + (p.dateFacture ? " · facturé le " + fmtJ(p.dateFacture) : " · non facturé")) + (rap ? "" : (p.technicien ? " · " + p.technicien : " · aucun technicien")),
              style: {
                position: "absolute", top: (ctrl || rap) ? "12px" : "10px", left: "calc(" + pct + "% - 6px)",
                width: (ctrl || rap) ? "10px" : "14px", height: (ctrl || rap) ? "10px" : "14px", borderRadius: (aud || rap) ? "2px" : "50%",
                backgroundColor: aud ? "#d4a920" : rap ? "#2563eb" : (COUL_PAIE[p.statutPaiement] || "#9ca3af"),
                border: "2px solid " + (fait ? "#0a2e1a" : (retard ? "#991b1b" : (aud ? "#b8860b" : ctrl ? "#bbb" : rap ? "#1e40af" : "#0a2e1a"))),
                boxSizing: "border-box", cursor: p.id ? "pointer" : "help"
              }
            })
          })
        ) : null,

        ouvert ? e("div", { style: { margin: "8px 0 4px", display: "flex", justifyContent: "space-between", fontSize: "12px" } },
          e("span", { style: { color: "#555" } }, "Encaissé " + fmtM(r.encaisse) + " / " + fmtM(r.duTotal) + " FCFA" + (r.duTotal > 0 ? " (" + Math.min(100, Math.round(r.encaisse / r.duTotal * 100)) + "%)" : "")),
          r.prochain ? e("span", { style: { color: "#888" } }, "prochain dû : " + fmtJ(r.prochain.date)) : null
        ) : null,
        ouvert ? e("div", { style: { height: "6px", backgroundColor: "#e8e6e0", borderRadius: "3px", marginBottom: "10px" } },
          e("div", { style: { width: (r.duTotal > 0 ? Math.min(100, Math.round(r.encaisse / r.duTotal * 100)) : 0) + "%", height: "100%", backgroundColor: "#16a34a", borderRadius: "3px" } })
        ) : null,

        ouvert ? e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "11px", color: "#888", marginBottom: "10px" } },
          e("span", { style: { display: "flex", alignItems: "center", gap: "6px" } },
            "Début :",
            e("input", {
              type: "date", defaultValue: d.date_debut_contrat || "", disabled: signEnCours === d.id,
              onChange: function(ev) { if (ev.target.value) majDebutContrat(d, ev.target.value) },
              title: "Date de début du contrat (modifiable)",
              style: { fontSize: "11px", padding: "3px 6px", border: "1px solid #d1d5db", borderRadius: "5px", fontFamily: "inherit", color: "#111" }
            })
          ),
          e("span", null, r.fin ? "→ " + fmtJ(r.fin) : "")
        ) : null,

        ouvert ? e("div", { style: { display: "flex", gap: "14px", flexWrap: "wrap", fontSize: "12px", alignItems: "center" } },
          e("span", { style: { color: "#555" } }, "● intervention   ○ contrôle   ▪ rapport"),
          e("span", { style: { color: "#0a2e1a", fontWeight: "600" } }, r.faits + " / " + r.total + " passages faits"),
          (r.enRetard && r.enRetard.length > 0) ? e("span", { style: { color: "#991b1b", fontWeight: "700" } },
            "⚠ " + r.enRetard.length + " passage(s) en retard, depuis le " + fmtJ(r.enRetard[0].date)) : null,
          r.prochain ? e("span", { style: { color: "#1e40af" } }, "→ prochain : " + fmtJ(r.prochain.date) + " " + (r.prochain.type === "audit" ? "audit" : r.prochain.type === "controle" ? "contrôle" : r.prochain.type === "rapport" ? "rapport" : "intervention")) : null,
          r.sansTechnicien > 0 ? e("span", { style: { color: "#92400e", fontWeight: "600" } }, "⚠ " + r.sansTechnicien + " passage(s) sans technicien") : null,
          (r.total === 0 && r.passagesAttendus > 0) ? e("span", { style: { color: "#991b1b", fontWeight: "600" } }, "⚠ aucun passage planifié, " + r.passagesAttendus + " attendus") : null
        ) : null,
        (ouvert && r.passages.length > 0) ? e("div", { style: { marginTop: "14px", borderTop: "1px solid #eee", paddingTop: "10px" } },
          e("div", { style: { fontSize: "10px", fontWeight: "700", color: "#888", textTransform: "uppercase", letterSpacing: "0.05em", marginBottom: "8px" } }, "Passages · dates et technicien modifiables"),
          r.passages.map(function(p, i) {
            var ctrl = p.type === "controle"
            var aud = p.type === "audit"
            var rap = p.type === "rapport"
            var fait = p.statut === "terminee"
            var retard = !fait && p.date < auj
            return e("div", { key: p.id || i, style: { display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap", padding: "5px 0", borderBottom: "1px solid #f2f1ee" } },
              e("span", { style: { fontSize: "12px", width: "104px", flexShrink: 0, color: "#374151" } }, (aud ? "📋 Audit" : ctrl ? "🔍 Contrôle" : rap ? "📊 Rapport" : "🔧 Interv.") + (fait ? " ✅" : (retard ? " ⚠️" : ""))),
              // Pointer le passage fait / pas fait depuis la liste (même action que le
              // point de la frise). Indispensable pour les jalons "rapport" qui n'ont
              // ni dû/payé ni fiche : sans ce bouton, la ligne n'a rien à renseigner.
              e("button", {
                onClick: p.id ? function() { togglePassage(p.id, p.statut) } : null,
                disabled: !p.id,
                title: fait ? "Marqué fait · clic pour annuler" : (retard ? "EN RETARD · clic pour marquer fait" : "Marquer ce passage comme fait"),
                style: { fontSize: "11px", padding: "3px 10px", borderRadius: "12px", cursor: p.id ? "pointer" : "not-allowed", fontFamily: "inherit", flexShrink: 0, border: "1px solid " + (fait ? "#0a2e1a" : (retard ? "#991b1b" : "#d1d5db")), backgroundColor: fait ? "#0a2e1a" : "#fff", color: fait ? "#fff" : (retard ? "#991b1b" : "#374151"), fontWeight: "600" }
              }, fait ? "✓ Fait" : "Marquer fait"),
              e("input", {
                type: "date", value: p.date || "",
                onChange: function(ev) { var v = ev.target.value; if (v) savePassagePlanning(p.id, { date: v }) },
                style: { fontSize: "12px", padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: "5px", fontFamily: "inherit", color: "#111" }
              }),
              e("div", { style: { display: "flex", gap: "4px", flexWrap: "wrap", flex: "1", minWidth: "140px", alignItems: "center" } },
                (Array.isArray(p.personnelIds) && p.personnelIds.length > 0) ? null
                  : e("span", { style: { fontSize: "11px", color: "#b45309", fontStyle: "italic" } }, "aucun technicien :"),
                personnelAdmin.map(function(m) {
                  var equipe = Array.isArray(p.personnelIds) ? p.personnelIds : []
                  var sel = equipe.indexOf(m.id) !== -1
                  return e("button", {
                    key: m.id,
                    onClick: function() {
                      var nouv = sel ? equipe.filter(function(x) { return x !== m.id }) : equipe.concat([m.id])
                      savePassagePlanning(p.id, { personnelIds: nouv })
                    },
                    title: sel ? "Retirer " + m.nom : "Ajouter " + m.nom,
                    style: { fontSize: "11px", padding: "3px 8px", borderRadius: "12px", cursor: "pointer", fontFamily: "inherit", border: "1px solid " + (sel ? "#0a2e1a" : "#d1d5db"), backgroundColor: sel ? "#0a2e1a" : "#fff", color: sel ? "#fff" : "#555", fontWeight: sel ? "600" : "400" }
                  }, (sel ? "✓ " : "") + m.nom)
                })
              ),
              (ctrl || aud || rap) ? null : e("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                e("span", { style: { fontSize: "11px", color: "#6b7280" } }, "dû"),
                e("input", { type: "number", defaultValue: p.montantDu || 0, onBlur: function(ev) { savePassageFinances(p.id, { montantDu: parseInt(ev.target.value, 10) || 0 }) }, style: { width: "80px", fontSize: "12px", padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: "5px", fontFamily: "inherit", color: "#111" } }),
                e("span", { style: { fontSize: "11px", color: "#6b7280" } }, "payé"),
                e("input", { type: "number", defaultValue: p.montantPaye || 0, onBlur: function(ev) { var v = parseInt(ev.target.value, 10) || 0; savePassageFinances(p.id, { montantPaye: v, datePaiement: v > 0 ? auj : null }) }, style: { width: "80px", fontSize: "12px", padding: "4px 6px", border: "1px solid #d1d5db", borderRadius: "5px", fontFamily: "inherit", color: "#111" } }),
                e("button", { onClick: function() { savePassageFinances(p.id, { dateFacture: p.dateFacture ? null : auj }) }, title: p.dateFacture ? "Facturé le " + fmtJ(p.dateFacture) + " · clic pour annuler" : "Marquer facturé", style: { fontSize: "11px", padding: "3px 8px", borderRadius: "12px", cursor: "pointer", fontFamily: "inherit", border: "1px solid " + (p.dateFacture ? "#2563eb" : "#d1d5db"), backgroundColor: p.dateFacture ? "#2563eb" : "#fff", color: p.dateFacture ? "#fff" : "#555", fontWeight: "600" } }, p.dateFacture ? "✓ facturé" : "facturer"),
                e("span", { style: { fontSize: "13px" }, title: p.statutPaiement }, ({ inclus: "", a_venir: "⚪", facture: "🔵", partiel: "🟠", regle: "🟢", alerte: "🔴" })[p.statutPaiement] || "")
              ),
              // Fiche terrain : envoyer le lien à Fabrice + état de remontée.
              // Un jalon "rapport" n'a pas de fiche terrain à remplir.
              rap ? null : e("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
                e("button", {
                  onClick: function() { envoyerLienFiche(p) },
                  title: p.ficheToken ? "Renvoyer le lien de la fiche à Fabrice (WhatsApp)" : "Générer et envoyer le lien de la fiche à Fabrice (WhatsApp)",
                  style: { fontSize: "11px", padding: "3px 10px", borderRadius: "12px", cursor: "pointer", fontFamily: "inherit", border: "1px solid #16a34a", backgroundColor: "#f0fdf4", color: "#166534", fontWeight: "600" }
                }, "📲 Fabrice"),
                p.ficheRemplieAt
                  ? e("span", { style: { fontSize: "11px", color: "#166534", fontWeight: "600" }, title: "Fiche reçue le " + fmtJ(String(p.ficheRemplieAt).slice(0, 10)) }, "✅ fiche reçue")
                  : (p.ficheToken ? e("span", { style: { fontSize: "11px", color: "#92400e" } }, "⏳ en attente") : null)
              )
            )
          })
        ) : null,

        ouvert ? e("div", { style: { marginTop: "12px", display: "flex", gap: "6px", flexWrap: "wrap" } },
          e("button", { onClick: function() { voirDevisClient(cl) }, style: { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, "📊 Ouvrir le dossier"),
          (function() { var ctr = (contratsList || []).find(function(x) { return x.devis_id === d.id }); return ctr ? e("button", { onClick: function() { ouvrirContratExistant(ctr) }, title: "Régénère et imprime le PDF du contrat daté d'aujourd'hui", style: { background: "#fffbeb", border: "1px solid #fde68a", color: "#92400e", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" } }, "🔁 Rééditer (aujourd'hui)") : null })()
        ) : null
      )
    }

    function renderASigner(c) {
      var d = devisList.find(function(x) { return x.id === c.devis_id })
      var cl = (d && d.clients) || clients.find(function(x) { return x.id === c.client_id })
      var f = signForm[c.devis_id] || {}
      var maj = function(champ, val) {
        setSignForm(function(prev) {
          var o = Object.assign({}, prev)
          o[c.devis_id] = Object.assign({}, o[c.devis_id] || {}, (function() { var q = {}; q[champ] = val; return q })())
          return o
        })
      }
      var inp2 = { padding: "7px 9px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit", boxSizing: "border-box" }
      return e("div", { key: c.id, style: { backgroundColor: "#fff", border: "1px solid #e9d5ff", borderRadius: "10px", padding: "14px 16px", marginBottom: "10px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" } },
          e("div", null,
            e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#6b21a8", display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" } },
              e("span", null, (cl && cl.nom) || "Client inconnu"), segBadge(segmentClient(d || cl))),
            e("div", { style: { fontSize: "11px", color: "#888", marginTop: "2px" } }, c.reference + " · PDF généré le " + fmtJ(c.date_generation ? String(c.date_generation).slice(0, 10) : null))
          ),
          e("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexWrap: "wrap" } },
            e("input", { type: "date", value: f.dateDebut || "", onChange: function(ev) { maj("dateDebut", ev.target.value) }, title: "Date de début du contrat", style: inp2 }),
            e("select", { value: f.dureeMois || "12", onChange: function(ev) { maj("dureeMois", ev.target.value) }, style: inp2 },
              ["3", "6", "12", "24"].map(function(m) { return e("option", { key: m, value: m }, m + " mois") })
            ),
            e("select", { value: f.frequence || "trimestrielle", onChange: function(ev) { maj("frequence", ev.target.value) }, style: inp2 },
              ["mensuelle", "bimestrielle", "trimestrielle", "semestrielle", "annuelle"].map(function(x) { return e("option", { key: x, value: x }, x) })
            ),
            e("button", {
              onClick: function() { ouvrirContratExistant(c) },
              title: "Régénère et imprime le PDF du contrat daté d'aujourd'hui",
              style: { backgroundColor: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "8px 12px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
            }, "🔁 Rééditer (aujourd'hui)"),
            e("button", {
              onClick: function() { marquerContratSigne(c.devis_id) },
              disabled: signEnCours === c.devis_id,
              style: { backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
            }, signEnCours === c.devis_id ? "..." : "Marquer signé"),
            e("button", {
              onClick: function() { demanderMotifPerte(c.devis_id, (cl && cl.nom) || "") },
              title: "Marquer ce contrat comme perdu (avec motif)",
              style: { backgroundColor: "#fff", color: "#991b1b", border: "1px solid #fecaca", borderRadius: "6px", padding: "8px 12px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
            }, "❌ Perdu")
          )
        )
      )
    }

    var statutParContrat = {}
    signes.forEach(function(d) { statutParContrat[d.id] = resumeContrat({ devis: d, interventions: interventionsList }, auj).statut })
    var actifs = signes.filter(function(d) { var st = statutParContrat[d.id]; return st === "actif" || st === "a_renouveler" || st === "a_venir" })
    var totalActif = actifs.reduce(function(s, d) { return s + Number(d.montant_net || 0) }, 0)
    var FILTRES_CONTRAT = [["tous", "Tous"], ["actif", "Actifs"], ["a_renouveler", "À renouveler"], ["a_venir", "À venir"], ["sans_date", "Sans date"], ["termine", "Terminés"]]
    var signesFiltres = contratFiltreStatut === "tous" ? signes : signes.filter(function(d) { return statutParContrat[d.id] === contratFiltreStatut })
    var tousOuverts = signesFiltres.length > 0 && signesFiltres.every(function(d) { return contratOuvert[d.id] })

    return e("div", null,
      e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", flexWrap: "wrap", gap: "8px" } },
        e("strong", { style: { fontSize: "15px", color: "#111" } }, "Contrats signés"),
        e("div", { style: { display: "flex", alignItems: "center", gap: "12px" } },
          e("span", { style: { fontSize: "12px", color: "#888" } }, actifs.length + " en cours · " + totalActif.toLocaleString("fr-FR") + " FCFA"),
          signes.length > 0 ? e("button", { onClick: function() { var v = !tousOuverts; setContratOuvert(function() { var n = {}; signesFiltres.forEach(function(d) { n[d.id] = v }); return n }) }, style: { background: "none", border: "1px solid #e0ddd6", color: "#555", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" } }, tousOuverts ? "▸ Tout replier" : "▾ Tout déplier") : null
        )
      ),
      e("div", { style: { backgroundColor: "#fff", border: "1px solid #e0ddd6", borderLeft: "3px solid #c7a252", borderRadius: "10px", padding: "12px 16px", marginBottom: "16px" } },
        e("div", { style: { fontSize: "12px", fontWeight: "700", color: "#0a2e1a", marginBottom: "8px" } }, "🪧 Affiche « Établissement protégé » (autocollant devanture, A6)"),
        e("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" } },
          e("input", { list: "affiche-clients", value: afficheForm.nom, onChange: function(ev) { setAfficheForm(Object.assign({}, afficheForm, { nom: ev.target.value })) }, placeholder: "Nom de l'établissement", style: { padding: "7px 9px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit", minWidth: "210px", boxSizing: "border-box" } }),
          e("datalist", { id: "affiche-clients" }, (clients || []).map(function(c) { return e("option", { key: c.id, value: c.nom }) })),
          e("input", { value: afficheForm.lieu, onChange: function(ev) { setAfficheForm(Object.assign({}, afficheForm, { lieu: ev.target.value })) }, placeholder: "Quartier (optionnel)", style: { padding: "7px 9px", border: "1.5px solid #e0ddd6", borderRadius: "6px", fontSize: "12px", fontFamily: "inherit", width: "170px", boxSizing: "border-box" } }),
          e("button", { onClick: function() { var nom = (afficheForm.nom || "").trim(); if (!nom) { alert("Entrez le nom de l'établissement."); return } ouvrirDocImprimable(buildAfficheHtml(nom, (afficheForm.lieu || "").trim()), 460, 720) }, style: { backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "8px 16px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "🖨️ Générer l'affiche")
        )
      ),
      signes.length > 0 ? e("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "16px" } },
        FILTRES_CONTRAT.map(function(f) {
          var actif = contratFiltreStatut === f[0]
          var n = f[0] === "tous" ? signes.length : signes.filter(function(d) { return statutParContrat[d.id] === f[0] }).length
          return e("button", { key: f[0], onClick: function() { setContratFiltreStatut(f[0]) }, style: { padding: "5px 12px", borderRadius: "20px", fontSize: "11px", cursor: "pointer", border: "none", fontFamily: "inherit", backgroundColor: actif ? "#0a2e1a" : "#f0ede6", color: actif ? "#fff" : "#444", fontWeight: actif ? "700" : "400" } }, f[1] + " (" + n + ")")
        })
      ) : null,
      signes.length === 0
        ? e("div", { style: { textAlign: "center", padding: "36px", backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", color: "#888", fontSize: "13px" } },
            "Aucun contrat signé. Marquez un contrat généré comme signé ci-dessous pour le suivre ici.")
        : signesFiltres.length === 0
          ? e("div", { style: { textAlign: "center", padding: "24px", color: "#999", fontSize: "12px" } }, "Aucun contrat dans ce statut.")
          : e("div", null, signesFiltres.map(renderFrise)),

      aSigner.length > 0 ? e("div", { style: { marginTop: "26px" } },
        e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
          e("strong", { style: { fontSize: "13px", color: "#6b21a8" } }, "Contrats générés, non marqués signés"),
          e("span", { style: { fontSize: "12px", color: "#888" } }, aSigner.length)
        ),
        e("div", { style: { fontSize: "11px", color: "#888", marginBottom: "10px" } },
          "Un PDF généré ne vaut pas signature. Renseignez la date de début pour lancer le suivi et planifier les passages."),
        aSigner.map(renderASigner)
      ) : null,

      // Contrats perdus (motif visible + relance), sans quitter l'onglet Contrats.
      (function() {
        var pdfIds = {}
        ;(contratsList || []).forEach(function(c) { if (c.devis_id) pdfIds[c.devis_id] = true })
        var perdus = devisList.filter(function(d) { return estPerduD(d) && (d.type_crm === "contrat" || pdfIds[d.id]) })
        if (perdus.length === 0) return null
        return e("div", { style: { marginTop: "26px" } },
          e("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" } },
            e("strong", { style: { fontSize: "13px", color: "#991b1b" } }, "❌ Contrats perdus"),
            e("span", { style: { fontSize: "12px", color: "#888" } }, perdus.length)
          ),
          perdus.map(function(d) {
            var cl = d.clients || clients.find(function(c) { return c.id === d.client_id })
            var ctr = (contratsList || []).find(function(c) { return c.devis_id === d.id })
            return e("div", { key: d.id, style: { backgroundColor: "#fdfaf9", border: "1px solid #f0d5d5", borderLeft: "3px solid #991b1b", borderRadius: "10px", padding: "12px 16px", marginBottom: "8px", display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" } },
              e("div", { style: { minWidth: 0 } },
                e("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, ((cl && cl.nom) || "Client") + (d.etablissement_nom ? " · " + d.etablissement_nom : "")),
                e("div", { style: { fontSize: "11px", color: "#888", marginTop: "2px" } }, d.numero + (ctr ? " · " + ctr.reference : "")),
                e("div", { style: { fontSize: "12px", color: "#991b1b", fontWeight: "600", marginTop: "3px" } }, "Motif : " + (d.motif_echec || "·"))
              ),
              e("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } },
                ctr ? e("button", { onClick: function() { ouvrirContratExistant(ctr) }, style: { background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "6px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" } }, "📄 Voir le contrat") : null,
                e("button", { onClick: function() { deplacerCarte(d.id, "relance") }, title: "Remettre en relance (efface le motif de perte)", style: { background: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "6px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "700", ...roHide } }, "↩ Relancer")
              )
            )
          })
        )
      })()
    )
  }

  function renderVueDocuments() {
    var docs = []
    certsList.forEach(function(c) {
      var client = clients.find(function(cl) { return cl.id === c.client_id })
      docs.push({ _type: "cert", _id: c.id, _devisId: c.devis_id, _rawCert: c, numero: c.numero_unique, client: client, date: c.created_at, envoye: c.envoye, envoye_at: c.envoye_at, sousType: c.type })
    })
    fichesList.forEach(function(f) {
      var client = clients.find(function(cl) { return cl.id === f.client_id })
      docs.push({ _type: "fiche", _id: f.id, _raw: f, numero: f.numero_unique, client: client, date: f.created_at, envoye: f.envoye, envoye_at: f.envoye_at })
    })
    contratsList.forEach(function(ct) {
      var client = clients.find(function(cl) { return cl.id === ct.client_id })
      docs.push({ _type: "contrat", _id: ct.id, _raw: ct, numero: ct.reference, client: client, date: ct.created_at, envoye: false })
    })
    rapportsVisite.forEach(function(r) {
      var client = clients.find(function(cl) { return cl.id === r.client_id })
      docs.push({ _type: "rapport_visite", _id: r.id, _devisId: r.devis_id, _rawRV: r, numero: r.numero_unique, client: client, date: r.created_at })
    })
    rapportsInterv.forEach(function(r) {
      var client = clients.find(function(cl) { return cl.id === r.client_id })
      docs.push({ _type: "rapport_interv", _id: r.id, _devisId: r.devis_id, _rawRI: r, numero: r.numero_unique, client: client, date: r.created_at })
    })
    docs.sort(function(a, b) { return new Date(b.date) - new Date(a.date) })

    var docsFiltres = filtreDoc === "contrats"
      ? docs.filter(function(d) { return d._type === "contrat" })
      : filtreDoc === "envoyes"
        ? docs.filter(function(d) { return d.envoye })
        : filtreDoc === "attente"
          ? docs.filter(function(d) { return !d.envoye && d._type !== "contrat" })
          : docs

    return React.createElement("div", null,
      React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" } },
        React.createElement("strong", { style: { fontSize: "15px", color: "#111" } }, "Documents"),
        React.createElement("button", { onClick: charger, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "↺")
      ),
      React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } },
        [
          ["tous",     "Tous (" + docs.length + ")"],
          ["contrats", "Contrats (" + contratsList.length + ")"],
          ["envoyes",  "Envoyés (" + docs.filter(function(d) { return d.envoye }).length + ")"],
          ["attente",  "En attente (" + docs.filter(function(d) { return !d.envoye && d._type !== "contrat" }).length + ")"]
        ].map(function(f) {
          return React.createElement("button", { key: f[0], onClick: function() { setFiltreDoc(f[0]) }, style: { padding: "5px 14px", borderRadius: "20px", fontSize: "11px", cursor: "pointer", border: "none", fontFamily: "inherit", backgroundColor: filtreDoc === f[0] ? "#0a2e1a" : "#f0ede6", color: filtreDoc === f[0] ? "#fff" : "#444", fontWeight: filtreDoc === f[0] ? "700" : "400" } }, f[1])
        })
      ),
      docsFiltres.length === 0
        ? React.createElement("div", { style: { textAlign: "center", padding: "40px", backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", color: "#888" } }, "Aucun document.")
        : React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: "8px" } },
            docsFiltres.map(function(doc) {
              var isContrat = doc._type === "contrat"
              var isCert    = doc._type === "cert"
              var isRV      = doc._type === "rapport_visite"
              var isRI      = doc._type === "rapport_interv"
              var icon = isContrat ? "📄" : isRV ? "🔍" : isRI ? "📊" : isCert ? (doc.sousType === "desinsect" ? "🪲" : doc.sousType === "double" ? "🪲🐭" : "🐭") : "📋"
              var typeLabel = isContrat ? "Contrat d'entretien" : isRV ? "Rapport de visite" : isRI ? "Rapport d'intervention" : isCert ? (doc.sousType === "desinsect" ? "Certificat Désinsect." : doc.sousType === "double" ? "Certificat Combiné" : "Certificat Dératisation") : "Fiche de passage"
              var clientNom = doc.client ? ([doc.client.prenom, doc.client.nom].filter(Boolean).join(" ") + (doc.client.entreprise ? " · " + doc.client.entreprise : "")) : "Client inconnu"
              var dateStr = doc.date ? new Date(doc.date).toLocaleDateString("fr-FR") : "·"
              var borderColor = isContrat ? "#e9d5ff" : isRV ? "#bae6fd" : isRI ? "#fed7aa" : "#e8e6e0"
              var bgColor     = isContrat ? "#faf5ff" : isRV ? "#f0f9ff" : isRI ? "#fff7ed" : "#fff"
              return React.createElement("div", { key: doc._type + doc._id, style: { backgroundColor: bgColor, border: "1px solid " + borderColor, borderRadius: "8px", padding: "14px 18px", display: "flex", alignItems: "center", gap: "14px" } },
                React.createElement("span", { style: { fontSize: "22px", flexShrink: 0 } }, icon),
                React.createElement("div", { style: { flex: 1, minWidth: 0 } },
                  React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, doc.numero || "·"),
                  React.createElement("div", { style: { fontSize: "12px", color: "#555", marginTop: "2px" } }, typeLabel + " · " + clientNom),
                  React.createElement("div", { style: { fontSize: "11px", color: "#999", marginTop: "2px" } }, dateStr)
                ),
                React.createElement("div", { style: { display: "flex", gap: "6px", alignItems: "center", flexShrink: 0, flexWrap: "wrap", justifyContent: "flex-end" } },
                  isContrat
                    ? React.createElement("button", {
                        onClick: function() { ouvrirContratExistant(doc._raw) },
                        style: { background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" }
                      }, "🖨️ Réimprimer")
                    : isRV
                      ? React.createElement("button", {
                          onClick: function() { var d = devisList.find(function(x) { return x.id === doc._devisId }); ouvrirRapportVisite(doc._rawRV, d || { id: doc._devisId }, doc.client || {}) },
                          style: { background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" }
                        }, "👁 Voir / Modifier")
                      : isRI
                        ? React.createElement("button", {
                            onClick: function() { var d = devisList.find(function(x) { return x.id === doc._devisId }); ouvrirRapportInterv(doc._rawRI, d || { id: doc._devisId }, doc.client || {}) },
                            style: { background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" }
                          }, "👁 Voir / Modifier")
                        : React.createElement("button", {
                            onClick: function() { isCert ? apercuCert(doc._rawCert) : apercuFiche(doc._raw, doc.client) },
                            style: { background: "#fffbeb", color: "#92400e", border: "1px solid #fde68a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "600" }
                          }, "👁 Aperçu"),
                  !isContrat && !isRV && !isRI && React.createElement("button", {
                    onClick: function() { isCert ? toggleCertEnvoye({ id: doc._id, envoye: doc.envoye, envoye_at: doc.envoye_at }) : toggleFicheEnvoye({ id: doc._id, envoye: doc.envoye, envoye_at: doc.envoye_at }) },
                    title: doc.envoye ? ("Envoyé le " + new Date(doc.envoye_at).toLocaleDateString("fr-FR")) : "Marquer comme envoyé",
                    style: { background: doc.envoye ? "#0a2e1a" : "#fff", color: doc.envoye ? "#fff" : "#999", border: "1px solid " + (doc.envoye ? "#0a2e1a" : "#ccc"), borderRadius: "20px", padding: "4px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: "700" }
                  }, doc.envoye ? "✓ " + (isCert ? "Envoyé" : "Remis") : (isCert ? "Envoyé ?" : "Remis ?")),
                  !isContrat && !isRV && !isRI && (isCert
                    ? React.createElement("button", {
                        onClick: function() { var d = devisList.find(function(x) { return x.id === doc._devisId }); rouvrirCertModal(doc._rawCert, d, doc.client) },
                        style: { background: "#fff", color: "#0a2e1a", border: "1px solid #0a2e1a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }
                      }, "✏️ Modifier")
                    : React.createElement("button", {
                        onClick: function() { reouvrirFicheModal(doc._raw, doc.client) },
                        style: { background: "#fff", color: "#0a2e1a", border: "1px solid #0a2e1a", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }
                      }, "✏️ Modifier")),
                  React.createElement("button", {
                    onClick: function() { isContrat ? (window.confirm("Supprimer ce contrat ?") && db.from("contrats").delete().eq("id", doc._id).then(charger)) : isRV ? supprimerRapportVisite(doc._id) : isRI ? supprimerRapportIntervById(doc._id) : isCert ? supprimerCertificat(doc._id) : supprimerFiche(doc._id) },
                    style: { background: "#fff", color: "#991b1b", border: "1px solid #fecaca", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }
                  }, "🗑")
                )
              )
            })
          )
    )
  }

  async function chargerLeadsTraites() {
    var sess = await db.auth.getSession()
    var token = (sess.data.session && sess.data.session.access_token) || ""
    var res = await fetch("/api/crm-data?action=get_leads_traites", { headers: { "Authorization": "Bearer " + token } })
    var data = await res.json()
    setLeadsTraites(data.leads || [])
  }
  async function restaurerLead(lead) {
    var sess = await db.auth.getSession()
    var token = (sess.data.session && sess.data.session.access_token) || ""
    await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "set_lead_traite", id: lead.id, traite: false }) })
    setLeadsTraites(function(prev) { return prev.filter(function(l) { return l.id !== lead.id }) })
    setLeads(function(prev) { return [lead].concat(prev) })
  }
  async function supprimerLead(lead) {
    if (!confirm("Supprimer définitivement le lead « " + lead.nom + " » ?\n\nCette action est irréversible.")) return
    var sess = await db.auth.getSession()
    var token = (sess.data.session && sess.data.session.access_token) || ""
    await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "delete_lead", id: lead.id }) })
    setLeads(function(prev) { return prev.filter(function(l) { return l.id !== lead.id }) })
    setLeadsTraites(function(prev) { return prev.filter(function(l) { return l.id !== lead.id }) })
  }
  // Convertit un lead : pré-remplit la fiche Nouveau client et bascule sur l'onglet Clients.
  // Le lead sera archivé (traité) automatiquement après création du client (voir sauvegarderClient).
  function convertirLead(lead) {
    setEditingClient(null)
    setFormClient({ prenom: "", nom: lead.nom || "", email: lead.email || "", telephone: lead.telephone || "", entreprise: "", adresse: lead.ville || "" })
    setLeadEnConversion(lead)
    setShowFormClient(true)
    setVue("clients")
    setMsg("Complétez la fiche client puis enregistrez · le lead sera archivé automatiquement.")
  }

  function renderVueDevis() {
    return React.createElement("div", null,
      React.createElement("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" } },
        React.createElement("strong", { style: { fontSize: "15px", color: "#111" } }, "Tous les devis"),
        React.createElement("div", { style: { display: "flex", gap: "8px" } },
          React.createElement("button", { onClick: charger, style: { background: "none", border: "1px solid #e0ddd6", borderRadius: "6px", padding: "8px 14px", fontSize: "12px", cursor: "pointer", fontFamily: "inherit" } }, "↺")
        )
      ),
      renderFormDevis(),
      leads.length > 0 && React.createElement("div", { style: { backgroundColor: "#fff8e1", border: "1px solid #d4a920", borderRadius: "8px", padding: "14px 16px", marginBottom: "20px" } },
        React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px" } },
          React.createElement("strong", { style: { fontSize: "13px", color: "#0a2e1a" } }, "Leads site · offre de bienvenue"),
          React.createElement("span", { style: { backgroundColor: "#d4a920", color: "#0a2e1a", fontSize: "9px", fontWeight: "800", padding: "2px 8px", borderRadius: "20px" } }, leads.length + " en attente")
        ),
        leads.map(function(lead) {
          return React.createElement("div", { key: lead.id, style: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid #f0e8c8" } },
            React.createElement("div", null,
              React.createElement("div", { style: { fontSize: "13px", fontWeight: "700", color: "#0a2e1a" } }, lead.nom),
              React.createElement("div", { style: { fontSize: "11px", color: "#666", marginTop: "2px" } }, [lead.telephone, lead.email, lead.nuisible, lead.ville].filter(Boolean).join(" · ")),
              lead.created_at ? React.createElement("div", { style: { fontSize: "10px", color: "#b0885a", marginTop: "3px", fontWeight: "600" } }, "📅 Reçu le " + finFmtD(lead.created_at.split("T")[0])) : null,
              // Résultat du dernier appel de Fabrice (saisi depuis la page /suivi) : Kabir voit que le lead est suivi.
              lead.dernier_contact ? React.createElement("div", { style: { fontSize: "10px", color: "#0a2e1a", marginTop: "3px", fontWeight: "700" } },
                "📞 " + ({ a_relancer: "À relancer", rdv: "RDV pris", devis: "Devis à faire" }[lead.suivi_statut] || "Contacté")
                  + (lead.rappel_le ? " le " + finFmtD(lead.rappel_le) : "")
                  + (lead.suivi_note ? " · " + lead.suivi_note : "")) : null
            ),
            React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, marginLeft: "10px" } },
              React.createElement("button", {
                onClick: async function() {
                  if (!confirm("Marquer « " + lead.nom + " » comme traité ?\n\nIl quittera la liste d'attente (récupérable via « Voir les leads traités »).")) return
                  var sess = await db.auth.getSession()
                  var token = (sess.data.session && sess.data.session.access_token) || ""
                  await fetch("/api/crm-data", { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + token }, body: JSON.stringify({ action: "set_lead_traite", id: lead.id, traite: true }) })
                  setLeads(function(prev) { return prev.filter(function(l) { return l.id !== lead.id }) })
                },
                style: { backgroundColor: "#0a2e1a", color: "#fff", border: "none", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
              }, "Traiter →"),
              React.createElement("button", { onClick: function() { supprimerLead(lead) }, title: "Supprimer ce lead", style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px 9px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
            )
          )
        })
      ),
      React.createElement("div", { style: { marginBottom: "16px" } },
        React.createElement("button", {
          onClick: function() { var next = !showTraites; setShowTraites(next); if (next) chargerLeadsTraites() },
          style: { background: "none", border: "1px solid #e0ddd6", color: "#888", borderRadius: "6px", padding: "6px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }
        }, showTraites ? "▲ Masquer les leads traités" : "▼ Voir les leads traités"),
        showTraites && React.createElement("div", { style: { marginTop: "10px", backgroundColor: "#f8f7f4", border: "1px solid #e8e6e0", borderRadius: "8px", padding: "12px 16px" } },
          leadsTraites.length === 0
            ? React.createElement("div", { style: { fontSize: "12px", color: "#999", textAlign: "center", padding: "8px" } }, "Aucun lead traité.")
            : leadsTraites.map(function(lead) {
                return React.createElement("div", { key: lead.id, style: { display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid #eceae4" } },
                  React.createElement("div", null,
                    React.createElement("div", { style: { fontSize: "13px", fontWeight: "600", color: "#555" } }, lead.nom),
                    React.createElement("div", { style: { fontSize: "11px", color: "#999", marginTop: "2px" } }, [lead.telephone, lead.email, lead.nuisible, lead.ville].filter(Boolean).join(" · ")),
                    lead.created_at ? React.createElement("div", { style: { fontSize: "10px", color: "#b0aca3", marginTop: "3px", fontWeight: "600" } }, "📅 Reçu le " + finFmtD(lead.created_at.split("T")[0])) : null,
                    lead.motif ? React.createElement("div", { style: { fontSize: "11px", color: "#991b1b", marginTop: "3px", fontWeight: "600" } }, "❌ Perdu : " + lead.motif) : null
                  ),
                  React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "8px", flexShrink: 0, marginLeft: "10px" } },
                    React.createElement("button", {
                      onClick: function() { restaurerLead(lead) },
                      style: { background: "none", border: "1px solid #bbf7d0", color: "#1a6b38", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" }
                    }, "↩ Remettre"),
                    React.createElement("button", { onClick: function() { supprimerLead(lead) }, title: "Supprimer ce lead", style: { background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px 9px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", ...roHide } }, "🗑")
                  )
                )
              })
        )
      ),
      React.createElement("div", { style: { display: "flex", gap: "8px", marginBottom: "16px", flexWrap: "wrap" } },
        ["tous", "envoye", "accepte", "modification_demandee", "en_cours", "termine", "annule"].map(function(st) {
          var devisSeg = segFiltre(devisList)
          var count = st === "tous" ? devisSeg.length : devisSeg.filter(function(d) { return d.statut === st }).length
          return React.createElement("button", { key: st, onClick: function() { setFiltre(st) }, style: { padding: "5px 12px", borderRadius: "20px", fontSize: "11px", cursor: "pointer", border: "none", fontFamily: "inherit", backgroundColor: filtre === st ? "#0a2e1a" : "#f0ede6", color: filtre === st ? "#fff" : "#444", fontWeight: filtre === st ? "700" : "400" } },
            (st === "tous" ? "Tous" : (STATUTS[st] ? STATUTS[st].label : st)) + " (" + count + ")"
          )
        })
      ),
      loading
        ? React.createElement("div", { style: { textAlign: "center", padding: "40px", color: "#888" } }, "Chargement...")
        : filtresDevis.length === 0
          ? React.createElement("div", { style: { textAlign: "center", padding: "40px", backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", color: "#888" } }, "Aucun devis.")
          : React.createElement("div", null, filtresDevis.map(function(d) { return renduDevis(d) }))
    )
  }

  return React.createElement("div", null,
    certModal ? renderCertModal() : null,
    perduModal ? renderPerduModal() : null,
    ficheModal ? renderFicheModal() : null,
    rapportVisiteModal ? renderRapportVisiteModal() : null,
    rapportIntervModal ? renderRapportIntervModal() : null,
    contratModal ? renderContratModal() : null,
    renderCompteurs(),
    msg ? React.createElement("div", { style: { padding: "12px 16px", backgroundColor: msg.startsWith("Erreur") ? "#fef2f2" : "#f0fdf4", border: "1px solid " + (msg.startsWith("Erreur") ? "#fecaca" : "#bbf7d0"), borderRadius: "6px", color: msg.startsWith("Erreur") ? "#991b1b" : "#065f46", fontSize: "13px", marginBottom: "18px", display: "flex", justifyContent: "space-between" } },
      msg,
      React.createElement("span", { onClick: function() { setMsg("") }, style: { cursor: "pointer", opacity: 0.5 } }, "×")
    ) : null,
    renderSegmentCRM(),
    renderOnglets(),
    vue === "clients" ? renderVueClients() : null,
    vue === "centre" ? renderVueCentre() : null,
    vue === "portefeuille" ? renderVuePortefeuille() : null,
    vue === "devis-client" ? renderVueDevisClient() : null,
    vue === "devis" ? renderVueDevis() : null,
    vue === "prospection" ? renderVuePipeline("commercial") : null,
    vue === "execution" ? renderVuePipeline("execution") : null,
    vue === "finances" ? renderVueFinances() : null,
    vue === "analyse" ? renderVueAnalyse() : null,
    vue === "contrats" ? renderVueContrats() : null,
    vue === "documents" ? renderVueDocuments() : null,
    vue === "mes-depenses" ? renderMesDepenses() : null,
    vue === "depenses-validation" ? renderValidationDepenses() : null,
    vue === "appatage" ? renderAppatage() : null,
    renderAppatageModals(),
    renderDepModal(),
    renderSiteModal()
  )
}

var GSE_DOC_STYLES = '<style>' +
  '* { box-sizing: border-box; margin: 0; padding: 0; }' +
  'body { font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #111; background: #f5f5f0; }' +
  '.noprint { text-align: center; padding: 12px; background: #f0fdf4; border-bottom: 1px solid #bbf7d0; }' +
  '.noprint button { background: #0a2e1a; color: #d4a920; border: none; border-radius: 6px; padding: 9px 24px; font-size: 13px; font-weight: 700; cursor: pointer; margin: 4px; font-family: inherit; }' +
  '.noprint button.sec { background: #fff; color: #0a2e1a; border: 1px solid #0a2e1a; }' +
  '.page { max-width: 780px; margin: 0 auto; background: #fff; position: relative; isolation: isolate; }' +
  '.page::before { content: ""; position: absolute; inset: 0; background: url("/logo-gse.png") no-repeat center 44%; background-size: min(70%, 520px); opacity: 0.06; z-index: -1; pointer-events: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }' +
  '.hdr { background: #0a2e1a; padding: 16px 28px; display: flex; justify-content: space-between; align-items: center; }' +
  '.hdr-left .sub { color: #d4a920; font-size: 10px; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 4px; }' +
  '.hdr-left .name { color: #fff; font-size: 18px; font-weight: 700; letter-spacing: 0.03em; }' +
  '.hdr-right { text-align: right; }' +
  '.hdr-right .title { color: #fff; font-size: 14px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }' +
  '.hdr-right .ref { color: #d4a920; font-size: 12px; margin-top: 4px; }' +
  '.agr { background: #d4a920; padding: 5px 12px; font-size: 10px; color: #0a2e1a; font-weight: 700; letter-spacing: 0.06em; }' +
  '.body { padding: 22px 28px; }' +
  '.section { margin-bottom: 14px; }' +
  '.section-title { font-size: 10px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.1em; border-bottom: 2px solid #0a2e1a; padding-bottom: 4px; margin-bottom: 8px; }' +
  '.value-box { border: 1px solid #e0ddd6; border-radius: 4px; padding: 8px 12px; min-height: 28px; font-size: 13px; line-height: 1.6; white-space: pre-wrap; }' +
  '.grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }' +
  '.badge { display: inline-block; padding: 3px 10px; border-radius: 4px; color: #fff; font-weight: 700; font-size: 12px; }' +
  '.sig-zone { border: 1px solid #ccc; border-radius: 6px; padding: 12px; min-height: 80px; }' +
  '.sig-title { font-size: 10px; font-weight: 700; color: #0a2e1a; text-transform: uppercase; letter-spacing: 0.08em; margin-bottom: 6px; }' +
  '.gse-footer { background: #f0ede6; border-top: 1px solid #e0ddd6; padding: 8px 28px; text-align: center; font-size: 10px; color: #888; line-height: 1.6; }' +
  '.photos-grid { display: grid; grid-template-columns: repeat(3,1fr); gap: 8px; margin-top: 8px; page-break-inside: avoid; }' +
  '.photos-grid > div { aspect-ratio: 1; overflow: hidden; border-radius: 6px; border: 1px solid #e0ddd6; }' +
  '.photos-grid img { width: 100%; height: 100%; object-fit: cover; display: block; }' +
  '.album-box { display: flex; gap: 14px; align-items: center; border: 1.5px solid #0a2e1a; border-radius: 10px; padding: 14px; background: #f7faf8; page-break-inside: avoid; }' +
  '.album-cover { width: 90px; height: 90px; object-fit: cover; border-radius: 8px; border: 1px solid #e0ddd6; flex: 0 0 auto; }' +
  '.album-meta { flex: 1; min-width: 0; }' +
  '.album-count { font-weight: 700; color: #0a2e1a; font-size: 13px; margin-bottom: 4px; }' +
  '.album-link { color: #1a6b3a; font-size: 12px; word-break: break-all; text-decoration: underline; font-weight: 600; }' +
  '.album-hint { font-size: 11px; color: #666; margin-top: 4px; }' +
  '.album-qr { flex: 0 0 auto; text-align: center; }' +
  '.album-qr svg { display: block; width: 96px; height: 96px; border: 1px solid #e0ddd6; border-radius: 6px; background: #fff; }' +
  '.album-qr-lbl { font-size: 10px; color: #0a2e1a; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; margin-top: 3px; }' +
  '@media print {' +
  '  @page { size: A4 portrait; margin: 7mm 10mm 18mm 10mm; }' +
  '  .noprint { display: none; }' +
  '  body { background: #fff; font-size: 9px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }' +
  '  .page { max-width: 100%; }' +
  '  .hdr { padding: 7px 14px; }' +
  '  .hdr-left .name { font-size: 14px; }' +
  '  .hdr img { width: 40px !important; height: 40px !important; }' +
  '  .agr { padding: 3px 10px; font-size: 7.5px; }' +
  '  .body { padding: 6px 14px; }' +
  '  .section { margin-bottom: 4px; }' +
  '  .section-title { font-size: 7.5px; padding-bottom: 2px; margin-bottom: 3px; }' +
  '  .value-box { padding: 3px 6px; font-size: 9px; min-height: 15px; line-height: 1.3; }' +
  '  .grid2 { gap: 6px; }' +
  '  .sig-zone { min-height: 28px; padding: 4px; }' +
  '  .sig-title { font-size: 7.5px; }' +
  '  .sigs-grid { gap: 10px !important; margin-top: 6px !important; }' +
  '  .sig-spacer { height: 18px !important; }' +
  '  .gse-footer { position: fixed; bottom: 0; left: 0; right: 0; padding: 3px 14px; font-size: 7.5px; border-top: 1px solid #e0ddd6; background: #f0ede6; }' +
  '  .photos-grid { grid-template-columns: repeat(6,1fr); gap: 3px; }' +
  '  .photos-grid > div { aspect-ratio: unset; height: 42px; }' +
  '  .photos-grid img { height: 42px; }' +
  '}'

// Nom de fichier proposé par Chrome à l'enregistrement en PDF : il vient du
// <title> du document. On le veut directement exploitable (pas de tiret
// cadratin, pas de caractère interdit par le système de fichiers) pour que
// l'utilisateur n'ait pas à le retaper dans la boîte d'enregistrement · c'est
// justement ce renommage qui produisait un PDF vide (voir ouvrirDocImprimable).

// Ouvre un document imprimable dans une nouvelle fenêtre.
//
// On passe par une URL blob plutôt que par window.open("") + document.write :
// ce dernier produit un about:blank, un document sans URL réelle. Quand
// l'utilisateur prend quelques secondes dans la boîte « Enregistrer au format
// PDF » de Chrome (typiquement pour renommer le fichier), ce document peut être
// régénéré sans source stable et le PDF sort vide. Une URL blob donne au
// document une vraie source, rechargeable à tout moment.
// Repli sur document.write si les URL blob sont indisponibles.
// Dans un document blob:, les chemins relatifs ne se resolvent plus contre le
// domaine : le logo `<img src="/logo-gse.png">` ne chargeait plus dans AUCUN
// document imprime. On injecte une balise <base> pointant sur l'origine, ce qui
// retablit tous les chemins racine d'un coup, ici et pour tout futur document.
function injecterBase(html) {
  if (typeof window === "undefined") return html
  if (/<base\s/i.test(html)) return html
  return html.replace(/<head>/i, '<head><base href="' + window.location.origin + '/">')
}

function ouvrirDocImprimable(html, largeur, hauteur) {
  var dims = "width=" + (largeur || 920) + ",height=" + (hauteur || 1100)
  try {
    var url = URL.createObjectURL(new Blob([injecterBase(html)], { type: "text/html;charset=utf-8" }))
    var w = window.open(url, "_blank", dims)
    if (!w) { URL.revokeObjectURL(url); return null }
    // Révocation différée : une fois le document chargé, la révocation
    // n'affecte plus la fenêtre ouverte.
    setTimeout(function() { URL.revokeObjectURL(url) }, 60000)
    return w
  } catch (e) {
    var wf = window.open("", "_blank", dims)
    if (wf) { wf.document.write(injecterBase(html)); wf.document.close() }
    return wf
  }
}

function gseHeader(title, ref) {
  return '<div class="hdr">' +
    '<div class="hdr-left"><div class="sub">Global Solutions Entreprise</div><div class="name">Phyto Bénin by GSE</div></div>' +
    '<img src="/logo-gse.png" alt="GSE" style="width:56px;height:56px;object-fit:contain;border-radius:4px;background:#fff;padding:3px">' +
    '<div class="hdr-right"><div class="title">' + title + '</div>' + (ref ? '<div class="ref">' + ref + '</div>' : '') + '</div>' +
    '</div>' +
    '<div class="agr">✅ Agrément APA-26-026/CNGP-BEN &nbsp;·&nbsp; Police d\'assurance N°:3901/7010000035 &nbsp;·&nbsp; RCCM: RB/COT/24 B 38910 &nbsp;·&nbsp; IFU: 3202420126111</div>'
}

function gseSigs() {
  return '<div class="sigs-grid" style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:24px">' +
    '<div><div class="sig-title">Signature du client</div><div class="sig-zone"><p style="font-size:10px;font-style:italic;color:#888">Bon pour accord</p><div class="sig-spacer" style="height:60px"></div></div></div>' +
    '<div><div class="sig-title">Pour Global Solutions Entreprise</div><div class="sig-zone"><p style="font-size:10px;font-style:italic;color:#888;margin-bottom:4px">Le Directeur Général</p><div class="sig-spacer" style="height:40px"></div><p style="font-weight:700;font-size:12px">Kabir YAKOUBOU</p></div></div>' +
    '</div>'
}

function gseFooter() {
  return '<div class="gse-footer">Phyto Bénin by GSE (Global Solutions Entreprise) | Applicateur Agréé | Réf. APA-26-026/CNGP-BEN<br>RCCM: RB/COT/24 B 38910 · IFU: 3202420126111 · direction@phyto-benin.com · Cotonou, Bénin</div>'
}

// Affiche "Établissement protégé" (autocollant devanture A6) pour un client sous contrat.
function buildAfficheHtml(nom, lieu) {
  var esc = function(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
  return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Affiche etablissement protege - ' + esc(nom) + '</title><style>'
    + '@page{size:105mm 148mm;margin:0}'
    + '*{box-sizing:border-box;margin:0;padding:0}'
    + ':root{--vert:#1a4731;--or:#c7a252;--or-d:#9c7a2e;--ink:#1b1b1b}'
    + 'html,body{width:105mm;height:148mm}'
    + 'body{font-family:"Helvetica Neue",Arial,sans-serif;color:var(--ink);line-height:1.2;-webkit-print-color-adjust:exact;print-color-adjust:exact}'
    + '.panB{width:105mm;height:148mm;background:#fff;display:flex;flex-direction:column;border:1.4mm solid var(--vert);position:relative;overflow:hidden}'
    + '.panB::after{content:"";position:absolute;inset:2.3mm;border:.4mm solid var(--or);pointer-events:none}'
    + '.hd{flex-direction:column;text-align:center;gap:1.5mm;padding:4mm 5mm 1mm;color:var(--vert);display:flex;align-items:center}'
    + '.hd img{width:15mm;height:15mm;border-radius:50%;background:#fff;object-fit:contain}'
    + '.hd .n{font-weight:800;font-size:12pt}'
    + '.hd .n small{display:block;font-weight:400;font-size:6.5pt;color:var(--or-d);margin-top:.6mm}'
    + '.seal{color:var(--or-d);font-size:6.5pt;letter-spacing:.14em;text-transform:uppercase;font-weight:700}'
    + '.center{flex:1;display:flex;flex-direction:column;justify-content:center;gap:1mm}'
    + '.cert{text-align:center;color:var(--vert);font-size:15pt;font-weight:800;padding:1mm 4mm}'
    + '.site{text-align:center;margin:2mm 6mm;padding:3mm;background:var(--vert);border-radius:1mm;box-shadow:inset 0 0 0 .5mm var(--or)}'
    + '.site .lbl{font-size:6.5pt;letter-spacing:.18em;text-transform:uppercase;color:var(--or);font-weight:700}'
    + '.site .nm{font-size:17pt;font-weight:800;color:#fff;margin-top:1.2mm;text-transform:uppercase;line-height:1.1}'
    + '.site .lieu{font-size:8pt;font-weight:700;color:var(--or);margin-top:1mm;text-transform:uppercase;letter-spacing:.12em}'
    + '.cbody{text-align:center;font-size:7.5pt;color:#444;padding:1mm 8mm 2mm;line-height:1.5}'
    + '.consignes{list-style:none;font-size:6.8pt;color:#333;padding:2mm 9mm;text-align:left}'
    + '.consignes li{margin:1mm 0}'
    + '.legal{margin-top:auto;background:#f3f5f3;border-top:2px solid var(--or);font-size:6pt;color:#555;padding:3mm 5mm;text-align:center;line-height:1.35}'
    + '.legal b{color:var(--vert)}'
    + '</style></head><body>'
    + '<div class="panB">'
    + '<div class="hd"><img src="/logo-gse.png" alt=""><div class="n">GSE Phyto-Bénin<small>Global Solutions Entreprise</small></div><div class="seal">Applicateur Agréé</div></div>'
    + '<div class="center">'
    + '<div class="cert">ÉTABLISSEMENT PROTÉGÉ</div>'
    + '<div class="site"><div class="lbl">Établissement</div><div class="nm">' + esc(nom) + '</div>' + (lieu ? '<div class="lieu">' + esc(lieu) + '</div>' : '') + '</div>'
    + '<div class="cbody">Ce site fait l\'objet d\'un <b>contrat de lutte anti-nuisibles</b> assuré par GSE selon un plan de prévention et des passages réguliers.</div>'
    + '<ul class="consignes"><li>• Ne pas déplacer ni ouvrir les postes d\'appâtage.</li><li>• Appâts rodenticides anticoagulants, antidote : vitamine&nbsp;K1.</li><li>• Tenir hors de portée des enfants et des animaux.</li><li>• En cas d\'ingestion : SAMU Bénin 112 (Cotonou 01 95 36 11 04).</li></ul>'
    + '</div>'
    + '<div class="legal">☎ 01 53 04 79 50 · direction@phyto-benin.com · phyto-benin.com<br><b>Agrément APA-26-026/CNGP-BEN</b> · RCCM RB/COT/24 B 38910 · IFU 3202420126111 · Assurance N° 3901/7010000035</div>'
    + '</div></body></html>'
}

function buildCertificatHtml(type, form) {
  var isDouble = type === 'double'
  var titre = type === 'desinsect' ? 'CERTIFICAT DE DÉSINSECTISATION'
             : isDouble ? 'CERTIFICAT DE DÉSINSECTISATION ET DE DÉRATISATION'
             : 'CERTIFICAT DE DÉRATISATION'
  var operationType = type === 'desinsect' ? 'désinsectisation'
                    : isDouble ? 'désinsectisation et de dératisation'
                    : 'dératisation'
  var methode = type === 'desinsect'
    ? "L'opération est réalisée par pulvérisation au moyen des produits homologués ci-après."
    : isDouble
    ? "L'opération de désinsectisation est réalisée par pulvérisation au moyen des produits homologués ci-après. L'opération de dératisation est réalisée par disposition de produit homologué dans les PVC (boîtes d'appâts)."
    : "L'opération est réalisée par disposition de produit homologué dans les PVC (boîtes d'appâts)."

  var rowsHtml
  if (isDouble) {
    var cellStyle = 'border:1px solid #bbb;padding:9px 10px;vertical-align:middle;white-space:pre-line'
    var agrtStyle = 'border:1px solid #bbb;padding:9px 10px;vertical-align:middle;color:#1a4731;font-weight:600'
    var rowDes = (form.matieres || '').trim()
      ? '<tr><td style="' + cellStyle + '"><strong>Désinsectisation :</strong><br>' + (form.matieres || '') + '</td><td style="' + agrtStyle + '">Agrément APA-26-026/CNGP-BEN</td></tr>'
      : ''
    var rowRat = (form.matieresDerat || '').trim()
      ? '<tr><td style="' + cellStyle + '"><strong>Dératisation :</strong><br>' + (form.matieresDerat || '') + '</td><td style="' + agrtStyle + '">Agrément APA-26-026/CNGP-BEN</td></tr>'
      : ''
    rowsHtml = rowDes + rowRat
  } else {
    rowsHtml = (form.matieres || '').trim()
      ? '<tr><td style="border:1px solid #bbb;padding:9px 10px;vertical-align:middle;white-space:pre-line">' + (form.matieres || '') + '</td><td style="border:1px solid #bbb;padding:9px 10px;vertical-align:middle;color:#1a4731;font-weight:600">Agrément APA-26-026/CNGP-BEN</td></tr>'
      : ''
  }

  var dateExec = (form.dateDebut && form.dateFin)
    ? 'du <strong>' + form.dateDebut + '</strong> au <strong>' + form.dateFin + '</strong> 2026'
    : 'du __________ au __________ 2026'

  var dateRef = 'Cotonou le ' + (form.dateJour || '__') + ' - ' + (form.dateMois || '__') + ' 2026 &nbsp;·&nbsp; Réf : ' + (form.ref || '')

  return '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>' + nomFichierDoc('Certificat', operationType, form.ref, form.entreprise) + '</title>' +
    GSE_DOC_STYLES +
    '</style></head><body>' +
    '<div class="noprint"><button onclick="window.print()">🖨️ Imprimer / PDF</button><button class="sec" onclick="window.close()">Fermer</button></div>' +
    '<div class="page">' +
    gseHeader(titre, dateRef) +
    '<div class="body">' +

    '<p style="margin-bottom:14px;line-height:1.75">La Société <strong>Global Solutions Entreprise (GSE)</strong>, agissant en qualité d\'<strong>Applicateur Agréé</strong>.<br>' +
    'Référence <strong>APA-26-026/CNGP-BEN</strong> dont police d\'assurance <strong>N°:3901/7010000035</strong></p>' +

    '<p style="margin-bottom:18px;line-height:1.75"><strong>Certifie</strong> conformément à la <strong>loi 91-004 du 11 Février 1991</strong> portant réglementation Phytosanitaire en République du Bénin, et ceux sous la supervision des structures Compétentes du Ministère de l\'Agriculture, de l\'Élevage et de la Pêche (MAEP), de l\'exécution de l\'opération de <strong>' + operationType + '</strong> des locaux appartenant à :</p>' +

    '<table style="margin-bottom:18px;border-collapse:collapse;width:100%">' +
    (form.entreprise ? '<tr><td style="border:1px solid #aaa;padding:7px 12px;background:#d9d9d9;font-weight:bold;width:38%">Entreprise bénéficiaire</td><td style="border:1px solid #aaa;padding:7px 12px">' + form.entreprise + '</td></tr>' : '') +
    (form.ifu ? '<tr><td style="border:1px solid #aaa;padding:7px 12px;background:#d9d9d9;font-weight:bold">N° IFU</td><td style="border:1px solid #aaa;padding:7px 12px">' + form.ifu + '</td></tr>' : '') +
    (form.rccm ? '<tr><td style="border:1px solid #aaa;padding:7px 12px;background:#d9d9d9;font-weight:bold">RCCM</td><td style="border:1px solid #aaa;padding:7px 12px">' + form.rccm + '</td></tr>' : '') +
    (form.locaux ? '<tr><td style="border:1px solid #aaa;padding:7px 12px;background:#d9d9d9;font-weight:bold">Magasin / Locaux</td><td style="border:1px solid #aaa;padding:7px 12px">' + form.locaux + '</td></tr>' : '') +
    (form.situation ? '<tr><td style="border:1px solid #aaa;padding:7px 12px;background:#d9d9d9;font-weight:bold">Situation Géographique</td><td style="border:1px solid #aaa;padding:7px 12px">' + form.situation + '</td></tr>' : '') +
    '</table>' +

    '<p style="font-style:italic;margin-bottom:18px;line-height:1.6">' + methode + '</p>' +

    '<table style="margin-bottom:20px;border-collapse:collapse;width:100%">' +
    '<thead><tr>' +
    '<th style="background:#1a4731;color:#fff;padding:8px 10px;border:1px solid #1a4731;text-align:left;font-size:13px;width:38%;font-weight:bold">Matières actives</th>' +
    '<th style="background:#1a4731;color:#fff;padding:8px 10px;border:1px solid #1a4731;text-align:left;font-size:13px;font-weight:bold">Observations · Homologués par le CNEIP / DPV APV / CNGP-BEN</th>' +
    '</tr></thead>' +
    '<tbody>' + rowsHtml + '</tbody>' +
    '</table>' +

    '<p style="margin-bottom:10px;line-height:1.75"><strong>Date d\'exécution : ' + dateExec + '</strong><br>' +
    'L\'opération à valider sous quinzaine confère aux locaux une protection durable (mensuelle, bimensuelle ou trimestrielle).</p>' +

    '<p style="font-style:italic;margin-top:16px;margin-bottom:24px;line-height:1.75">En foi de quoi le présent certificat est délivré pour servir et valoir ce que de droit.</p>' +

    gseSigs() +
    '</div>' +
    gseFooter() +
    '</div></body></html>'
}

// Nom affichable d'un client sans séparateur orphelin : « Prénom Nom · Entreprise »,
// ou juste l'entreprise si pas de personne, ou juste la personne.
function clientNomComplet(client) {
  var pers = [(client.prenom || ''), (client.nom || '')].filter(Boolean).join(' ')
  return [pers, (client.entreprise || '')].filter(Boolean).join(' · ')
}



function buildRapportVisiteHtml(form, client, devis) {
  var nomClient = clientNomComplet(client)
  var nuisiblesStr = (form.nuisibles || []).concat(form.autresNuisible ? [form.autresNuisible] : []).join(', ') || '·'
  var niveauColor = form.niveauInfestation === 'Faible' ? '#16a34a' : form.niveauInfestation === 'Élevé' ? '#dc2626' : '#d97706'
  var dateStr = form.dateVisite ? new Date(form.dateVisite).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : '·'
  return '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>' + nomFichierDoc('Rapport_visite', (client && (client.entreprise || client.nom)) || '', form.dateVisite) + '</title>' +
    GSE_DOC_STYLES +
    '</style></head><body>' +
    '<div class="noprint"><button onclick="window.print()">🖨️ Imprimer / PDF</button><button class="sec" onclick="window.close()">Fermer</button></div>' +
    '<div class="page">' +
    gseHeader('RAPPORT DE VISITE', 'Date : ' + dateStr) +
    '<div class="body">' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Client</div><div class="value-box">' + nomClient + '</div></div>' +
    '<div><div class="section-title">Adresse du site</div><div class="value-box">' + (form.adresseSite || '·') + '</div></div>' +
    '</div>' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Prestation</div><div class="value-box">' + (devis.prestation || '·') + '</div></div>' +
    '<div><div class="section-title">Technicien</div><div class="value-box">' + (form.technicien || '·') + '</div></div>' +
    '</div>' +

    '<div class="section"><div class="section-title">Description du site</div><div class="value-box">' + (form.descriptionSite || '·') + '</div></div>' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Nuisibles observés</div><div class="value-box">' + nuisiblesStr + '</div></div>' +
    '<div><div class="section-title">Niveau d\'infestation</div><div class="value-box"><span class="badge" style="background:' + niveauColor + '">' + (form.niveauInfestation || '·') + '</span></div></div>' +
    '</div>' +

    '<div class="section"><div class="section-title">Zones infestées</div><div class="value-box">' + (form.zonesInfestees || '·') + '</div></div>' +
    '<div class="section"><div class="section-title">Recommandations</div><div class="value-box">' + (form.recommandations || '·') + '</div></div>' +
    '<div class="section"><div class="section-title">Observations techniques</div><div class="value-box">' + (form.observations || '·') + '</div></div>' +

    ((form.datesProposees && form.datesProposees.length > 0) ? (
      '<div class="section"><div class="section-title">📅 Dates d\'intervention proposées</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;padding:8px 0">' +
      form.datesProposees.map(function(d) { return '<span style="background:#0a2e1a;color:#d4a920;border-radius:20px;padding:4px 16px;font-size:12px;font-weight:700;display:inline-block">' + d + '</span>' }).join('') +
      '</div></div>'
    ) : '') +

    ((form.photos && form.photos.length > 0) ? (
      '<div class="section"><div class="section-title">Photos du terrain (' + form.photos.length + ')</div>' +
      '<div class="photos-grid">' +
      form.photos.map(function(url, i) { return '<div><img src="' + url + '" alt="Photo ' + (i+1) + '"/></div>' }).join('') +
      '</div></div>'
    ) : '') +

    gseSigs() +
    '</div>' +
    gseFooter() +
    '</div></body></html>'
}

// QR code (SVG inline) de l'URL d'album, imprimé à côté du lien dans le rapport :
// le client peut scanner un rapport papier pour ouvrir l'album. Synchrone
// (QRCode.create expose la matrice de modules), pas de dépendance ajoutée.
function qrSvg(text, px) {
  try {
    var qr = QRCode.create(String(text), { errorCorrectionLevel: 'M' })
    var n = qr.modules.size
    var d = qr.modules.data
    var rects = ''
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (d[y * n + x]) rects += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>'
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px + '" viewBox="0 0 ' + n + ' ' + n + '" shape-rendering="crispEdges">' +
      '<rect width="' + n + '" height="' + n + '" fill="#fff"/><g fill="#0a2e1a">' + rects + '</g></svg>'
  } catch (e) { return '' }
}

function buildRapportIntervHtml(form, client, devis) {
  var nomClient = clientNomComplet(client)
  var dateStr = form.dateIntervention ? new Date(form.dateIntervention).toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' }) : '·'
  return '<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>' + nomFichierDoc('Rapport_intervention', (client && (client.entreprise || client.nom)) || '', form.dateIntervention) + '</title>' +
    GSE_DOC_STYLES +
    '</style></head><body>' +
    '<div class="noprint"><button onclick="window.print()">🖨️ Imprimer / PDF</button><button class="sec" onclick="window.close()">Fermer</button></div>' +
    '<div class="page">' +
    gseHeader("RAPPORT D'INTERVENTION", 'Date : ' + dateStr) +
    '<div class="body">' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Client</div><div class="value-box">' + nomClient + '</div></div>' +
    '<div><div class="section-title">Prestation</div><div class="value-box">' + (devis.prestation || '·') + '</div></div>' +
    '</div>' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Technicien(s)</div><div class="value-box">' + (form.technicien || '·') + '</div></div>' +
    '<div><div class="section-title">Durée de l\'intervention</div><div class="value-box">' + (form.dureeIntervention || '·') + '</div></div>' +
    '</div>' +

    '<div class="grid2 section">' +
    '<div><div class="section-title">Méthode d\'application</div><div class="value-box">' + (form.methodeApplication || '·') + '</div></div>' +
    '<div><div class="section-title">Zones traitées</div><div class="value-box">' + (form.zonesTraitees || '·') + '</div></div>' +
    '</div>' +

    '<div class="section"><div class="section-title">Produits utilisés</div><div class="value-box">' + (form.produitsUtilises || '·') + '</div></div>' +
    '<div class="section"><div class="section-title">Résultats obtenus</div><div class="value-box">' + (form.resultats || '·') + '</div></div>' +
    '<div class="section"><div class="section-title">Observations</div><div class="value-box">' + (form.observations || '·') + '</div></div>' +
    '<div class="section"><div class="section-title">Recommandations / suivi</div><div class="value-box">' + (form.recommandations || '·') + '</div></div>' +

    (form.albumUrl ? (
      '<div class="section"><div class="section-title">Album photos &amp; vidéos de l\'intervention</div>' +
      '<div class="album-box">' +
      ((form.photos && form.photos.length) ? '<img class="album-cover" src="' + form.photos[0] + '" alt="Aperçu"/>' : '') +
      '<div class="album-meta">' +
      '<div class="album-count">' + (form.albumCount || 0) + ' média' + ((form.albumCount || 0) > 1 ? 's' : '') + ' (photos &amp; vidéos)</div>' +
      '<a class="album-link" href="' + form.albumUrl + '">' + form.albumUrl + '</a>' +
      '<div class="album-hint">Ouvrez le lien, ou scannez le QR code, pour voir toutes les photos et vidéos de l\'intervention.</div>' +
      '</div>' +
      '<div class="album-qr">' + qrSvg(form.albumUrl, 96) + '<div class="album-qr-lbl">Scannez</div></div>' +
      '</div></div>'
    ) : ((form.photos && form.photos.length > 0) ? (
      '<div class="section"><div class="section-title">Photos du terrain (' + form.photos.length + ')</div>' +
      '<div class="photos-grid">' +
      form.photos.map(function(url, i) { return '<div><img src="' + url + '" alt="Photo ' + (i+1) + '"/></div>' }).join('') +
      '</div></div>'
    ) : '')) +

    gseSigs() +
    '</div>' +
    gseFooter() +
    '</div></body></html>'
}

// ---- Onglet Paiements déclarés : règlements hors site (chèque / Mobile Money) ----
// Lecture via /api/paiements-data ; confirmation/rejet via /api/valider-paiement (Lot A).
// Une déclaration n'est JAMAIS un paiement validé tant qu'un admin ne l'a pas confirmée.
// ── PILOTAGE (Tableau de bord DG) ──────────────────────────────────────────
// Page d'accueil du back-office. Lecture seule : agrège les indicateurs déjà
// servis par /api/crm-data (affaires) + get_leads, sans table ni action nouvelle.
// Adapté au rôle (présentation uniquement, aucune donnée ni droit modifié) :
//  · admin   → cockpit interactif (cartes cliquables, raccourcis, action stock).
//  · lecture → vue consultation : mêmes chiffres (déjà lisibles côté serveur),
//              sans affordances d'action. La navigation reste possible via le
//              menu latéral. Le serveur (verifyAdminWrite) demeure la référence.
//  · commercial → n'atteint jamais cette page (redirigé vers /admin/prospection).
function SectionPilotage({ setOnglet, stockProduits, objectifs, role, nomUser }) {
  const [affaires, setAffaires] = useState([])
  const [leadsCount, setLeadsCount] = useState(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState("")

  async function authHeaders() {
    const { data: { session } } = await supabase.auth.getSession()
    return { "Content-Type": "application/json", "Authorization": "Bearer " + (session?.access_token || "") }
  }
  useEffect(function() {
    let annule = false
    ;(async function() {
      setLoading(true); setErr("")
      try {
        const h = await authHeaders()
        const res = await fetch("/api/crm-data", { headers: h })
        const d = await res.json()
        if (annule) return
        if (!res.ok) { setErr(d.error || "Lecture impossible"); setLoading(false); return }
        setAffaires(d.clients || [])
        try {
          const rl = await fetch("/api/crm-data?action=get_leads", { headers: h })
          const dl = await rl.json()
          if (!annule && rl.ok) setLeadsCount((dl.leads || []).length)
        } catch (e) {}
      } catch (e) { if (!annule) setErr("Erreur réseau.") }
      if (!annule) setLoading(false)
    })()
    return function() { annule = true }
  }, [])

  const lecture = role === "lecture"
  const fmt = function(n) { return Math.round(Number(n || 0)).toLocaleString("fr-FR") + " FCFA" }
  const COMM = ["contact", "devis", "relance", "attente"]
  const moisCourant = new Date().toISOString().slice(0, 7)

  const pipeline = affaires.filter(function(a) { return COMM.indexOf(a.statut) !== -1 })
  const pipelineMontant = pipeline.reduce(function(s, a) { return s + (Number(a.montantDevis) || 0) }, 0)
  const converties = affaires.filter(function(a) { return a.statut === "converti" })
  const montantFact = function(a) { return Number(a.montantFacture) || Number(a.montantDevis) || 0 }
  const caSigne = converties.reduce(function(s, a) { return s + montantFact(a) }, 0)
  const encaisse = converties.reduce(function(s, a) { return s + (Number(a.paiementsRecus) || 0) }, 0)
  const creances = converties.reduce(function(s, a) {
    const du = montantFact(a) - (Number(a.paiementsRecus) || 0)
    return s + (du > 0 ? du : 0)
  }, 0)
  const contratsActifs = affaires.filter(function(a) { return a.typeContrat === "contrat" && a.dateDebutContrat }).length
  const caMois = converties
    .filter(function(a) { return (a.dateFacture || "").slice(0, 7) === moisCourant })
    .reduce(function(s, a) { return s + montantFact(a) }, 0)
  const objCash = (Number(objectifs && objectifs.ponctEnt) || 0) + (Number(objectifs && objectifs.ponctPart) || 0)

  const stockAlertes = (stockProduits || []).filter(function(p) {
    const q = Number(p.quantite) || 0, s = Number(p.seuil_alerte) || 0
    return s > 0 && q <= s
  })

  function kpiCard(label, value, sub, accent, onClick) {
    const clickable = onClick && !lecture
    return React.createElement("div", {
      onClick: clickable ? onClick : undefined,
      style: { backgroundColor: "#fff", border: "1px solid #f0f0f0", borderLeft: "3px solid " + (accent || "#1a6b38"), borderRadius: "10px", padding: "18px 20px", cursor: clickable ? "pointer" : "default", minHeight: "92px" }
    },
      React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", letterSpacing: "0.06em", textTransform: "uppercase", color: "#b0aca3", marginBottom: "8px" } }, label),
      React.createElement("div", { style: { fontSize: "24px", fontWeight: "800", color: "#0a2e1a", lineHeight: 1.1 } }, value),
      sub ? React.createElement("div", { style: { fontSize: "12px", color: "#888", marginTop: "6px" } }, sub) : null
    )
  }
  function lien(label, id) {
    return React.createElement("button", {
      key: id, onClick: function() { setOnglet(id) },
      style: { padding: "10px 16px", backgroundColor: "#fff", border: "1px solid #e0ddd6", borderRadius: "8px", fontSize: "13px", fontWeight: "600", color: "#0a2e1a", cursor: "pointer", fontFamily: "inherit" }
    }, label)
  }

  const prenom = (nomUser || "").split(" ")[0]
  const dateJour = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })
  const roleBadge = lecture
    ? React.createElement("span", { style: { fontSize: "11px", fontWeight: "700", color: "#9a3412", backgroundColor: "#fff7ed", border: "1px solid #fed7aa", padding: "3px 10px", borderRadius: "20px" } }, "👁️ Consultation")
    : React.createElement("span", { style: { fontSize: "11px", fontWeight: "700", color: "#0a2e1a", backgroundColor: "#f0f8f3", border: "1px solid #cfe8d8", padding: "3px 10px", borderRadius: "20px" } }, "Direction générale")

  return React.createElement("div", null,
    React.createElement("h2", { style: { fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "6px" } }, "Tableau de bord" + (prenom ? " · Bonjour " + prenom : "")),
    React.createElement("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "24px", flexWrap: "wrap" } },
      React.createElement("span", { style: { fontSize: "13px", color: "#888", textTransform: "capitalize" } }, dateJour),
      roleBadge
    ),
    err ? React.createElement("div", { style: { padding: "10px 14px", background: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", fontSize: "13px", color: "#991b1b", marginBottom: "16px" } }, err) : null,
    loading
      ? React.createElement("div", { style: { color: "#888", fontSize: "13px" } }, "Chargement des indicateurs…")
      : React.createElement(React.Fragment, null,
          stockAlertes.length
            ? React.createElement("div", { style: { backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderLeft: "3px solid #991b1b", borderRadius: "10px", padding: "14px 18px", marginBottom: "18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" } },
                React.createElement("div", { style: { fontSize: "13px", color: "#991b1b", fontWeight: "600" } }, "⚠ Stock bas : " + stockAlertes.map(function(p) { return p.nom }).join(", ")),
                lecture ? null : React.createElement("button", { onClick: function() { setOnglet("stock") }, style: { padding: "7px 14px", backgroundColor: "#991b1b", color: "#fff", border: "none", borderRadius: "6px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" } }, "Voir le stock →")
              )
            : null,
          React.createElement("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "14px" } },
            kpiCard("Pipeline en cours", pipeline.length + (pipeline.length > 1 ? " affaires" : " affaire"), fmt(pipelineMontant) + " de potentiel", "#1a6b38", function() { setOnglet("crm") }),
            kpiCard("CA signé", fmt(caSigne), converties.length + (converties.length > 1 ? " affaires converties" : " affaire convertie"), "#0a2e1a", function() { setOnglet("crm") }),
            kpiCard("Encaissé", fmt(encaisse), objCash > 0 ? ("Objectif " + fmt(objCash) + " · " + Math.round(encaisse / objCash * 100) + "%") : (caMois > 0 ? ("Signé ce mois : " + fmt(caMois)) : "Règlements reçus"), "#d4a920", function() { setOnglet("paiements") }),
            kpiCard("Créances à recouvrer", fmt(creances), "Facturé non encaissé", creances > 0 ? "#991b1b" : "#1a6b38", function() { setOnglet("paiements") }),
            kpiCard("Contrats actifs", String(contratsActifs), "Récurrents en cours", "#0a2e1a", function() { setOnglet("crm") }),
            kpiCard("Leads à traiter", leadsCount == null ? "—" : String(leadsCount), "Demandes entrantes", leadsCount > 0 ? "#d4a920" : "#1a6b38", function() { setOnglet("crm") })
          ),
          lecture ? null : React.createElement("div", { style: { marginTop: "26px" } },
            React.createElement("div", { style: { fontSize: "11px", fontWeight: "700", letterSpacing: "0.06em", textTransform: "uppercase", color: "#b0aca3", marginBottom: "10px" } }, "Accès rapide"),
            React.createElement("div", { style: { display: "flex", flexWrap: "wrap", gap: "10px" } },
              lien("📊 Pipeline commercial", "crm"),
              lien("👥 Planning & RH", "rh"),
              lien("💳 Paiements déclarés", "paiements"),
              lien("📦 Stock produits", "stock")
            )
          )
        )
  )
}

function SectionPaiements({ canWrite }) {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [rejetId, setRejetId] = useState(null)
  const [motif, setMotif] = useState("")
  const [msg, setMsg] = useState(null)

  async function authHeaders() {
    const { data: { session } } = await supabase.auth.getSession()
    return { "Content-Type": "application/json", "Authorization": "Bearer " + (session?.access_token || "") }
  }
  async function charger() {
    setLoading(true)
    try {
      const res = await fetch("/api/paiements-data", { headers: await authHeaders() })
      const data = await res.json()
      setRows(res.ok ? (data.paiements || []) : [])
      if (!res.ok) setMsg("Erreur : " + (data.error || "lecture impossible"))
    } catch { setMsg("Erreur réseau.") }
    setLoading(false)
  }
  useEffect(() => { charger() }, [])

  async function valider(paiementId, action, note) {
    setBusyId(paiementId); setMsg(null)
    try {
      const res = await fetch("/api/valider-paiement", {
        method: "POST", headers: await authHeaders(),
        body: JSON.stringify({ paiementId, action, note: note || null }),
      })
      const data = await res.json()
      if (res.ok) {
        if (action === "confirmer") {
          setMsg(data.solde ? "Règlement confirmé — devis soldé, attestation émise." : "Règlement confirmé (acompte). Solde restant à régler.")
        } else {
          setMsg("Règlement rejeté.")
        }
        setRejetId(null); setMotif("")
        await charger()
      } else {
        setMsg("Erreur : " + (data.error || "action impossible"))
      }
    } catch { setMsg("Erreur réseau.") }
    setBusyId(null)
  }

  const badge = (s) => {
    const map = { declare: ["#92400e", "#fffbeb", "Déclaré"], confirme: ["#065f46", "#f0fdf4", "Confirmé"], rejete: ["#991b1b", "#fef2f2", "Rejeté"] }
    const [c, bg, lbl] = map[s] || ["#555", "#f3f4f6", s]
    return React.createElement("span", { style: { color: c, background: bg, padding: "2px 8px", borderRadius: "6px", fontSize: "11px", fontWeight: "700" } }, lbl)
  }
  const fmt = (n) => Number(n || 0).toLocaleString("fr-FR") + " FCFA"
  const modeLbl = (m) => m === "mobile_money" ? "Mobile Money" : m === "cheque" ? "Chèque" : (m || "—")

  const th = { textAlign: "left", padding: "8px 10px", fontSize: "11px", color: "#888", fontWeight: "700", borderBottom: "1px solid #e8e6e0", whiteSpace: "nowrap" }
  const td = { padding: "8px 10px", fontSize: "12px", color: "#333", borderBottom: "1px solid #f0ede6", verticalAlign: "top" }
  const btn = (bg, col) => ({ padding: "6px 12px", backgroundColor: bg, color: col, border: "none", borderRadius: "6px", fontSize: "12px", fontWeight: "700", cursor: "pointer", fontFamily: "inherit" })

  return React.createElement("div", null,
    React.createElement("h2", { style: { fontSize: "20px", fontWeight: "700", color: "#111", marginBottom: "8px" } }, "Paiements déclarés"),
    React.createElement("p", { style: { fontSize: "13px", color: "#888", marginBottom: "20px" } }, "Règlements hors site (chèque / Mobile Money). Vérifiez via les notifications MTN et les informations de transaction, puis confirmez ou rejetez. L'attestation est émise automatiquement au solde complet."),
    msg && React.createElement("div", { style: { padding: "10px 14px", background: "#f0f8f3", border: "1px solid #cfe8d8", borderRadius: "8px", fontSize: "13px", color: "#0a2e1a", marginBottom: "16px" } }, msg),
    loading
      ? React.createElement("div", { style: { color: "#888", fontSize: "13px" } }, "Chargement...")
      : rows.length === 0
        ? React.createElement("div", { style: { color: "#888", fontSize: "13px" } }, "Aucun règlement déclaré.")
        : React.createElement("div", { style: { overflowX: "auto" } },
          React.createElement("table", { style: { width: "100%", borderCollapse: "collapse", minWidth: "860px" } },
            React.createElement("thead", null, React.createElement("tr", null,
              ["Client", "Devis", "Versement", "Montant", "Mode", "Référence", "Justificatif", "Date", "Statut", canWrite ? "Actions" : ""].map((h, i) =>
                React.createElement("th", { key: i, style: th }, h)))),
            React.createElement("tbody", null, rows.map((p) => {
              const cl = p.clients || {}; const dv = p.devis || {}
              const enRejet = rejetId === p.id
              return React.createElement("tr", { key: p.id },
                React.createElement("td", { style: td }, (cl.prenom ? cl.prenom + " " : "") + (cl.nom || "—")),
                React.createElement("td", { style: td }, (dv.numero || "—") + (dv.montant_total ? " · " + fmt(dv.montant_total) : "")),
                React.createElement("td", { style: td }, p.type_versement === "60" ? "Acompte 60 %" : p.type_versement === "40" ? "Solde 40 %" : p.type_versement),
                React.createElement("td", { style: { ...td, fontWeight: "700", whiteSpace: "nowrap" } }, fmt(p.montant)),
                React.createElement("td", { style: td }, modeLbl(p.mode)),
                React.createElement("td", { style: td }, p.reference || "—"),
                React.createElement("td", { style: td }, p.justificatifSignedUrl
                  ? React.createElement("a", { href: p.justificatifSignedUrl, target: "_blank", rel: "noopener noreferrer", style: { color: "#1a6b38", fontWeight: "600" } }, "Voir")
                  : "—"),
                React.createElement("td", { style: { ...td, whiteSpace: "nowrap" } }, p.created_at ? new Date(p.created_at).toLocaleDateString("fr-FR") : "—"),
                React.createElement("td", { style: td }, badge(p.statut), p.verif_note ? React.createElement("div", { style: { fontSize: "10px", color: "#991b1b", marginTop: "4px" } }, "Motif : " + p.verif_note) : null),
                canWrite ? React.createElement("td", { style: td },
                  p.statut !== "declare"
                    ? React.createElement("span", { style: { color: "#aaa", fontSize: "11px" } }, "—")
                    : enRejet
                      ? React.createElement("div", { style: { display: "flex", flexDirection: "column", gap: "6px", minWidth: "180px" } },
                        React.createElement("input", { value: motif, onChange: (e) => setMotif(e.target.value), placeholder: "Motif du rejet", style: { padding: "6px 8px", border: "1px solid #e0ddd6", borderRadius: "6px", fontSize: "12px" } }),
                        React.createElement("div", { style: { display: "flex", gap: "6px" } },
                          React.createElement("button", { disabled: busyId === p.id, onClick: () => valider(p.id, "rejeter", motif), style: btn("#991b1b", "#fff") }, "Confirmer le rejet"),
                          React.createElement("button", { onClick: () => { setRejetId(null); setMotif("") }, style: btn("#fff", "#555") }, "Annuler")))
                      : React.createElement("div", { style: { display: "flex", gap: "6px" } },
                        React.createElement("button", { disabled: busyId === p.id, onClick: () => valider(p.id, "confirmer"), style: btn("#0a2e1a", "#d4a920") }, busyId === p.id ? "..." : "Confirmer"),
                        React.createElement("button", { disabled: busyId === p.id, onClick: () => { setRejetId(p.id); setMotif("") }, style: btn("#fff", "#991b1b") }, "Rejeter")))
                  : null)
            })))))
}

// ---- Onglet Recrutement : candidatures reçues + gestion des offres ----
const OFFRE_VIDE = {
  titre: "", pourquoi_postuler: "", description: "", profil: "", futur_employeur: "",
  contrat: "", temps_travail: "", lieu: "", avantages: "", deplacements: "",
  salaire_min: "", salaire_max: "", salaire_devise: "FCFA", salaire_periode: "mois", salaire_visible: true,
  est_stage: false, stage_duree: "", stage_gratifie: false, stage_montant: "", stage_profil: "",
}
function SectionRecrutement({ canWrite }) {
  const [data, setData] = useState({ candidatures: [], offres: [] })
  const [loading, setLoading] = useState(true)
  const [showOffre, setShowOffre] = useState(false)
  const [editId, setEditId] = useState(null)
  const [offreForm, setOffreForm] = useState(OFFRE_VIDE)

  async function authHeaders() {
    const { data: { session } } = await supabase.auth.getSession()
    return { "Content-Type": "application/json", "Authorization": "Bearer " + (session?.access_token || "") }
  }
  async function charger() {
    setLoading(true)
    try {
      const res = await fetch("/api/recrutement", { headers: await authHeaders() })
      const d = await res.json()
      if (res.ok) setData({ candidatures: d.candidatures || [], offres: d.offres || [] })
    } catch (e) {}
    setLoading(false)
  }
  useEffect(function () { charger() }, [])

  async function post(body) {
    const res = await fetch("/api/recrutement", { method: "POST", headers: await authHeaders(), body: JSON.stringify(body) })
    if (!res.ok) throw await res.json().catch(function () { return {} })
    return res.json()
  }
  async function setStatut(id, statut) {
    setData(function (p) { return Object.assign({}, p, { candidatures: p.candidatures.map(function (c) { return c.id === id ? Object.assign({}, c, { statut: statut }) : c }) }) })
    try { await post({ action: "set_candidature_statut", id: id, statut: statut }) } catch (e) { charger() }
  }
  async function voirCv(path) {
    try { const d = await post({ action: "cv_url", path: path }); window.open(d.url, "_blank") } catch (e) { alert("CV indisponible") }
  }
  async function supprimerCand(id) {
    if (!window.confirm("Supprimer cette candidature ?")) return
    try { await post({ action: "del_candidature", id: id }); setData(function (p) { return Object.assign({}, p, { candidatures: p.candidatures.filter(function (c) { return c.id !== id }) }) }) } catch (e) { alert("Échec de la suppression") }
  }
  function majOffre(champ, val) { setOffreForm(function (p) { const o = Object.assign({}, p); o[champ] = val; return o }) }
  function ouvrirNouvelleOffre() { setEditId(null); setOffreForm(OFFRE_VIDE); setShowOffre(true) }
  function modifierOffre(o) {
    setEditId(o.id)
    setOffreForm({
      titre: o.titre || "", pourquoi_postuler: o.pourquoi_postuler || "", description: o.description || "", profil: o.profil || "", futur_employeur: o.futur_employeur || "",
      contrat: o.contrat || "", temps_travail: o.temps_travail || "", lieu: o.lieu || "", avantages: o.avantages || "", deplacements: o.deplacements || "",
      salaire_min: o.salaire_min == null ? "" : o.salaire_min, salaire_max: o.salaire_max == null ? "" : o.salaire_max,
      salaire_devise: o.salaire_devise || "FCFA", salaire_periode: o.salaire_periode || "mois", salaire_visible: o.salaire_visible !== false,
      est_stage: !!o.est_stage, stage_duree: o.stage_duree || "", stage_gratifie: !!o.stage_gratifie, stage_montant: o.stage_montant == null ? "" : o.stage_montant, stage_profil: o.stage_profil || "",
    })
    setShowOffre(true)
  }
  function annulerOffre() { setShowOffre(false); setEditId(null); setOffreForm(OFFRE_VIDE) }
  async function enregistrerOffre() {
    if (!offreForm.titre.trim()) { alert("Le titre est obligatoire."); return }
    const body = editId ? Object.assign({ action: "update_offre", id: editId }, offreForm) : Object.assign({ action: "add_offre" }, offreForm)
    try { await post(body); annulerOffre(); charger() } catch (e) { alert("Échec : " + (e.error || "")) }
  }
  async function toggleOffre(o) {
    try { await post({ action: "toggle_offre", id: o.id, actif: !o.actif }); charger() } catch (e) { alert("Échec") }
  }
  async function supprimerOffre(id) {
    if (!window.confirm("Supprimer cette offre ?")) return
    try { await post({ action: "del_offre", id: id }); charger() } catch (e) { alert("Échec") }
  }

  const STATUTS = [["nouveau", "Nouveau"], ["rappeler", "À rappeler"], ["entretien", "Entretien"], ["retenu", "Retenu"], ["ecarte", "Écarté"]]
  const ST_COLOR = { nouveau: "#1e40af", rappeler: "#92400e", entretien: "#6b21a8", retenu: "#065f46", ecarte: "#991b1b" }
  function offreTitre(id) { const o = data.offres.find(function (x) { return x.id === id }); return o ? o.titre : "Candidature spontanée" }
  function waLink(tel) { let n = String(tel || "").replace(/\D/g, ""); if (!n) return null; if (!n.startsWith("229")) n = "229" + n; return "https://wa.me/" + n }
  function fmtDate(d) { try { return new Date(d).toLocaleDateString("fr-FR") } catch (e) { return "" } }
  const inp = { width: "100%", padding: "9px 11px", fontSize: "13px", border: "1px solid #d1d5db", borderRadius: "7px", fontFamily: "inherit", boxSizing: "border-box" }
  const lbl = { fontSize: "11px", fontWeight: 700, color: "#555", marginBottom: "4px" }
  const ta = Object.assign({}, inp, { resize: "vertical" })

  if (loading) return <div style={{ padding: "40px", color: "#888" }}>Chargement…</div>

  return (
    <div>
      <h2 style={{ fontSize: "20px", fontWeight: 700, color: "#0a2e1a", marginBottom: "4px" }}>Recrutement</h2>
      <p style={{ fontSize: "13px", color: "#888", marginBottom: "24px" }}>{data.candidatures.length} candidature(s) · {data.offres.filter(function (o) { return o.actif }).length} offre(s) active(s)</p>

      <div style={{ marginBottom: "36px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px" }}>
          <h3 style={{ fontSize: "15px", fontWeight: 700, color: "#0a2e1a" }}>Offres d'emploi</h3>
          {canWrite && <button onClick={function () { showOffre ? annulerOffre() : ouvrirNouvelleOffre() }} style={{ backgroundColor: "#0a2e1a", color: "#d4a920", border: "none", borderRadius: "6px", padding: "8px 16px", fontSize: "12px", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{showOffre ? "Annuler" : "+ Nouvelle offre"}</button>}
        </div>
        {showOffre && (
          <div style={{ backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "10px", padding: "20px", marginBottom: "16px", display: "grid", gap: "12px" }}>
            <div style={{ fontSize: "13px", fontWeight: 700, color: "#6b21a8" }}>{editId ? "Modifier l'offre" : "Nouvelle offre"}</div>

            <div><div style={lbl}>Titre du poste *</div><input value={offreForm.titre} onChange={function (e) { majOffre("titre", e.target.value) }} style={inp} /></div>
            <div><div style={lbl}>1. Pourquoi postuler (une accroche par ligne)</div><textarea value={offreForm.pourquoi_postuler} onChange={function (e) { majOffre("pourquoi_postuler", e.target.value) }} rows={4} style={ta} /></div>
            <div><div style={lbl}>2. Vos missions (intro puis une mission par ligne ; commencez une ligne par « - » pour une puce)</div><textarea value={offreForm.description} onChange={function (e) { majOffre("description", e.target.value) }} rows={5} style={ta} /></div>
            <div><div style={lbl}>3. Votre profil</div><textarea value={offreForm.profil} onChange={function (e) { majOffre("profil", e.target.value) }} rows={4} style={ta} /></div>
            <div><div style={lbl}>4. Votre futur employeur</div><textarea value={offreForm.futur_employeur} onChange={function (e) { majOffre("futur_employeur", e.target.value) }} rows={4} style={ta} /></div>

            <div style={{ fontSize: "12px", fontWeight: 700, color: "#0a2e1a", borderTop: "1px solid #eee", paddingTop: "10px" }}>5. En résumé</div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
              <div><div style={lbl}>Contrat (ex : CDI)</div><input value={offreForm.contrat} onChange={function (e) { majOffre("contrat", e.target.value) }} style={inp} /></div>
              <div><div style={lbl}>Temps de travail</div><input placeholder="Ex : Temps plein" value={offreForm.temps_travail} onChange={function (e) { majOffre("temps_travail", e.target.value) }} style={inp} /></div>
            </div>
            <div><div style={lbl}>Lieu</div><input value={offreForm.lieu} onChange={function (e) { majOffre("lieu", e.target.value) }} style={inp} /></div>
            <div>
              <div style={lbl}>Rémunération (laisser vide si « selon profil »)</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 90px 90px", gap: "8px" }}>
                <input type="number" placeholder="Min" value={offreForm.salaire_min} onChange={function (e) { majOffre("salaire_min", e.target.value) }} style={inp} />
                <input type="number" placeholder="Max" value={offreForm.salaire_max} onChange={function (e) { majOffre("salaire_max", e.target.value) }} style={inp} />
                <select value={offreForm.salaire_devise} onChange={function (e) { majOffre("salaire_devise", e.target.value) }} style={inp}><option>FCFA</option><option>EUR</option><option>USD</option></select>
                <select value={offreForm.salaire_periode} onChange={function (e) { majOffre("salaire_periode", e.target.value) }} style={inp}><option value="mois">/mois</option><option value="an">/an</option></select>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#555", marginTop: "8px" }}>
                <input type="checkbox" checked={offreForm.salaire_visible === false} onChange={function (e) { majOffre("salaire_visible", !e.target.checked) }} /> Masquer le salaire (afficher « selon profil »)
              </label>
            </div>
            <div><div style={lbl}>Avantages</div><input placeholder="Ex : véhicule, téléphone, prime" value={offreForm.avantages} onChange={function (e) { majOffre("avantages", e.target.value) }} style={inp} /></div>
            <div><div style={lbl}>Déplacements</div><input placeholder="Ex : Cotonou et environs" value={offreForm.deplacements} onChange={function (e) { majOffre("deplacements", e.target.value) }} style={inp} /></div>

            <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", color: "#0a2e1a", fontWeight: 600 }}>
              <input type="checkbox" checked={offreForm.est_stage} onChange={function (e) { majOffre("est_stage", e.target.checked) }} /> C'est un stage
            </label>
            {offreForm.est_stage && (
              <div style={{ display: "grid", gap: "10px", paddingLeft: "12px", borderLeft: "2px solid #e9d5ff" }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                  <div><div style={lbl}>Durée du stage</div><input placeholder="Ex : 3 mois" value={offreForm.stage_duree} onChange={function (e) { majOffre("stage_duree", e.target.value) }} style={inp} /></div>
                  <div><div style={lbl}>Montant gratification (FCFA)</div><input type="number" value={offreForm.stage_montant} onChange={function (e) { majOffre("stage_montant", e.target.value) }} style={inp} /></div>
                </div>
                <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", color: "#555" }}>
                  <input type="checkbox" checked={offreForm.stage_gratifie} onChange={function (e) { majOffre("stage_gratifie", e.target.checked) }} /> Stage gratifié
                </label>
                <div><div style={lbl}>Profil recherché (stage)</div><input value={offreForm.stage_profil} onChange={function (e) { majOffre("stage_profil", e.target.value) }} style={inp} /></div>
              </div>
            )}

            <button onClick={enregistrerOffre} style={{ backgroundColor: "#d4a920", color: "#0a2e1a", border: "none", borderRadius: "7px", padding: "10px", fontSize: "13px", fontWeight: 700, cursor: "pointer", fontFamily: "inherit" }}>{editId ? "Enregistrer les modifications" : "Publier l'offre"}</button>
          </div>
        )}
        {data.offres.length === 0 ? <div style={{ fontSize: "13px", color: "#888" }}>Aucune offre.</div> :
          data.offres.map(function (o) {
            return (
              <div key={o.id} style={{ display: "flex", alignItems: "center", gap: "12px", padding: "10px 14px", backgroundColor: "#fff", border: "1px solid #e8e6e0", borderRadius: "8px", marginBottom: "8px" }}>
                <span style={{ flex: 1, fontSize: "13px", fontWeight: 600, color: o.actif ? "#0a2e1a" : "#aaa" }}>{o.titre}{o.lieu ? " · " + o.lieu : ""}</span>
                <span style={{ fontSize: "10px", fontWeight: 700, color: o.actif ? "#065f46" : "#991b1b", backgroundColor: o.actif ? "#ecfdf5" : "#fef2f2", padding: "3px 8px", borderRadius: "20px" }}>{o.actif ? "Active" : "Fermée"}</span>
                {canWrite && <button onClick={function () { modifierOffre(o) }} style={{ background: "#faf5ff", border: "1px solid #e9d5ff", color: "#6b21a8", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>✏️ Modifier</button>}
                {canWrite && <button onClick={function () { toggleOffre(o) }} style={{ background: "none", border: "1px solid #ccc", color: "#555", borderRadius: "6px", padding: "4px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>{o.actif ? "Fermer" : "Rouvrir"}</button>}
                {canWrite && <button onClick={function () { supprimerOffre(o.id) }} style={{ background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "4px 8px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>🗑</button>}
              </div>
            )
          })
        }
      </div>

      <h3 style={{ fontSize: "15px", fontWeight: 700, color: "#0a2e1a", marginBottom: "12px" }}>Candidatures</h3>
      {data.candidatures.length === 0 ? <div style={{ fontSize: "13px", color: "#888" }}>Aucune candidature pour le moment.</div> :
        <div style={{ display: "grid", gap: "12px" }}>
          {data.candidatures.map(function (c) {
            const wa = waLink(c.telephone)
            return (
              <div key={c.id} style={{ backgroundColor: "#fff", border: "1px solid #e8e6e0", borderLeft: "3px solid " + (ST_COLOR[c.statut] || "#ccc"), borderRadius: "10px", padding: "16px 18px" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", marginBottom: "8px" }}>
                  <div>
                    <div style={{ fontSize: "15px", fontWeight: 700, color: "#0a2e1a" }}>{c.nom}</div>
                    <div style={{ fontSize: "11px", color: "#888" }}>{offreTitre(c.offre_id)} · {fmtDate(c.created_at)}</div>
                  </div>
                  <select value={c.statut} disabled={!canWrite} onChange={function (e) { setStatut(c.id, e.target.value) }} style={Object.assign({}, inp, { width: "auto", fontWeight: 700, color: ST_COLOR[c.statut] || "#333" })}>
                    {STATUTS.map(function (s) { return <option key={s[0]} value={s[0]}>{s[1]}</option> })}
                  </select>
                </div>
                <div style={{ display: "flex", gap: "16px", flexWrap: "wrap", fontSize: "12px", color: "#444", marginBottom: c.motivation ? "8px" : 0 }}>
                  {wa ? <a href={wa} target="_blank" rel="noopener noreferrer" style={{ color: "#065f46", fontWeight: 700, textDecoration: "none" }}>📱 {c.telephone} (WhatsApp)</a> : <span>📱 {c.telephone || "-"}</span>}
                  {c.email && <span>✉️ {c.email}</span>}
                  {c.ville && <span>📍 {c.ville}</span>}
                  {c.experience && <span>💼 {c.experience}</span>}
                </div>
                {c.motivation && <div style={{ fontSize: "13px", color: "#333", lineHeight: 1.6, backgroundColor: "#faf9f6", borderRadius: "6px", padding: "10px 12px", marginBottom: "8px" }}>{c.motivation}</div>}
                <div style={{ display: "flex", gap: "8px" }}>
                  {c.cv_path && <button onClick={function () { voirCv(c.cv_path) }} style={{ background: "#faf5ff", border: "1px solid #e9d5ff", color: "#6b21a8", borderRadius: "6px", padding: "5px 12px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit", fontWeight: 600 }}>📄 Voir le CV</button>}
                  {canWrite && <button onClick={function () { supprimerCand(c.id) }} style={{ background: "none", border: "1px solid #fecaca", color: "#991b1b", borderRadius: "6px", padding: "5px 10px", fontSize: "11px", cursor: "pointer", fontFamily: "inherit" }}>🗑 Supprimer</button>}
                </div>
              </div>
            )
          })}
        </div>
      }
    </div>
  )
}