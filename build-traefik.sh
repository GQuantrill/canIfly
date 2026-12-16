#!/usr/bin/env bash
#
# Deploy canIfly behind Traefik: pull, build, restart. Same flow as nexum's.
# `set -e`: a failed pull or build stops BEFORE `up`, so a broken build never
# replaces the running site.
#
# Usage:  ./build-traefik.sh
set -euo pipefail

# Everything lives in main() so a `git pull` that changes this file mid-run
# can't make bash misread lines it hasn't run yet.
main() {
  cd "$(dirname "$0")"

  local compose=(-f docker-compose.yml -f docker-compose.traefik.yml)
  if [[ -n "${PG_HOST_BIND:-}" ]]; then
    compose+=(-f docker-compose.dbhost.yml)
    echo "==> PG_HOST_BIND=${PG_HOST_BIND} set: publishing Postgres on the host"
  fi

  echo "==> [1/4] git pull"
  local before after script
  before=$(git rev-parse HEAD)
  git pull
  after=$(git rev-parse HEAD)

  # If the pull changed this script, re-run the new version once.
  script=$(basename "$0")
  if [[ "${before}" != "${after}" && -z "${CANIFLY_DEPLOY_REEXECED:-}" ]] \
     && ! git diff --quiet "${before}" "${after}" -- "${script}"; then
    echo "==> deploy script changed in this pull; re-running the updated version"
    CANIFLY_DEPLOY_REEXECED=1 exec "$0" "$@"
  fi

  echo "==> [2/4] docker compose build"
  docker compose "${compose[@]}" build

  echo "==> [3/4] docker compose up -d"
  docker compose "${compose[@]}" up -d --remove-orphans

  echo "==> [4/4] prune dangling images and week-old build cache"
  docker image prune -f || true
  docker builder prune -f --filter "until=168h" || true

  echo "==> done. Container status:"
  docker compose "${compose[@]}" ps
}

main "$@"
