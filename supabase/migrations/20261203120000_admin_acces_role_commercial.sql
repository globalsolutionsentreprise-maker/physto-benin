-- Autorise le rôle métier "commercial" (périmètre prospection) dans admin_acces.
-- Prérequis du rôle commercial : sans cette modif, la contrainte CHECK existante
-- (role IN ('admin','lecture'), migration 20260544) rejette toute insertion 'commercial'.
-- Réversible : il suffit de rétablir l'ancienne contrainte à 2 valeurs.
alter table public.admin_acces drop constraint if exists admin_acces_role_check;
alter table public.admin_acces
  add constraint admin_acces_role_check check (role in ('admin', 'lecture', 'commercial'));
