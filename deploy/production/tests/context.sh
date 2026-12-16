#!/bin/bash
# Synthetic local repository. No external remotes, credentials, builds or downloads.
set -euo pipefail
scripts=$(cd "$(dirname "$0")/.." && pwd)
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES
export HOME="$scratch" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
cd "$scratch"
git init -q fixture
cd fixture
mkdir -p src public/app backend/media backend/.venv
touch Dockerfile .dockerignore package.json package-lock.json tsconfig.json vite.config.ts index.html
touch src/app.ts public/app/icon.png backend/manage.py backend/.env.example backend/media/example backend/.venv/fixture
commit_fixture() {
  git add -f .
  git -c user.name=Fixture -c user.email=fixture@example.invalid commit -qm fixture
  git rev-parse HEAD
}
sha=$(commit_fixture)
echo modified > src/app.ts
touch src/untracked.ts
mkdir -p "$scratch/bin"
export PATH="$scratch/bin:$PATH"
cat > "$scratch/bin/docker" <<'MOCK'
#!/bin/bash
set -euo pipefail
echo "$1" >> "$HOME/attempts"
if [[ $1 == image ]]; then
  # Reject an image with the wrong revision before creating a network.
  echo another-revision
  exit 0
fi
[[ $1 == buildx ]] || exit 1
context=${!#}
[[ -f $context/src/app.ts && ! -s $context/src/app.ts && ! -e $context/src/untracked.ts ]] || exit 1
[[ -f $context/backend/manage.py && ! -e $context/backend/.env.example ]] || exit 1
[[ ! -e $context/backend/media && ! -e $context/backend/.venv && ! -e $context/.git ]] || exit 1
MOCK
chmod +x "$scratch/bin/docker"
bash "$scripts/build-image.sh" "$sha"
if bash "$scripts/build-image.sh" 0000000000000000000000000000000000000000; then exit 1; fi
if bash "$scripts/check-image.sh" "$sha"; then exit 1; fi
for file in src/.env.local backend/example.dump public/app/fixture.key src/link; do
  if [[ $file == src/link ]]; then ln -s app.ts "$file"; else touch "$file"; fi
  sha=$(commit_fixture)
  if bash "$scripts/build-image.sh" "$sha" 2>"$scratch/error"; then exit 1; fi
  grep -q 'Unexpected file' "$scratch/error"
  rm "$file"
done
[[ $(cat "$scratch/attempts") == $'buildx\nimage' ]] || exit 1
echo "Verified committed-only context, exclusions and rejection of stale SHA, wrong image, env, dump, key and symlink."
