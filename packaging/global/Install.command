#!/bin/sh
set -eu
umask 077
PATH="${PATH:-/usr/bin:/bin}:/opt/homebrew/bin:/usr/local/bin"
export PATH
for tool in node npm git; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "Missing $tool. Install Node.js 22.22 or newer with npm and Git, then try again." >&2
    exit 1
  fi
done
if ! node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>22||major===22&&minor>=22?0:1)'; then
  echo "Install Node.js 22.22 or newer, then try again." >&2
  exit 1
fi
cd "$(dirname "$0")"
exec node ./install.mjs "$@"
