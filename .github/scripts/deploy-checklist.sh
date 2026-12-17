#!/usr/bin/env bash
# Pre-deploy checklist for T31 auto-deploy.
# Runs first in the workflow, before any test/build/deploy step.
# Checks: branch is main, required secrets exist, changed files contain no
# secret/binary files and no file over 5 MiB.
set -euo pipefail

fail=0

if [ "${GITHUB_REF:-}" != "refs/heads/main" ]; then
  echo "::error::T31 auto-deploy only runs from main (got ${GITHUB_REF:-unknown})"
  fail=1
fi

missing=""
[ -n "${T3_SSH_PRIVATE_KEY:-}" ] || missing="$missing T3_SSH_PRIVATE_KEY"
[ -n "${T3_HOST:-}" ] || missing="$missing T3_HOST"
[ -n "${T3_SSH_USER:-}" ] || missing="$missing T3_SSH_USER"
if [ -n "$missing" ]; then
  echo "::error::Missing required repository secrets:$missing (Settings > Secrets and variables > Actions)"
  fail=1
fi

before="${BEFORE_SHA:-}"
after="${AFTER_SHA:-HEAD}"
if [ -z "$after" ] || [ "$after" = "0000000000000000000000000000000000000000" ]; then
  after=HEAD
fi

if [ -z "$before" ] || [ "$before" = "0000000000000000000000000000000000000000" ] || ! git cat-file -e "${before}^{commit}" 2>/dev/null; then
  if git rev-parse -q --verify "${after}^" >/dev/null 2>&1; then
    files="$(git diff-tree --no-commit-id --name-only -r "$after")"
  else
    files="$(git ls-tree -r --name-only "$after")"
  fi
else
  files="$(git diff --name-only --diff-filter=ACMR "$before" "$after")"
fi

is_forbidden() {
  local f="$1" base
  base="$(basename "$f")"
  case "$f" in
    .env|*/.env) return 0 ;;
  esac
  case "$base" in
    .env.example|.env.sample|.env.template) return 1 ;;
    .env|.env.*) return 0 ;;
    *.pem|*.key|*.p12|*.pfx|*.jks|*.ppk) return 0 ;;
    id_rsa*|id_ed25519*|id_ecdsa*|id_dsa*) return 0 ;;
    *.exe|*.dll|*.msi) return 0 ;;
  esac
  return 1
}

bad=""
big=""
while IFS= read -r f; do
  [ -n "$f" ] || continue
  if is_forbidden "$f"; then
    bad="$bad $f"
  fi
  size="$(git cat-file -s "${after}:${f}" 2>/dev/null || echo 0)"
  if [ "${size:-0}" -gt 5242880 ]; then
    big="$big ${f}(${size})"
  fi
done <<< "$files"

if [ -n "$bad" ]; then
  echo "::error::Forbidden secret/binary files in commit:$bad"
  fail=1
fi
if [ -n "$big" ]; then
  echo "::error::Files larger than 5 MiB in commit:$big"
  fail=1
fi

if [ "$fail" -ne 0 ]; then
  exit 1
fi

echo "OK checklist: branch, secrets, and file policy passed"
