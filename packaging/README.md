# Compact Mac package

Build from the repository root on macOS with a clean, committed revision.
This saves a ZIP in a new temporary directory. Only tracked application
files and the starter workspace go into the archive. Installed dependencies,
local team history and the developer's own workspace are excluded.

```sh
set -eo pipefail
out=$(mktemp -d)
mkdir "$out/Codex Teams"
git archive HEAD package.json package-lock.json src public scripts plugins \
  .agents/skills/codex-teams protocol LICENSE README.md SECURITY.md PROTOCOL.md \
  VALIDATION.md CLOUD.md RELEASE_CHECKLIST.md | tar -xf - -C "$out/Codex Teams"
git archive HEAD:packaging/mac | tar -xf - -C "$out/Codex Teams"
(cd "$out" && zip -q -9 -ry Codex-Teams-Mac-compact.zip "Codex Teams")
echo "$out/Codex-Teams-Mac-compact.zip"
```

Extract into a new folder. Open `Set Up.command` once, then follow
`Start Here.txt`. Setup uses npm with the two lockfiles to install the
application dependencies and the separate Codex runtime locally. It leaves
the global installation alone. Run `node src/cli.js verify-install` inside
the extracted folder for an isolated check without starting model work.
