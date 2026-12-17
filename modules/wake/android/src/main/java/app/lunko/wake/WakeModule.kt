package app.lunko.wake

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// No installation token, credentials or message data live in these preferences.
internal object Consent {
  const val NOTICE = 71
  const val REQUEST = 72
  private fun prefs(c: Context) = c.getSharedPreferences("lunko.wake", Context.MODE_PRIVATE)
  fun epoch(c: Context) = prefs(c).getString("epoch", null)
  fun set(c: Context, epoch: String?) = prefs(c).edit().putString("epoch", epoch).commit()
  fun permitted(c: Context) = c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()
  fun clear(c: Context) {
    set(c, null)
    val manager = c.getSystemService(NotificationManager::class.java)
    manager.cancel(NOTICE)
    manager.cancel(REQUEST)
  }
}

class WakeModule : Module() {
  private val context get() = requireNotNull(appContext.reactContext).applicationContext

  private fun messaging(project: String, id: String, sender: String, key: String): FirebaseMessaging {
    val options = FirebaseOptions.Builder().setProjectId(project).setApplicationId(id)
      .setGcmSenderId(sender).setApiKey(key).build()
    val app = FirebaseApp.getApps(context).firstOrNull { it.name == FirebaseApp.DEFAULT_APP_NAME }
      ?: FirebaseApp.initializeApp(context, options)
    check(app.options.applicationId == id && app.options.projectId == project)
    return FirebaseMessaging.getInstance().apply { isAutoInitEnabled = false }
  }

  override fun definition() = ModuleDefinition {
    Name("LunkoWake")
    Function("available") {
      GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) == ConnectionResult.SUCCESS
    }
    Function("permitted") { Consent.permitted(context) }
    Function("activate") { epoch: String ->
      check(epoch.isNotEmpty() && Consent.permitted(context) && Consent.set(context, epoch))
    }
    Function("stop") { Consent.clear(context) }
    AsyncFunction("register") { project: String, id: String, sender: String, key: String, promise: Promise ->
      check(Consent.permitted(context))
      messaging(project, id, sender, key).token.addOnCompleteListener { task ->
        if (task.isSuccessful) promise.resolve(task.result)
        else promise.reject("UNAVAILABLE", "Registration failed", null)
      }
    }
    AsyncFunction("unregister") { project: String, id: String, sender: String, key: String, promise: Promise ->
      Consent.clear(context)
      messaging(project, id, sender, key).deleteToken().addOnCompleteListener { task ->
        if (task.isSuccessful) promise.resolve(null)
        else promise.reject("UNAVAILABLE", "Removal failed", null)
      }
    }
    Function("show") { epoch: String, title: String, name: String, quiet: Boolean ->
      val c = context
      if (Consent.epoch(c) != epoch || !Consent.permitted(c)) return@Function false
      val manager = c.getSystemService(NotificationManager::class.java)
      val channel = if (quiet) "lunko.requests" else "lunko.inbox"
      val builder = if (Build.VERSION.SDK_INT >= 26) {
        val importance = if (quiet) NotificationManager.IMPORTANCE_LOW else NotificationManager.IMPORTANCE_DEFAULT
        // The name the phone's settings show for the channel, never the text of an alert.
        val slot = NotificationChannel(channel, name, importance)
        if (quiet) {
          slot.setSound(null, null)
          slot.enableVibration(false)
        }
        manager.createNotificationChannel(slot)
        Notification.Builder(c, channel)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(c)
      }
      val launch = c.packageManager.getLaunchIntentForPackage(c.packageName) ?: return@Function false
      val open = PendingIntent.getActivity(c, 0, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      builder.setSmallIcon(R.drawable.lunko_signal).setContentTitle(title).setContentIntent(open)
        .setAutoCancel(true).setVisibility(Notification.VISIBILITY_PRIVATE)
        .setCategory(Notification.CATEGORY_MESSAGE).setOnlyAlertOnce(true)
      if (Build.VERSION.SDK_INT < 26 && !quiet) {
        @Suppress("DEPRECATION")
        builder.setDefaults(Notification.DEFAULT_SOUND)
      }
      if (Consent.epoch(c) != epoch) return@Function false
      manager.notify(if (quiet) Consent.REQUEST else Consent.NOTICE, builder.build())
      true
    }
  }
}
