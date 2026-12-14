// Native side of the app lock and of «wipe this phone»:
// - the boot clock the PIN pause is measured on (milliseconds since boot, sleep included, and which boot
//   this is), so neither a killed app nor a changed wall clock shortens a pause;
// - the first step of a wipe: every key of the app in the Android Keystore, then the whole preferences file
//   of the secure store, so no entry and no entry name is left; the optional signer's wrapped seed too;
// - the files the on-device translator keeps about this install.
package app.lunko.applock

import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.security.KeyStore

class AppLockModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No context")

  override fun definition() = ModuleDefinition {
    Name("LunkoAppLock")

    Function("bootClock") {
      mapOf(
        "elapsed" to SystemClock.elapsedRealtime().toDouble(),
        "boot" to Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, 0),
      )
    }

    AsyncFunction("wipeKeys") {
      val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER)
      keyStore.load(null)
      var removed = 0
      for (alias in keyStore.aliases().toList()) {
        keyStore.deleteEntry(alias)
        removed += 1
      }
      context.getSharedPreferences(SECURE_STORE_PREFERENCES, Context.MODE_PRIVATE).edit().clear().commit()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        context.deleteSharedPreferences(SECURE_STORE_PREFERENCES)
      }
      File(context.noBackupFilesDir, SIGNER_FOLDER).deleteRecursively()
      removed
    }

    AsyncFunction("forgetTranslatorFiles") {
      var removed = 0
      context.noBackupFilesDir.listFiles()?.forEach { file ->
        if (file.name.startsWith(TRANSLATOR_PREFIX) && file.deleteRecursively()) removed += 1
      }
      File(context.applicationInfo.dataDir, "shared_prefs").listFiles()?.forEach { file ->
        if (file.name.startsWith(TRANSLATOR_PREFIX)) {
          val name = file.name.removeSuffix(".xml")
          context.getSharedPreferences(name, Context.MODE_PRIVATE).edit().clear().commit()
          if (file.delete()) removed += 1
        }
      }
      removed
    }
  }

  companion object {
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    /** The preferences file expo-secure-store keeps its encrypted entries in. */
    private const val SECURE_STORE_PREFERENCES = "SecureStore"
    /** Where the optional practice signer keeps its wrapped seed (modules/practice-vault). */
    private const val SIGNER_FOLDER = "pq-signer"
    /** The install id and remote settings of the on-device translator. */
    private const val TRANSLATOR_PREFIX = "com.google.mlkit"
  }
}
