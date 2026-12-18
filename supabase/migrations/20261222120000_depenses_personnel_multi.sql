-- Dépenses soumises : plusieurs techniciens concernés par une même charge.
-- ADDITIF. À la validation, le montant est RÉPARTI à parts égales entre les
-- techniciens (reste ajouté à la 1re ligne) → une ligne comptable par technicien,
-- total conservé, "coûts par technicien" restent justes. 0 ou 1 technicien = comportement
-- d'origine. La table depenses_soumissions est vide en prod au moment de cette migration.
-- ORDRE : après 20261221120000.

ALTER TABLE "public"."depenses_soumissions"
  ADD COLUMN IF NOT EXISTS "personnel_ids" "jsonb" NOT NULL DEFAULT '[]'::"jsonb";

CREATE OR REPLACE FUNCTION "public"."valider_depense_soumission"("p_id" "uuid", "p_decideur" "text")
  RETURNS "public"."depenses_soumissions"
  LANGUAGE "plpgsql" SECURITY DEFINER SET "search_path" TO ''
  AS $$
declare
  s public.depenses_soumissions;
  v_id uuid; v_first uuid; v_table text;
  v_ids uuid[]; v_n int; v_base numeric; v_reste numeric; v_part numeric; v_pid uuid; i int;
begin
  select * into s from public.depenses_soumissions where id = p_id for update;
  if not found then raise exception 'Soumission introuvable'; end if;
  -- Déjà décidée ou déjà comptabilisée : idempotent, aucune 2e écriture.
  if s.statut <> 'soumise' or s.depense_id is not null then return s; end if;

  -- Techniciens concernés : personnel_ids (multi) sinon repli sur personnel_id unique.
  v_ids := array(select (jsonb_array_elements_text(coalesce(s.personnel_ids, '[]'::jsonb)))::uuid);
  if array_length(v_ids, 1) is null then
    v_ids := array[ s.personnel_id ];   -- 1 élément (éventuellement NULL) => 1 ligne, montant plein
  end if;
  v_n := array_length(v_ids, 1);
  v_base := floor(s.montant / v_n);
  v_reste := s.montant - v_base * v_n;  -- reste (arrondi) ajouté à la 1re ligne

  v_table := case when s.devis_id is not null then 'depenses_devis' else 'depenses_globales' end;

  for i in 1 .. v_n loop
    v_pid := v_ids[i];
    v_part := v_base + (case when i = 1 then v_reste else 0 end);
    if s.devis_id is not null then
      insert into public.depenses_devis(devis_id, libelle, montant, categorie, date, personnel_id)
        values (s.devis_id, s.libelle, v_part, s.categorie, s.date, v_pid)
        returning id into v_id;
    else
      insert into public.depenses_globales(libelle, montant, categorie, date, personnel_id)
        values (s.libelle, v_part, s.categorie, s.date, v_pid)
        returning id into v_id;
    end if;
    if i = 1 then v_first := v_id; end if;
  end loop;

  update public.depenses_soumissions
    set statut = 'validee', depense_table = v_table, depense_id = v_first,
        decideur = p_decideur, decide_at = now(), updated_at = now()
    where id = p_id
    returning * into s;
  return s;
end $$;
ALTER FUNCTION "public"."valider_depense_soumission"("uuid","text") OWNER TO "postgres";
-- EXECUTE réservé à service_role (l'API, après contrôle acces_role='admin') : un commercial
-- ne doit pas pouvoir s'auto-valider. On re-révoque explicitement anon/authenticated.
REVOKE ALL ON FUNCTION "public"."valider_depense_soumission"("uuid","text") FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."valider_depense_soumission"("uuid","text") TO "service_role";

-- Rollback documenté (non exécuté) :
--   ALTER TABLE public.depenses_soumissions DROP COLUMN IF EXISTS personnel_ids;
--   (et restaurer la fonction d'origine depuis 20261220120000_depenses_soumissions.sql)
