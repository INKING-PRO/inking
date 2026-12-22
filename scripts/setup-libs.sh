#!/usr/bin/env bash
# Fetches the Solidity libraries at pinned versions into packages/contracts/lib (not committed).
# On this PC the libs were copied from apps/zsocial/contracts/lib (same versions), so this script
# is only for a fresh machine. It downloads from GitHub: ask the owner before running it.
#   v4-core  v4.0.0 (tag commit e50237c) — Uniswap's v4.0.0 release tag
#   solmate  4b47a19 — the commit v4-core v4.0.0 pins as a submodule (needed by PoolManager.sol)
#   forge-std v1.17.0 — test framework (same version as the other apps in this repo)
#   openzeppelin-contracts v5.7.0
set -euo pipefail
cd "$(dirname "$0")/../packages/contracts"
mkdir -p lib

fetch() { # dir url ref
  local dir=$1 url=$2 ref=$3
  if [ -d "$dir/.git" ]; then echo "$dir present"; return; fi
  git init -q "$dir"
  git -C "$dir" remote add origin "$url"
  git -C "$dir" fetch -q --depth 1 origin "$ref"
  git -C "$dir" checkout -q FETCH_HEAD
  echo "$dir @ $(git -C "$dir" rev-parse --short HEAD)"
}

fetch lib/v4-core https://github.com/Uniswap/v4-core.git refs/tags/v4.0.0
fetch lib/v4-core/lib/solmate https://github.com/transmissions11/solmate.git 4b47a19038b798b4a33d9749d25e570443520647
fetch lib/forge-std https://github.com/foundry-rs/forge-std.git refs/tags/v1.17.0
fetch lib/openzeppelin-contracts https://github.com/OpenZeppelin/openzeppelin-contracts.git refs/tags/v5.7.0
