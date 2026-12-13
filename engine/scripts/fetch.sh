#!/bin/sh
# Fetches one commit by its full hash. git checks every object against that hash, so the content matches the pin.
# Usage: fetch.sh <dir> <repository> <commit>
set -eu
dir=$1 repo=$2 commit=$3
git init -q "$dir"
git -C "$dir" fetch -q --depth 1 "$repo" "$commit"
git -C "$dir" -c advice.detachedHead=false checkout -q FETCH_HEAD
test "$(git -C "$dir" rev-parse HEAD)" = "$commit"
