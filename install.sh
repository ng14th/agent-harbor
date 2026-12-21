#!/usr/bin/env bash
# Agent Harbor user installer for macOS and Linux/WSL.
set -euo pipefail

die() { printf 'Agent Harbor: %s\n' "$*" >&2; exit 1; }
[[ $# == 0 ]] || die 'This installer takes no options. Choose a port with agent-harbor start PORT.'
[[ "$(id -u)" != 0 ]] || die 'Run as your regular account, without sudo.'
case "$(uname -s)" in
  Darwin|Linux) ;;
  *) die 'Use macOS or Linux. On Windows, run this inside WSL.' ;;
esac
for tool in git node npm tmux; do
  command -v "$tool" >/dev/null 2>&1 || die "Install $tool first (see the README requirements)."
done
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || major === 22 && minor >= 13 ? 0 : 1)' ||
  die 'Node.js 22.13 or newer is required.'
[[ "${HOME:-}" == /* && -d "$HOME" ]] || die 'HOME must be an existing absolute directory.'

repo=https://github.com/ng14th/agent-harbor.git
parent="$HOME/.local/share"
source="$parent/agent-harbor"
bin="$HOME/.local/bin"
launcher="$bin/agent-harbor"
[[ ! -e "$source" && ! -L "$source" ]] ||
  die "The download directory already exists: $source. Use agent-harbor update for installations; see the README for an interrupted install."
if [[ -e "$launcher" || -L "$launcher" ]] || command -v agent-harbor >/dev/null 2>&1; then
  die 'An agent-harbor command already exists. Use its existing checkout or agent-harbor update.'
fi
mkdir -p -- "$parent" "$bin"
staging=$(mktemp -d "$parent/.agent-harbor-install.XXXXXX")
trap 'rm -rf -- "$staging"' EXIT
git clone --branch main --single-branch -- "$repo" "$staging/checkout"
(cd "$staging/checkout" && npm ci)
# Reserve the final directory before moving files; never overwrite another install.
mkdir -- "$source" || die "Could not reserve the installation directory: $source"
# Keep the checkout path stable when launchd/systemd register it.
mv -- "$staging/checkout" "$source/checkout"
project="$source/checkout"
node "$project/bin/agent-harbor.js" install --no-start
ln -s -- "$project/bin/agent-harbor.js" "$launcher"
printf '\nInstalled without starting Agent Harbor.\n'
case ":$PATH:" in
  *":$bin:"*) ;;
  *) printf '%s\n' 'If the command is not found, run: export PATH="$HOME/.local/bin:$PATH"';;
esac
printf '%s\n' 'Start on your chosen port: agent-harbor start 4333'
