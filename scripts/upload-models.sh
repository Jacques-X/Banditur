#!/usr/bin/env bash
# Kept for the old command: `bash scripts/upload-models.sh [ids…]` runs scripts/upload-models.mjs.
# With no ids it uploads the two Mac models (maltese-whisper, nemotron-reuse), as before.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ $# -eq 0 ]]; then set -- maltese-whisper nemotron-reuse; fi
exec node "$ROOT/scripts/upload-models.mjs" "$@"
