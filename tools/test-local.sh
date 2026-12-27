#!/usr/bin/env bash
# Run the same platform checks as GitHub Actions without a Docker engine.
set -euo pipefail
cd "$(dirname "$0")/.."
bash examples/commerce/tools/prepare-workspace.sh
for module in platform platform/seopdari platform/portal; do
  npm --prefix "$module" ci --no-fund --no-audit --include=dev
done
npm --prefix platform run test:unit
npm --prefix platform run test:integration
npm --prefix platform/seopdari test
npm --prefix platform/portal run check
npm --prefix platform/portal run build
npm --prefix platform run test:portal
bash platform/test/package-smoke.sh
python3 tools/check-docs.py
