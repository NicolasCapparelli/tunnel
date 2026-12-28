package app.tunnel.link

import android.content.Intent
import android.os.Build
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.Promise
import org.json.JSONObject

class TunnelLinkModule : Module() {
  private var savePromise:Promise?=null
  private var saveSource:java.io.File?=null

  override fun definition() = ModuleDefinition {
    Name("TunnelLink")
    Events("onState", "onReviewShare")
    OnNewIntent { intent ->
      if (intent.getBooleanExtra(ShareActivity.REVIEW_SHARE, false)) {
        sendEvent("onReviewShare", emptyMap<String, String>())
      }
    }
    Function("takeReviewShares") {
      val items = org.json.JSONArray()
      while (true) { val raw = ShareActivity.reviews.poll() ?: break; items.put(JSONObject(raw)) }
      items.toString()
    }
    AsyncFunction("recognizeText") { uri: String, rawCrop: String, promise: Promise ->
      var recognizer: com.google.mlkit.vision.text.TextRecognizer? = null
      var bitmap: android.graphics.Bitmap? = null
      try {
        val context = appContext.reactContext ?: error("Missing Android context")
        val parsed = android.net.Uri.parse(uri)
        require(parsed.scheme == "file") { "OCR requires a captured photo" }
        val photo = java.io.File(parsed.path ?: error("Missing photo path")).canonicalFile
        require(photo.toPath().startsWith(context.cacheDir.canonicalFile.toPath()) && photo.isFile) {
          "OCR requires a photo in the app cache"
        }
        val crop = JSONObject(rawCrop)
        val x = crop.getDouble("x"); val y = crop.getDouble("y")
        val width = crop.getDouble("width"); val height = crop.getDouble("height")
        require(listOf(x, y, width, height).all { it.isFinite() } && x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1.000001 && y + height <= 1.000001) { "Invalid text crop" }
        // ImageDecoder applies EXIF orientation. Crop fractions match the upright preview.
        val decoded = android.graphics.ImageDecoder.decodeBitmap(android.graphics.ImageDecoder.createSource(photo)) { decoder, info, _ ->
          decoder.allocator = android.graphics.ImageDecoder.ALLOCATOR_SOFTWARE
          val scale = minOf(1.0, 4096.0 / maxOf(info.size.width, info.size.height))
          val targetWidth = maxOf(1, (info.size.width * scale).toInt())
          val targetHeight = maxOf(1, (info.size.height * scale).toInt())
          decoder.setTargetSize(targetWidth, targetHeight)
          val left = kotlin.math.floor(x * targetWidth).toInt().coerceIn(0, targetWidth - 1)
          val top = kotlin.math.floor(y * targetHeight).toInt().coerceIn(0, targetHeight - 1)
          val right = kotlin.math.ceil((x + width) * targetWidth).toInt().coerceIn(left + 1, targetWidth)
          val bottom = kotlin.math.ceil((y + height) * targetHeight).toInt().coerceIn(top + 1, targetHeight)
          decoder.crop = android.graphics.Rect(left, top, right, bottom)
        }
        bitmap = decoded
        val image = com.google.mlkit.vision.common.InputImage.fromBitmap(decoded, 0)
        val client = com.google.mlkit.vision.text.TextRecognition.getClient(
          com.google.mlkit.vision.text.latin.TextRecognizerOptions.DEFAULT_OPTIONS
        )
        recognizer = client
        client.process(image)
          .addOnSuccessListener { result -> promise.resolve(result.text) }
          .addOnFailureListener { error -> promise.reject("OCR_FAILED", "Could not recognize text. Try a clearer photo.", error) }
          .addOnCompleteListener { client.close(); decoded.recycle() }
      } catch (error: Exception) {
        recognizer?.close()
        bitmap?.recycle()
        promise.reject("OCR_FAILED", error.message, error)
      }
    }
    OnCreate { TunnelService.listener = { sendEvent("onState", emptyMap<String, String>()) } }
    OnDestroy { TunnelService.listener = null }
    OnActivityResult { _, (requestCode,resultCode,intent) ->
      if(requestCode==53179 && savePromise!=null){val promise=savePromise!!;val source=saveSource!!;savePromise=null;saveSource=null
        if(resultCode!=android.app.Activity.RESULT_OK||intent?.data==null)promise.resolve("")
        else Thread{try{val c=appContext.reactContext!!;c.contentResolver.openOutputStream(intent.data!!)!!.use{out->source.inputStream().use{it.copyTo(out)}};promise.resolve(intent.data.toString())}catch(e:Exception){promise.reject("SAVE_FAILED",e.message,e)}}.start()
      }
    }
    AsyncFunction("saveFile") { raw:String,promise:Promise ->
      try {
        val c=appContext.reactContext?:error("Missing context");val a=JSONObject(raw);val source=LinkFiles.owned(c,a.getString("uri"))
        if(Build.VERSION.SDK_INT>=29){
          val image=a.getString("mimeType").startsWith("image/");val collection=if(image)android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI else android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI
          val values=android.content.ContentValues().apply{put(android.provider.MediaStore.MediaColumns.DISPLAY_NAME,a.getString("name"));put(android.provider.MediaStore.MediaColumns.MIME_TYPE,a.getString("mimeType"));put(android.provider.MediaStore.MediaColumns.RELATIVE_PATH,(if(image)android.os.Environment.DIRECTORY_PICTURES else android.os.Environment.DIRECTORY_DOWNLOADS)+"/Tunnel");put(android.provider.MediaStore.MediaColumns.IS_PENDING,1)}
          val uri=c.contentResolver.insert(collection,values)?:error("Could not create saved file")
          try{c.contentResolver.openOutputStream(uri)!!.use{out->source.inputStream().use{it.copyTo(out)}};values.clear();values.put(android.provider.MediaStore.MediaColumns.IS_PENDING,0);c.contentResolver.update(uri,values,null,null);promise.resolve(uri.toString())}catch(e:Exception){c.contentResolver.delete(uri,null,null);throw e}
        }else{
          check(savePromise==null){"A save dialog is already open"};savePromise=promise;saveSource=source
          val intent=Intent(Intent.ACTION_CREATE_DOCUMENT).apply{addCategory(Intent.CATEGORY_OPENABLE);type=a.getString("mimeType");putExtra(Intent.EXTRA_TITLE,a.getString("name"))}
          appContext.throwingActivity.runOnUiThread{try{appContext.throwingActivity.startActivityForResult(intent,53179)}catch(e:Exception){savePromise=null;saveSource=null;promise.reject("SAVE_FAILED",e.message,e)}}
        }
      }catch(e:Exception){promise.reject("SAVE_FAILED",e.message,e)}
    }
    AsyncFunction("start") { raw: String ->
      val c = appContext.reactContext ?: error("Missing Android context")
      val config = JSONObject(raw)
      require(config.getString("key").matches(Regex("[a-f0-9]{64}")))
      LinkStore.saveConfig(c, raw)
      val intent = Intent(c, TunnelService::class.java)
      c.startForegroundService(intent)
      if (Build.VERSION.SDK_INT >= 29) {
        val target = c.packageManager.getLaunchIntentForPackage(c.packageName)!!
        target.setClass(c, ShareActivity::class.java)
        target.action = Intent.ACTION_SEND
        target.putExtra("tunnelServerId",config.getString("serverId"))
        val iconId = c.applicationInfo.icon
        val shortcut = ShortcutInfo.Builder(c, "tunnel-"+config.getString("serverId")).setShortLabel("Tunnel · " + config.getString("desktopName").take(25)).setLongLabel("Tunnel to " + config.getString("desktopName")).setIcon(Icon.createWithResource(c, iconId)).setIntent(target).setCategories(setOf("app.tunnel.TEXT_SHARE")).setLongLived(true).build()
        val manager=c.getSystemService(ShortcutManager::class.java)
        manager.removeDynamicShortcuts(listOf("tunnel-desktop"))
        manager.addDynamicShortcuts(listOf(shortcut))
      }
    }
    AsyncFunction("stop") { serverId: String ->
      val c = appContext.reactContext ?: error("Missing Android context")
      LinkStore.clearConfig(c,serverId); c.startForegroundService(Intent(c,TunnelService::class.java))
      c.getSystemService(ShortcutManager::class.java).removeDynamicShortcuts(listOf("tunnel-"+serverId))
    }
    Function("snapshot") {
      val c = appContext.reactContext ?: error("Missing Android context")
      JSONObject().put("peers",TunnelService.instance?.snapshot() ?: org.json.JSONArray()).put("inbox",LinkStore.inbox(c)).put("outgoing",LinkStore.outgoing(c)).toString()
    }
    AsyncFunction("setDestinations") { ids: List<String> -> val c=appContext.reactContext?:error("Missing context"); LinkStore.setDestinations(c,ids) }
    Function("takeReviewDestination") { val c=appContext.reactContext?:error("Missing context"); LinkStore.takeReviewDestination(c) }
    Function("shareSettings") { val c = appContext.reactContext ?: error("Missing Android context"); LinkStore.settings(c).toString() }
    AsyncFunction("setShareSettings") { raw: String -> val c = appContext.reactContext ?: error("Missing Android context"); LinkStore.setSettings(c, raw) }
    AsyncFunction("releaseFiles") { uris: List<String> ->
      val c = appContext.reactContext ?: error("Missing Android context")
      val root = java.io.File(c.filesDir, "attachments").canonicalFile
      val keep = mutableSetOf<String>()
      for (list in listOf(LinkStore.inbox(c), LinkStore.outgoing(c))) for (i in 0 until list.length()) {
        val files = list.getJSONObject(i).optJSONArray("attachments") ?: continue
        for (j in 0 until files.length()) keep.add(files.getJSONObject(j).optString("uri"))
      }
      for (uri in uris) if (!keep.contains(uri)) {
        val parsed = android.net.Uri.parse(uri)
        if (parsed.scheme == "file") {
          val file = java.io.File(parsed.path ?: "").canonicalFile
          if (file.toPath().startsWith(root.toPath()) && file != root) file.delete()
        }
      }
    }
    AsyncFunction("consumeOutgoing") { ids: List<String> -> val c = appContext.reactContext ?: error("Missing Android context"); LinkStore.consumeOutgoing(c, ids) }
    AsyncFunction("consume") { ids: List<String> -> val c = appContext.reactContext ?: error("Missing Android context"); LinkStore.consume(c, ids) }
    AsyncFunction("setAppIcon") { iconId: String ->
      val c = appContext.reactContext ?: error("Missing Android context")
      val pm = c.packageManager
      val aliases = mapOf(
        "quantum" to "app.tunnel.mobile.LauncherQuantum",
        "faceted" to "app.tunnel.mobile.LauncherFaceted",
        "refracted" to "app.tunnel.mobile.LauncherRefracted",
        "core" to "app.tunnel.mobile.LauncherCore",
      )
      val active = if (iconId in aliases) iconId else "quantum"
      // Enable the new icon before disabling the others, so the launcher always has one.
      for (key in aliases.keys.sortedByDescending { it == active }) {
        c.packageManager.setComponentEnabledSetting(
          android.content.ComponentName(c.packageName, aliases.getValue(key)),
          if (key == active) android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_ENABLED
          else android.content.pm.PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
          android.content.pm.PackageManager.DONT_KILL_APP,
        )
      }
    }
    AsyncFunction("authenticateBiometric") { reason: String, promise: Promise ->
      try {
        val context = appContext.reactContext ?: error("Missing Android context")
        val activity = appContext.throwingActivity
        val executor = context.mainExecutor
        val cancelSignal = android.os.CancellationSignal()
        val builder = android.hardware.biometrics.BiometricPrompt.Builder(context)
          .setTitle("Unlock Locked Project")
          .setSubtitle(reason)
        if (Build.VERSION.SDK_INT >= 30) {
          builder.setAllowedAuthenticators(
            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK or
              android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
          )
        } else {
          builder.setNegativeButton("Use passphrase", executor) { _, _ ->
            promise.resolve(false)
          }
        }
        val prompt = builder.build()
        activity.runOnUiThread {
          try {
            prompt.authenticate(
              cancelSignal,
              executor,
              object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(
                  result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult?,
                ) {
                  promise.resolve(true)
                }
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                  promise.resolve(false)
                }
              },
            )
          } catch (_: Exception) {
            promise.resolve(false)
          }
        }
      } catch (_: Exception) {
        promise.resolve(false)
      }
    }
    AsyncFunction("send") { raw: String, promise: Promise ->
      val service = TunnelService.instance
      if (service == null) promise.reject("OFFLINE", "Desktop is offline. Your draft is safe.", null)
      else service.sendQuanta(JSONObject(raw), promise)
    }
  }
}
