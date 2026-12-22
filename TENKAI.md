# Déploiement Tenkai — API KoraHire

Rapport court pour déployer `kora_server` sur Tenkai.cloud selon le guide
AdonisJS, avec une image construite via **Bun** (installation et build) et un
runtime **Node 24**.

## 1. Image Docker

Le `Dockerfile` fourni :

- installe les dépendances avec `bun install --frozen-lockfile` ;
- compile avec `node ace build` (déclenché par `bun run build`) ;
- installe les dépendances de production avec `bun install --production --frozen-lockfile` dans `build/` ;
- tourne avec Node 24, `HOST=0.0.0.0`, `PORT=8080`, `NODE_ENV=production`,
  `SESSION_DRIVER=cookie`, `DB_CONNECTION=postgres`, `TZ=UTC` ;
- expose `GET /health` : `200` si l'app et PostgreSQL répondent, `503` sinon
  (contrôle `DbCheck` + mémoire).

L'image est publiée automatiquement sur GHCR par
`.github/workflows/docker-publish.yml` à chaque push sur `main` (après
typecheck + tests unitaires) :

```text
ghcr.io/arthurkouam/kora_server:latest
ghcr.io/arthurkouam/kora_server:main
ghcr.io/arthurkouam/kora_server:sha-<court>
```

Pousser les changements sur `main` (côté utilisateur, aucun push SSH disponible
depuis l'agent) déclenche le build et la publication.

## 2. Services managés

1. **PostgreSQL** : *Add resource → PostgreSQL*, nommer le service et attendre
   qu'il soit prêt.
2. **Redis** recommandé (file d'attente, rate limiting, jobs planifiés) :
   *Add resource → Redis* avec l'usage **Durable** (les jobs en attente
   doivent survivre aux redémarrages).

## 3. Application web Tenkai

1. *Add resource → Web application → Container image*.
2. Image : `ghcr.io/arthurkouam/kora_server:latest` (ou un tag `sha-` épinglé).
   Si le paquet GHCR est privé, choisir une credential qui peut le tirer.
3. Onglet **Variables** :
   - `APP_KEY` (**Sensitive**) — générer avec
     `node ace generate:key --show` et conserver la valeur (la changer
     déconnecte tous les utilisateurs).
   - `APP_URL` — URL publique HTTPS de l'API (ex. `https://api.korahire...`).
   - `FRONTEND_URL` — URL publique HTTPS du front (ex. `https://app.korahire...`).
   - `QUEUE_DRIVER=redis` (obligatoire ; `sync` uniquement si l'on renonce au
     worker Redis).
   - `LIMITER_STORE=redis` (défaut déjà `redis`, à ajouter si bind Redis).
4. **Lier PostgreSQL** : *Bind* le service, *Fill from a format → Separate
   variables* : renseigne `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`,
   `DB_DATABASE` attendus par l'application.
5. **Lier Redis** : *Bind* le service, *Separate variables* : renseigne
   `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD`
   (`REDIS_USERNAME` est pris en charge, valeur par défaut `default`).

### Variables optionnelles selon les usages

- **Emails** (défaut `MAIL_MAILER=json` = emails seulement journalisés) :
  `MAIL_MAILER=smtp`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`,
  `SMTP_PASSWORD`, `MAIL_FROM_ADDRESS`, `MAIL_FROM_NAME`.
- **Fichiers persistants** (le disque du conteneur est éphémère) :
  `DRIVE_DISK=r2`, `R2_ENDPOINT`, `R2_BUCKET`, `R2_KEY`, `R2_SECRET`
  (bucket S3-compatible, par ex. bucket Tenkai).
- **Analyse de CV** (offre Enterprise) : `CV_PARSER_API_URL`,
  `CV_PARSER_API_KEY`, `CV_PARSER_MODEL`.
- **NotchPay** : `NOTCHPAY_MODE=sandbox|production`, `NOTCHPAY_PUBLIC_KEY`,
  `NOTCHPAY_SECRET_KEY`, `NOTCHPAY_HASH_KEY`.

## 4. Migrations et health check

1. *More actions → Change configuration…* → **Pre-deploy commands** :
   ```sh
   node ace migration:run --force
   ```
   `--force` est obligatoire en production (sinon la commande s'arrête sans
   migrer). Ne pas mettre les migrations dans le `CMD`.
2. Onglet **Configuration** → **Health check** : chemin `/health`.
   Tenkai ne bascule le trafic qu'une fois `/health` en `200`.

## 5. Worker de file d'attente

Les emails, notifications, l'expiration des candidatures et le nettoyage du
vivier passent par `@adonisjs/queue` (queues `emails` et `maintenance`), et les
tâches récurrentes de `start/scheduler.ts` sont dispatchées par ce même worker.

Créer *Add resource → Background worker* avec la même image, les mêmes
variables et les mêmes bindings PostgreSQL/Redis, et pour **Entrypoint** :

```sh
node ace queue:work --queue=emails,maintenance
```

Sans worker, les jobs restent en file et ne sont jamais exécutés.

## 6. Déployer et vérifier

1. Cliquer **Deploy**.
2. Vérifier `https://<domaine>/health` → `200` avec `"isHealthy": true`.
3. En cas d'échec, consulter **Details** / **Logs** :
   - `Missing environment variable` : variable à ajouter ;
   - `Cannot find package` : dépendance runtime à mettre dans `dependencies` ;
   - `ECONNREFUSED` en pre-deploy : base non liée ou `DB_HOST`/`DB_PORT` faux ;
   - `503` sur `/health` : le JSON indique le contrôle en échec (souvent la DB).

## 7. Vérifications faites localement

- `./node_modules/.bin/tsc --noEmit` : OK.
- `node ace build` + `bun install --production --frozen-lockfile` : OK
  (installation de prod simulée avec le lockfile).
- Démarrage du build de production avec les variables minimales + PostgreSQL
  local : `GET /health` → `200` ; base injoignable → `503` avec le détail du
  contrôle DB en échec ; arrêt propre sur `SIGTERM`.
- Tests : `node ace test unit` (15/15) et
  `tests/functional/health.spec.ts` (1/1) passés.
- `node ace list` dans `build/` confirme `migration:run`, `queue:work` et
  `generate:key`.
