#!/usr/bin/env bash
# A local copy of production for one image tag: PostgreSQL 17, the backend and nginx on a private Docker
# network, at http://localhost:8091, from an empty database every time. The Mac has no `docker compose`,
# so the three containers are started one by one, with the same settings as docker-compose.yml.
# Usage: scripts/prodcopy/up.sh <tag>   (images awg-backend:<tag> and awg-frontend:<tag>, built as deploy/deploy.sh does)
# Then:  node scripts/prodcopy/check.mjs   and   scripts/prodcopy/down.sh
set -euo pipefail
TAG="${1:?image tag, e.g. the short commit}"
DIR="${AWG_PRODCOPY_DIR:-$HOME/.awg-prodcopy}"
mkdir -p "$DIR"; chmod 700 "$DIR"
if [ ! -f "$DIR/backend.env" ]; then
  # Test values for this local copy only; they never leave this folder.
  ( umask 077; cat > "$DIR/backend.env" <<EOF
DB_URL=jdbc:postgresql://postgres:5432/awg_check
DB_USERNAME=awg
DB_PASSWORD=$(openssl rand -hex 16)
STAFF_GABY_PASSWORD=$(openssl rand -hex 12)
STAFF_ANDRES_PASSWORD=$(openssl rand -hex 12)
SHOP_ENABLED=true
PUBLIC_BASE_URL=http://localhost:8091
CORS_ORIGINS=http://localhost:8091
UPLOADS_DIR=/data/uploads
FORWARD_HEADERS=native
EOF
  )
fi
DB_PASSWORD="$(grep '^DB_PASSWORD=' "$DIR/backend.env" | cut -d= -f2)"
"$(dirname "$0")/down.sh" >/dev/null
docker network create awgcheck >/dev/null
docker run -d --name awgcheck-postgres --network awgcheck --network-alias postgres \
  -e POSTGRES_DB=awg_check -e POSTGRES_USER=awg -e POSTGRES_PASSWORD="$DB_PASSWORD" \
  -v awgcheck_pg:/var/lib/postgresql/data postgres:17-alpine >/dev/null
for _ in $(seq 1 30); do docker exec awgcheck-postgres pg_isready -U awg -d awg_check >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker run -d --name awgcheck-backend --network awgcheck --network-alias backend --env-file "$DIR/backend.env" \
  -v awgcheck_uploads:/data/uploads "awg-backend:$TAG" >/dev/null
for _ in $(seq 1 40); do
  status=$(docker exec awgcheck-backend bash -c "exec 3<>/dev/tcp/127.0.0.1/8080 && printf 'GET /api/health HTTP/1.0\r\nHost: localhost\r\n\r\n' >&3 && head -1 <&3" 2>/dev/null || true)
  case "$status" in *200*) break;; esac
  sleep 3
done
# nginx resolves "backend" when it starts, so it goes last.
docker run -d --name awgcheck-frontend --network awgcheck -p 127.0.0.1:8091:80 "awg-frontend:$TAG" >/dev/null
sleep 2
echo "local copy of $TAG: $(curl -fsS http://127.0.0.1:8091/api/health)"
