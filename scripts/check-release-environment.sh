#!/usr/bin/env bash
set -euo pipefail

endpoint="/repos/${GITHUB_REPOSITORY}/environments/stability-release"
gh api "$endpoint" > "$RUNNER_TEMP/environment.json"
gh api --paginate --slurp "$endpoint/deployment-branch-policies" > "$RUNNER_TEMP/branch-policies.json"
node scripts/release-guards.mjs check-environment \
  --env-json "$RUNNER_TEMP/environment.json" \
  --branch-policies-json "$RUNNER_TEMP/branch-policies.json" \
  --name stability-release --expected-branch stability
