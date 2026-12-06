// Private rings for practice money: a shielded-pool wallet that proves each payment on this
// phone. The Rust library (../rust, built by ../rust/build-android.sh) takes one JSON command
// and answers JSON; this module only loads it and runs each call off the main thread.
package app.lunko.rings

import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private class RingsFailed(code: String, message: String, cause: Throwable? = null) :
  CodedException(code, message, cause)

/** The JNI boundary: one call, UTF-8 JSON in and out. */
internal object RingsNative {
  val loaded: Boolean =
    try {
      System.loadLibrary("lunko_rings")
      true
    } catch (error: UnsatisfiedLinkError) {
      false
    }

  @JvmStatic external fun call(request: ByteArray): ByteArray?
}

class PrivateRingsModule : Module() {
  // One worker: an account's calls run in order and two proofs never compete for the GPU.
  private val worker: ExecutorService = Executors.newSingleThreadExecutor()

  override fun definition() = ModuleDefinition {
    Name("PrivateRings")

    Function("isAvailable") { RingsNative.loaded }

    // Proving keys stay here across launches; the wallet downloads each one once.
    Function("keyDirectory") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      File(context.filesDir, "private-rings/keys").absolutePath
    }

    AsyncFunction("call") { request: String, promise: Promise ->
      if (!RingsNative.loaded) {
        promise.reject(RingsFailed("ERR_NO_LIBRARY", "This build has no private-rings library"))
        return@AsyncFunction
      }
      worker.execute {
        try {
          val answer = RingsNative.call(request.toByteArray(Charsets.UTF_8))
          if (answer == null) {
            promise.reject(RingsFailed("ERR_NATIVE", "The private-rings library gave no answer"))
          } else {
            promise.resolve(String(answer, Charsets.UTF_8))
          }
        } catch (error: Throwable) {
          promise.reject(RingsFailed("ERR_NATIVE", error.message ?: "The native call failed", error))
        }
      }
    }

    OnDestroy { worker.shutdown() }
  }
}
