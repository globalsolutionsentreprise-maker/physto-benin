-- Rattachement des charges à un technicien PAR IDENTIFIANT (pas de nom en texte libre).
-- Additive, réversible, préserve l'historique (colonnes nullables, aucune donnée touchée,
-- aucune règle de calcul modifiée : personnel_id est une dimension d'imputation optionnelle).
--
-- ORDRE : après 20261217120000. Indépendante des politiques RLS (les depenses_* sont déjà
-- gouvernées par read:finances ; cette colonne hérite de ces politiques).
--
-- Distinction des natures de charge (inchangée, rappelée) :
--   • depenses_devis       = charge imputable à une AFFAIRE/intervention (devis_id).
--   • depenses_globales     = charge GLOBALE (non rattachée à une affaire).
--   • personnel_id (nouveau) = technicien concerné, sur l'une ou l'autre (ex. prime
--     terrain « prestataire », frais de déplacement). Optionnel.

ALTER TABLE "public"."depenses_devis"
  ADD COLUMN IF NOT EXISTS "personnel_id" "uuid"
  REFERENCES "public"."personnel"("id") ON DELETE SET NULL;

ALTER TABLE "public"."depenses_globales"
  ADD COLUMN IF NOT EXISTS "personnel_id" "uuid"
  REFERENCES "public"."personnel"("id") ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS "idx_depenses_devis_personnel" ON "public"."depenses_devis" ("personnel_id") WHERE "personnel_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "idx_depenses_globales_personnel" ON "public"."depenses_globales" ("personnel_id") WHERE "personnel_id" IS NOT NULL;

-- Rollback (documenté, non exécuté) :
--   DROP INDEX IF EXISTS public.idx_depenses_devis_personnel, public.idx_depenses_globales_personnel;
--   ALTER TABLE public.depenses_devis   DROP COLUMN IF EXISTS personnel_id;
--   ALTER TABLE public.depenses_globales DROP COLUMN IF EXISTS personnel_id;
