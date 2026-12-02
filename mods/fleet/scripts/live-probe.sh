#!/usr/bin/env bash
# Live check of the fleet mod against the installed Claude Code: starts three haiku sessions in Herdr, about 5 minutes.
# Run after each Claude Code upgrade and before a release. Needs herdr and bun. Exit 0 = every line PASS.
set -euo pipefail
exec bun "$(cd "$(dirname "$0")" && pwd)/live-probe.ts" "$@"
