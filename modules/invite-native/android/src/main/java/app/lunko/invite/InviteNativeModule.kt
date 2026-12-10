// The Android side of «Invite to LUNKO»: the messengers on this phone with their own icons, the
// invite text sent straight into one of them, an SMS or an e-mail with the text ready, one phone
// number from the system's contact picker, and the clipboard.
//
// Nothing here reads the address book: the system picker shows the contacts and hands back only
// the one number the person picked. The clipboard is read only when the person taps «Open
// invitation»; before that the app looks at the clip's description alone, which Android does not
// report as a read.
package app.lunko.invite

import android.app.Activity
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.AdaptiveIconDrawable
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.util.Base64
import android.view.textclassifier.TextClassifier
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream

/** Any number of our own; only this module starts the contact picker. */
private const val PICK_PHONE = 47_211

class InviteNativeModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val activity: Activity
    get() = appContext.currentActivity ?: throw Exceptions.MissingActivity()

  /** The picker's answer comes back to the activity; the promise waits here until then. */
  private var pendingPick: Promise? = null

  override fun definition() = ModuleDefinition {
    Name("InviteNative")

    // The messengers among `packages` that are installed and take a text, each with its own label and icon.
    AsyncFunction("installedTargets") { packages: List<String>, iconSize: Int ->
      val manager = context.packageManager
      packages.mapNotNull { name -> target(manager, name, iconSize.coerceIn(48, 512)) }
    }

    // The text straight into one app; with no app named, the system's own "Share" menu.
    AsyncFunction("shareTo") { packageName: String?, text: String, subject: String? ->
      val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
      if (subject != null) send.putExtra(Intent.EXTRA_SUBJECT, subject)
      if (packageName == null) {
        activity.startActivity(Intent.createChooser(send, null))
      } else {
        activity.startActivity(send.setPackage(packageName))
      }
    }.runOnQueue(Queues.MAIN)

    Function("canSendSms") {
      canResolve(Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:")))
    }

    Function("canSendEmail") {
      canResolve(Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")))
    }

    // The messaging app with the text ready, to the number when there is one.
    AsyncFunction("sendSms") { number: String?, text: String ->
      val address = number?.filter { it.isDigit() || it == '+' }.orEmpty()
      val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("smsto:${Uri.encode(address)}")).putExtra("sms_body", text)
      activity.startActivity(intent)
    }.runOnQueue(Queues.MAIN)

    // The mail app with the subject and the text ready; the person picks whom to send it to there.
    AsyncFunction("sendEmail") { subject: String, text: String ->
      val intent = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:"))
        .putExtra(Intent.EXTRA_SUBJECT, subject)
        .putExtra(Intent.EXTRA_TEXT, text)
      activity.startActivity(intent)
    }.runOnQueue(Queues.MAIN)

    // One phone number from the system's contact picker, or null when the person closed it.
    AsyncFunction("pickPhone") { promise: Promise ->
      pendingPick?.resolve(null)
      pendingPick = promise
      try {
        activity.startActivityForResult(Intent(Intent.ACTION_PICK, Phone.CONTENT_URI), PICK_PHONE)
      } catch (error: Exception) {
        pendingPick = null
        promise.resolve(null)
      }
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { _, payload ->
      if (payload.requestCode != PICK_PHONE) return@OnActivityResult
      val promise = pendingPick ?: return@OnActivityResult
      pendingPick = null
      val uri = payload.data?.data
      if (payload.resultCode != Activity.RESULT_OK || uri == null) {
        promise.resolve(null)
        return@OnActivityResult
      }
      promise.resolve(readPicked(uri))
    }

    AsyncFunction("copyText") { text: String ->
      clipboard().setPrimaryClip(ClipData.newPlainText("LUNKO", text))
    }.runOnQueue(Queues.MAIN)

    // Whether the clipboard may hold a link, from its description only: the text stays unread.
    AsyncFunction("clipboardMayHoldLink") {
      val description = clipboard().primaryClipDescription ?: return@AsyncFunction false
      if (!description.hasMimeType("text/*")) return@AsyncFunction false
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
        description.classificationStatus == ClipDescription.CLASSIFICATION_COMPLETE
      ) {
        return@AsyncFunction description.getConfidenceScore(TextClassifier.TYPE_URL) > 0f
      }
      true
    }.runOnQueue(Queues.MAIN)

    // The clipboard's text, read after the person tapped «Open invitation».
    AsyncFunction("readClipboardText") {
      val clip = clipboard().primaryClip ?: return@AsyncFunction null
      if (clip.itemCount == 0) return@AsyncFunction null
      clip.getItemAt(0).coerceToText(context)?.toString()
    }.runOnQueue(Queues.MAIN)
  }

  private fun clipboard(): ClipboardManager = context.getSystemService(ClipboardManager::class.java)

  private fun canResolve(intent: Intent): Boolean =
    intent.resolveActivity(context.packageManager) != null

  private fun target(manager: PackageManager, packageName: String, iconSize: Int): Map<String, String>? {
    return try {
      val info = manager.getApplicationInfo(packageName, 0)
      if (!info.enabled) return null
      val send = Intent(Intent.ACTION_SEND).setType("text/plain").setPackage(packageName)
      if (manager.queryIntentActivities(send, 0).isEmpty()) return null
      mapOf(
        "packageName" to packageName,
        "label" to manager.getApplicationLabel(info).toString(),
        "icon" to "data:image/png;base64,${png(ownIcon(manager, info) ?: manager.getApplicationIcon(info), iconSize)}",
      )
    } catch (error: PackageManager.NameNotFoundException) {
      null
    }
  }

  /**
   * The icon the app's makers drew, from the app's own resources. Some phones' launcher themes put every icon the
   * package manager hands out into a frame of their own; the resource itself carries no frame.
   */
  private fun ownIcon(manager: PackageManager, info: ApplicationInfo): Drawable? {
    if (info.icon == 0) return null
    return try {
      manager.getResourcesForApplication(info)
        .getDrawableForDensity(info.icon, context.resources.displayMetrics.densityDpi, null)
    } catch (error: Exception) {
      null
    }
  }

  /**
   * The icon as a square picture for the sheet's round window. An adaptive icon gives its two layers without any
   * launcher's mask: their middle two thirds, the part every launcher shows, fill the square. Any other icon is
   * drawn as it is, in its own shape.
   */
  private fun png(icon: Drawable, size: Int): String {
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && icon is AdaptiveIconDrawable) {
      val edge = size / 4
      for (layer in listOfNotNull(icon.background, icon.foreground)) {
        layer.setBounds(-edge, -edge, size + edge, size + edge)
        layer.draw(canvas)
      }
    } else {
      icon.setBounds(0, 0, size, size)
      icon.draw(canvas)
    }
    val bytes = ByteArrayOutputStream().use { out ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)
      out.toByteArray()
    }
    bitmap.recycle()
    return Base64.encodeToString(bytes, Base64.NO_WRAP)
  }

  private fun readPicked(uri: Uri): Map<String, String>? {
    return try {
      context.contentResolver.query(uri, arrayOf(Phone.DISPLAY_NAME, Phone.NUMBER, Phone.TYPE), null, null, null)?.use { cursor ->
        if (!cursor.moveToFirst()) return null
        val number = cursor.getString(1)?.trim().orEmpty()
        if (number.isEmpty()) return null
        val type = when (cursor.getInt(2)) {
          Phone.TYPE_MOBILE, Phone.TYPE_WORK_MOBILE -> "mobile"
          Phone.TYPE_HOME -> "home"
          Phone.TYPE_WORK -> "work"
          else -> "other"
        }
        mapOf("name" to (cursor.getString(0)?.trim().orEmpty()), "phone" to number, "type" to type)
      }
    } catch (error: Exception) {
      null
    }
  }
}
