package app.lunko.pqsigner

/** The signing core in C (src/main/cpp). Byte arrays in, byte arrays out; it throws on any refusal. */
internal object PqSignerNative {
  init {
    System.loadLibrary("lunko_pq_signer")
  }

  /** 32 bytes from the system's random generator. */
  external fun newSeed(): ByteArray

  /** The 1,312-byte ML-DSA-44 public key of the key made from [seed]. */
  external fun publicKey(seed: ByteArray): ByteArray

  /** A 2,420-byte signature of a Vector message ("vector:" and a 32-byte digest); anything else is refused. */
  external fun signVector(seed: ByteArray, message: ByteArray): ByteArray
}
