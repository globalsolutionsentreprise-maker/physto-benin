-- Confidentialité des MONTANTS d'intervention : séparation opérationnel / financier.
-- Les colonnes financières de public.interventions ne doivent PAS être lisibles par un
-- utilisateur disposant seulement de read:interventions (ni par anon). Elles relèvent du
-- périmètre finances.
--
-- La RLS est au niveau LIGNE (peut_lire('interventions') gouverne déjà quelles lignes
-- sont visibles). Pour masquer des COLONNES à certains lecteurs sans casser l'accès
-- opérationnel, on utilise les privilèges COLONNE de PostgreSQL :
--   • on RÉVOQUE le SELECT sur montant_prestataire / montant_du / montant_paye pour
--     anon et authenticated (tout accès DIRECT navigateur, admin/lecture/commercial
--     confondus, ne voit plus ces colonnes) ;
--   • service_role conserve l'accès (les API service_role gardent leurs propres gardes
--     serveur : elles exposent ces montants uniquement via des actions gouvernées par
--     read:finances — cf. get_interventions_finance).
--
-- Les colonnes OPÉRATIONNELLES (statut, dates, personnel_id, personnel_ids, notes, …)
-- restent lisibles selon read:interventions (RLS inchangée).
-- Les ÉCRITURES restent is_admin() (inchangé). Aucune donnée n'est modifiée.
--
-- ORDRE : après 20261217120000 (RLS peut_lire). Doit être déployée AVEC le code (le SPA
-- ne sélectionne plus ces colonnes en direct ; il lit les montants via l'API finances).

-- IMPORTANT : un GRANT SELECT au niveau TABLE couvre toutes les colonnes et rend un
-- REVOKE par colonne inopérant. Il faut donc RÉVOQUER le SELECT table, puis RE-ACCORDER
-- le SELECT uniquement sur les colonnes OPÉRATIONNELLES (les 3 montants sont exclus).
REVOKE SELECT ON "public"."interventions" FROM "anon", "authenticated";

GRANT SELECT (
  "id", "devis_id", "personnel_id", "date_intervention", "heure_debut", "statut",
  "client_nom", "adresse", "notes", "created_at", "type_passage", "personnel_ids",
  "date_facture", "date_paiement", "fiche_token", "fiche_remplie_at", "fiche_draft"
) ON "public"."interventions" TO "authenticated";
-- (anon : aucun SELECT ré-accordé — il n'a pas à lire les interventions ; la RLS le
--  bloquerait de toute façon, mais on ne lui rend pas non plus l'accès aux colonnes.)
-- service_role : inchangé (conserve l'accès complet pour les API finances gardées).
-- Les écritures (INSERT/UPDATE/DELETE, gouvernées par is_admin) ne sont pas touchées.
-- Note : une future colonne ajoutée à interventions ne sera PAS lisible par authenticated
-- tant qu'un GRANT SELECT (colonne) explicite n'est pas ajouté (déni par défaut, voulu).

-- Rollback (documenté, non exécuté) :
--   GRANT SELECT ON public.interventions TO anon, authenticated;
