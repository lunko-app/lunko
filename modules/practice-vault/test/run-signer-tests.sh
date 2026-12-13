#!/usr/bin/env bash
# Host tests of the phone's ML-DSA-44 signer core (../android/src/main/cpp/pq_signer.c): the self-checks in
# signer-test.c, then NIST's ACVP vectors for ML-DSA-44 (key pairs from seeds, signature verification).
# The core is built with mldsa-native at the commit ../android/CMakeLists.txt pins and with the phone's
# definitions. Linux with a C compiler, git, curl and Python 3; CI runs it on every change.
#
#   bash modules/practice-vault/test/run-signer-tests.sh [work folder]
#
# Optional: MLDSA_NATIVE_DIR, a checkout of that commit instead of fetching it; ACVP_DIR, a folder with the
# ACVP json-files instead of downloading them (the files are checked against the hashes below either way).
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
cpp="$here/../android/src/main/cpp"
work="${1:-${RUNNER_TEMP:-/tmp}/lunko-signer-test}"
mkdir -p "$work"

commit="$(sed -n 's/^set(MLDSA_NATIVE_COMMIT \([0-9a-f]\{40\}\))$/\1/p' "$here/../android/CMakeLists.txt")"
[ -n "$commit" ] || { echo "no pinned mldsa-native commit in ../android/CMakeLists.txt" >&2; exit 1; }

# NIST ACVP-Server, the commit of release v1.1.0.43 that mldsa-native tests against, and the files' hashes.
acvp_commit=975de31eb83d87039ec88934fdc47d8c312b892d
acvp_files="
43e81ad820e495dbcad086fe27c1008393a8c32100bbbff77c558c3f06dcefef ML-DSA-keyGen-FIPS204/prompt.json
361f47ca19d592adcc66ff2cb591686ad785fea157b295648738bed6921a68df ML-DSA-keyGen-FIPS204/expectedResults.json
e2cba4589389756fa0bea1a7e6837138bf0a81f9d14234c9ee8f6d33caa1654e ML-DSA-sigVer-FIPS204/prompt.json
e1d84ef1b2f35196278ab0b0ed6a46ec62cc03d2dfa92c564199e1999bfb8ea6 ML-DSA-sigVer-FIPS204/expectedResults.json
"

# mldsa-native at the pinned commit.
src="${MLDSA_NATIVE_DIR:-$work/mldsa-native}"
if [ -z "${MLDSA_NATIVE_DIR:-}" ] && [ ! -d "$src/.git" ]; then
  git init -q "$src"
  git -C "$src" fetch -q --depth 1 https://github.com/pq-code-package/mldsa-native.git "$commit"
  git -C "$src" checkout -q FETCH_HEAD
fi
head="$(git -c safe.directory='*' -C "$src" rev-parse HEAD)"
[ "$head" = "$commit" ] || { echo "mldsa-native must be at $commit, found $head" >&2; exit 1; }
echo "mldsa-native $head"

# The ACVP vectors.
vectors="${ACVP_DIR:-$work/acvp}"
echo "$acvp_files" | while read -r sum name; do
  [ -n "$name" ] || continue
  if [ -z "${ACVP_DIR:-}" ] && [ ! -f "$vectors/$name" ]; then
    mkdir -p "$vectors/$(dirname "$name")"
    curl -fsSL --retry 3 -o "$vectors/$name" \
      "https://raw.githubusercontent.com/usnistgov/ACVP-Server/$acvp_commit/gen-val/json-files/$name"
  fi
  echo "$sum  $vectors/$name" | sha256sum -c --quiet - || { echo "unexpected ACVP file: $name" >&2; exit 1; }
done
echo "ACVP-Server $acvp_commit, 4 files checked"

# The core, with the phone's definitions (../android/CMakeLists.txt), and the driver.
cc -O2 -std=c99 -Wall -Wextra -Werror=unused-result \
  -DMLD_CONFIG_PARAMETER_SET=44 -DMLD_CONFIG_NAMESPACE_PREFIX=mldsa44 -DMLD_CONFIG_INTERNAL_API_QUALIFIER=static \
  -I "$cpp" -I "$src/mldsa" \
  "$here/signer-test.c" "$cpp/pq_signer.c" "$src/mldsa/mldsa_native.c" -o "$work/signer-test"

"$work/signer-test" self
python3 "$here/run-acvp.py" "$work/signer-test" "$vectors"
