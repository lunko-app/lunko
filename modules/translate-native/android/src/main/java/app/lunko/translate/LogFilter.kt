package app.lunko.translate

// Loads the native log filter that keeps ML Kit's translated text out of logcat (src/main/cpp).
internal object LogFilter {
  private val loaded: Boolean =
    try {
      System.loadLibrary("lunko_log_filter")
      true
    } catch (error: UnsatisfiedLinkError) {
      false
    }

  /** Installs the filter once per process; true when it is in place (Android 11 and later). */
  fun install(): Boolean = loaded && installed()

  @JvmStatic private external fun installed(): Boolean
}
