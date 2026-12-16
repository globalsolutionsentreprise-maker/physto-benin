-- Suivi des boîtes d'appâtage chez des particuliers SANS contrat. Workflow opérationnel
-- complémentaire. ADDITIF (nouvelles tables), ne touche à rien d'existant.
-- ORDRE : après 20261220120000.

-- Fiche de suivi (une par installation ; plusieurs possibles pour un même particulier).
CREATE TABLE IF NOT EXISTS "public"."appatage_suivis" (
  "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL PRIMARY KEY,
  "client_id" "uuid" REFERENCES "public"."clients"("id") ON DELETE SET NULL,  -- lien CRM si le client existe
  "client_nom" "text",
  "telephone" "text",
  "adresse" "text",
  "date_mise_dispo" "date" NOT NULL,
  "nb_boites" integer DEFAULT 0 NOT NULL,
  "numeros_boites" "text",
  "technicien_id" "uuid" REFERENCES "public"."personnel"("id") ON DELETE SET NULL,
  "technicien_nom" "text",
  "observations_initiales" "text",
  "date_inspection" "date",        -- J+15 calculée (modifiable)
  "date_recuperation" "date",      -- J+30 calculée (modifiable)
  "statut" "text" NOT NULL DEFAULT 'en_cours'
    CHECK ("statut" IN ('en_cours','recuperation_partielle','cloture','conserve_client','prolonge')),
  "inspection_faite_at" timestamp with time zone,
  "recuperation_faite_at" timestamp with time zone,
  "nb_boites_recuperees" integer,
  "nb_boites_manquantes" integer,
  "cree_par" "text",
  "created_at" timestamp with time zone DEFAULT "now"(),
  "updated_at" timestamp with time zone DEFAULT "now"()
);
CREATE INDEX IF NOT EXISTS "idx_appatage_statut" ON "public"."appatage_suivis" ("statut");
CREATE INDEX IF NOT EXISTS "idx_appatage_client" ON "public"."appatage_suivis" ("client_id");
CREATE INDEX IF NOT EXISTS "idx_appatage_inspection" ON "public"."appatage_suivis" ("date_inspection");
CREATE INDEX IF NOT EXISTS "idx_appatage_recuperation" ON "public"."appatage_suivis" ("date_recuperation");

-- Historique APPEND-ONLY des actions (inspection, réappro, récupération, prolongation,
-- décision de conservation, report d'échéance) + auteur.
CREATE TABLE IF NOT EXISTS "public"."appatage_evenements" (
  "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL PRIMARY KEY,
  "suivi_id" "uuid" NOT NULL REFERENCES "public"."appatage_suivis"("id") ON DELETE CASCADE,
  "type" "text" NOT NULL
    CHECK ("type" IN ('creation','inspection','reapprovisionnement','recuperation','prolongation','decision_conservation','modif_echeance')),
  "date_reelle" "date",
  "details" "jsonb" DEFAULT '{}'::"jsonb",
  "auteur" "text",
  "created_at" timestamp with time zone DEFAULT "now"()
);
CREATE INDEX IF NOT EXISTS "idx_appatage_evt_suivi" ON "public"."appatage_evenements" ("suivi_id", "created_at" DESC);

ALTER TABLE "public"."appatage_suivis" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."appatage_evenements" ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."appatage_suivis" TO "authenticated", "service_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON "public"."appatage_evenements" TO "authenticated", "service_role";

-- Capacité d'ÉCRITURE opérationnelle (create ou update:appatage). Fonction d'aide RLS :
-- même patron que peut_lire/peut_soumettre (SECURITY DEFINER, search_path=''), EXECUTE
-- accordé à anon/authenticated/service_role (nécessaire à l'évaluation des policies).
CREATE OR REPLACE FUNCTION "public"."peut_ecrire_appatage"() RETURNS boolean
  LANGUAGE "sql" STABLE SECURITY DEFINER SET "search_path" TO ''
  AS $$
  select exists (
    select 1 from public.admin_acces a
    where a.email = (auth.jwt() ->> 'email') and a.actif = true
      and ( a.role = 'admin'
         or coalesce((a.permissions ->> 'create:appatage')::boolean, false)
         or coalesce((a.permissions ->> 'update:appatage')::boolean, false) )
  );
$$;
ALTER FUNCTION "public"."peut_ecrire_appatage"() OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."peut_ecrire_appatage"() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION "public"."peut_ecrire_appatage"() TO "anon", "authenticated", "service_role";

-- Politiques — suivis
CREATE POLICY "appatage_service_all" ON "public"."appatage_suivis" TO "service_role" USING (true) WITH CHECK (true);
CREATE POLICY "appatage_select" ON "public"."appatage_suivis" FOR SELECT TO "authenticated" USING ("public"."peut_lire"('appatage'));
CREATE POLICY "appatage_insert" ON "public"."appatage_suivis" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"() OR "public"."peut_ecrire_appatage"());
CREATE POLICY "appatage_update" ON "public"."appatage_suivis" FOR UPDATE TO "authenticated" USING ("public"."is_admin"() OR "public"."peut_ecrire_appatage"()) WITH CHECK ("public"."is_admin"() OR "public"."peut_ecrire_appatage"());
CREATE POLICY "appatage_delete" ON "public"."appatage_suivis" FOR DELETE TO "authenticated" USING ("public"."is_admin"());

-- Politiques — événements (historique : insert par un écrivain ; modif/suppression = admin)
CREATE POLICY "appatage_evt_service_all" ON "public"."appatage_evenements" TO "service_role" USING (true) WITH CHECK (true);
CREATE POLICY "appatage_evt_select" ON "public"."appatage_evenements" FOR SELECT TO "authenticated" USING ("public"."peut_lire"('appatage'));
CREATE POLICY "appatage_evt_insert" ON "public"."appatage_evenements" FOR INSERT TO "authenticated" WITH CHECK ("public"."is_admin"() OR "public"."peut_ecrire_appatage"());
CREATE POLICY "appatage_evt_update_admin" ON "public"."appatage_evenements" FOR UPDATE TO "authenticated" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());
CREATE POLICY "appatage_evt_delete_admin" ON "public"."appatage_evenements" FOR DELETE TO "authenticated" USING ("public"."is_admin"());

-- Rollback (documenté, non exécuté) :
--   DROP TABLE IF EXISTS public.appatage_evenements; DROP TABLE IF EXISTS public.appatage_suivis;
--   DROP FUNCTION IF EXISTS public.peut_ecrire_appatage();
