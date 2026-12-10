package app.lunko.pqsigner

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The practice key's 32-byte seed, wrapped by an AES-256-GCM key that never leaves Android Keystore.
 * Only the wrapped seed is written, to the app's no-backup folder (no backups, no device transfer).
 * The plain seed exists in memory for one call and is zeroed after it.
 */
internal class SeedStore(context: Context) {
  private val dir = File(context.noBackupFilesDir, "pq-signer")
  private val file = File(dir, "seed.v1")

  fun exists(): Boolean = file.isFile

  fun store(seed: ByteArray) {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, newWrappingKey())
    cipher.updateAAD(AAD)
    val sealed = cipher.doFinal(seed)
    val iv = cipher.iv
    if (!dir.isDirectory && !dir.mkdirs()) throw IOException("cannot create the key folder")
    val tmp = File(dir, "seed.v1.tmp")
    FileOutputStream(tmp).use { out ->
      out.write(byteArrayOf(FORMAT, iv.size.toByte()))
      out.write(iv)
      out.write(sealed)
      out.fd.sync()
    }
    if (!tmp.renameTo(file)) {
      tmp.delete()
      throw IOException("cannot store the key")
    }
  }

  fun <T> withSeed(use: (ByteArray) -> T): T {
    val stored = file.readBytes()
    if (stored.size < 2 || stored[0] != FORMAT) throw IOException("unknown key format")
    val ivLength = stored[1].toInt()
    val iv = stored.copyOfRange(2, 2 + ivLength)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, wrappingKey(), GCMParameterSpec(TAG_BITS, iv))
    cipher.updateAAD(AAD)
    val seed = cipher.doFinal(stored, 2 + ivLength, stored.size - 2 - ivLength)
    try {
      return use(seed)
    } finally {
      seed.fill(0)
    }
  }

  fun delete() {
    file.delete()
    File(dir, "seed.v1.tmp").delete()
    keyStore().run { if (containsAlias(ALIAS)) deleteEntry(ALIAS) }
  }

  private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

  private fun wrappingKey(): SecretKey =
    (keyStore().getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.secretKey ?: throw IOException("no wrapping key")

  private fun newWrappingKey(): SecretKey {
    keyStore().run { if (containsAlias(ALIAS)) deleteEntry(ALIAS) }
    val spec =
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .setRandomizedEncryptionRequired(true)
        .build()
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE).run {
      init(spec)
      generateKey()
    }
  }

  private companion object {
    const val KEYSTORE = "AndroidKeyStore"
    const val ALIAS = "app.lunko.pqsigner.seed-wrap"
    const val TRANSFORMATION = "AES/GCM/NoPadding"
    const val TAG_BITS = 128
    const val FORMAT: Byte = 1
    val AAD = "lunko practice vault key v1".toByteArray(Charsets.US_ASCII)
  }
}
