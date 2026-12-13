#!/usr/bin/env bash
# Unit tests of the private rings crate on the host, with its wallet SDK at the commit Cargo.toml pins.
#
#   bash modules/private-rings/rust/run-host-tests.sh
#
# Cargo.lock was written with the SDK patched in from a checkout, as build-android.sh does with
# SPR_MOBILE_SDK_DIR. The tests patch it in the same way, so `cargo test --locked` resolves exactly the
# crates of the lock file and never changes it.
#
# Optional:
#   SPR_MOBILE_SDK_DIR  a local checkout of the pinned SDK commit, used instead of fetching it
#   CARGO_TARGET_DIR    where cargo builds (defaults to ./target)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
sdk_url="https://github.com/helius-labs/privacy-ring-mobile-sdk.git"
rev="$(sed -n 's|.*privacy-ring-mobile-sdk\.git", rev = "\([0-9a-f]\{40\}\)".*|\1|p' "$here/Cargo.toml")"
[ -n "$rev" ] || { echo "Cargo.toml pins no commit of the wallet SDK" >&2; exit 1; }

sdk="${SPR_MOBILE_SDK_DIR:-}"
if [ -z "$sdk" ]; then
  sdk="$(mktemp -d)/privacy-ring-mobile-sdk"
  git init -q "$sdk"
  git -C "$sdk" fetch -q --depth 1 "$sdk_url" "$rev"
  git -C "$sdk" checkout -q FETCH_HEAD
fi
[ "$(git -C "$sdk" rev-parse HEAD)" = "$rev" ] || { echo "the wallet SDK checkout is not at $rev" >&2; exit 1; }
echo "wallet SDK $rev"

cargo test --manifest-path "$here/Cargo.toml" --locked --lib \
  --config "patch.\"$sdk_url\".spr-mobile.path = \"$sdk/packages/spr_mobile/native/spr-mobile\""
