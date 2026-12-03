-- =============================================================================
-- BASELINE — SCHÉMA COMPLET DU CRM GSE PHYTO-BÉNIN (schéma public)
-- =============================================================================
-- Socle de reconstruction unique. Généré depuis l'état RÉEL de production
-- (supabase db dump --linked) le 2026-12-03, puis vérifié par reconstruction
-- sur base vierge isolée (34 tables, 11 fonctions, triggers, 68 policies RLS,
-- index, contraintes, séquences, GRANT ; diff prod/reconstruit = 0 écart
-- structurel). Les 77 migrations historiques sont conservées, sans modification,
-- dans supabase/migrations_archive/ (jamais rejouées : tout est inclus ici).
--
-- Pour reconstruire une base vierge : `supabase db reset` applique CE fichier.
-- NE PAS pousser cette baseline vers la prod (son historique contient déjà les
-- 77 migrations). Voir docs/DR-reconstruction.md.
-- =============================================================================



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE EXTENSION IF NOT EXISTS "pg_stat_statements" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "pgcrypto" WITH SCHEMA "extensions";






CREATE EXTENSION IF NOT EXISTS "supabase_vault" WITH SCHEMA "vault";






CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA "extensions";






CREATE OR REPLACE FUNCTION "public"."documents_set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end $$;


ALTER FUNCTION "public"."documents_set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_attestation_numero"() RETURNS "text"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  annee TEXT := TO_CHAR(NOW(), 'YYYY');
  seq INT;
  numero TEXT;
BEGIN
  SELECT COUNT(*) + 1 INTO seq
  FROM attestations
  WHERE EXTRACT(YEAR FROM generated_at) = EXTRACT(YEAR FROM NOW());
  numero := 'ATT-GSE-' || annee || '-' || LPAD(seq::TEXT, 4, '0');
  RETURN numero;
END;
$$;


ALTER FUNCTION "public"."generate_attestation_numero"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_certificat_numero"("cert_type" "text") RETURNS "text"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  prefix text;
  next_num integer;
BEGIN
  prefix := CASE
    WHEN cert_type = 'desinsect' THEN 'CERT-DES'
    WHEN cert_type = 'double'    THEN 'CERT-DBL'
    ELSE                              'CERT-RAT'
  END;
  SELECT COALESCE(COUNT(*), 0) + 1 INTO next_num FROM certificats WHERE type = cert_type;
  RETURN prefix || '-' || TO_CHAR(now(), 'YYYY') || '-' || LPAD(next_num::text, 4, '0');
END;
$$;


ALTER FUNCTION "public"."generate_certificat_numero"("cert_type" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_devis_numero"() RETURNS "text"
    LANGUAGE "sql"
    AS $$
  SELECT 'DEV-GSE-' || EXTRACT(YEAR FROM now())::int::text || '-' ||
         upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
$$;


ALTER FUNCTION "public"."generate_devis_numero"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."generate_fiche_numero"() RETURNS "text"
    LANGUAGE "plpgsql"
    AS $$
DECLARE
  next_num integer;
BEGIN
  SELECT COALESCE(COUNT(*), 0) + 1 INTO next_num FROM fiches_passage;
  RETURN 'FP-GSE-' || TO_CHAR(now(), 'YYYY') || '-' || LPAD(next_num::text, 4, '0');
END;
$$;


ALTER FUNCTION "public"."generate_fiche_numero"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_active_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.admin_acces
    where email = (auth.jwt() ->> 'email')
      and actif = true
  );
$$;


ALTER FUNCTION "public"."is_active_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1 from public.admin_acces
    where email = (auth.jwt() ->> 'email')
      and actif = true
      and role = 'admin'
  );
$$;


ALTER FUNCTION "public"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rpc_add_client_devis"("p_client" "jsonb", "p_devis" "jsonb", "p_lead_id" "uuid" DEFAULT NULL::"uuid", "p_offre_bienvenue" boolean DEFAULT false) RETURNS "uuid"
    LANGUAGE "plpgsql"
    AS $$
declare v_client_id uuid; v_devis_id uuid;
begin
  insert into public.clients (nom, prenom, email, telephone, ifu, rccm)
  values (p_client->>'nom', p_client->>'prenom', p_client->>'email',
          p_client->>'telephone', p_client->>'ifu', p_client->>'rccm')
  returning id into v_client_id;

  insert into public.devis (
    client_id, numero, prestation, description, montant_net, montant_total,
    statut, crm_statut, provenance, zone, categorie, motif_echec, paiements_recus,
    date_contact, attestation_crm, date_facture_crm, montant_facture_crm, type_crm,
    duree_contrat_mois, frequence_intervention, date_debut_contrat, remise_bienvenue
  ) values (
    v_client_id,
    p_devis->>'numero',
    coalesce(nullif(p_devis->>'prestation',''), '—'),
    p_devis->>'description',
    coalesce((p_devis->>'montant_net')::numeric, 0),
    coalesce((p_devis->>'montant_total')::numeric, 0),
    'brouillon',
    p_devis->>'crm_statut', p_devis->>'provenance', p_devis->>'zone',
    p_devis->>'categorie', p_devis->>'motif_echec',
    coalesce((p_devis->>'paiements_recus')::numeric, 0),
    (p_devis->>'date_contact')::date, p_devis->>'attestation_crm',
    (p_devis->>'date_facture_crm')::date,
    coalesce((p_devis->>'montant_facture_crm')::numeric, 0),
    p_devis->>'type_crm',
    coalesce((p_devis->>'duree_contrat_mois')::int, 12),
    p_devis->>'frequence_intervention',
    (p_devis->>'date_debut_contrat')::date,
    case when p_offre_bienvenue then 5 else null end
  )
  returning id into v_devis_id;

  if p_lead_id is not null and p_offre_bienvenue then
    update public.leads set traite = true where id = p_lead_id;
  end if;

  return v_devis_id;
end $$;


ALTER FUNCTION "public"."rpc_add_client_devis"("p_client" "jsonb", "p_devis" "jsonb", "p_lead_id" "uuid", "p_offre_bienvenue" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rpc_delete_client"("p_client_id" "uuid") RETURNS "void"
    LANGUAGE "plpgsql"
    AS $$
begin
  if exists (
    select 1 from public.attestations a
    join public.devis d on d.id = a.devis_id
    where d.client_id = p_client_id
  ) then
    raise exception 'CLIENT_HAS_ATTESTATIONS' using errcode = '23503';
  end if;

  delete from public.devis   where client_id = p_client_id;  -- cascades/set null gérés par les FK
  delete from public.clients where id = p_client_id;
end $$;


ALTER FUNCTION "public"."rpc_delete_client"("p_client_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rpc_replace_planning"("p_devis_id" "uuid", "p_rows" "jsonb") RETURNS integer
    LANGUAGE "plpgsql"
    AS $$
declare n integer;
begin
  -- Sérialise les régénérations concurrentes du même contrat (anti-doublon).
  perform pg_advisory_xact_lock(hashtext(p_devis_id::text));

  delete from public.interventions
    where devis_id = p_devis_id and statut = 'planifiee';

  insert into public.interventions
    (devis_id, date_intervention, statut, client_nom, adresse, notes, type_passage, montant_du)
  select p_devis_id,
         (r->>'date_intervention')::date,
         'planifiee',
         r->>'client_nom', r->>'adresse', r->>'notes', r->>'type_passage',
         coalesce((r->>'montant_du')::numeric, 0)
  from jsonb_array_elements(p_rows) as r;

  get diagnostics n = row_count;
  return n;
end $$;


ALTER FUNCTION "public"."rpc_replace_planning"("p_devis_id" "uuid", "p_rows" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."update_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;


ALTER FUNCTION "public"."update_updated_at"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."admin_acces" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "nom" "text" NOT NULL,
    "role" "text" DEFAULT 'lecture'::"text",
    "actif" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "admin_acces_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'lecture'::"text", 'commercial'::"text"])))
);


ALTER TABLE "public"."admin_acces" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."admin_journal" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_email" "text" NOT NULL,
    "user_nom" "text",
    "action" "text" NOT NULL,
    "details" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "devis_id" "uuid"
);


ALTER TABLE "public"."admin_journal" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."articles" (
    "id" bigint NOT NULL,
    "categorie" "text" NOT NULL,
    "titre" "text" NOT NULL,
    "resume" "text" NOT NULL,
    "contenu" "text",
    "date" "text" NOT NULL,
    "lecture" "text" DEFAULT '5 min'::"text",
    "vedette" boolean DEFAULT false,
    "actif" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."articles" OWNER TO "postgres";


ALTER TABLE "public"."articles" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."articles_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE SEQUENCE IF NOT EXISTS "public"."attestation_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."attestation_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."attestations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "client_id" "uuid",
    "numero" "text" NOT NULL,
    "prestation" "text" NOT NULL,
    "montant_total" numeric(12,2),
    "date_traitement" "date",
    "technicien" "text" DEFAULT 'Équipe GSE'::"text",
    "pdf_url" "text",
    "generated_at" timestamp with time zone DEFAULT "now"(),
    "numero_unique" "text",
    "lieu_intervention" "text",
    "superficie_m2" numeric,
    "produits_utilises" "text",
    "zones_traitees" "text",
    "responsable_nom" "text" DEFAULT 'Direction GSE'::"text",
    "responsable_titre" "text" DEFAULT 'Directeur General'::"text",
    "qr_token" "text" DEFAULT ("gen_random_uuid"())::"text",
    "statut" "text" DEFAULT 'valide'::"text",
    "email_envoye" boolean DEFAULT false,
    "email_envoye_at" timestamp with time zone
);


ALTER TABLE "public"."attestations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."candidatures" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "offre_id" "uuid",
    "nom" "text" NOT NULL,
    "telephone" "text",
    "email" "text",
    "ville" "text",
    "experience" "text",
    "motivation" "text",
    "cv_path" "text",
    "statut" "text" DEFAULT 'nouveau'::"text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."candidatures" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."certificats" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "numero_unique" "text" NOT NULL,
    "devis_id" "uuid",
    "client_id" "uuid",
    "type" "text" NOT NULL,
    "envoye" boolean DEFAULT false,
    "envoye_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "form_data" "jsonb",
    "intervention_id" "uuid",
    CONSTRAINT "certificats_type_check" CHECK (("type" = ANY (ARRAY['desinsect'::"text", 'derat'::"text", 'double'::"text"])))
);


ALTER TABLE "public"."certificats" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."charges_fixes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "libelle" "text" NOT NULL,
    "montant_mensuel" numeric DEFAULT 0 NOT NULL,
    "date_debut" "date" DEFAULT CURRENT_DATE NOT NULL,
    "actif" boolean DEFAULT true NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "date_fin" "date"
);


ALTER TABLE "public"."charges_fixes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chiffres" (
    "id" bigint NOT NULL,
    "valeur" "text" NOT NULL,
    "label" "text" NOT NULL,
    "ordre" integer DEFAULT 0
);


ALTER TABLE "public"."chiffres" OWNER TO "postgres";


ALTER TABLE "public"."chiffres" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."chiffres_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid",
    "nom" "text" NOT NULL,
    "prenom" "text",
    "email" "text",
    "telephone" "text",
    "entreprise" "text",
    "adresse" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "ifu" "text",
    "rccm" "text",
    "bilingue" boolean DEFAULT false NOT NULL,
    "type_client" "text"
);


ALTER TABLE "public"."clients" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."contenus" (
    "id" bigint NOT NULL,
    "page" "text" NOT NULL,
    "section" "text" NOT NULL,
    "cle" "text" NOT NULL,
    "valeur" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."contenus" OWNER TO "postgres";


ALTER TABLE "public"."contenus" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."contenus_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."contrats" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid" NOT NULL,
    "client_id" "uuid",
    "reference" "text" NOT NULL,
    "annee" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "params" "jsonb",
    "date_generation" "date"
);


ALTER TABLE "public"."contrats" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."depenses_devis" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "libelle" "text",
    "montant" integer DEFAULT 0,
    "categorie" "text" DEFAULT 'autre'::"text",
    "date" "date",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."depenses_devis" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."depenses_globales" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "libelle" "text" NOT NULL,
    "montant" numeric DEFAULT 0 NOT NULL,
    "date" "date",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "categorie" "text" DEFAULT 'autre'::"text"
);


ALTER TABLE "public"."depenses_globales" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."devis" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid",
    "numero" "text" NOT NULL,
    "prestation" "text" NOT NULL,
    "description" "text",
    "montant_total" numeric(12,2) NOT NULL,
    "statut" "text" DEFAULT 'brouillon'::"text" NOT NULL,
    "notes_modification" "text",
    "pdf_url" "text",
    "date_envoi" timestamp with time zone,
    "date_acceptation" timestamp with time zone,
    "date_livraison" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "updated_at" timestamp with time zone DEFAULT "now"(),
    "montant_net" numeric(12,2),
    "pct_acompte" integer DEFAULT 60 NOT NULL,
    "conditions_paiement" "text",
    "superficie" numeric,
    "prix_m2" numeric,
    "crm_statut" "text",
    "provenance" "text" DEFAULT '—'::"text",
    "zone" "text" DEFAULT '—'::"text",
    "categorie" "text" DEFAULT 'Particulier'::"text",
    "motif_echec" "text" DEFAULT '—'::"text",
    "paiements_recus" numeric DEFAULT 0,
    "depenses_client" numeric DEFAULT 0,
    "date_contact" "date",
    "attestation_crm" "text" DEFAULT 'non'::"text",
    "date_facture_crm" "date",
    "montant_facture_crm" numeric DEFAULT 0,
    "type_crm" "text" DEFAULT 'ponctuel'::"text",
    "duree_contrat_mois" integer DEFAULT 12,
    "frequence_intervention" "text" DEFAULT 'trimestrielle'::"text",
    "date_debut_contrat" "date",
    "parcours" "jsonb" DEFAULT '{}'::"jsonb",
    "montant_brut" numeric DEFAULT 0,
    "remise" numeric DEFAULT 0,
    "remise_type" "text" DEFAULT 'pct'::"text",
    "prix_par_prestation" "jsonb",
    "remise_bienvenue" integer DEFAULT 0,
    "superficie_par_prestation" "jsonb",
    "lignes" "jsonb",
    "etape" "text",
    "etablissement_nom" "text",
    "etablissement_ifu" "text",
    "etablissement_rccm" "text",
    "etablissement_adresse" "text",
    CONSTRAINT "devis_statut_check" CHECK (("statut" = ANY (ARRAY['brouillon'::"text", 'envoye'::"text", 'accepte'::"text", 'modification_demandee'::"text", 'en_cours'::"text", 'termine'::"text", 'annule'::"text"])))
);


ALTER TABLE "public"."devis" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."devis_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."devis_seq" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."documents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "categorie" "text" NOT NULL,
    "titre" "text" NOT NULL,
    "date_document" "date",
    "reference" "text",
    "description" "text",
    "statut" "text" DEFAULT 'brouillon'::"text" NOT NULL,
    "storage_path" "text" NOT NULL,
    "nom_fichier" "text",
    "mime_type" "text",
    "taille_bytes" integer,
    "devis_id" "uuid",
    "intervention_id" "uuid",
    "created_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "published_at" timestamp with time zone,
    "archived_at" timestamp with time zone,
    CONSTRAINT "documents_categorie_check" CHECK (("categorie" = ANY (ARRAY['facture'::"text", 'rapport_intervention'::"text", 'fiche_technique'::"text", 'fiche_controle'::"text", 'attestation'::"text", 'contrat'::"text", 'devis'::"text", 'autre'::"text"]))),
    CONSTRAINT "documents_statut_check" CHECK (("statut" = ANY (ARRAY['brouillon'::"text", 'publie'::"text", 'archive'::"text"])))
);


ALTER TABLE "public"."documents" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."equipe" (
    "id" bigint NOT NULL,
    "init" "text" NOT NULL,
    "nom" "text" NOT NULL,
    "role" "text" NOT NULL,
    "description" "text" NOT NULL,
    "ordre" integer DEFAULT 0,
    "actif" boolean DEFAULT true
);


ALTER TABLE "public"."equipe" OWNER TO "postgres";


ALTER TABLE "public"."equipe" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."equipe_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."fiches_passage" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "numero_unique" "text" NOT NULL,
    "client_id" "uuid",
    "type_passage" "text",
    "prestations" "jsonb" DEFAULT '[]'::"jsonb",
    "autres_prestation" "text",
    "lieu_prestation" "text",
    "nuisibles" "jsonb" DEFAULT '[]'::"jsonb",
    "autres_nuisible" "text",
    "produits" "jsonb" DEFAULT '{}'::"jsonb",
    "duree_debut" "text",
    "duree_fin" "text",
    "remarques" "text",
    "date_passage" "date" DEFAULT CURRENT_DATE,
    "superviseur_nom" "text",
    "superviseur_contact" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "envoye" boolean DEFAULT false,
    "envoye_at" timestamp with time zone,
    "devis_id" "uuid",
    "intervention_id" "uuid",
    "medias" "jsonb" DEFAULT '[]'::"jsonb",
    "rempli_par" "text",
    "controle_data" "jsonb",
    "date_fin_passage" "date",
    "client_signataire" "text",
    "signature_client_data_url" "text",
    "signature_tech_data_url" "text",
    "journees" "jsonb" DEFAULT '[]'::"jsonb",
    "album_token" "text" DEFAULT "replace"(("gen_random_uuid"())::"text", '-'::"text", ''::"text")
);


ALTER TABLE "public"."fiches_passage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."interventions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "personnel_id" "uuid",
    "date_intervention" "date" NOT NULL,
    "heure_debut" time without time zone DEFAULT '08:00:00'::time without time zone,
    "statut" "text" DEFAULT 'planifiee'::"text",
    "client_nom" "text",
    "adresse" "text",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "montant_prestataire" integer DEFAULT 0,
    "type_passage" "text" DEFAULT 'intervention'::"text",
    "personnel_ids" "uuid"[] DEFAULT '{}'::"uuid"[],
    "montant_du" integer,
    "montant_paye" integer DEFAULT 0,
    "date_facture" "date",
    "date_paiement" "date",
    "fiche_token" "text",
    "fiche_remplie_at" timestamp with time zone,
    "fiche_draft" "jsonb"
);


ALTER TABLE "public"."interventions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."leads" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nom" "text" NOT NULL,
    "telephone" "text",
    "email" "text",
    "nuisible" "text",
    "ville" "text",
    "message" "text",
    "urgence" boolean DEFAULT false,
    "offre_bienvenue" boolean DEFAULT true,
    "traite" boolean DEFAULT false,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "motif" "text",
    "suivi_statut" "text",
    "suivi_note" "text",
    "rappel_le" "date",
    "dernier_contact" timestamp with time zone
);


ALTER TABLE "public"."leads" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."newsletter_subscribers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."newsletter_subscribers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."offres_emploi" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "titre" "text" NOT NULL,
    "description" "text",
    "profil" "text",
    "contrat" "text",
    "lieu" "text",
    "actif" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "pourquoi_postuler" "text",
    "futur_employeur" "text",
    "avantages" "text",
    "deplacements" "text",
    "temps_travail" "text",
    "salaire_min" integer,
    "salaire_max" integer,
    "salaire_devise" "text" DEFAULT 'FCFA'::"text",
    "salaire_periode" "text" DEFAULT 'mois'::"text",
    "salaire_visible" boolean DEFAULT true,
    "est_stage" boolean DEFAULT false,
    "stage_duree" "text",
    "stage_gratifie" boolean,
    "stage_montant" integer,
    "stage_profil" "text"
);


ALTER TABLE "public"."offres_emploi" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."paiements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "client_id" "uuid",
    "type_versement" "text" NOT NULL,
    "montant" numeric(12,2) NOT NULL,
    "statut" "text" DEFAULT 'en_attente'::"text" NOT NULL,
    "fedapay_transaction_id" "text",
    "fedapay_payment_url" "text",
    "confirmed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"(),
    "mode" "text",
    "reference" "text",
    "justificatif_url" "text",
    "verifie_par" "text",
    "verifie_at" timestamp with time zone,
    "verif_note" "text",
    CONSTRAINT "paiements_mode_check" CHECK ((("mode" IS NULL) OR ("mode" = ANY (ARRAY['cheque'::"text", 'mobile_money'::"text"])))),
    CONSTRAINT "paiements_statut_check" CHECK (("statut" = ANY (ARRAY['en_attente'::"text", 'en_cours'::"text", 'confirme'::"text", 'echoue'::"text", 'declare'::"text", 'rejete'::"text"]))),
    CONSTRAINT "paiements_type_versement_check" CHECK (("type_versement" = ANY (ARRAY['60'::"text", '40'::"text"])))
);


ALTER TABLE "public"."paiements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."parametres" (
    "id" bigint NOT NULL,
    "cle" "text" NOT NULL,
    "valeur" "text" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."parametres" OWNER TO "postgres";


ALTER TABLE "public"."parametres" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."parametres_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."personnel" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nom" "text" NOT NULL,
    "prenom" "text",
    "poste" "text" DEFAULT 'Technicien'::"text" NOT NULL,
    "telephone" "text",
    "email" "text",
    "statut" "text" DEFAULT 'actif'::"text",
    "date_embauche" "date",
    "contrat_date" "date",
    "contrat_duree_mois" integer DEFAULT 0,
    "cip_numero" "text",
    "cip_expiration" "date",
    "notes" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."personnel" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."prono_wc2026" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nom" "text" NOT NULL,
    "whatsapp" "text" NOT NULL,
    "predictions" "jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."prono_wc2026" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."prospects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nom" "text" NOT NULL,
    "categorie" "text",
    "segment" "text",
    "telephone" "text",
    "email" "text",
    "ville" "text" DEFAULT 'Cotonou'::"text",
    "adresse" "text",
    "source" "text" DEFAULT 'scraping'::"text",
    "campagne" "text",
    "statut" "text" DEFAULT 'a_contacter'::"text" NOT NULL,
    "canal" "text",
    "dernier_contact" timestamp with time zone,
    "prochaine_relance" "date",
    "notes" "text",
    "motif_perdu" "text",
    "devis_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "whatsapp" "text",
    "contact_nom" "text",
    CONSTRAINT "prospects_canal_check" CHECK ((("canal" = ANY (ARRAY['whatsapp'::"text", 'tel'::"text", 'email'::"text"])) OR ("canal" IS NULL))),
    CONSTRAINT "prospects_statut_check" CHECK (("statut" = ANY (ARRAY['a_contacter'::"text", 'contacte'::"text", 'relance'::"text", 'rdv'::"text", 'gagne'::"text", 'perdu'::"text"])))
);


ALTER TABLE "public"."prospects" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rapports_intervention" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "client_id" "uuid",
    "numero_unique" "text",
    "date_intervention" "date",
    "technicien" "text",
    "zones_traitees" "text",
    "produits_utilises" "text",
    "methode_application" "text",
    "duree_intervention" "text",
    "resultats" "text",
    "observations" "text",
    "recommandations" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "notes_technicien" "text",
    "photos" "text"[]
);


ALTER TABLE "public"."rapports_intervention" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."rapports_visite" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "devis_id" "uuid",
    "client_id" "uuid",
    "numero_unique" "text",
    "date_visite" "date",
    "adresse_site" "text",
    "description_site" "text",
    "nuisibles" "text"[],
    "autres_nuisible" "text",
    "zones_infestees" "text",
    "niveau_infestation" "text",
    "recommandations" "text",
    "observations" "text",
    "technicien" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "notes_technicien" "text",
    "photos" "text"[],
    "dates_proposees" "text"[]
);


ALTER TABLE "public"."rapports_visite" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."realisations" (
    "id" bigint NOT NULL,
    "secteur" "text" NOT NULL,
    "probleme" "text" NOT NULL,
    "resultat" "text" NOT NULL,
    "photo_avant" "text" DEFAULT ''::"text",
    "photo_apres" "text" DEFAULT ''::"text",
    "video" "text" DEFAULT ''::"text",
    "actif" boolean DEFAULT true
);


ALTER TABLE "public"."realisations" OWNER TO "postgres";


ALTER TABLE "public"."realisations" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."realisations_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."services" (
    "id" bigint NOT NULL,
    "ico" "text" DEFAULT '🔧'::"text",
    "titre" "text" NOT NULL,
    "accroche" "text",
    "description" "text" NOT NULL,
    "tag" "text",
    "details" "text"[] DEFAULT '{}'::"text"[],
    "ordre" integer DEFAULT 0,
    "actif" boolean DEFAULT true
);


ALTER TABLE "public"."services" OWNER TO "postgres";


ALTER TABLE "public"."services" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."services_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."stock_mouvements" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "produit_id" "uuid",
    "type" "text" NOT NULL,
    "quantite" numeric NOT NULL,
    "client_id" "uuid",
    "note" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "stock_mouvements_type_check" CHECK (("type" = ANY (ARRAY['entree'::"text", 'sortie'::"text"])))
);


ALTER TABLE "public"."stock_mouvements" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."stock_produits" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "nom" "text" NOT NULL,
    "unite" "text" DEFAULT 'unité'::"text",
    "quantite" numeric DEFAULT 0,
    "seuil_alerte" numeric DEFAULT 0,
    "updated_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."stock_produits" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."temoignages" (
    "id" bigint NOT NULL,
    "init" "text" NOT NULL,
    "nom" "text" NOT NULL,
    "role" "text" NOT NULL,
    "texte" "text" NOT NULL,
    "actif" boolean DEFAULT true,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."temoignages" OWNER TO "postgres";


ALTER TABLE "public"."temoignages" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."temoignages_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."whatsapp_conversations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "phone" "text" NOT NULL,
    "messages" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "lead_created" boolean DEFAULT false NOT NULL,
    "lead_partial" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."whatsapp_conversations" OWNER TO "postgres";


ALTER TABLE ONLY "public"."admin_acces"
    ADD CONSTRAINT "admin_acces_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."admin_acces"
    ADD CONSTRAINT "admin_acces_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."admin_journal"
    ADD CONSTRAINT "admin_journal_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."articles"
    ADD CONSTRAINT "articles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_devis_id_key" UNIQUE ("devis_id");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_numero_key" UNIQUE ("numero");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_numero_unique_key" UNIQUE ("numero_unique");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_qr_token_key" UNIQUE ("qr_token");



ALTER TABLE ONLY "public"."candidatures"
    ADD CONSTRAINT "candidatures_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."certificats"
    ADD CONSTRAINT "certificats_numero_unique_key" UNIQUE ("numero_unique");



ALTER TABLE ONLY "public"."certificats"
    ADD CONSTRAINT "certificats_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."charges_fixes"
    ADD CONSTRAINT "charges_fixes_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."chiffres"
    ADD CONSTRAINT "chiffres_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_user_id_key" UNIQUE ("user_id");



ALTER TABLE ONLY "public"."contenus"
    ADD CONSTRAINT "contenus_cle_key" UNIQUE ("cle");



ALTER TABLE ONLY "public"."contenus"
    ADD CONSTRAINT "contenus_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contrats"
    ADD CONSTRAINT "contrats_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."contrats"
    ADD CONSTRAINT "contrats_reference_key" UNIQUE ("reference");



ALTER TABLE ONLY "public"."depenses_devis"
    ADD CONSTRAINT "depenses_devis_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."depenses_globales"
    ADD CONSTRAINT "depenses_globales_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."devis"
    ADD CONSTRAINT "devis_numero_key" UNIQUE ("numero");



ALTER TABLE ONLY "public"."devis"
    ADD CONSTRAINT "devis_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."equipe"
    ADD CONSTRAINT "equipe_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."fiches_passage"
    ADD CONSTRAINT "fiches_passage_numero_unique_key" UNIQUE ("numero_unique");



ALTER TABLE ONLY "public"."fiches_passage"
    ADD CONSTRAINT "fiches_passage_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."interventions"
    ADD CONSTRAINT "interventions_fiche_token_key" UNIQUE ("fiche_token");



ALTER TABLE ONLY "public"."interventions"
    ADD CONSTRAINT "interventions_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."leads"
    ADD CONSTRAINT "leads_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."newsletter_subscribers"
    ADD CONSTRAINT "newsletter_subscribers_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."newsletter_subscribers"
    ADD CONSTRAINT "newsletter_subscribers_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."offres_emploi"
    ADD CONSTRAINT "offres_emploi_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."paiements"
    ADD CONSTRAINT "paiements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."parametres"
    ADD CONSTRAINT "parametres_cle_key" UNIQUE ("cle");



ALTER TABLE ONLY "public"."parametres"
    ADD CONSTRAINT "parametres_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."personnel"
    ADD CONSTRAINT "personnel_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prono_wc2026"
    ADD CONSTRAINT "prono_unique_whatsapp" UNIQUE ("whatsapp");



ALTER TABLE ONLY "public"."prono_wc2026"
    ADD CONSTRAINT "prono_wc2026_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."prospects"
    ADD CONSTRAINT "prospects_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rapports_intervention"
    ADD CONSTRAINT "rapports_intervention_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."rapports_visite"
    ADD CONSTRAINT "rapports_visite_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."realisations"
    ADD CONSTRAINT "realisations_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."services"
    ADD CONSTRAINT "services_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_mouvements"
    ADD CONSTRAINT "stock_mouvements_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."stock_produits"
    ADD CONSTRAINT "stock_produits_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."temoignages"
    ADD CONSTRAINT "temoignages_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."whatsapp_conversations"
    ADD CONSTRAINT "whatsapp_conversations_phone_key" UNIQUE ("phone");



ALTER TABLE ONLY "public"."whatsapp_conversations"
    ADD CONSTRAINT "whatsapp_conversations_pkey" PRIMARY KEY ("id");



CREATE INDEX "admin_journal_devis_id_idx" ON "public"."admin_journal" USING "btree" ("devis_id");



CREATE INDEX "candidatures_offre_id_idx" ON "public"."candidatures" USING "btree" ("offre_id");



CREATE INDEX "candidatures_statut_idx" ON "public"."candidatures" USING "btree" ("statut");



CREATE INDEX "certificats_intervention_id_idx" ON "public"."certificats" USING "btree" ("intervention_id");



CREATE INDEX "charges_fixes_actif_idx" ON "public"."charges_fixes" USING "btree" ("actif");



CREATE INDEX "contrats_annee_idx" ON "public"."contrats" USING "btree" ("annee");



CREATE INDEX "contrats_devis_id_idx" ON "public"."contrats" USING "btree" ("devis_id");



CREATE UNIQUE INDEX "depenses_devis_uniq" ON "public"."depenses_devis" USING "btree" ("devis_id", COALESCE("libelle", ''::"text"), "montant", COALESCE("categorie", 'autre'::"text"));



CREATE INDEX "documents_client_idx" ON "public"."documents" USING "btree" ("client_id");



CREATE INDEX "documents_client_pub_idx" ON "public"."documents" USING "btree" ("client_id") WHERE ("statut" = 'publie'::"text");



CREATE UNIQUE INDEX "fiches_passage_album_token_key" ON "public"."fiches_passage" USING "btree" ("album_token");



CREATE UNIQUE INDEX "fiches_passage_intervention_id_key" ON "public"."fiches_passage" USING "btree" ("intervention_id") WHERE ("intervention_id" IS NOT NULL);



CREATE INDEX "idx_att_numero" ON "public"."attestations" USING "btree" ("numero_unique");



CREATE INDEX "idx_att_qr_token" ON "public"."attestations" USING "btree" ("qr_token");



CREATE INDEX "idx_certificats_devis_id" ON "public"."certificats" USING "btree" ("devis_id");



CREATE INDEX "idx_clients_user_id" ON "public"."clients" USING "btree" ("user_id");



CREATE INDEX "idx_devis_client_id" ON "public"."devis" USING "btree" ("client_id");



CREATE INDEX "idx_fiches_passage_client_id" ON "public"."fiches_passage" USING "btree" ("client_id");



CREATE INDEX "idx_fiches_passage_devis_id" ON "public"."fiches_passage" USING "btree" ("devis_id");



CREATE INDEX "idx_fiches_passage_intervention" ON "public"."fiches_passage" USING "btree" ("intervention_id");



CREATE INDEX "idx_interventions_devis_id" ON "public"."interventions" USING "btree" ("devis_id");



CREATE INDEX "idx_interventions_personnel_id" ON "public"."interventions" USING "btree" ("personnel_id");



CREATE INDEX "idx_leads_traite_created" ON "public"."leads" USING "btree" ("traite", "created_at" DESC);



CREATE INDEX "idx_paiements_devis_id" ON "public"."paiements" USING "btree" ("devis_id");



CREATE INDEX "idx_stock_mouvements_produit" ON "public"."stock_mouvements" USING "btree" ("produit_id");



CREATE INDEX "idx_whatsapp_conversations_phone" ON "public"."whatsapp_conversations" USING "btree" ("phone");



CREATE UNIQUE INDEX "paiements_devis_type_actif_uidx" ON "public"."paiements" USING "btree" ("devis_id", "type_versement") WHERE ("statut" <> ALL (ARRAY['echoue'::"text", 'rejete'::"text"]));



CREATE INDEX "prospects_campagne_idx" ON "public"."prospects" USING "btree" ("campagne");



CREATE INDEX "prospects_relance_idx" ON "public"."prospects" USING "btree" ("prochaine_relance");



CREATE INDEX "prospects_statut_idx" ON "public"."prospects" USING "btree" ("statut");



CREATE OR REPLACE TRIGGER "devis_updated_at" BEFORE UPDATE ON "public"."devis" FOR EACH ROW EXECUTE FUNCTION "public"."update_updated_at"();



CREATE OR REPLACE TRIGGER "documents_updated_at" BEFORE UPDATE ON "public"."documents" FOR EACH ROW EXECUTE FUNCTION "public"."documents_set_updated_at"();



ALTER TABLE ONLY "public"."admin_journal"
    ADD CONSTRAINT "admin_journal_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id");



ALTER TABLE ONLY "public"."attestations"
    ADD CONSTRAINT "attestations_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id");



ALTER TABLE ONLY "public"."candidatures"
    ADD CONSTRAINT "candidatures_offre_id_fkey" FOREIGN KEY ("offre_id") REFERENCES "public"."offres_emploi"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."certificats"
    ADD CONSTRAINT "certificats_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."certificats"
    ADD CONSTRAINT "certificats_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."certificats"
    ADD CONSTRAINT "certificats_intervention_id_fkey" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."clients"
    ADD CONSTRAINT "clients_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."contrats"
    ADD CONSTRAINT "contrats_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."contrats"
    ADD CONSTRAINT "contrats_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."depenses_devis"
    ADD CONSTRAINT "depenses_devis_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."devis"
    ADD CONSTRAINT "devis_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."documents"
    ADD CONSTRAINT "documents_intervention_id_fkey" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."fiches_passage"
    ADD CONSTRAINT "fiches_passage_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."fiches_passage"
    ADD CONSTRAINT "fiches_passage_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."fiches_passage"
    ADD CONSTRAINT "fiches_passage_intervention_id_fkey" FOREIGN KEY ("intervention_id") REFERENCES "public"."interventions"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."interventions"
    ADD CONSTRAINT "interventions_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."interventions"
    ADD CONSTRAINT "interventions_personnel_id_fkey" FOREIGN KEY ("personnel_id") REFERENCES "public"."personnel"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."paiements"
    ADD CONSTRAINT "paiements_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id");



ALTER TABLE ONLY "public"."paiements"
    ADD CONSTRAINT "paiements_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rapports_intervention"
    ADD CONSTRAINT "rapports_intervention_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rapports_intervention"
    ADD CONSTRAINT "rapports_intervention_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rapports_visite"
    ADD CONSTRAINT "rapports_visite_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."rapports_visite"
    ADD CONSTRAINT "rapports_visite_devis_id_fkey" FOREIGN KEY ("devis_id") REFERENCES "public"."devis"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."stock_mouvements"
    ADD CONSTRAINT "stock_mouvements_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."clients"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."stock_mouvements"
    ADD CONSTRAINT "stock_mouvements_produit_id_fkey" FOREIGN KEY ("produit_id") REFERENCES "public"."stock_produits"("id") ON DELETE CASCADE;



CREATE POLICY "acces_read_own" ON "public"."admin_acces" FOR SELECT TO "authenticated" USING (("email" = ("auth"."jwt"() ->> 'email'::"text")));



CREATE POLICY "acces_service_all" ON "public"."admin_acces" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."admin_acces" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."admin_journal" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."articles" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "articles_admin_write" ON "public"."articles" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "articles_public_read" ON "public"."articles" FOR SELECT USING (true);



ALTER TABLE "public"."attestations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "attestations_own_select" ON "public"."attestations" FOR SELECT USING (("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"()))));



ALTER TABLE "public"."candidatures" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."certificats" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "certificats_read" ON "public"."certificats" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "certificats_write" ON "public"."certificats" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."charges_fixes" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chiffres" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chiffres_admin_write" ON "public"."chiffres" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "chiffres_public_read" ON "public"."chiffres" FOR SELECT USING (true);



CREATE POLICY "client_own_attestations" ON "public"."attestations" FOR SELECT USING (("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"()))));



CREATE POLICY "client_own_devis" ON "public"."devis" FOR SELECT USING (("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"()))));



CREATE POLICY "client_own_paiements" ON "public"."paiements" FOR SELECT USING (("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"()))));



CREATE POLICY "client_own_profile" ON "public"."clients" FOR SELECT USING (("user_id" = "auth"."uid"()));



ALTER TABLE "public"."clients" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "clients_admin_read" ON "public"."clients" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "clients_admin_write" ON "public"."clients" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "clients_own_select" ON "public"."clients" FOR SELECT USING (("auth"."uid"() = "user_id"));



CREATE POLICY "clients_own_update" ON "public"."clients" FOR UPDATE USING (("auth"."uid"() = "user_id")) WITH CHECK (("auth"."uid"() = "user_id"));



ALTER TABLE "public"."contenus" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contenus_admin_write" ON "public"."contenus" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "contenus_public_read" ON "public"."contenus" FOR SELECT USING (true);



ALTER TABLE "public"."contrats" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "contrats_read" ON "public"."contrats" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "contrats_write" ON "public"."contrats" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."depenses_devis" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "depenses_devis_read" ON "public"."depenses_devis" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "depenses_devis_write" ON "public"."depenses_devis" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."depenses_globales" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "depenses_globales_read" ON "public"."depenses_globales" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "depenses_globales_write" ON "public"."depenses_globales" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."devis" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "devis_admin_read" ON "public"."devis" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "devis_admin_write" ON "public"."devis" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "devis_own_select" ON "public"."devis" FOR SELECT USING (("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"()))));



ALTER TABLE "public"."documents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "documents_admin_read" ON "public"."documents" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "documents_admin_write" ON "public"."documents" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "documents_own_read" ON "public"."documents" FOR SELECT USING ((("statut" = 'publie'::"text") AND ("client_id" IN ( SELECT "clients"."id"
   FROM "public"."clients"
  WHERE ("clients"."user_id" = "auth"."uid"())))));



ALTER TABLE "public"."equipe" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "equipe_admin_write" ON "public"."equipe" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "equipe_public_read" ON "public"."equipe" FOR SELECT USING (true);



ALTER TABLE "public"."fiches_passage" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "fiches_passage_read" ON "public"."fiches_passage" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "fiches_passage_write" ON "public"."fiches_passage" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."interventions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "interventions_read" ON "public"."interventions" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "interventions_write" ON "public"."interventions" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "journal_insert_own" ON "public"."admin_journal" FOR INSERT TO "authenticated" WITH CHECK (("user_email" = ("auth"."jwt"() ->> 'email'::"text")));



CREATE POLICY "journal_service_all" ON "public"."admin_journal" TO "service_role" USING (true) WITH CHECK (true);



ALTER TABLE "public"."leads" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "lecture articles" ON "public"."articles" FOR SELECT USING (true);



CREATE POLICY "lecture chiffres" ON "public"."chiffres" FOR SELECT USING (true);



CREATE POLICY "lecture contenus" ON "public"."contenus" FOR SELECT USING (true);



CREATE POLICY "lecture equipe" ON "public"."equipe" FOR SELECT USING (true);



CREATE POLICY "lecture parametres" ON "public"."parametres" FOR SELECT USING (true);



CREATE POLICY "lecture realisations" ON "public"."realisations" FOR SELECT USING (true);



CREATE POLICY "lecture services" ON "public"."services" FOR SELECT USING (true);



CREATE POLICY "lecture temoignages" ON "public"."temoignages" FOR SELECT USING (true);



ALTER TABLE "public"."newsletter_subscribers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."offres_emploi" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."paiements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "paiements_own_select" ON "public"."paiements" FOR SELECT USING (("devis_id" IN ( SELECT "d"."id"
   FROM ("public"."devis" "d"
     JOIN "public"."clients" "c" ON (("c"."id" = "d"."client_id")))
  WHERE ("c"."user_id" = "auth"."uid"()))));



ALTER TABLE "public"."parametres" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "parametres_admin_write" ON "public"."parametres" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "parametres_public_read" ON "public"."parametres" FOR SELECT USING (true);



ALTER TABLE "public"."personnel" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "personnel_read" ON "public"."personnel" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "personnel_write" ON "public"."personnel" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "prono_insert_public" ON "public"."prono_wc2026" FOR INSERT WITH CHECK (true);



CREATE POLICY "prono_select_public" ON "public"."prono_wc2026" FOR SELECT USING (true);



ALTER TABLE "public"."prono_wc2026" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."prospects" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."rapports_intervention" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "rapports_intervention_read" ON "public"."rapports_intervention" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "rapports_intervention_write" ON "public"."rapports_intervention" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."rapports_visite" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "rapports_visite_read" ON "public"."rapports_visite" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "rapports_visite_write" ON "public"."rapports_visite" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."realisations" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "realisations_admin_write" ON "public"."realisations" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "realisations_public_read" ON "public"."realisations" FOR SELECT USING (true);



ALTER TABLE "public"."services" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "services_admin_write" ON "public"."services" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "services_public_read" ON "public"."services" FOR SELECT USING (true);



ALTER TABLE "public"."stock_mouvements" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_mouvements_read" ON "public"."stock_mouvements" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "stock_mouvements_write" ON "public"."stock_mouvements" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."stock_produits" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "stock_produits_read" ON "public"."stock_produits" FOR SELECT USING ("public"."is_active_admin"());



CREATE POLICY "stock_produits_write" ON "public"."stock_produits" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



ALTER TABLE "public"."temoignages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "temoignages_admin_write" ON "public"."temoignages" USING ("public"."is_admin"()) WITH CHECK ("public"."is_admin"());



CREATE POLICY "temoignages_public_read" ON "public"."temoignages" FOR SELECT USING (true);



ALTER TABLE "public"."whatsapp_conversations" ENABLE ROW LEVEL SECURITY;




ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";






















































































































































GRANT ALL ON FUNCTION "public"."documents_set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."documents_set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."documents_set_updated_at"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_attestation_numero"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_attestation_numero"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_attestation_numero"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_certificat_numero"("cert_type" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."generate_certificat_numero"("cert_type" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_certificat_numero"("cert_type" "text") TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_devis_numero"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_devis_numero"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_devis_numero"() TO "service_role";



GRANT ALL ON FUNCTION "public"."generate_fiche_numero"() TO "anon";
GRANT ALL ON FUNCTION "public"."generate_fiche_numero"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."generate_fiche_numero"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_active_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_active_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_active_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_active_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."is_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_admin"() TO "anon";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_admin"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."rpc_add_client_devis"("p_client" "jsonb", "p_devis" "jsonb", "p_lead_id" "uuid", "p_offre_bienvenue" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rpc_add_client_devis"("p_client" "jsonb", "p_devis" "jsonb", "p_lead_id" "uuid", "p_offre_bienvenue" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."rpc_delete_client"("p_client_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rpc_delete_client"("p_client_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."rpc_replace_planning"("p_devis_id" "uuid", "p_rows" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."rpc_replace_planning"("p_devis_id" "uuid", "p_rows" "jsonb") TO "service_role";



GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."update_updated_at"() TO "service_role";


















GRANT ALL ON TABLE "public"."admin_acces" TO "anon";
GRANT ALL ON TABLE "public"."admin_acces" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_acces" TO "service_role";



GRANT ALL ON TABLE "public"."admin_journal" TO "anon";
GRANT ALL ON TABLE "public"."admin_journal" TO "authenticated";
GRANT ALL ON TABLE "public"."admin_journal" TO "service_role";



GRANT ALL ON TABLE "public"."articles" TO "anon";
GRANT ALL ON TABLE "public"."articles" TO "authenticated";
GRANT ALL ON TABLE "public"."articles" TO "service_role";



GRANT ALL ON SEQUENCE "public"."articles_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."articles_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."articles_id_seq" TO "service_role";



GRANT ALL ON SEQUENCE "public"."attestation_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."attestation_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."attestation_seq" TO "service_role";



GRANT ALL ON TABLE "public"."attestations" TO "anon";
GRANT ALL ON TABLE "public"."attestations" TO "authenticated";
GRANT ALL ON TABLE "public"."attestations" TO "service_role";



GRANT ALL ON TABLE "public"."candidatures" TO "anon";
GRANT ALL ON TABLE "public"."candidatures" TO "authenticated";
GRANT ALL ON TABLE "public"."candidatures" TO "service_role";



GRANT ALL ON TABLE "public"."certificats" TO "anon";
GRANT ALL ON TABLE "public"."certificats" TO "authenticated";
GRANT ALL ON TABLE "public"."certificats" TO "service_role";



GRANT ALL ON TABLE "public"."charges_fixes" TO "anon";
GRANT ALL ON TABLE "public"."charges_fixes" TO "authenticated";
GRANT ALL ON TABLE "public"."charges_fixes" TO "service_role";



GRANT ALL ON TABLE "public"."chiffres" TO "anon";
GRANT ALL ON TABLE "public"."chiffres" TO "authenticated";
GRANT ALL ON TABLE "public"."chiffres" TO "service_role";



GRANT ALL ON SEQUENCE "public"."chiffres_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."chiffres_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."chiffres_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."clients" TO "anon";
GRANT ALL ON TABLE "public"."clients" TO "authenticated";
GRANT ALL ON TABLE "public"."clients" TO "service_role";



GRANT ALL ON TABLE "public"."contenus" TO "anon";
GRANT ALL ON TABLE "public"."contenus" TO "authenticated";
GRANT ALL ON TABLE "public"."contenus" TO "service_role";



GRANT ALL ON SEQUENCE "public"."contenus_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."contenus_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."contenus_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."contrats" TO "anon";
GRANT ALL ON TABLE "public"."contrats" TO "authenticated";
GRANT ALL ON TABLE "public"."contrats" TO "service_role";



GRANT ALL ON TABLE "public"."depenses_devis" TO "anon";
GRANT ALL ON TABLE "public"."depenses_devis" TO "authenticated";
GRANT ALL ON TABLE "public"."depenses_devis" TO "service_role";



GRANT ALL ON TABLE "public"."depenses_globales" TO "anon";
GRANT ALL ON TABLE "public"."depenses_globales" TO "authenticated";
GRANT ALL ON TABLE "public"."depenses_globales" TO "service_role";



GRANT ALL ON TABLE "public"."devis" TO "anon";
GRANT ALL ON TABLE "public"."devis" TO "authenticated";
GRANT ALL ON TABLE "public"."devis" TO "service_role";



GRANT ALL ON SEQUENCE "public"."devis_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."devis_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."devis_seq" TO "service_role";



GRANT ALL ON TABLE "public"."documents" TO "anon";
GRANT ALL ON TABLE "public"."documents" TO "authenticated";
GRANT ALL ON TABLE "public"."documents" TO "service_role";



GRANT ALL ON TABLE "public"."equipe" TO "anon";
GRANT ALL ON TABLE "public"."equipe" TO "authenticated";
GRANT ALL ON TABLE "public"."equipe" TO "service_role";



GRANT ALL ON SEQUENCE "public"."equipe_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."equipe_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."equipe_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."fiches_passage" TO "anon";
GRANT ALL ON TABLE "public"."fiches_passage" TO "authenticated";
GRANT ALL ON TABLE "public"."fiches_passage" TO "service_role";



GRANT ALL ON TABLE "public"."interventions" TO "anon";
GRANT ALL ON TABLE "public"."interventions" TO "authenticated";
GRANT ALL ON TABLE "public"."interventions" TO "service_role";



GRANT ALL ON TABLE "public"."leads" TO "anon";
GRANT ALL ON TABLE "public"."leads" TO "authenticated";
GRANT ALL ON TABLE "public"."leads" TO "service_role";



GRANT ALL ON TABLE "public"."newsletter_subscribers" TO "anon";
GRANT ALL ON TABLE "public"."newsletter_subscribers" TO "authenticated";
GRANT ALL ON TABLE "public"."newsletter_subscribers" TO "service_role";



GRANT ALL ON TABLE "public"."offres_emploi" TO "anon";
GRANT ALL ON TABLE "public"."offres_emploi" TO "authenticated";
GRANT ALL ON TABLE "public"."offres_emploi" TO "service_role";



GRANT ALL ON TABLE "public"."paiements" TO "anon";
GRANT ALL ON TABLE "public"."paiements" TO "authenticated";
GRANT ALL ON TABLE "public"."paiements" TO "service_role";



GRANT ALL ON TABLE "public"."parametres" TO "anon";
GRANT ALL ON TABLE "public"."parametres" TO "authenticated";
GRANT ALL ON TABLE "public"."parametres" TO "service_role";



GRANT ALL ON SEQUENCE "public"."parametres_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."parametres_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."parametres_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."personnel" TO "anon";
GRANT ALL ON TABLE "public"."personnel" TO "authenticated";
GRANT ALL ON TABLE "public"."personnel" TO "service_role";



GRANT ALL ON TABLE "public"."prono_wc2026" TO "anon";
GRANT ALL ON TABLE "public"."prono_wc2026" TO "authenticated";
GRANT ALL ON TABLE "public"."prono_wc2026" TO "service_role";



GRANT ALL ON TABLE "public"."prospects" TO "anon";
GRANT ALL ON TABLE "public"."prospects" TO "authenticated";
GRANT ALL ON TABLE "public"."prospects" TO "service_role";



GRANT ALL ON TABLE "public"."rapports_intervention" TO "anon";
GRANT ALL ON TABLE "public"."rapports_intervention" TO "authenticated";
GRANT ALL ON TABLE "public"."rapports_intervention" TO "service_role";



GRANT ALL ON TABLE "public"."rapports_visite" TO "anon";
GRANT ALL ON TABLE "public"."rapports_visite" TO "authenticated";
GRANT ALL ON TABLE "public"."rapports_visite" TO "service_role";



GRANT ALL ON TABLE "public"."realisations" TO "anon";
GRANT ALL ON TABLE "public"."realisations" TO "authenticated";
GRANT ALL ON TABLE "public"."realisations" TO "service_role";



GRANT ALL ON SEQUENCE "public"."realisations_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."realisations_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."realisations_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."services" TO "anon";
GRANT ALL ON TABLE "public"."services" TO "authenticated";
GRANT ALL ON TABLE "public"."services" TO "service_role";



GRANT ALL ON SEQUENCE "public"."services_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."services_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."services_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."stock_mouvements" TO "anon";
GRANT ALL ON TABLE "public"."stock_mouvements" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_mouvements" TO "service_role";



GRANT ALL ON TABLE "public"."stock_produits" TO "anon";
GRANT ALL ON TABLE "public"."stock_produits" TO "authenticated";
GRANT ALL ON TABLE "public"."stock_produits" TO "service_role";



GRANT ALL ON TABLE "public"."temoignages" TO "anon";
GRANT ALL ON TABLE "public"."temoignages" TO "authenticated";
GRANT ALL ON TABLE "public"."temoignages" TO "service_role";



GRANT ALL ON SEQUENCE "public"."temoignages_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."temoignages_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."temoignages_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."whatsapp_conversations" TO "anon";
GRANT ALL ON TABLE "public"."whatsapp_conversations" TO "authenticated";
GRANT ALL ON TABLE "public"."whatsapp_conversations" TO "service_role";









ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";































