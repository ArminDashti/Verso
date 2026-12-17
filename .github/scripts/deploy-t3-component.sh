#!/usr/bin/env bash
# Deploy VersoChat (LibreChat) to Irancell-T31 from GitHub Actions.
# Uses the SERVER compose file in /cloud-admin/docker/versochat as-is (it
# carries fixed IPs, networks, env pins and restart policy the repo files lack -
# never overwrite its content, only update the service image tag).
# Builds on the runner, ships the image tar, tags the running image for
# rollback, backs up the server compose file (and SQLite DB if configured),
# health-checks the container, and rolls back the compose entry if the new
# container is not healthy. Never touches other stacks on the host.
set -euo pipefail

COMPONENT="${1:?Usage: deploy-t3-component.sh api}"
: "${T3_HOST:?T3_HOST secret is required}"
: "${T3_SSH_USER:?T3_SSH_USER secret is required}"
: "${T3_SSH_PORT:=22}"

SHA_SHORT="${GITHUB_SHA:-localsource}"
SHA_SHORT="${SHA_SHORT:0:7}"
WORKSPACE="${GITHUB_WORKSPACE:-$PWD}"
BACKUP_DIR=/cloud-admin/backups

DEPLOY_KEY="${HOME}/.ssh/deploy_key"
SSH_BASE=(ssh -i "$DEPLOY_KEY" -p "$T3_SSH_PORT" -o BatchMode=yes -o ConnectTimeout=30 -o StrictHostKeyChecking=yes)
REMOTE="${T3_SSH_USER}@${T3_HOST}"

case "$COMPONENT" in
  api)
    DEPLOY_DIR=/cloud-admin/docker/versochat
    COMPOSE_FILE=docker-compose.t3.yml
    IMAGE=versochat
    DOCKERFILE=Dockerfile
    SERVICE=api
    CONTAINER=versochat
    HEALTH_URL=http://127.0.0.1:3080/health
    # VersoChat stores data in MongoDB (not SQLite); no local DB file to copy.
    DB_PATH=""
    ;;
  *)
    echo "Unknown component: $COMPONENT" >&2
    exit 1
    ;;
esac

cd "$WORKSPACE"

echo ">> Building ${IMAGE}:${SHA_SHORT}"
docker build -f "$DOCKERFILE" -t "${IMAGE}:${SHA_SHORT}" .

# Stream the image compressed straight into the server's Docker daemon. This
# avoids a multi-GB tar on T31 (the host has limited free disk) and touches no
# running container.
echo ">> Streaming image to ${T3_HOST}:${T3_SSH_PORT}"
docker save "${IMAGE}:${SHA_SHORT}" | gzip -1 \
  | "${SSH_BASE[@]}" "$REMOTE" "gunzip | docker load"

# Server-side steps run as one stdin script (reliable on SSH :22 and :443 alike).
echo ">> Deploying ${SERVICE} on server"
"${SSH_BASE[@]}" "$REMOTE" \
  "IMAGE='${IMAGE}' SHA='${SHA_SHORT}' SERVICE='${SERVICE}' CONTAINER='${CONTAINER}' COMPOSE_FILE='${COMPOSE_FILE}' HEALTH_URL='${HEALTH_URL}' DB_PATH='${DB_PATH}' BACKUP_DIR='${BACKUP_DIR}' DEPLOY_DIR='${DEPLOY_DIR}' bash -s" <<'REMOTE_EOF'
set -euo pipefail
cd "$DEPLOY_DIR"

[ -f "$COMPOSE_FILE" ] || { echo "ERR missing server compose file: $COMPOSE_FILE" >&2; exit 1; }

docker network inspect t3-net >/dev/null 2>&1 \
  || { echo "ERR external network t3-net missing" >&2; exit 1; }

TS="$(date +%Y%m%d-%H%M%S)"
BDIR="${BACKUP_DIR}/${DEPLOY_DIR##*/}-predeploy-${TS}-${SHA}"
mkdir -p "$BDIR"

# Rollback tag for the currently running image (no-op on first deploy).
CURRENT_IMAGE="$(docker inspect "$CONTAINER" --format '{{.Config.Image}}' 2>/dev/null || true)"
if [ -n "$CURRENT_IMAGE" ]; then
  docker tag "$CURRENT_IMAGE" "${IMAGE}:pre-${SHA}" 2>/dev/null || true
fi

# Back up the server compose file before touching anything.
cp "$COMPOSE_FILE" "$BDIR/$COMPOSE_FILE"
echo ">> Compose backup: $BDIR"

# Back up the SQLite DB (with WAL sidecars) when the component uses one.
if [ -n "$DB_PATH" ] && docker inspect "$CONTAINER" >/dev/null 2>&1; then
  docker cp "$CONTAINER:${DB_PATH}" "$BDIR/$(basename "$DB_PATH")" \
    || echo "WARN DB not copied (first deploy?)"
  docker cp "$CONTAINER:${DB_PATH}-wal" "$BDIR/$(basename "$DB_PATH")-wal" 2>/dev/null || true
  docker cp "$CONTAINER:${DB_PATH}-shm" "$BDIR/$(basename "$DB_PATH")-shm" 2>/dev/null || true
  echo ">> DB backup: $BDIR"
fi

echo ">> Updating ${COMPOSE_FILE} image tag for ${SERVICE}"
cp "$COMPOSE_FILE" "${COMPOSE_FILE}.bak-pre-${SHA}"
sed -i -E "s|^([[:space:]]*image:[[:space:]]*)${IMAGE}:[^[:space:]]+|\1${IMAGE}:${SHA}|" "$COMPOSE_FILE"
if ! grep -q "image: ${IMAGE}:${SHA}" "$COMPOSE_FILE" \
   || ! docker compose -f "$COMPOSE_FILE" config -q; then
  echo "ERR failed to update/validate ${COMPOSE_FILE}; restoring backup" >&2
  cp "${COMPOSE_FILE}.bak-pre-${SHA}" "$COMPOSE_FILE"
  exit 1
fi

echo ">> Recreating ${SERVICE} (${IMAGE}:${SHA})"
docker compose -f "$COMPOSE_FILE" up -d --no-build --force-recreate "$SERVICE"

echo ">> Waiting for health: $HEALTH_URL"
HEALTHY=0
for _ in $(seq 1 60); do
  HAS_HEALTH="$(docker inspect -f '{{if .State.Health}}yes{{end}}' "$CONTAINER" 2>/dev/null || true)"
  if [ "$HAS_HEALTH" = "yes" ]; then
    STATE="$(docker inspect -f '{{.State.Health.Status}}' "$CONTAINER" 2>/dev/null || true)"
    if [ "$STATE" = "healthy" ]; then HEALTHY=1; break; fi
  else
    STATE="$(docker inspect -f '{{.State.Status}}' "$CONTAINER" 2>/dev/null || true)"
    if [ "$STATE" = "running" ] && docker exec "$CONTAINER" wget -qO- "$HEALTH_URL" >/dev/null 2>&1; then
      HEALTHY=1; break
    fi
  fi
  sleep 2
done

if [ "$HEALTHY" -eq 1 ]; then
  echo "OK ${SERVICE} healthy"
  exit 0
fi

echo "ERR ${SERVICE} did not become healthy; restoring previous compose entry" >&2
docker logs --tail 50 "$CONTAINER" >&2 || true
cp "${COMPOSE_FILE}.bak-pre-${SHA}" "$COMPOSE_FILE"
if [ -n "$CURRENT_IMAGE" ] && docker image inspect "$CURRENT_IMAGE" >/dev/null 2>&1; then
  docker tag "$CURRENT_IMAGE" "${IMAGE}:latest" 2>/dev/null || true
  docker compose -f "$COMPOSE_FILE" up -d --no-build --force-recreate "$SERVICE" >&2 || true
fi
exit 1
REMOTE_EOF

echo "OK ${COMPONENT} deployed (${IMAGE}:${SHA_SHORT})"
