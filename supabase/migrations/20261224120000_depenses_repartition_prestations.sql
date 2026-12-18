-- Dépenses de PRESTATION : un montant DIFFÉRENT par technicien (répartition explicite),
-- et NON une division automatique du montant (qui n'a de sens que... pour rien : supprimée).
-- repartition = [{personnel_id, montant}]. À la validation : une ligne comptable par entrée avec
-- SON montant ; total = somme. Si repartition vide : une seule ligne (montant + personnel_id uniques)
-- -> couvre produits / transport / autre. ADDITIF. Table vide en prod.
-- ORDRE : après 20261222120000.

ALTER TABLE "public"."depenses_soumissions"
  ADD COLUMN IF NOT EXISTS "repartition" "jsonb" NOT NULL DEFAULT '[]'::"jsonb";

CREATE OR REPLACE FUNCTION "public"."valider_depense_soumission"("p_id" "uuid", "p_decideur" "text")
  RETURNS "public"."depenses_soumissions"
  LANGUAGE "plpgsql" SECURITY DEFINER SET "search_path" TO ''
  AS $$
declare
  s public.depenses_soumissions;
  v_id uuid; v_first uuid; v_table text;
  v_rep jsonb; v_pid uuid; v_m numeric; i int; v_len int;
begin
  select * into s from public.depenses_soumissions where id = p_id for update;
  if not found then raise exception 'Soumission introuvable'; end if;
  if s.statut <> 'soumise' or s.depense_id is not null then return s; end if;  -- idempotent
  v_table := case when s.devis_id is not null then 'depenses_devis' else 'depenses_globales' end;
  v_rep := coalesce(s.repartition, '[]'::jsonb);
  v_len := jsonb_array_length(v_rep);

  if v_len >= 1 then
    -- Prestations : une ligne par technicien, chacun son montant.
    for i in 0 .. v_len - 1 loop
      v_pid := nullif(v_rep -> i ->> 'personnel_id', '')::uuid;
      v_m := coalesce((v_rep -> i ->> 'montant')::numeric, 0);
      if s.devis_id is not null then
        insert into public.depenses_devis(devis_id, libelle, montant, categorie, date, personnel_id)
          values (s.devis_id, s.libelle, v_m, s.categorie, s.date, v_pid) returning id into v_id;
      else
        insert into public.depenses_globales(libelle, montant, categorie, date, personnel_id)
          values (s.libelle, v_m, s.categorie, s.date, v_pid) returning id into v_id;
      end if;
      if i = 0 then v_first := v_id; end if;
    end loop;
  else
    -- Charge unique (produits / transport / autre) : une seule ligne, montant plein.
    if s.devis_id is not null then
      insert into public.depenses_devis(devis_id, libelle, montant, categorie, date, personnel_id)
        values (s.devis_id, s.libelle, s.montant, s.categorie, s.date, s.personnel_id) returning id into v_id;
    else
      insert into public.depenses_globales(libelle, montant, categorie, date, personnel_id)
        values (s.libelle, s.montant, s.categorie, s.date, s.personnel_id) returning id into v_id;
    end if;
    v_first := v_id;
  end if;

  update public.depenses_soumissions
    set statut = 'validee', depense_table = v_table, depense_id = v_first,
        decideur = p_decideur, decide_at = now(), updated_at = now()
    where id = p_id
    returning * into s;
  return s;
end $$;
ALTER FUNCTION "public"."valider_depense_soumission"("uuid","text") OWNER TO "postgres";
REVOKE ALL ON FUNCTION "public"."valider_depense_soumission"("uuid","text") FROM PUBLIC, "anon", "authenticated";
GRANT EXECUTE ON FUNCTION "public"."valider_depense_soumission"("uuid","text") TO "service_role";

-- Rollback documenté : ALTER TABLE public.depenses_soumissions DROP COLUMN IF EXISTS repartition;
