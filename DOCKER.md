# Docker — API KoraHire

L'API tourne sur un VPS : elle est publiée sous forme d'image Docker. Le front
(Nuxt sur Cloudflare) n'est pas concerné. Pour un déploiement sur Tenkai.cloud,
voir [`TENKAI.md`](./TENKAI.md).

## Publication automatique

Workflow : `.github/workflows/docker-publish.yml`.

À chaque **push sur `main`** (et via *Run workflow* manuel) :

1. `bun install --frozen-lockfile`
2. `bun run typecheck`
3. `bun run test unit`
4. build de l'image (`Dockerfile` multi-étapes)
5. push sur GitHub Container Registry

L'image n'est publiée que si les tests passent.

### Tags produits

| Tag | Usage |
| --- | --- |
| `latest` | dernier build de `main` |
| `sha-<court>` | build immuable, à épingler en production |
| `main` | nom de branche |

Image : `ghcr.io/<owner>/kora_server`.

### Prérequis côté GitHub

- *Settings → Actions → General → Workflow permissions* : autoriser
  `Read and write permissions` (ou au minimum le scope `packages: write`) pour
  que `GITHUB_TOKEN` puisse publier sur GHCR.
- La première publication crée le paquet. S'il est privé, le VPS doit
  s'authentifier pour le tirer.

## Utilisation sur le VPS

### Authentification (une seule fois)

Créer un token GitHub avec le scope `read:packages`, puis :

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <utilisateur-github> --password-stdin
```

### Lancer l'API

```bash
docker pull ghcr.io/<owner>/kora_server:latest

docker run -d \
  --name korahire-api \
  --restart unless-stopped \
  --env-file /opt/korahire/api.env \
  -p 8080:8080 \
  -v korahire_storage:/app/storage \
  ghcr.io/<owner>/kora_server:latest
```

- `HOST=0.0.0.0` et `PORT=8080` sont déjà les valeurs par défaut de l'image.
- Le conteneur tourne avec l'utilisateur non-root `node` ; `tini` sert de PID 1
  pour que `docker stop` envoie bien `SIGTERM` à Node.
- Variables minimales dans `api.env` : `APP_KEY`, `APP_URL`, `FRONTEND_URL`,
  `LOG_LEVEL`, `SESSION_DRIVER`, `DB_*`, `QUEUE_DRIVER`, `REDIS_*`,
  `DRIVE_DISK` (et les clés R2/NotchPay/analyse de CV selon l'usage). Voir
  `.env.example`.

### Migrations

```bash
docker exec -it korahire-api node ace.js migration:run --force
```

Ou en one-shot sur une image fraîche :

```bash
docker run --rm --env-file /opt/korahire/api.env \
  ghcr.io/<owner>/kora_server:sha-abc1234 \
  node ace.js migration:run --force
```

### Stockage des fichiers

Par défaut `DRIVE_DISK=fs` écrit dans `/app/storage` : monter un volume nommé
(comme ci-dessus) pour survivre aux redéploiements. Pour s'affranchir du
volume, passer à `DRIVE_DISK=r2`.

### File d'attente

Si `QUEUE_DRIVER=redis`, lancer un second conteneur avec la même image et la
même configuration, en remplaçant la commande par le worker de queue :

```bash
docker run -d --name korahire-worker --restart unless-stopped \
  --env-file /opt/korahire/api.env \
  ghcr.io/<owner>/kora_server:latest \
  node ace queue:work --queue=emails,maintenance
```

## Mise à jour et retour arrière

```bash
# Mise à jour
docker pull ghcr.io/<owner>/kora_server:latest
docker stop korahire-api && docker rm korahire-api
# relancer avec la même commande docker run

# Retour arrière : épingler un tag sha-
docker pull ghcr.io/<owner>/kora_server:sha-abc1234
```

## Build local

```bash
docker build -t korahire-api:local .
docker run --rm -p 8080:8080 -e HOST=0.0.0.0 -e PORT=8080 \
  --env-file .env korahire-api:local
```

Le `.dockerignore` exclut `node_modules`, `build`, `.env`, `storage` et `tmp`.
`.adonisjs/` reste inclus : il est versionné et contient le registre Tuyau
nécessaire à la compilation.
