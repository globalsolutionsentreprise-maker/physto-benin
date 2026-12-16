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

## 5. Architecture cible pour restreindre les lectures par module et par utilisateur

Évolution **non appliquée** (hors périmètre de cette mission ; à cadrer et
valider séparément). Deux briques :

1. **Fonction SQL de capacité**, lisant les mêmes capacités que le code :

   ```sql
   create or replace function public.peut_lire(module text)
   returns boolean language sql stable as $$
     select exists (
       select 1 from public.admin_acces a
       where a.email = (auth.jwt() ->> 'email')
         and a.actif
         and ( a.role = 'admin'
            or a.role = 'lecture'
            or coalesce((a.permissions ->> ('read:' || module))::boolean, false) )
     );
   $$;
   ```

2. **Remplacement progressif, table par table**, de
   `FOR SELECT USING (is_active_admin())` par
   `FOR SELECT USING (peut_lire('<module>'))`, en priorité sur les tables
   sensibles :

   | Table(s) | Module |
   |---|---|
   | `depenses_devis`, `depenses_globales` | `finances` (prioritaire) |
   | `clients`, `sites`, `client_interactions`, `client_statut_historique` | `clients` |
   | `devis` | `devis` |
   | `contrats` | `contrats` |
   | `interventions` | `interventions` |
   | `rapports_visite`, `rapports_intervention`, `fiches_passage`, `certificats` | `rapports` |

   Procéder **une table à la fois**, avec recette authentifiée par profil après
   chaque bascule : le code applicatif (`lib/permissions.mjs`,
   `ACTION_CAPACITE`) utilise déjà exactement la même grille `read:<module>`, la
   RLS ne ferait que la refléter au niveau base.

**Ne pas modifier les politiques RLS existantes sans nécessité démontrée et sans
validation préalable.** La bascule prioritaire (tables `depenses_*` → module
`finances`) est le premier incrément recommandé si l'on veut fermer l'écart
décrit au §3.

## 6. Résumé

- Écritures d'un commercial : **bloquées au niveau base** (solide).
- Lectures d'un commercial : **restreintes par l'API et l'interface**, **pas
  encore par la RLS**. Un compte actif peut lire directement les tables en
  `is_active_admin()`, finances comprises.
- Durcissement : fonction `peut_lire(module)` + bascule table par table,
  finances en premier. Cadrage et validation requis avant toute application.
