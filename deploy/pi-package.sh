#!/usr/bin/env bash
# Publish the committed Pi package and its runtime dependencies outside the checkout.
set -euo pipefail

repo=$(git -C "$(dirname -- "$0")" rev-parse --show-toplevel)
revision=$(git -C "$repo" rev-parse --verify 'HEAD^{commit}')
home=$(realpath -m "${XDG_DATA_HOME:-$HOME/.local/share}/second-brain/pi")
case "$home/" in "$repo/"*) echo 'Release directory must be outside the checkout' >&2; exit 1;; esac
package="$home/current/packages/pi-second-brain"
extensions="${XDG_CONFIG_HOME:-$HOME/.config}/pimote/extensions"
legacy="$extensions/archive-memory"
listener="$extensions/archive-memory.mjs"
loader=$(bun -e 'console.log(`export { default } from ${JSON.stringify(process.argv[1])};`)' "$package/pimote/index.mjs")
if [[ -e "$legacy" || -L "$legacy" ]]; then
  printf 'Move the standalone archive extension out of Pimote before deploying: %s\n' "$legacy" >&2
  exit 1
fi
if [[ -L "$listener" ]] || { [[ -e "$listener" ]] && { [[ ! -f "$listener" ]] || [[ "$(<"$listener")" != "$loader" ]]; }; }; then
  printf 'Refusing to replace the existing Pimote extension: %s\n' "$listener" >&2
  exit 1
fi
mkdir -p "$home/releases"
exec 9>"$home/.deploy.lock"
flock -x 9
stage=$(mktemp -d "$home/.stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
release="$home/releases/$revision"
if [[ ! -d "$release" ]]; then
  mkdir "$stage/release"
  git -C "$repo" archive "$revision" -- package.json bun.lock src packages/pi-second-brain | tar -x -C "$stage/release"
  (cd "$stage/release" && ONNXRUNTIME_NODE_INSTALL_CUDA=skip bun install --production --frozen-lockfile --backend=copyfile)
  mv -T "$stage/release" "$release"
fi
ln -s "releases/$revision" "$stage/current"
mv -Tf "$stage/current" "$home/current"
mkdir -p "$extensions"
if [[ ! -e "$listener" ]]; then
  (set -o noclobber; printf '%s\n' "$loader" > "$listener")
fi
printf 'Deployed %s at %s\n' "$revision" "$package"
printf 'Pimote archive listener: %s. Run /reload in Pimote to activate it.\n' "$listener"
