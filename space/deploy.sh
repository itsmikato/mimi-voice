#!/bin/sh
# Create (once) and update the Hugging Face Space behind "record your own voice". Needs `hf auth login` once.
# Usage: space/deploy.sh [user/space]      default: itsmikato/mimi-voice
set -e
SPACE=${1:-itsmikato/mimi-voice}
HERE=$(cd "$(dirname "$0")" && pwd); HF="$HERE/../.venv/bin/hf"; TMP=$(mktemp -d)
cp "$HERE/Dockerfile" "$HERE/README.md" "$HERE/app.py" "$HERE/voice.py" "$HERE/../mimi_core.py" "$HERE/../paint/data/data.json" "$TMP/"
"$HF" repos create "$SPACE" --type space --sdk docker --public --flavor cpu-basic --exist-ok
"$HF" upload "$SPACE" "$TMP" . --repo-type space --commit-message "Update Mimi voice server ($(git -C "$HERE" rev-parse --short HEAD))"
rm -rf "$TMP"
echo "https://huggingface.co/spaces/$SPACE  →  https://$(echo "$SPACE" | tr / -).hf.space"
