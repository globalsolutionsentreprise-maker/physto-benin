-- Harnais RLS isolé : reproduit la sémantique Supabase (rôles + auth.jwt() lisant
-- request.jwt.claims) pour tester les politiques SELECT par permission comme le ferait
-- une requête directe PostgREST (rôle authenticated + claims JWT).

-- Rôles Supabase
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin noinherit; end if;
  -- service_role : BYPASSRLS comme en prod
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;

-- Schéma auth + auth.jwt()/auth.uid() (équivalents fidèles pour le test)
create schema if not exists auth;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true)::jsonb->>'sub','')::uuid
$$;

-- admin_acces (avec colonne permissions, comme après 20261216120000)
create table public.admin_acces (
  email text primary key, nom text, role text, actif boolean default true,
  permissions jsonb not null default '{}'::jsonb
);
alter table public.admin_acces enable row level security;
create policy "acces_read_own" on public.admin_acces for select to authenticated
  using (email = (auth.jwt() ->> 'email'));
create policy "acces_service_all" on public.admin_acces to service_role using (true) with check (true);

-- Fonctions de sécurité : is_active_admin/is_admin (patron existant) + peut_lire (VERBATIM
-- de la migration 20261217120000).
create or replace function public.is_active_admin() returns boolean
  language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.admin_acces where email=(auth.jwt() ->> 'email') and actif=true);
$$;
alter function public.is_active_admin() owner to postgres;

create or replace function public.is_admin() returns boolean
  language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.admin_acces where email=(auth.jwt() ->> 'email') and actif=true and role='admin');
$$;
alter function public.is_admin() owner to postgres;

create or replace function public.peut_lire(module text) returns boolean
  language sql stable security definer set search_path to '' as $$
  select exists (
    select 1 from public.admin_acces a
    where a.email = (auth.jwt() ->> 'email')
      and a.actif = true
      and ( a.role = 'admin' or a.role = 'lecture'
         or coalesce((a.permissions ->> ('read:' || module))::boolean, false) )
  );
$$;
alter function public.peut_lire(text) owner to postgres;
revoke all on function public.peut_lire(text) from public;
grant all on function public.peut_lire(text) to anon, authenticated, service_role;

-- Tables cibles (colonnes minimales) + RLS + politiques (SELECT=peut_lire, WRITE=is_admin).
-- clients porte user_id pour la politique espace-client (doit rester intacte).
create table public.clients (id uuid primary key default gen_random_uuid(), nom text, user_id uuid);
create table public.sites (id uuid primary key default gen_random_uuid(), client_id uuid);
create table public.client_interactions (id uuid primary key default gen_random_uuid(), client_id uuid, note text);
create table public.client_statut_historique (id uuid primary key default gen_random_uuid(), client_id uuid);
create table public.documents (id uuid primary key default gen_random_uuid(), client_id uuid, statut text);
create table public.devis (id uuid primary key default gen_random_uuid(), client_id uuid, montant numeric);
create table public.contrats (id uuid primary key default gen_random_uuid(), devis_id uuid);
create table public.interventions (id uuid primary key default gen_random_uuid(), devis_id uuid, statut text, montant_prestataire integer default 0, montant_du integer, montant_paye integer default 0);
create table public.personnel (id uuid primary key default gen_random_uuid(), nom text);
create table public.rapports_visite (id uuid primary key default gen_random_uuid());
create table public.rapports_intervention (id uuid primary key default gen_random_uuid());
create table public.fiches_passage (id uuid primary key default gen_random_uuid());
create table public.certificats (id uuid primary key default gen_random_uuid());
create table public.depenses_devis (id uuid primary key default gen_random_uuid(), montant numeric);
create table public.depenses_globales (id uuid primary key default gen_random_uuid(), montant numeric);
create table public.stock_produits (id uuid primary key default gen_random_uuid(), nom text);

do $$ declare t text; begin
  foreach t in array array['clients','sites','client_interactions','client_statut_historique','documents',
    'devis','contrats','interventions','personnel','rapports_visite','rapports_intervention',
    'fiches_passage','certificats','depenses_devis','depenses_globales','stock_produits']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated, service_role', t);
  end loop;
end $$;

-- SELECT par permission (identique à la migration)
create policy "clients_admin_read" on public.clients for select using (public.peut_lire('clients'));
create policy "sites_admin_read" on public.sites for select using (public.peut_lire('clients'));
create policy "ci_admin_read" on public.client_interactions for select using (public.peut_lire('clients'));
create policy "csh_admin_read" on public.client_statut_historique for select using (public.peut_lire('clients'));
create policy "documents_admin_read" on public.documents for select using (public.peut_lire('clients'));
create policy "devis_admin_read" on public.devis for select using (public.peut_lire('devis'));
create policy "contrats_read" on public.contrats for select using (public.peut_lire('contrats'));
create policy "interventions_read" on public.interventions for select using (public.peut_lire('interventions'));
create policy "personnel_read" on public.personnel for select using (public.peut_lire('interventions'));
create policy "rapports_visite_read" on public.rapports_visite for select using (public.peut_lire('rapports'));
create policy "rapports_intervention_read" on public.rapports_intervention for select using (public.peut_lire('rapports'));
create policy "fiches_passage_read" on public.fiches_passage for select using (public.peut_lire('rapports'));
create policy "certificats_read" on public.certificats for select using (public.peut_lire('rapports'));
create policy "depenses_devis_read" on public.depenses_devis for select using (public.peut_lire('finances'));
create policy "depenses_globales_read" on public.depenses_globales for select using (public.peut_lire('finances'));
-- stock : inchangé (is_active_admin) — résiduel documenté
create policy "stock_produits_read" on public.stock_produits for select using (public.is_active_admin());

-- Confidentialité des montants d'intervention (migration 20261219120000) : révoquer le
-- SELECT TABLE puis ré-accorder le SELECT sur les colonnes OPÉRATIONNELLES uniquement
-- (un GRANT table rendrait un REVOKE par colonne inopérant). service_role conserve tout.
REVOKE SELECT ON public.interventions FROM anon, authenticated;
GRANT SELECT (id, devis_id, statut) ON public.interventions TO authenticated;

-- Espace client : la lecture de SES propres données doit rester possible (non régressée)
create policy "clients_own_select" on public.clients for select using (auth.uid() = user_id);

-- Écriture : is_admin() uniquement (pour prouver le refus d'écriture commerciale)
create policy "clients_admin_write" on public.clients for all using (public.is_admin()) with check (public.is_admin());

-- ─── Données de test ───
insert into public.admin_acces(email, nom, role, actif, permissions) values
  ('admin@x',   'Admin',   'admin',      true, '{}'),
  ('lecture@x', 'Lecture', 'lecture',    true, '{}'),
  ('fabrice@x', 'Fabrice', 'commercial', true, '{"read:prospection":true,"read:clients":true,"read:devis":true,"read:contrats":true,"read:interventions":true,"read:rapports":true,"read:pilotage":true}'),
  ('bare@x',    'Bare',    'commercial', true, '{}'),
  ('aude@x',    'Aude',    'commercial', true, '{}'),
  ('finance@x', 'Fin',     'commercial', true, '{"read:finances":true}'),
  ('inactif@x', 'Off',     'commercial', false, '{"read:clients":true}');

insert into public.clients(nom) values ('C1'),('C2');
insert into public.sites(client_id) select id from public.clients limit 1;
insert into public.client_interactions(note) values ('n1');
insert into public.client_statut_historique default values;
insert into public.documents(statut) values ('publie');
insert into public.devis(montant) values (1000),(2000);
insert into public.contrats default values;
insert into public.interventions(statut, montant_prestataire, montant_du, montant_paye) values ('planifiee', 12000, 50000, 20000);
insert into public.personnel(nom) values ('Tech A');
insert into public.rapports_visite default values;
insert into public.rapports_intervention default values;
insert into public.fiches_passage default values;
insert into public.certificats default values;
insert into public.depenses_devis(montant) values (500);
insert into public.depenses_globales(montant) values (999);
insert into public.stock_produits(nom) values ('Produit X');

-- ─── Circuit de soumission des dépenses (migration 20261220120000) ───
create or replace function public.peut_soumettre() returns boolean
  language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.admin_acces a where a.email=(auth.jwt()->>'email') and a.actif
    and (a.role='admin' or coalesce((a.permissions->>'create:depenses')::boolean,false)));
$$;
alter function public.peut_soumettre() owner to postgres;

create table public.depenses_soumissions (
  id uuid primary key default gen_random_uuid(),
  statut text not null default 'brouillon' check (statut in ('brouillon','soumise','a_corriger','validee','rejetee')),
  soumis_par text not null, montant integer default 0,
  categorie text default 'autre', libelle text, date date,
  personnel_id uuid, devis_id uuid, depense_table text, depense_id uuid,
  decideur text, decide_at timestamptz, updated_at timestamptz
);
alter table public.depenses_soumissions enable row level security;
grant select, insert, update, delete on public.depenses_soumissions to authenticated, service_role;
create policy "ds_service_all" on public.depenses_soumissions to service_role using (true) with check (true);
create policy "ds_select" on public.depenses_soumissions for select to authenticated
  using ( public.is_admin() or soumis_par = (auth.jwt()->>'email') );
create policy "ds_insert" on public.depenses_soumissions for insert to authenticated
  with check ( public.is_admin() or (soumis_par=(auth.jwt()->>'email') and statut in ('brouillon','soumise') and public.peut_soumettre()) );
create policy "ds_update_owner" on public.depenses_soumissions for update to authenticated
  using ( soumis_par=(auth.jwt()->>'email') and statut in ('brouillon','a_corriger') and public.peut_soumettre() )
  with check ( soumis_par=(auth.jwt()->>'email') and statut in ('brouillon','soumise') );
create policy "ds_update_admin" on public.depenses_soumissions for update to authenticated
  using ( public.is_admin() ) with check ( public.is_admin() );
create policy "ds_delete_admin" on public.depenses_soumissions for delete to authenticated
  using ( public.is_admin() );

-- compte soumetteur (commercial avec create:depenses) + données de test
insert into public.admin_acces(email,nom,role,actif,permissions) values
  ('soum@x','Soumetteur','commercial',true,'{"create:depenses":true,"update:depenses":true,"read:depenses":true}');
insert into public.depenses_soumissions(statut,soumis_par,montant) values
  ('soumise','soum@x',5000),      -- en attente (du soumetteur)
  ('a_corriger','soum@x',3000),   -- renvoyée pour correction
  ('validee','soum@x',7000),      -- déjà validée (figée)
  ('soumise','autre@x',9000);     -- d'un AUTRE soumetteur

-- Validation atomique (copie de la migration) + cas de test (lignes identifiables par montant).
create or replace function public.valider_depense_soumission(p_id uuid, p_decideur text)
  returns public.depenses_soumissions language plpgsql security definer set search_path to '' as $$
declare s public.depenses_soumissions; v_id uuid; v_table text;
begin
  select * into s from public.depenses_soumissions where id = p_id for update;
  if not found then raise exception 'introuvable'; end if;
  if s.statut <> 'soumise' or s.depense_id is not null then return s; end if;
  if s.devis_id is not null then
    insert into public.depenses_devis(montant) values (s.montant) returning id into v_id; v_table := 'depenses_devis';
  else
    insert into public.depenses_globales(montant) values (s.montant) returning id into v_id; v_table := 'depenses_globales';
  end if;
  update public.depenses_soumissions set statut='validee', depense_table=v_table, depense_id=v_id,
    decideur=p_decideur, decide_at=now(), updated_at=now() where id=p_id returning * into s;
  return s;
end $$;
alter function public.valider_depense_soumission(uuid,text) owner to postgres;
revoke all on function public.valider_depense_soumission(uuid,text) from public, anon, authenticated;
grant execute on function public.valider_depense_soumission(uuid,text) to service_role;
-- Trigger de test : fait échouer l'écriture comptable pour un montant sentinelle (66666),
-- afin de vérifier le rollback (aucune validation si la comptabilisation échoue).
create or replace function public._fail_compta() returns trigger language plpgsql as $$
begin if new.montant = 66666 then raise exception 'ECHEC_COMPTA_TEST'; end if; return new; end $$;
create trigger t_fail_compta before insert on public.depenses_globales for each row execute function public._fail_compta();
-- lignes dédiées aux tests de la fonction (montants uniques)
insert into public.depenses_soumissions(statut,soumis_par,montant,devis_id) values
  ('soumise','fn@x',12345,null),   -- validation OK -> depenses_globales
  ('soumise','fn@x',66666,null);   -- insertion comptable échoue -> rollback

-- ─── Suivi des boîtes d'appâtage (migration 20261221120000) ───
create or replace function public.peut_ecrire_appatage() returns boolean
  language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.admin_acces a where a.email=(auth.jwt()->>'email') and a.actif
    and (a.role='admin' or coalesce((a.permissions->>'create:appatage')::boolean,false) or coalesce((a.permissions->>'update:appatage')::boolean,false)));
$$;
alter function public.peut_ecrire_appatage() owner to postgres;
create table public.appatage_suivis (id uuid primary key default gen_random_uuid(), statut text default 'en_cours', nb_boites integer default 0, date_mise_dispo date);
alter table public.appatage_suivis enable row level security;
grant select, insert, update, delete on public.appatage_suivis to authenticated, service_role;
create policy "appatage_service_all" on public.appatage_suivis to service_role using (true) with check (true);
create policy "appatage_select" on public.appatage_suivis for select to authenticated using (public.peut_lire('appatage'));
create policy "appatage_insert" on public.appatage_suivis for insert to authenticated with check (public.is_admin() or public.peut_ecrire_appatage());
create policy "appatage_update" on public.appatage_suivis for update to authenticated using (public.is_admin() or public.peut_ecrire_appatage()) with check (public.is_admin() or public.peut_ecrire_appatage());
create policy "appatage_delete" on public.appatage_suivis for delete to authenticated using (public.is_admin());
insert into public.admin_acces(email,nom,role,actif,permissions) values
  ('appat@x','Tech Appatage','commercial',true,'{"read:appatage":true,"create:appatage":true,"update:appatage":true}');
insert into public.appatage_suivis(statut,nb_boites) values ('en_cours',5),('recuperation_partielle',3);
