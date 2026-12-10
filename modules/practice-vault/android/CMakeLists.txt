cmake_minimum_required(VERSION 3.14)
project(lunko_pq_signer C)

# mldsa-native (Apache-2.0 OR ISC OR MIT), the FIPS 204 ML-DSA library under the signing core. The build
# takes it by commit (the v2.1.0 release) and keeps no copy of it in this repository.
set(MLDSA_NATIVE_COMMIT c9999d77599a9f0f0281ad745ad59a83f177b22c)
include(FetchContent)
FetchContent_Declare(mldsa_native
  GIT_REPOSITORY https://github.com/pq-code-package/mldsa-native.git
  GIT_TAG ${MLDSA_NATIVE_COMMIT})
FetchContent_GetProperties(mldsa_native)
if(NOT mldsa_native_POPULATED)
  FetchContent_Populate(mldsa_native)
endif()

# Whatever the source (fetched, or a local checkout through FETCHCONTENT_SOURCE_DIR_MLDSA_NATIVE), it
# must be that commit.
find_package(Git REQUIRED)
execute_process(
  COMMAND "${GIT_EXECUTABLE}" -c safe.directory=* -C "${mldsa_native_SOURCE_DIR}" rev-parse HEAD
  OUTPUT_VARIABLE MLDSA_NATIVE_HEAD
  OUTPUT_STRIP_TRAILING_WHITESPACE
  RESULT_VARIABLE MLDSA_NATIVE_GIT)
if(NOT MLDSA_NATIVE_GIT EQUAL 0 OR NOT MLDSA_NATIVE_HEAD STREQUAL MLDSA_NATIVE_COMMIT)
  message(FATAL_ERROR "mldsa-native must be at ${MLDSA_NATIVE_COMMIT}, found '${MLDSA_NATIVE_HEAD}'")
endif()

add_library(lunko_pq_signer SHARED
  src/main/cpp/pq_signer.c
  src/main/cpp/pq_signer_jni.c
  ${mldsa_native_SOURCE_DIR}/mldsa/mldsa_native.c)
target_include_directories(lunko_pq_signer PRIVATE src/main/cpp ${mldsa_native_SOURCE_DIR}/mldsa)
# The same configuration as the command-line signer: ML-DSA-44 only, the portable C backend.
target_compile_definitions(lunko_pq_signer PRIVATE
  MLD_CONFIG_PARAMETER_SET=44
  MLD_CONFIG_NAMESPACE_PREFIX=mldsa44
  MLD_CONFIG_INTERNAL_API_QUALIFIER=static)
target_compile_options(lunko_pq_signer PRIVATE -O2 -std=c99 -Wall -Wextra -Werror=unused-result -fvisibility=hidden)
# Native libraries on 16 KB pages, as the rest of the app.
target_link_options(lunko_pq_signer PRIVATE "-Wl,-z,max-page-size=16384")
