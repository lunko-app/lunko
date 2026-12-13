#!/usr/bin/env bash
# The store APK (app.lunko), unsigned, from this checkout and nothing else: no .env file, a native project made
# afresh from app.config.ts, Gradle's release build. Only the publisher signs it. CI runs the same steps.
#
#   npm ci
#   bash scripts/build-store-apk.sh [Gradle arguments, such as --max-workers=3]
#   node scripts/check-store-apk.mjs android/app/build/outputs/apk/release/app-release-unsigned.apk
set -euo pipefail
cd "$(dirname "$0")/.."

# A store build takes its settings from app.config.ts and its defaults only; Expo would read these files in.
for name in .env .env.local .env.production .env.production.local; do
  if [ -e "$name" ]; then
    echo "build-store-apk: $name is in the build folder; a store build takes no settings from a file" >&2
    exit 1
  fi
done
export EXPO_NO_DOTENV=1
export EXPO_NO_TELEMETRY=1
export LUNKO_ANDROID_PACKAGE=app.lunko
export NODE_ENV=production

# On Windows, @expo/config-plugins hands tinyglobby absolute patterns written with backslashes and the
# prebuild walks the whole drive: the shim gives those patterns forward slashes, for the prebuild only.
shim=""
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) shim="--require $(cygpath -m "$PWD/scripts/prebuild-glob-shim.cjs")" ;;
esac
EXPO_NO_GIT_STATUS=1 NODE_OPTIONS="${NODE_OPTIONS:-} $shim" npx expo prebuild --platform android --clean --no-install

cd android
./gradlew :app:assembleRelease "$@"
ls -l app/build/outputs/apk/release/app-release-unsigned.apk
