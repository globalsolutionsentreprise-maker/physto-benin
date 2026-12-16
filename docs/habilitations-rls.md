# Habilitations CRM GSE — sécurité des lectures (RLS) et périmètre réel

Document de cadrage. Décrit ce qui est **réellement** protégé aujourd'hui, la
limite connue des lectures, et l'architecture pour restreindre ultérieurement
les lectures par module et par collaborateur. À lire avant toute évolution des
politiques RLS.

## 1. Modèle actuel (prod)

Deux fonctions SQL gouvernent l'accès admin aux tables métier :

- `is_active_admin()` → vrai si l'e-mail du JWT existe dans `admin_acces` avec
  `actif = true`, **quel que soit le rôle** (admin, lecture, commercial).
- `is_admin()` → vrai uniquement si `role = 'admin'`.

Règle appliquée aux tables métier :

- **Écriture** (`INSERT`/`UPDATE`/`DELETE`) : `is_admin()` → **réservée aux
  admins**. Un commercial ne peut rien écrire, même via le client navigateur.
  C'est verrouillé au niveau base.
- **Lecture** (`SELECT`) : `is_active_admin()` → **tout compte actif** peut lire.

## 2. Surface de lecture réelle au niveau base

Tables dont la politique `SELECT` est `is_active_admin()` — donc lisibles par
**n'importe quel compte actif** (y compris un commercial), directement via le
client Supabase du navigateur :

```
certificats · clients · contrats · devis · documents · fiches_passage ·
interventions · personnel · rapports_intervention · rapports_visite ·
sites · client_interactions · client_statut_historique ·
stock_produits · stock_mouvements ·
depenses_devis · depenses_globales        ← données FINANCIÈRES
```

Tables publiques (`SELECT USING (true)`) : `articles, chiffres, contenus,
equipe, parametres, realisations, services, temoignages` (contenu du site).

Tables lues côté serveur via `service_role` (hors RLS navigateur) : `leads`,
`paiements`, et toutes les lectures passant par `/api/crm-data`, `/api/rh-data`.

## 3. LIMITE CONNUE — les lectures ne sont PAS finement protégées par utilisateur

**À ne pas présenter comme résolu.** Aujourd'hui :

1. La RLS de lecture est binaire : « compte actif » ⇒ lecture de **toutes** les
   tables ci-dessus. Elle ne connaît pas les capacités fines
   (`admin_acces.permissions`).
2. Conséquence directe : un commercial actif peut, **en interrogeant la base
   directement** (client navigateur, hors de notre interface), lire des tables
   qu'il ne devrait pas voir — **y compris `depenses_devis` et
   `depenses_globales` (montants, charges, marges)**.
3. La restriction fine des lectures est donc assurée **à deux niveaux
   applicatifs seulement** :
   - l'**API** `/api/crm-data` (garde `autoriseAction` : le payload financier
     agrégé reste admin/lecture ; chaque lecture par module exige la capacité
     `read:<module>`) ;
   - l'**interface** `/admin` (navigation filtrée par capacités).
   Ces deux niveaux gouvernent ce que l'utilisateur **voit dans l'application**,
   pas ce que la base **servirait** à une requête directe.

Pour Fabrice (lecture seule de tous les modules opérationnels), cet écart est
**aligné avec l'intention** côté opérationnel : il est autorisé à consulter
clients/devis/contrats/interventions/rapports. Il reste **non souhaitable sur
les tables financières** : `depenses_*` lui sont masquées dans l'app mais
resteraient lisibles par requête directe tant que la RLS n'est pas durcie.

## 4. Écritures — réellement protégées

Rien à durcir côté écriture : `is_admin()` bloque au niveau base toute écriture
d'un non-admin, sur toutes les tables métier. Vérifié par la suite
`secure-routes` et par les politiques `*_write`/`*_admin_write`.

## 5. Solution implémentée — migration PRÉPARÉE (non appliquée)

Le durcissement est **codé** dans la migration
`supabase/migrations/20261217120000_rls_lecture_par_permission.sql` (ordonnée
**après** `20261216120000`, qui ajoute `admin_acces.permissions`). **Non
appliquée en production.**

1. **Fonction SQL `public.peut_lire(module text)`** — même patron de sécurité
   que `is_active_admin()` :
   - `SECURITY DEFINER`, `OWNER postgres`, `SET search_path TO ''` (tout
     schéma-qualifié : pas de détournement de search_path) ;
   - `REVOKE ALL FROM PUBLIC` puis `GRANT` à `anon`, `authenticated`,
     `service_role` (identique aux fonctions existantes) ;
   - identité via `auth.jwt() ->> 'email'` ; aucun SQL dynamique (`module` est
     une **donnée** servant de clé jsonb, pas de concaténation SQL → pas
     d'injection) ;
   - **pas de récursion** : ne lit que `public.admin_acces`, dont les politiques
     ne référencent pas `peut_lire` (et `OWNER postgres` contourne la RLS de
     `admin_acces`, non forcée). Vérifié : `prosecdef=t`, `proconfig=search_path=""`,
     `owner=postgres`, EXECUTE hors PUBLIC.

   ```sql
   create or replace function public.peut_lire(module text) returns boolean
     language sql stable security definer set search_path to '' as $$
     select exists (
       select 1 from public.admin_acces a
       where a.email = (auth.jwt() ->> 'email') and a.actif = true
         and ( a.role='admin' or a.role='lecture'
            or coalesce((a.permissions ->> ('read:'||module))::boolean, false) )
     );
   $$;
   ```

2. **Bascule des politiques SELECT** `is_active_admin()` → `peut_lire('<module>')`
   (DROP+CREATE atomiques dans la transaction de migration ; noms conservés) :

   | Table(s) | Module |
   |---|---|
   | `depenses_devis`, `depenses_globales` | `finances` (permission distincte) |
   | `clients`, `sites`, `client_interactions`, `client_statut_historique`, `documents` | `clients` |
   | `devis` | `devis` |
   | `contrats` | `contrats` |
   | `interventions`, `personnel` | `interventions` |
   | `rapports_visite`, `rapports_intervention`, `fiches_passage`, `certificats` | `rapports` |

   **Écritures NON touchées** (restent `is_admin()`). Politiques espace client
   (lecture de ses propres données) **non touchées**. `service_role` (BYPASSRLS)
   inchangé : les API gardent leurs propres gardes serveur.

3. **Résiduel assumé** : `stock_produits`, `stock_mouvements` restent en
   `is_active_admin()` (le stock n'est pas un module de permission fin ; faible
   sensibilité). À basculer vers un futur module `stock` si besoin.

## 6. Recette directe (hors mocks)

`supabase/rls-test/run.sh` monte un cluster Postgres **jetable** reproduisant la
sémantique Supabase (rôles `anon`/`authenticated`/`service_role` + `auth.jwt()`
lisant `request.jwt.claims`) et exécute les politiques en **rôle authenticated
avec claims JWT** — c.-à-d. comme une requête directe PostgREST. 27 assertions,
toutes passées : admin/lecture périmètre complet ; `fabrice` lit ses 7 modules
mais **pas** les finances ; commercial nu = déni ; `finance` (perm distincte) lit
les dépenses mais pas les clients ; inactif = déni ; anon = déni ; `service_role`
= bypass ; écritures commerciales INSERT refusées / UPDATE·DELETE 0 ligne ;
octroi/retrait d'une permission pris en compte **immédiatement**. La migration
réelle a aussi été appliquée sur un schéma portant les anciennes politiques
(DROP+CREATE OK, comportement post-migration correct).

## 7. Compatibilité des comptes existants

- **Admin / lecture** : `peut_lire` renvoie vrai → **périmètre inchangé**.
- **Aude GNANHOUIKPE** et **Christian** (commerciaux historiques) : leur
  parcours `/admin/prospection` passe **à 100 % par `/api/prospection`
  (service_role)**, qui **contourne la RLS**. La page prospection ne fait
  **aucune** lecture directe de table. **Aucune perte d'accès** à leurs données
  métier, **sans aucune permission à leur accorder**. Leurs écritures prospection
  restent autorisées (`autoriseEcritureProspection` : commercial sans capacité
  configurée = prospecteur historique conservé).
- Avant déploiement, **aucun commercial n'atteint la SPA principale** (tous
  redirigés) : la bascule RLS ne retire donc d'accès direct à personne.
- `Christian` : compte toujours actif tant que sa suspension n'est pas autorisée ;
  non impacté par la RLS (prospection via service_role).

## 8. Résumé

- Écritures d'un commercial : bloquées au niveau base (`is_admin()`) — inchangé.
- Lectures d'un commercial : **gouvernées par les permissions au niveau base**
  (`peut_lire`), une fois la migration appliquée. Finances = permission distincte.
- Résiduel : `stock_*` (faible sensibilité). À appliquer en prod après autorisation.
