#!/bin/sh
# Usage: build-fcc.sh PREFIX [COMPILER_REV BINTOOLS_REV]
#        build-fcc.sh --revisions
#
# Build the Fuzix Compiler Kit and the Fuzix Bintools it assembles and links
# with into PREFIX. The compiler finds its passes and libraries under PREFIX
# from then on, so the build cannot be moved.
set -eu

compiler=https://codeberg.org/EtchedPixels/Fuzix-Compiler-Kit.git
bintools=https://codeberg.org/EtchedPixels/Fuzix-Bintools.git

# The daily build checks out the same revisions it used for the cache key.
if [ "$1" = --revisions ]; then
    cc=$(git ls-remote --exit-code "$compiler" refs/heads/main)
    bt=$(git ls-remote --exit-code "$bintools" refs/heads/main)
    echo "compiler=${cc%%[[:space:]]*}"
    echo "bintools=${bt%%[[:space:]]*}"
    exit 0
fi

prefix=$(mkdir -p "$1" && cd "$1" && pwd)
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT

git clone -q "$bintools" "$src/bintools"
git -C "$src/bintools" checkout -q "${3:-main}"
make -C "$src/bintools" -j"$(nproc)" CCROOT="$prefix/" >/dev/null
make -C "$src/bintools" CCROOT="$prefix/" install >/dev/null

git clone -q "$compiler" "$src/compiler"
git -C "$src/compiler" checkout -q "${2:-main}"
# The compiler's own build runs the bintools it just installed.
PATH="$prefix/bin:$PATH" make -C "$src/compiler" CCROOT="$prefix/" bootstuff >/dev/null
PATH="$prefix/bin:$PATH" make -C "$src/compiler" CCROOT="$prefix/" install >/dev/null
# A Bintools change alone can change the linked program.
cc=$(git -C "$src/compiler" rev-parse --short HEAD)
bt=$(git -C "$src/bintools" rev-parse --short HEAD)
echo "$cc, bintools $bt" > "$prefix/version"
