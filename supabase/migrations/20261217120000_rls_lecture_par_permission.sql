-- Durcissement RLS : les LECTURES directes (client navigateur, rôle authenticated)
-- deviennent gouvernées par les permissions fines de admin_acces.permissions, et non
-- plus par le simple fait d'être un compte actif (is_active_admin).
--
-- ORDRE : cette migration DOIT s'appliquer APRÈS 20261216120000 (ajout de la colonne
-- admin_acces.permissions), que la fonction peut_lire() lit.
--
-- INVARIANTS préservés :
--   • Admin : accès complet (toutes lectures).
--   • Lecture : périmètre inchangé (toutes lectures).
--   • Commercial : lecture d'un module UNIQUEMENT si read:<module> accordé ; sinon refus.
--   • Finances : permission distincte (read:finances), non incluse dans la consultation
--     opérationnelle.
--   • service_role (BYPASSRLS) : inchangé — les API service_role gardent leurs propres
--     gardes serveur ; la RLS ne les concerne pas.
--   • Écritures : TOUJOURS is_admin() (inchangé, non touché ici).
--   • Politiques espace client (lecture de ses propres données) : NON touchées.
--
-- Transaction unique (une migration = une transaction) : aucun instant où une table
-- devient lisible par défaut pendant la bascule.

-- ─── Fonction de contrôle de lecture par module ────────────────────────────────
-- Même patron de sécurité que is_active_admin()/is_admin() :
--   SECURITY DEFINER + search_path='' (tout schéma-qualifié) + OWNER postgres.
-- Identité : auth.jwt()->>'email' (comme les fonctions existantes).
-- Pas de SQL dynamique : `module` est une donnée, utilisée comme clé jsonb (aucune
-- injection possible). Pas de récursion : la fonction ne lit que public.admin_acces,
-- dont les politiques ne référencent pas peut_lire (et OWNER=postgres contourne la RLS
-- de admin_acces, non forcée). STABLE.
CREATE OR REPLACE FUNCTION "public"."peut_lire"("module" "text") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.admin_acces a
    where a.email = (auth.jwt() ->> 'email')
      and a.actif = true
      and (
        a.role = 'admin'
        or a.role = 'lecture'
        or coalesce((a.permissions ->> ('read:' || module))::boolean, false)
      )
  );
$$;

ALTER FUNCTION "public"."peut_lire"("text") OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."peut_lire"("text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."peut_lire"("text") TO "anon";
GRANT ALL ON FUNCTION "public"."peut_lire"("text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."peut_lire"("text") TO "service_role";

-- ─── Bascule des politiques SELECT « admin lit tout » → « lit si permission » ───
-- Chaque DROP+CREATE est atomique dans la transaction de migration. On réutilise le
-- nom de politique d'origine pour garder l'inventaire stable et simplifier le rollback.
-- Les autres politiques SELECT (espace client) restent intactes.

-- Module « clients »
DROP POLICY IF EXISTS "clients_admin_read" ON "public"."clients";
CREATE POLICY "clients_admin_read" ON "public"."clients" FOR SELECT USING ("public"."peut_lire"('clients'));

DROP POLICY IF EXISTS "sites_admin_read" ON "public"."sites";
CREATE POLICY "sites_admin_read" ON "public"."sites" FOR SELECT USING ("public"."peut_lire"('clients'));

DROP POLICY IF EXISTS "ci_admin_read" ON "public"."client_interactions";
CREATE POLICY "ci_admin_read" ON "public"."client_interactions" FOR SELECT USING ("public"."peut_lire"('clients'));

DROP POLICY IF EXISTS "csh_admin_read" ON "public"."client_statut_historique";
CREATE POLICY "csh_admin_read" ON "public"."client_statut_historique" FOR SELECT USING ("public"."peut_lire"('clients'));

DROP POLICY IF EXISTS "documents_admin_read" ON "public"."documents";
CREATE POLICY "documents_admin_read" ON "public"."documents" FOR SELECT USING ("public"."peut_lire"('clients'));

-- Module « devis »
DROP POLICY IF EXISTS "devis_admin_read" ON "public"."devis";
CREATE POLICY "devis_admin_read" ON "public"."devis" FOR SELECT USING ("public"."peut_lire"('devis'));

-- Module « contrats »
DROP POLICY IF EXISTS "contrats_read" ON "public"."contrats";
CREATE POLICY "contrats_read" ON "public"."contrats" FOR SELECT USING ("public"."peut_lire"('contrats'));

-- Module « interventions » (interventions + personnel : noms des techniciens affichés
-- dans la vue Exécution ; la gestion RH/Planning reste côté API service_role).
DROP POLICY IF EXISTS "interventions_read" ON "public"."interventions";
CREATE POLICY "interventions_read" ON "public"."interventions" FOR SELECT USING ("public"."peut_lire"('interventions'));

DROP POLICY IF EXISTS "personnel_read" ON "public"."personnel";
CREATE POLICY "personnel_read" ON "public"."personnel" FOR SELECT USING ("public"."peut_lire"('interventions'));

-- Module « rapports »
DROP POLICY IF EXISTS "rapports_visite_read" ON "public"."rapports_visite";
CREATE POLICY "rapports_visite_read" ON "public"."rapports_visite" FOR SELECT USING ("public"."peut_lire"('rapports'));

DROP POLICY IF EXISTS "rapports_intervention_read" ON "public"."rapports_intervention";
CREATE POLICY "rapports_intervention_read" ON "public"."rapports_intervention" FOR SELECT USING ("public"."peut_lire"('rapports'));

DROP POLICY IF EXISTS "fiches_passage_read" ON "public"."fiches_passage";
CREATE POLICY "fiches_passage_read" ON "public"."fiches_passage" FOR SELECT USING ("public"."peut_lire"('rapports'));

DROP POLICY IF EXISTS "certificats_read" ON "public"."certificats";
CREATE POLICY "certificats_read" ON "public"."certificats" FOR SELECT USING ("public"."peut_lire"('rapports'));

-- Module « finances » (permission DISTINCTE de la consultation opérationnelle).
DROP POLICY IF EXISTS "depenses_devis_read" ON "public"."depenses_devis";
CREATE POLICY "depenses_devis_read" ON "public"."depenses_devis" FOR SELECT USING ("public"."peut_lire"('finances'));

DROP POLICY IF EXISTS "depenses_globales_read" ON "public"."depenses_globales";
CREATE POLICY "depenses_globales_read" ON "public"."depenses_globales" FOR SELECT USING ("public"."peut_lire"('finances'));

-- NON modifié (résiduel documenté) : stock_produits, stock_mouvements restent en
-- is_active_admin() (le stock n'est pas un module de permission fin ; faible
-- sensibilité). À basculer vers un futur module « stock » si besoin.
