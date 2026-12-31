# Compact global MCP installer

From the repository root, use Python 3.9+ and Git to package a reviewed commit.
Choose an empty output directory outside the checkout.

```sh
out=$(mktemp -d)
python3 packaging/build-global.py HEAD "$out"
(cd "$out" && shasum -a 256 -c *.zip.sha256 && unzip -q *.zip &&
  cd "Codex Teams Global" && sh Install.command --verify-only)
```

The builder uses tracked files from the selected commit, records the commit
and file digests in the ZIP manifest and writes a separate SHA-256 checksum.
Verification downloads locked dependencies in temporary storage, checks the
private CLI version and exercises the isolated CLI and MCP verifier. It skips
global registration, login and model work. See [Start Here](global/Start%20Here.txt)
for installation, recovery and removal. The standalone package below is separate.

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
