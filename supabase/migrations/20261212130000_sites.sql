-- Phase 2 — Établissements / sites d'un client (entités de premier rang).
-- ADDITIF : nouvelle table seule. Aucune table ni colonne existante modifiée,
-- aucune policy existante touchée. Un client (clients.id) peut avoir plusieurs
-- sites. Accès back-office via service role (RLS contournée côté serveur) ;
-- policies admin alignées sur celles de "clients" (is_active_admin / is_admin).

CREATE TABLE IF NOT EXISTS "public"."sites" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "nom" "text" NOT NULL,
    "type_site" "text",
    "adresse" "text",
    "ville" "text",
    "superficie" numeric,
    "contact_nom" "text",
    "contact_tel" "text",
    "infos" "text",
    "statut" "text" DEFAULT 'actif' NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "sites_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sites_statut_check" CHECK ("statut" = ANY (ARRAY['actif'::"text", 'inactif'::"text", 'archive'::"text"])),
    CONSTRAINT "sites_client_id_fkey" FOREIGN KEY ("client_id")
        REFERENCES "public"."clients"("id") ON DELETE CASCADE
);

ALTER TABLE "public"."sites" OWNER TO "postgres";

CREATE INDEX IF NOT EXISTS "idx_sites_client_id" ON "public"."sites" USING "btree" ("client_id");

-- Grants Supabase standards (RLS reste la barrière pour anon/authenticated ;
-- service_role contourne la RLS, comme pour les autres tables du back-office).
GRANT ALL ON TABLE "public"."sites" TO "anon";
GRANT ALL ON TABLE "public"."sites" TO "authenticated";
GRANT ALL ON TABLE "public"."sites" TO "service_role";

ALTER TABLE "public"."sites" ENABLE ROW LEVEL SECURITY;

-- Lecture réservée aux admins actifs (admin + lecture), écriture aux admins.
CREATE POLICY "sites_admin_read" ON "public"."sites"
    FOR SELECT USING ("public"."is_active_admin"());
CREATE POLICY "sites_admin_write" ON "public"."sites"
    USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());
