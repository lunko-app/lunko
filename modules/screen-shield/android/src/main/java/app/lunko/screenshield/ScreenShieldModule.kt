// Native Android side of «Nothing leaves» (DECISIONS P-22, T-183): sets and clears
// WindowManager.LayoutParams.FLAG_SECURE on the current Activity window so Android
// system screenshots, screen recording, and the recent-apps switcher receive a blank frame
// while a protected space or sensitive screen is active.
package app.lunko.screenshield

import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenShieldModule : Module() {
  @Volatile
  private var secure: Boolean = false

  override fun definition() = ModuleDefinition {
    Name("LunkoScreenShield")

    Function("setFlagSecure") { enabled: Boolean ->
      secure = enabled
      applyFlagSecure()
    }.runOnQueue(Queues.MAIN)

    OnActivityEntersForeground {
      appContext.currentActivity?.runOnUiThread {
        applyFlagSecure()
      }
    }
  }

  private fun applyFlagSecure() {
    val window = appContext.currentActivity?.window ?: return
    if (secure) {
      window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    } else {
      window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }
  }
}
