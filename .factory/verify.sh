#!/usr/bin/env bash
# Verifies the project's existing checks: TypeScript type check (tsc --noEmit),
# node:test suites via tsx, and the Vite production build.
set -euo pipefail

cd "$(dirname "$0")/.."

# Install dependencies only if node_modules is absent. The committed lockfile is
# bun.lock and npm resolves vite/esbuild peers only with --legacy-peer-deps.
if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm_cache="${NPM_CONFIG_CACHE:-${npm_config_cache:-${HOME:-}/.npm}}"
  if [ -z "$npm_cache" ] || [ ! -w "$npm_cache" ]; then
    export npm_config_cache="${TMPDIR:-/tmp}/simple-seller-npm-cache"
    mkdir -p "$npm_config_cache"
  fi
  if ! npm install --no-audit --no-fund --no-package-lock --legacy-peer-deps; then
    echo "FAIL: dependency install" >&2
    exit 1
  fi
fi

echo "==> Type check: npx tsc --noEmit"
if ! npx tsc --noEmit; then
  echo "FAIL: type check" >&2
  exit 1
fi

echo "==> Tests: npx tsx --test src/domain/listingLogic.test.ts server/store.test.ts"
if ! npx tsx --test src/domain/listingLogic.test.ts server/store.test.ts; then
  echo "FAIL: tests" >&2
  exit 1
fi

echo "==> Build: npm run build"
if ! npm run build; then
  echo "FAIL: build" >&2
  exit 1
fi

echo "VERIFY: PASS (typecheck, tests, build)"
exit 0
