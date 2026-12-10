package app.lunko.pqsigner

import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

private class KeyExists : CodedException("ERR_PQ_KEY_EXISTS", "This phone already has a practice vault key", null)

private class NoKey : CodedException("ERR_PQ_NO_KEY", "This phone has no practice vault key", null)

private class NotVectorMessage : CodedException("ERR_PQ_NOT_VECTOR_MESSAGE", "Only a Vector message is signed", null)

/**
 * The practice vault's post-quantum key (ML-DSA-44): made, used and deleted on this phone. JavaScript gets
 * the public record and signatures, never the seed. Three actions: createKey, sign, deleteKey.
 */
class PqSignerModule : Module() {
  private val store: SeedStore
    get() = SeedStore(appContext.reactContext ?: throw Exceptions.ReactContextLost())

  override fun definition() = ModuleDefinition {
    Name("PqSigner")

    AsyncFunction("createKey") {
      val store = store
      if (store.exists()) throw KeyExists()
      val seed = PqSignerNative.newSeed()
      try {
        val publicKey = PqSignerNative.publicKey(seed)
        store.store(seed)
        mapOf(
          "v" to 1,
          "alg" to "ML-DSA-44",
          "publicKey" to Base64.encodeToString(publicKey, Base64.NO_WRAP),
          "created" to isoNow(),
        )
      } finally {
        seed.fill(0)
      }
    }

    AsyncFunction("sign") { message: String ->
      val store = store
      if (!store.exists()) throw NoKey()
      val bytes = Base64.decode(message, Base64.NO_WRAP)
      try {
        store.withSeed { seed -> Base64.encodeToString(PqSignerNative.signVector(seed, bytes), Base64.NO_WRAP) }
      } catch (_: IllegalArgumentException) {
        throw NotVectorMessage()
      }
    }

    AsyncFunction("deleteKey") {
      store.delete()
    }
  }

  private fun isoNow(): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
}
