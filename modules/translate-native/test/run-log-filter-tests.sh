#!/usr/bin/env bash
# Host test of the log filter (../android/src/main/cpp/log_filter.c): builds it with a stand-in liblog.so,
# once as Android 11 and later and once as Android 10, and runs log-filter-test.c against each. Linux with
# a C compiler and a jni.h: from JAVA_HOME, from an Android NDK, or named by JNI_H.
#
#   bash modules/translate-native/test/run-log-filter-tests.sh [work folder]
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
cpp="$here/../android/src/main/cpp"
work="${1:-${RUNNER_TEMP:-/tmp}/lunko-log-filter-test}"
mkdir -p "$work/jni" "$work/android11" "$work/android10"

# jni.h: a JDK's needs its platform folder; an NDK's stands alone.
jni=()
if [ -n "${JNI_H:-}" ]; then
  ln -sf "$JNI_H" "$work/jni/jni.h" && jni=(-I "$work/jni")
elif [ -n "${JAVA_HOME:-}" ] && [ -f "$JAVA_HOME/include/jni.h" ]; then
  jni=(-I "$JAVA_HOME/include" -I "$JAVA_HOME/include/linux")
else
  for ndk in "${ANDROID_NDK_HOME:-}" "${ANDROID_NDK_LATEST_HOME:-}" "${ANDROID_NDK_ROOT:-}"; do
    found="$(ls "$ndk"/toolchains/llvm/prebuilt/*/sysroot/usr/include/jni.h 2>/dev/null | head -1 || true)"
    if [ -n "$ndk" ] && [ -n "$found" ]; then
      ln -sf "$found" "$work/jni/jni.h" && jni=(-I "$work/jni") && break
    fi
  done
fi
[ ${#jni[@]} -gt 0 ] || { echo "no jni.h: set JAVA_HOME, ANDROID_NDK_HOME or JNI_H" >&2; exit 1; }

flags=(-O2 -std=c11 -Wall -Wextra -Werror -fPIC)
cc "${flags[@]}" -shared "$here/fake-liblog.c" -o "$work/android11/liblog.so"
cc "${flags[@]}" -DOLD_ANDROID -shared "$here/fake-liblog.c" -o "$work/android10/liblog.so"
# The filter as the phone builds it (../android/CMakeLists.txt): its own shared library, linked with dl.
cc "${flags[@]}" "${jni[@]}" -shared "$cpp/log_filter.c" -o "$work/liblunko_log_filter.so" -ldl
cc "${flags[@]}" "${jni[@]}" "$here/log-filter-test.c" -o "$work/log-filter-test" \
  -L "$work" -llunko_log_filter -ldl -Wl,-rpath,"$work"

LD_LIBRARY_PATH="$work/android11" "$work/log-filter-test" android11
LD_LIBRARY_PATH="$work/android10" "$work/log-filter-test" android10
