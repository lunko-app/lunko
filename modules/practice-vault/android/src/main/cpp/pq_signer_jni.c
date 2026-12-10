/*
 * JNI bridge of the practice vault's signer. It only moves bytes between Kotlin and the signing core
 * (pq_signer.c, the same file as in the pq-vault repository); every rule lives in the core.
 * The seed comes in from the Keystore-wrapped store for one call and is wiped before returning.
 */
#include <jni.h>
#include <stdint.h>

#include "pq_signer.h"

static void fail(JNIEnv *env, int code)
{
  const char *cls = code == PQS_ERR_MESSAGE ? "java/lang/IllegalArgumentException" : "java/lang/IllegalStateException";
  const char *msg = code == PQS_ERR_MESSAGE      ? "not a Vector message"
                    : code == PQS_ERR_RANDOM     ? "random generator failed"
                    : code == PQS_ERR_SELF_CHECK ? "signature did not verify"
                                                 : "signer failed";
  jclass c = (*env)->FindClass(env, cls);
  if (c != NULL) (*env)->ThrowNew(env, c, msg);
}

static jbyteArray bytes_out(JNIEnv *env, const uint8_t *b, jsize n)
{
  jbyteArray out = (*env)->NewByteArray(env, n);
  if (out != NULL) (*env)->SetByteArrayRegion(env, out, 0, n, (const jbyte *)b);
  return out;
}

static int seed_in(JNIEnv *env, jbyteArray in, uint8_t seed[PQS_SEED_BYTES])
{
  if (in == NULL || (*env)->GetArrayLength(env, in) != PQS_SEED_BYTES) return 0;
  (*env)->GetByteArrayRegion(env, in, 0, PQS_SEED_BYTES, (jbyte *)seed);
  return !(*env)->ExceptionCheck(env);
}

JNIEXPORT jbyteArray JNICALL Java_app_lunko_pqsigner_PqSignerNative_newSeed(JNIEnv *env, jobject thiz)
{
  uint8_t seed[PQS_SEED_BYTES];
  jbyteArray out = NULL;
  int rc = pqs_new_seed(seed);
  (void)thiz;
  if (rc == PQS_OK)
    out = bytes_out(env, seed, PQS_SEED_BYTES);
  else
    fail(env, rc);
  pqs_wipe(seed, sizeof seed);
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_app_lunko_pqsigner_PqSignerNative_publicKey(JNIEnv *env, jobject thiz, jbyteArray seedIn)
{
  uint8_t seed[PQS_SEED_BYTES], pk[PQS_PUBLIC_KEY_BYTES];
  jbyteArray out = NULL;
  int rc = seed_in(env, seedIn, seed) ? pqs_public_key(seed, pk) : PQS_ERR_LIBRARY;
  (void)thiz;
  pqs_wipe(seed, sizeof seed);
  if (rc == PQS_OK)
    out = bytes_out(env, pk, PQS_PUBLIC_KEY_BYTES);
  else
    fail(env, rc);
  return out;
}

JNIEXPORT jbyteArray JNICALL Java_app_lunko_pqsigner_PqSignerNative_signVector(JNIEnv *env, jobject thiz, jbyteArray seedIn,
                                                                              jbyteArray messageIn)
{
  uint8_t seed[PQS_SEED_BYTES], msg[PQS_VECTOR_MESSAGE_BYTES], sig[PQS_SIGNATURE_BYTES];
  jbyteArray out = NULL;
  int rc;
  (void)thiz;
  if (messageIn == NULL || (*env)->GetArrayLength(env, messageIn) != PQS_VECTOR_MESSAGE_BYTES)
  {
    fail(env, PQS_ERR_MESSAGE);
    return NULL;
  }
  (*env)->GetByteArrayRegion(env, messageIn, 0, PQS_VECTOR_MESSAGE_BYTES, (jbyte *)msg);
  rc = seed_in(env, seedIn, seed) ? pqs_sign_vector(seed, msg, sizeof msg, sig) : PQS_ERR_LIBRARY;
  pqs_wipe(seed, sizeof seed);
  if (rc == PQS_OK)
    out = bytes_out(env, sig, PQS_SIGNATURE_BYTES);
  else
    fail(env, rc);
  return out;
}
