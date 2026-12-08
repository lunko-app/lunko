// On-device translation with Google ML Kit.
// Forked from @bsky.app/expo-translate-text 0.2.9 (MIT; the licence is in this module's LICENSE)
// and reworked: models are downloaded only when asked, translators stay warm between calls,
// and every call reports how long it took, so the same module serves the app and its device
// checks. ML Kit translates on the phone once the models are downloaded.
package app.lunko.translate

import android.content.Context
import android.os.SystemClock
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentifier
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

private class TranslateFailed(code: String, message: String, cause: Throwable? = null) :
  CodedException(code, message, cause)

class TranslateNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val worker: ExecutorService = Executors.newSingleThreadExecutor()
  private val modelManager: RemoteModelManager by lazy { RemoteModelManager.getInstance() }
  private val translators = ConcurrentHashMap<String, Translator>()
  private var identifier: LanguageIdentifier? = null

  override fun definition() = ModuleDefinition {
    Name("TranslateNative")

    // Before ML Kit runs at all: its engine logs the text it translates, and the filter drops those lines.
    OnCreate {
      LogFilter.install()
    }

    // ML Kit needs Google Play services on Android.
    Function("isAvailable") {
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    }

    AsyncFunction("downloadedModels") { promise: Promise ->
      modelManager.getDownloadedModels(TranslateRemoteModel::class.java)
        .addOnSuccessListener(worker) { models -> promise.resolve(models.map { it.language }.sorted()) }
        .addOnFailureListener(worker) { error ->
          promise.reject(TranslateFailed("ERR_MODELS", "Could not list the downloaded models", error))
        }
    }

    AsyncFunction("downloadModel") { language: String, wifiOnly: Boolean, promise: Promise ->
      val model = TranslateRemoteModel.Builder(languageOf(language)).build()
      val conditions = DownloadConditions.Builder().apply { if (wifiOnly) requireWifi() }.build()
      val before = storageBytes()
      val startedAt = SystemClock.elapsedRealtime()
      modelManager.download(model, conditions)
        .addOnSuccessListener(worker) {
          val ms = SystemClock.elapsedRealtime() - startedAt
          promise.resolve(mapOf("ms" to ms, "bytes" to (storageBytes() - before), "mlKitBytes" to mlKitBytes()))
        }
        .addOnFailureListener(worker) { error ->
          promise.reject(TranslateFailed("ERR_DOWNLOAD", "Could not download the $language model", error))
        }
    }

    AsyncFunction("deleteModel") { language: String, promise: Promise ->
      closeTranslators()
      val model = TranslateRemoteModel.Builder(languageOf(language)).build()
      modelManager.deleteDownloadedModel(model)
        .addOnSuccessListener(worker) { promise.resolve(null) }
        .addOnFailureListener(worker) { error ->
          promise.reject(TranslateFailed("ERR_DELETE", "Could not delete the $language model", error))
        }
    }

    // Fails when a model is missing: models are never downloaded behind the person's back.
    AsyncFunction("translate") { text: String, source: String, target: String, promise: Promise ->
      val key = "$source>$target"
      val startedAt = SystemClock.elapsedRealtime()
      val warm = translators.containsKey(key)
      val translator = translators.getOrPut(key) {
        Translation.getClient(
          TranslatorOptions.Builder()
            .setSourceLanguage(languageOf(source))
            .setTargetLanguage(languageOf(target))
            .build(),
        )
      }
      translator.translate(text)
        .addOnSuccessListener(worker) { result ->
          promise.resolve(mapOf("text" to result, "ms" to (SystemClock.elapsedRealtime() - startedAt), "warm" to warm))
        }
        .addOnFailureListener(worker) { error ->
          promise.reject(TranslateFailed("ERR_TRANSLATE", error.message ?: "Translation failed", error))
        }
    }

    AsyncFunction("identifyLanguage") { text: String, promise: Promise ->
      val startedAt = SystemClock.elapsedRealtime()
      val client = identifier ?: LanguageIdentification.getClient().also { identifier = it }
      client.identifyLanguage(text)
        .addOnSuccessListener(worker) { language ->
          promise.resolve(mapOf("language" to language, "ms" to (SystemClock.elapsedRealtime() - startedAt)))
        }
        .addOnFailureListener(worker) { error ->
          promise.reject(TranslateFailed("ERR_IDENTIFY", "Could not identify the language", error))
        }
    }

    // Closes the warm translators, so the next call measures a cold start again.
    Function("releaseTranslators") { closeTranslators() }

    OnDestroy {
      closeTranslators()
      identifier?.close()
      identifier = null
      worker.shutdown()
    }
  }

  private fun languageOf(tag: String): String =
    TranslateLanguage.fromLanguageTag(tag) ?: throw TranslateFailed("ERR_LANGUAGE", "Unsupported language: $tag")

  private fun closeTranslators() {
    translators.values.forEach { it.close() }
    translators.clear()
  }

  /** Everything the app stores on the phone; the change around a download is the model's size. */
  private fun storageBytes(): Long = sizeOf(context.dataDir)

  /** Files whose path names ML Kit: the downloaded models and their metadata. */
  private fun mlKitBytes(): Long =
    context.dataDir.walkTopDown()
      .filter { it.isFile && it.absolutePath.contains("mlkit", ignoreCase = true) }
      .sumOf { it.length() }

  private fun sizeOf(directory: File): Long =
    directory.walkTopDown().filter { it.isFile }.sumOf { it.length() }
}
