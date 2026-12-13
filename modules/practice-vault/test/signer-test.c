/*
 * Test driver for the phone's ML-DSA-44 signer core (../android/src/main/cpp/pq_signer.c), built for the
 * machine that runs the tests together with mldsa-native at the commit ../android/CMakeLists.txt pins
 * (run-signer-tests.sh). No cryptography is implemented here: it reads hex, calls the core and prints.
 *
 *   signer-test keygen   lines "seed_hex pk_hex sk_hex" on stdin; prints "match" or "mismatch" per line
 *   signer-test verify   lines "pk_hex msg_hex sig_hex [ctx_hex]" on stdin; prints 1 (valid) or 0 per line
 *                        ("-" stands for an empty message or context)
 *   signer-test self     signs as the phone does and checks what pq_signer.h promises; prints PASS or FAIL
 */
#define _POSIX_C_SOURCE 200809L
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "pq_signer.h"

static int hexval(int c)
{
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  return -1;
}

/*
 * Parses one field of hex into a new buffer; "-" is an empty field. `*out` is NULL on bad input.
 * Returns the byte count.
 */
static size_t unhex(const char *s, uint8_t **out)
{
  size_t len = strcmp(s, "-") == 0 ? 0 : strlen(s);
  size_t n = len / 2;
  *out = NULL;
  if (len % 2 != 0) return 0;
  uint8_t *b = malloc(n > 0 ? n : 1);
  if (b == NULL) return 0;
  for (size_t i = 0; i < n; i++)
  {
    int hi = hexval((unsigned char)s[2 * i]), lo = hexval((unsigned char)s[2 * i + 1]);
    if (hi < 0 || lo < 0)
    {
      free(b);
      return 0;
    }
    b[i] = (uint8_t)(hi << 4 | lo);
  }
  *out = b;
  return n;
}

/* Splits a line into at most `max` space-separated fields; returns how many there are. */
static int fields(char *line, char **f, int max)
{
  int n = 0;
  for (char *t = strtok(line, " \t\r\n"); t != NULL && n < max; t = strtok(NULL, " \t\r\n")) f[n++] = t;
  return n;
}

static int cmd_keygen(void)
{
  char *line = NULL;
  size_t cap = 0;
  while (getline(&line, &cap, stdin) > 0)
  {
    char *f[3];
    uint8_t *seed, *pk, *sk;
    if (fields(line, f, 3) != 3) continue;
    size_t ls = unhex(f[0], &seed), lp = unhex(f[1], &pk), lk = unhex(f[2], &sk);
    int ok = seed && pk && sk && ls == PQS_SEED_BYTES && lp == PQS_PUBLIC_KEY_BYTES && lk == PQS_SECRET_KEY_BYTES &&
             pqs_keygen_matches(seed, pk, sk);
    puts(ok ? "match" : "mismatch");
    free(seed);
    free(pk);
    free(sk);
  }
  free(line);
  return 0;
}

static int cmd_verify(void)
{
  char *line = NULL;
  size_t cap = 0;
  while (getline(&line, &cap, stdin) > 0)
  {
    char *f[4];
    uint8_t *pk, *msg, *sig, *ctx = NULL;
    int n = fields(line, f, 4);
    if (n < 3) continue;
    size_t lp = unhex(f[0], &pk), lm = unhex(f[1], &msg), lg = unhex(f[2], &sig);
    size_t lc = n == 4 ? unhex(f[3], &ctx) : 0;
    int ok = pk && msg && sig && (n < 4 || ctx) && lp == PQS_PUBLIC_KEY_BYTES && lg == PQS_SIGNATURE_BYTES && lc <= 255 &&
             pqs_verify(pk, msg, lm, ctx, lc, sig);
    puts(ok ? "1" : "0");
    free(pk);
    free(msg);
    free(sig);
    free(ctx);
  }
  free(line);
  return 0;
}

static int failures = 0;

static void expect(int ok, const char *what)
{
  printf("%s  %s\n", ok ? "PASS" : "FAIL", what);
  if (!ok) failures++;
}

static int all_zero(const uint8_t *b, size_t n)
{
  for (size_t i = 0; i < n; i++)
    if (b[i] != 0) return 0;
  return 1;
}

static int cmd_self(void)
{
  static uint8_t seed[PQS_SEED_BYTES], pk[PQS_PUBLIC_KEY_BYTES], pk2[PQS_PUBLIC_KEY_BYTES];
  static uint8_t sig[PQS_SIGNATURE_BYTES], sig2[PQS_SIGNATURE_BYTES];
  uint8_t msg[PQS_VECTOR_MESSAGE_BYTES] = {'v', 'e', 'c', 't', 'o', 'r', ':'};
  for (int i = 0; i < 32; i++) msg[PQS_VECTOR_PREFIX_BYTES + i] = (uint8_t)(i * 7 + 1);

  expect(pqs_new_seed(seed) == PQS_OK && !all_zero(seed, sizeof seed), "a new seed comes from the system generator");
  expect(pqs_public_key(seed, pk) == PQS_OK && pqs_public_key(seed, pk2) == PQS_OK && memcmp(pk, pk2, sizeof pk) == 0,
         "the same seed gives the same public key");

  expect(pqs_is_vector_message(msg, sizeof msg) == 1, "a Vector message is \"vector:\" and 32 bytes");
  expect(pqs_is_vector_message(msg, sizeof msg - 1) == 0, "one byte short is not a Vector message");
  expect(pqs_is_vector_message(NULL, sizeof msg) == 0, "no message is not a Vector message");

  expect(pqs_sign_vector(seed, msg, sizeof msg, sig) == PQS_OK, "signs a Vector message");
  expect(pqs_verify(pk, msg, sizeof msg, NULL, 0, sig) == 1, "the signature verifies under the seed's public key");
  expect(pqs_sign_vector(seed, msg, sizeof msg, sig2) == PQS_OK && memcmp(sig, sig2, sizeof sig) != 0 &&
             pqs_verify(pk, msg, sizeof msg, NULL, 0, sig2) == 1,
         "signing is hedged: a second signature differs and verifies too");

  uint8_t ctx[1] = {'x'};
  expect(pqs_verify(pk, msg, sizeof msg, ctx, sizeof ctx, sig) == 0, "the signature is for the empty context only");
  sig[100] ^= 0x01;
  expect(pqs_verify(pk, msg, sizeof msg, NULL, 0, sig) == 0, "a signature with one flipped bit is rejected");
  sig[100] ^= 0x01;
  msg[PQS_VECTOR_PREFIX_BYTES] ^= 0x80;
  expect(pqs_verify(pk, msg, sizeof msg, NULL, 0, sig) == 0, "a changed message is rejected");
  msg[PQS_VECTOR_PREFIX_BYTES] ^= 0x80;

  uint8_t other[PQS_VECTOR_MESSAGE_BYTES];
  memcpy(other, msg, sizeof other);
  other[0] = 'V';
  memset(sig2, 0xAA, sizeof sig2);
  expect(pqs_sign_vector(seed, other, sizeof other, sig2) == PQS_ERR_MESSAGE && all_zero(sig2, sizeof sig2),
         "anything but a Vector message is refused, and nothing is signed");
  memset(sig2, 0xAA, sizeof sig2);
  expect(pqs_sign_vector(seed, msg, sizeof msg + 1, sig2) == PQS_ERR_MESSAGE && all_zero(sig2, sizeof sig2),
         "a longer message is refused, and nothing is signed");

  pqs_wipe(seed, sizeof seed);
  expect(all_zero(seed, sizeof seed), "wipe leaves zeros");

  printf("RESULT: %s\n", failures == 0 ? "PASS" : "FAIL");
  return failures == 0 ? 0 : 1;
}

int main(int argc, char **argv)
{
  if (argc == 2 && strcmp(argv[1], "keygen") == 0) return cmd_keygen();
  if (argc == 2 && strcmp(argv[1], "verify") == 0) return cmd_verify();
  if (argc == 2 && strcmp(argv[1], "self") == 0) return cmd_self();
  fprintf(stderr, "usage: signer-test keygen | verify | self\n");
  return 64;
}
