#!/bin/sh
set -eu

supports_kernel() {
    [ -x "$1" ] && "$1" -e '
        var version = process.versions.node.split(".").map(Number)
        process.exit(version[0] > 20 || (version[0] === 20 && version[1] >= 19) ? 0 : 1)
    ' >/dev/null 2>&1
}

if [ -n "${NODE_BINARY:-}" ]; then
    node_binary=$(command -v "$NODE_BINARY" || true)
    if ! supports_kernel "$node_binary"; then
        printf 'error: NODE_BINARY (%s) must point to Node.js 20.19 or later.\n' "$NODE_BINARY" >&2
        exit 1
    fi
else
    node_binary=
    for candidate in "$(command -v node || true)" /opt/homebrew/bin/node /usr/local/bin/node \
        "${NVM_DIR:-$HOME/.nvm}"/versions/node/v*/bin/node; do
        if supports_kernel "$candidate"; then
            node_binary=$candidate
            break
        fi
    done
    if [ -z "$node_binary" ]; then
        printf '%s\n' 'error: Node.js 20.19 or later was not found. Set NODE_BINARY to its absolute path in the Xcode target Build Settings.' >&2
        exit 1
    fi
fi

script_dir=$(cd "$(dirname "$0")" && pwd)
printf 'Building the TypeScript kernel with Node.js %s\n' "$("$node_binary" --version)"
exec "$node_binary" "$script_dir/build-kernel.mjs" "$@"
