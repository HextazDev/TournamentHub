# TournamentHub - Directives pour Claude Code & Antigravity

## 📌 Vue d'ensemble du Projet

**TournamentHub** est une plateforme e-sport multi-jeux de gestion de tournois combinant un Bot Discord (Node.js/Express) et une Application Web (Next.js 16 Back-office & Portail public).

### Architecture du Monorepo
* **`apps/bot`** : Backend Node.js / Express 5 + Discord.js 14 + Supabase Client (`@hub/bot`).
  * Gère les commandes Discord, les interactions (boutons, modales, select menus), la synchronisation des salons/rôles et les planifications de tournois (`SchedulerService`).
  * Expose une API HTTP interne sur le port 8080 (avec route `/health` et routes sécurisées par `BOT_API_SECRET`).
* **`apps/web`** : Frontend Next.js 16 (React 19) App Router + Tailwind CSS v4 + NextAuth v4 (`@hub/web`).
  * Espace public spectateurs/joueurs (`/[guildId]`) et Back-office organisateurs (`/admin/[guildId]`).
* **`packages/shared`** : Types TypeScript de domaine, interfaces et schémas Zod partagés (`@hub/shared`).
* **`supabase`** : Configuration PostgreSQL locale, migrations SQL (`supabase/migrations/*.sql`), fonctions RPC et politiques RLS.
* **`docs/EDGE_CASES.md`** : Registre vivant des cas limites, invariants multi-tenant et règles de résilience (brackets, BYE, scores, check-in, Discord). Chaque entrée a un ID stable (`BRK-02`, `SEC-01`…) et un statut de couverture (✅ Testé / 🛡️ Garde-fou / ⚠️ Non couvert).
* **`docs/KNOWN_ISSUES.md`** : Bugs constatés et non encore corrigés, vus côté organisateur / joueur (symptôme, contournement, issue de suivi). Une ligne y entre avec son issue et en sort quand le correctif est fusionné.

---

## 🌐 Configuration propre à chaque instance

Les consignes publiques décrivent l'architecture et les commandes du projet. Les adresses d'administration, inventaires de services, identifiants de projets cloud, chemins locaux et procédures d'exploitation propres au mainteneur restent dans une documentation privée, hors du suivi Git.

- Utiliser uniquement les environnements et services explicitement autorisés pour la tâche. Une URL citée dans une documentation ne donne pas l'autorisation de contacter le service.
- Fournir les paramètres et secrets par l'environnement de l'instance. Ne jamais placer de token dans une URL, un exemple versionné, un log ou un message GitHub.
- Analyser les diagnostics localement par défaut. Avant tout partage de logs, stack traces, dumps ou données de joueurs, retirer les secrets et données personnelles ; ne transmettre que le minimum nécessaire, vers la destination expressément autorisée par l'utilisateur.
- Ne pas déployer ni contacter la production pour une simple tâche de développement. Toute opération de production doit être demandée et vérifiée séparément.

---

## 🛠️ Maintenance de cette Doc & des Skills (Source Unique)

* **`.agents/skills/*/SKILL.md` est la source unique** de chaque processus. Cette doc (et ses alias `AGENTS.md` / `GEMINI.md`) ainsi que les commandes `.claude/commands/*.md` ne font que **pointer** vers les skills : ne jamais y recopier le contenu d'un skill (risque de divergence).
* Toute évolution d'un processus se fait dans le `SKILL.md` concerné, avec un **bump de `version`** dans son frontmatter.
* Les rapports d'audit préfixent leurs IDs d'anomalies par **`AUD-`** (`AUD-SEC-01`…) pour éviter toute collision avec les IDs du registre `docs/EDGE_CASES.md` (`SEC-NN`, `BRK-NN`…).
* Pas de sections « prompts prêts à copier » dans les skills : les correctifs se décrivent directement dans le rapport.
* `allowed-tools` dans le frontmatter d'un skill restreint les outils utilisables (ex : `issue-ritual` n'autorise aucun `git add` / `git commit` / `git push`).

---

## 🧭 Rituel Obligatoire pour Résoudre une Issue

> [!IMPORTANT]
> **Avant de toucher au code pour résoudre une issue, appliquer OBLIGATOIREMENT le Skill de rituel :**
> * **Skill complet (source unique)** : `.agents/skills/issue-ritual/SKILL.md` (accessible aussi via `.claude/skills/issue-ritual`)
> * **Commande rapide Claude Code** : `/resolve-issue <NUMERO>`

Le rituel en 5 phases — cadrage Git → récapitulatif & plan avec **validation utilisateur obligatoire** → implémentation TDD strict (Verify RED, anti-bandaids, sécurité multi-tenant) → porte de vérification « Evidence Before Claims » (`make test` / `make lint` / `make build` + i18n) → bilan final **sans auto-commit** — est défini **uniquement** dans le SKILL.md. Ne pas recopier son contenu ici.

---

## 🧐 Code Reviewer Intransigeant (Skill d'Audit Staff Engineer)

Le monorepo intègre un skill d'audit complet pour évaluer le code avec un niveau d'exigence maximal (Architecture, Sécurité, Perf, Clean Code, Typage, Tests) :
* **Skill complet** : `.agents/skills/code-reviewer/SKILL.md` (accessible aussi via `.claude/skills/code-reviewer`)
* **Commandes rapides** :
  * `/code-review` : Audite le diff de la branche courante.
  * `/code-review --full` : Audite l'architecture globale du monorepo.
  * `/code-review <chemin/vers/fichier>` : Audite un fichier spécifique.

---

## 🧪 Test Auditor (Audit Approfondi de Testabilité & Fiabilité)

Skill d'audit dédié à l'évaluation impitoyable de la suite de tests Vitest (Staff QA / Test Architect) :
* **Skill complet** : `.agents/skills/test-auditor/SKILL.md`
* **Commande rapide** : `/test-audit [--all | <service> | <fichier_test>]`

---

## 🔒 Security Auditor (Audit de Sécurité Multi-Tenant & AppSec)

Skill d'audit dédié à la sécurité applicative, au cloisonnement strict et à la protection des endpoints :
* **Skill complet** : `.agents/skills/security-auditor/SKILL.md`
* **Commande rapide** : `/security-audit [--full | <routes> | <migrations>]`

---

## 🌍 i18n Auditor (Audit des Traductions FR / EN)

Skill d'audit de l'internationalisation web & bot (parité des dictionnaires, clés fantômes, textes en dur, formatage des dates, résolution de la langue) :
* **Skill complet** : `.agents/skills/i18n-auditor/SKILL.md`
* **Script mécanique** : `node .agents/skills/i18n-auditor/scripts/check-i18n.mjs` (exit 1 si anomalie bloquante)
* **Commande rapide** : `/i18n-audit [--all | --diff | <chemin>]`

---

## 💡 Issue Crafter (Atelier d'Idéation, Qualification & Triage)

Permet de transformer une idée brute en spécification "Agent-Ready" après un échange critique, et de la publier/trier sur GitHub Project #2 :
* **Skill complet** : `.agents/skills/issue-crafter/SKILL.md`
* **Commande rapide** : `/create-issue [description ou idée]`

---

## 🐝 Orchestration `/swarm`, Ownership & Agents Dédiés

Pour les audits multi-pistes et les chantiers parallélisables (ex : triage de backlog, features touchant bot + web + tests), le dépôt définit des agents dédiés sous `.agents/agents/` et des règles d'ownership strictes :

### Agents personnalisés (`.agents/agents/`)
* **`@verifier`** (`.agents/agents/verifier.md`) : Reviewer **read-only** obligatoire en fin de `/swarm`. Vérifie chaque `chemin:ligne` (1-based), relance les commandes de preuve (`make test` / `make lint` / `check-i18n.mjs` / `make db-test-rls` / `make db-types-check`) et répond uniquement `[accepted]` ou `[rejected]` (`AUD-VER-*`). **À lancer sur un modèle différent des workers** pour éviter les angles morts partagés.
* **`@spec-challenger`** (`.agents/agents/spec-challenger.md`) : Reviewer adversarial **stateless** (*pattern Elephant-Goldfish*). À invoquer dans un contexte vierge pour challenger une RFC (`docs/rfc/`) ou un plan Phase 2 avant implémentation (`AUD-SPEC-*`).

### Réglage Orchestrator recommandé
* **Planification & coordination** : `Orchestrator` (Gemini 4 Neon `High` planifie et arbitre, workers `Hydrogen` exécutent en parallèle). Réserver `xhigh` aux bugs coriaces ou audits d'architecture profonds.

### Ownership des pistes `/swarm`
* **`apps/bot/`** → piste `@bot` (services, routes Express, commandes Discord, tests Vitest bot).
* **`apps/web/`** → piste `@web` (pages Next.js 16, composants React 19, hooks, locales web).
* **`packages/shared/`** → **zone partagée verrouillée** : un seul worker à la fois (ou le `@coordinator`), avec rebuild immédiat obligatoire (`npm run build --workspace=@hub/shared`) avant que `@bot`/`@web` ne consomment les types.
* **`supabase/migrations/` & `supabase/tests/`** → **zone sensible protégée** : aucune modification sans mandat explicite du `@coordinator` + contrôle `@verifier` / `security-auditor`.
* **`docs/EDGE_CASES.md` & `docs/KNOWN_ISSUES.md`** → mis à jour en clôture par le `@coordinator` (ou une piste dédiée) pour éviter les conflits d'édition concurrents.

### Critères de clôture (« Done means ») d'un worker `/swarm`
* Les commandes de vérification du périmètre passent sans erreur (`make test`, `make lint`, `check-i18n.mjs` si texte visible).
* Chaque constat dans un rapport comporte un `chemin/relatif:ligne` (1-based) ; tout élément non exécuté est explicitement marqué `non mesuré`.
* Rapport adressé à `@verifier` en **15 lignes max** (fichiers touchés, commandes lancées, écarts résiduels).
* **Interdictions absolues** : ne jamais toucher `.env*`, éditer hors de son ownership, pousser, déployer ou exécuter `git commit` automatiquement.

---

## 🛠️ Commandes Makefile & Scripts Essentiels (Sans Watch)

Le projet utilise un `Makefile` pour orchestrer les tâches monorepo. **Toujours exécuter les commandes sans mode interactif/watch.**

### 1. Tests Unitaires
```bash
# Via Makefile (compile @hub/shared puis exécute Vitest en mode 'run' sur tout le monorepo)
make test

# Ou via npm
npm run test

# Exécuter un fichier de test spécifique
npx vitest run apps/bot/src/__tests__/BracketGeneratorService.test.ts

# Filtrer les tests par nom de suite
npx vitest run apps/bot -t "BracketGenerator"
```

### 2. Linting & Validation de Types
```bash
# Via Makefile (compile @hub/shared puis valide le typage shared/bot avec tsc --noEmit + eslint sur web)
make lint

# Typecheck granulaire par package
npx tsc --noEmit --project packages/shared/tsconfig.json
npx tsc --noEmit --project apps/bot/tsconfig.json
npx tsc --noEmit --project apps/web/tsconfig.json
```

### 3. Compilation & Build
```bash
# Compiler le monorepo complet dans l'ordre de dépendance (Shared -> Bot -> Web)
make build

# Compiler uniquement packages/shared (déjà inclus dans make test, make lint et make build) :
make build-shared
# Équivalent hors Makefile, à lancer avant npx vitest / npx tsc après modification de packages/shared :
npm run build --workspace=@hub/shared
```

### 4. Environnement Local, Docker & Graphe de Codebase (Graphify)
```bash
make supabase-start   # Démarre la stack Supabase locale (Docker)
make supabase-stop    # Arrête la stack Supabase locale
make db-init          # Applique les migrations SQL sur la base locale
make dev              # Démarre Next.js et le Bot Discord en arrière-plan
make dev-logs         # Affiche les logs en direct des conteneurs
make dev-stop         # Arrête les conteneurs de dev
make graph-update     # Met à jour le graphe AST local Graphify (graphify-out/, non versionné)
```

---

## 📐 Conventions TypeScript & Monorepo

### 1. Gestion des Types Partagés (`packages/shared`)
* Toute structure de données partagée (`Tournament`, `Phase`, `Match`, `Team`, `User`) et tout schéma Zod commun doit résider dans un module cohésif sous `packages/shared/src/domain/*.ts` ou `packages/shared/src/schemas/*.ts` (< 400 lignes par module) et être ré-exporté depuis le barrel public `packages/shared/src/index.ts`. Les utilitaires bas niveau sous `packages/shared/src/internal/` restent privés et ne doivent jamais être ré-exportés ni dépendre de `domain/` ou `schemas/`.
* **Règle absolue** : Après chaque modification dans `packages/shared`, les fichiers `dist/index.d.ts` et `dist/index.js` doivent être régénérés. `make test`, `make lint` et `make build` le font automatiquement (cible `build-shared`) ; pour toute commande hors Makefile (`npx vitest`, `npx tsc`, IDE), lancer `npm run build --workspace=@hub/shared`.
* Importer dans `apps/bot` et `apps/web` exclusivement via `@hub/shared`.

### 2. Typage Strict (`apps/bot`)
Le `tsconfig.json` du bot applique un typage strict renforcé :
* `noUncheckedIndexedAccess: true` : L'accès aux tableaux ou clés d'objets (`arr[i]`, `dict[key]`) renvoie `T | undefined`. Toujours vérifier l'existence avec des guards (`if (!item) return;`) ou l'opérateur de coalescence nulle `??`.
* `exactOptionalPropertyTypes: true` : Ne jamais assigner la valeur `undefined` à une clé optionnelle (`foo?: string`), sauf si son type autorise explicitement `string | undefined`.

### 3. Spécificités Next.js 16 & React 19 (`apps/web`)
* **Paramètres asynchrones** : Dans Next.js App Router, `params` et `searchParams` sont des Promises (`const { guildId } = await params;`).
* **Composants Client** : Placer obligatoirement `"use client";` au tout début des fichiers utilisant l'interactivité ou des hooks React.
* **Composant Link** : Utiliser impérativement `<Link href="...">` de `next/link` pour la navigation interne.
* **Effets React** : Ne pas appeler de `setState` synchrone directement dans le corps d'un `useEffect`.

### 4. Base de Données & Supabase
* **Enums PostgreSQL** :
  * `tournament_status` : `'DRAFT'`, `'REGISTRATION'`, `'ACTIVE'`, `'COMPLETED'`, `'ARCHIVED'`.
  * `phase_type` : `'ROUND_ROBIN'`, `'SINGLE_ELIM'`, `'SWISS'`, `'DOUBLE_ELIM'`.
* **Cloisonnement Multi-Tenant** :
  * Toute requête SQL ou mutation API doit être vérifiée et restreinte par `guild_id` ou via `verifyTournamentGuild` / `verifyPhaseGuild` (`apps/bot/src/utils/tenant.ts`).
* **Migrations** : Tout changement de schéma SQL doit être formalisé dans un nouveau fichier timestampé sous `supabase/migrations/`.

### 5. Registre Vivant des Cas Limites (`docs/EDGE_CASES.md`)
* Toute modification de code impactant la génération de brackets/poules/rondes suisses, la gestion des BYE et forfaits, la validation des scores, les fenêtres d'inscription/check-in, le cloisonnement multi-tenant ou la résilience Discord DOIT maintenir [`docs/EDGE_CASES.md`](docs/EDGE_CASES.md) rigoureusement synchronisé.
* Un cas limite n'est maîtrisé que s'il est prouvé par un test (`make test`) ou un garde-fou explicite. Les lignes ⚠️ sont des bugs latents connus : ne jamais les aggraver, et les traiter via une issue dédiée.

### 6. Journalisation Structurée & Observabilité
* **Logger Winston (`apps/bot/src/utils/logger.ts`)** :
  * Utiliser systématiquement `logger.info()`, `logger.warn()` et `logger.error()` à la place de `console.log()` anarchiques.
  * Formats adaptés : mode développement lisible avec couleurs et timestamps, mode production structuré.
* **Horodatage Standardisé PM2 (`--time`)** :
  * PM2 préfixe automatiquement les flux avec `YYYY-MM-DD HH:mm:ss: `.
  * Interdiction d'ajouter des dates ISO brutes manuelles dans les messages textuels.
* **Ségrégation Stderr vs Stdout** :
  * `stdout` : Démarrage du bot, réceptions d'événements, synchronisations d'équipes et de brackets.
  * `stderr` : Erreurs API Discord, rejets de requêtes Supabase, exceptions inattendues.
  * Consulter les flux dans l'environnement autorisé ; conserver les adresses d'administration et moyens d'authentification hors des consignes publiques.
* **Capture des Crashs & Stack Traces (Bus PM2)** :
  * Toujours transmettre l'objet `Error` complet : `logger.error('Échec génération bracket:', error)`.
  * Si l'exploitant utilise le bus PM2 (`pm2.launchBus`), les alertes doivent rester sur une destination autorisée et exclure secrets et données personnelles.
* **Diagnostics volumineux** :
  * Ne jamais dumper de brackets JSON volumineux dans la console.
  * Conserver les dumps localement par défaut. Tout transfert externe nécessite une destination autorisée et une suppression préalable des secrets et données de joueurs.

---

## 🐙 Conventions de Commits & PR

* Appliquer rigoureusement la convention **Conventional Commits** :
  * `feat(scope): description` (Nouvelle fonctionnalité)
  * `fix(scope): description` (Correction de bug)
  * `ux(scope): description` (Amélioration UI / Toast / Dialogue)
  * `refactor(scope): description` (Refactoring interne)
  * `test(scope): description` (Tests unitaires)
* Toujours mentionner le numéro de ticket GitHub associé (ex: `#20`).
