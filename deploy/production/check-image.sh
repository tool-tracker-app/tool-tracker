#!/bin/bash
# Never publish a port, mount host data, pull implicitly, or use production Compose.
set -euo pipefail
sha=${1:?Expected full commit SHA}
[[ $sha =~ ^[a-f0-9]{40}$ ]] || exit 1
image="tool-tracker:release-$sha"
[[ $(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image") == "$sha" ]] || exit 1
[[ $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image") == linux/amd64 ]] || exit 1
id=$(docker image inspect --format '{{.Id}}' "$image")
network=
db=
api=
worker=
cleanup() {
  for cid in "$worker" "$api" "$db"; do
    if [[ -n $cid ]]; then docker rm -fv "$cid" >/dev/null || true; fi
  done
  if [[ -n $network ]]; then docker network rm "$network" >/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 1' INT TERM
network=$(docker network create --internal "tt-verify-$(openssl rand -hex 10)")
opts=(--pull=never --platform linux/amd64 --network "$network")
db=$(docker run -d "${opts[@]}" --network-alias db --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_DB=fixture -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture postgres:17-alpine)
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U fixture -d fixture >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U fixture -d fixture
app=("${opts[@]}" -e POSTGRES_HOST=db -e POSTGRES_PORT=5432 -e POSTGRES_DB=fixture
  -e POSTGRES_USER=fixture -e POSTGRES_PASSWORD=fixture -e DJANGO_DEBUG=0
  -e DJANGO_SECRET_KEY=isolated-test-only -e DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1
  -e NELSON_ENVIRONMENT=production -e GUNICORN_CMD_ARGS=--no-control-socket "$id")
docker run --rm "${app[@]}" sh -ec '
  test "$(id -u)" != 0
  test -z "$(find /app -name ".env*" -print -quit)"
  test -s /app/web/index.html && test -s /app/web/sw.js && test -s /app/web/manifest.webmanifest || exit 1
  test -d /app/web/assets
  python manage.py migrate --noinput >/dev/null
  python manage.py migrate --check
  python manage.py check_database_schema
  python manage.py generate_platform_openapi --output contracts/openapi.json --check
'
api=$(docker run -d "${app[@]}")
worker=$(docker run -d --no-healthcheck "${app[@]}" python manage.py run_platform_worker)
ready=0
for i in {1..60}; do
  for cid in "$api" "$worker"; do
    [[ $(docker inspect --format '{{.State.Running}} {{.RestartCount}}' "$cid") == 'true 0' ]] || exit 1
  done
  if docker exec "$api" python -c 'import json, urllib.request; assert json.load(urllib.request.urlopen("http://127.0.0.1:8000/healthz", timeout=3)) == {"status":"ok"}' 2>/dev/null &&
    docker logs --tail 200 "$worker" 2>&1 | grep -F 'Platform worker started' >/dev/null; then
    ready=$((ready+1))
    if (( ready >= 3 )); then
      echo "Verified image $id for $sha"
      exit 0
    fi
  else
    ready=0
  fi
  sleep 1
done
echo 'API or worker failed to stabilize' >&2
exit 1
