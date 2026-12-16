#!/bin/bash
# Use a clean, explicitly scoped context, including when run from a developer checkout.
set -euo pipefail
sha=${1:?Expected full commit SHA}
[[ $sha =~ ^[a-f0-9]{40}$ && $(git rev-parse HEAD) == "$sha" ]] || exit 1
context=$(mktemp -d)
trap 'rm -rf -- "$context"' EXIT
git archive "$sha" -- Dockerfile .dockerignore package.json package-lock.json \
  'tsconfig*.json' vite.config.ts index.html src public/app backend \
  ':(exclude)backend/.env*' ':(exclude)backend/media' ':(exclude)backend/.venv' |
  tar -xf - -C "$context"
unexpected=$(find "$context" \( -type l -o -name '.env*' -o -name '*.env' -o -name '*.pem' \
  -o -name '*.key' -o -name '*.p12' -o -name '*.pfx' -o -name 'id_ed25519*' -o -name 'id_rsa*' \
  -o -name '*.sqlite*' -o -name '*.dump' -o -name '*.bak' -o -name '*.sql' \) -print -quit)
if [[ -n $unexpected ]]; then
  echo 'Unexpected file in build context' >&2
  exit 1
fi
docker buildx build --load --platform linux/amd64 --provenance=false \
  --build-arg "RELEASE_SHA=$sha" --tag "tool-tracker:release-$sha" "$context"
