#!/usr/bin/env bash
# Builds the private-rings native library for Android and copies it into the module's jniLibs,
# plus the rings-cli tool for device checks over adb.
#
#   ANDROID_NDK_HOME=<ndk 27+> ./build-android.sh [arm64|x86_64|all]
#
# Optional:
#   SPR_MOBILE_SDK_DIR  a local checkout of the pinned wallet SDK commit, used instead of fetching it
#   CARGO_TARGET_DIR    where cargo builds (defaults to ./target)
#   CARGO_OFFLINE=1     build only from crates already on this machine
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
module="$(dirname "$here")"
which="${1:-arm64}"
: "${ANDROID_NDK_HOME:?set ANDROID_NDK_HOME to an NDK (27 or newer)}"

case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) host="windows-x86_64"; cmd=".cmd"; exe=".exe" ;;
  Darwin) host="darwin-x86_64"; cmd=""; exe="" ;;
  *) host="linux-x86_64"; cmd=""; exe="" ;;
esac
bin="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/$host/bin"
api=24
# 16 KB pages: required for apps on Android 15+ devices that use them.
page_flags="-C link-arg=-Wl,-z,max-page-size=16384"

args=(build --release --manifest-path "$here/Cargo.toml" --lib --bin rings-cli)
if [ -n "${SPR_MOBILE_SDK_DIR:-}" ]; then
  args+=(--config "patch.\"https://github.com/helius-labs/privacy-ring-mobile-sdk.git\".spr-mobile.path = \"$SPR_MOBILE_SDK_DIR/packages/spr_mobile/native/spr-mobile\"")
fi
[ "${CARGO_OFFLINE:-0}" = "1" ] && args+=(--offline)
target_dir="${CARGO_TARGET_DIR:-$here/target}"

build() {
  local triple="$1" abi="$2" clang="$3"
  local upper
  upper="$(echo "$triple" | tr 'a-z-' 'A-Z_')"
  local lower="${triple//-/_}"
  export "CARGO_TARGET_${upper}_LINKER=$bin/${clang}${api}-clang${cmd}"
  export "CARGO_TARGET_${upper}_AR=$bin/llvm-ar${exe}"
  export "CARGO_TARGET_${upper}_RUSTFLAGS=$page_flags"
  export "CC_${lower}=$bin/${clang}${api}-clang${cmd}"
  export "AR_${lower}=$bin/llvm-ar${exe}"
  cargo "${args[@]}" --target "$triple"
  local out="$module/android/src/main/jniLibs/$abi"
  mkdir -p "$out"
  "$bin/llvm-strip${exe}" --strip-unneeded -o "$out/liblunko_rings.so" "$target_dir/$triple/release/liblunko_rings.so"
  echo "$abi: $(wc -c < "$out/liblunko_rings.so") bytes -> $out/liblunko_rings.so"
}

case "$which" in
  arm64) build aarch64-linux-android arm64-v8a aarch64-linux-android ;;
  x86_64) build x86_64-linux-android x86_64 x86_64-linux-android ;;
  all)
    build aarch64-linux-android arm64-v8a aarch64-linux-android
    build x86_64-linux-android x86_64 x86_64-linux-android
    ;;
  *) echo "usage: $0 [arm64|x86_64|all]" >&2; exit 2 ;;
esac
