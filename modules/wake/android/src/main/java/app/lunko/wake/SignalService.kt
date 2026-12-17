package app.lunko.wake

import android.content.Intent
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class SignalService : FirebaseMessagingService() {
  override fun onMessageReceived(message: RemoteMessage) {
    if (message.notification == null && message.data.isEmpty()) enqueue(false)
  }

  override fun onNewToken(token: String) { enqueue(true) }

  private fun enqueue(refresh: Boolean) {
    val epoch = Consent.epoch(this) ?: return
    // A wakeup is only a hint. The app catches up on its next sync if Android refuses a background start.
    try {
      val work = Intent(this, SyncService::class.java).putExtra("epoch", epoch).putExtra("refresh", refresh)
      if (startService(work) != null) HeadlessJsTaskService.acquireWakeLockNow(this)
    } catch (_: IllegalStateException) {
      // Never open an Activity from the background.
    } catch (_: SecurityException) {
      // A system restriction may have changed since delivery.
    }
  }
}

class SyncService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val epoch = intent?.getStringExtra("epoch") ?: return null
    if (Consent.epoch(this) != epoch) return null
    val args = Arguments.createMap().apply {
      putString("epoch", epoch)
      putBoolean("refresh", intent.getBooleanExtra("refresh", false))
    }
    return HeadlessJsTaskConfig("LunkoInboxSync", args, 25000, true)
  }
}
