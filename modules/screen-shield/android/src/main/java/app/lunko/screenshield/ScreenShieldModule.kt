// Native Android side of «Nothing leaves»: sets and clears
// WindowManager.LayoutParams.FLAG_SECURE on the current Activity window so Android
// system screenshots, screen recording, and the recent-apps switcher receive a blank frame
// while a protected space or sensitive screen is active.
package app.lunko.screenshield

import android.os.Build
import android.view.WindowManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScreenShieldModule : Module() {
  @Volatile
  private var secure: Boolean = false

  @Volatile
  private var recentsHidden: Boolean = false

  override fun definition() = ModuleDefinition {
    Name("LunkoScreenShield")

    Function("setFlagSecure") { enabled: Boolean ->
      secure = enabled
      appContext.currentActivity?.runOnUiThread {
        applyFlagSecure()
      }
    }

    // With the app lock on, the recent-apps list shows LUNKO without its content (Android 13 and newer;
    // older versions give no hook for it).
    Function("setRecentsHidden") { hidden: Boolean ->
      recentsHidden = hidden
      appContext.currentActivity?.runOnUiThread {
        applyRecents()
      }
    }

    OnActivityEntersForeground {
      appContext.currentActivity?.runOnUiThread {
        applyFlagSecure()
        applyRecents()
      }
    }
  }

  private fun applyRecents() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    appContext.currentActivity?.setRecentsScreenshotEnabled(!recentsHidden)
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
