#!/usr/bin/env bash
set -e
mkdir -p src
echo 'export const list = (json: boolean) => json ? "[]" : "";' > src/cli.ts
git init -q && git add -A && git -c user.name=eval -c user.email=eval@example.com commit -qm "feat: --json flag"
