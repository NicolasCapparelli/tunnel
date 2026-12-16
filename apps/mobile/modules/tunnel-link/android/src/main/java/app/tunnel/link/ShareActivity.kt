package app.tunnel.link

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Import while the source grants are valid; React startup must not own intake. */
class ShareActivity : Activity() {
  private var handled = false
  override fun onCreate(state: Bundle?) { super.onCreate(state) }
  override fun onResume() {
    super.onResume()
    if (handled) return
    handled = true
    val source = intent
    Thread {
      val imported = mutableListOf<java.io.File>()
      try {
        val text = (if (source.action == Intent.ACTION_PROCESS_TEXT)
          source.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)
        else source.getCharSequenceExtra(Intent.EXTRA_TEXT))?.toString() ?: ""
        val uris = mutableListOf<Uri>()
        if (source.action == Intent.ACTION_SEND_MULTIPLE)
          uris.addAll(source.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList())
        else source.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
        if (uris.isEmpty()) source.clipData?.let { clip ->
          for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
        }
        val uniqueUris = uris.distinct()
        require(uniqueUris.size <= 32) { "Attach up to 32 files" }
        val type = if (uniqueUris.isEmpty()) "text"
          else if (uniqueUris.all { contentResolver.getType(it)?.startsWith("image/") == true }) "image" else "file"
        val targetId = source.getStringExtra("tunnelServerId")
        val destinations = if (targetId != null) listOf(targetId) else LinkStore.destinations(this)
        val automatic = LinkStore.settings(this).optBoolean(type, type == "text") &&
          destinations.isNotEmpty() && destinations.all { LinkStore.config(this, it) != null }
        val files = JSONArray()
        var total = 0L
        for (uri in uniqueUris) {
          val file = LinkFiles.import(this, uri)
          imported.add(LinkFiles.owned(this, file.getString("uri")))
          total += file.getLong("size")
          require(total <= LinkFiles.MAX_BYTES) { "Keep attachments under 250 MB per quanta" }
          files.put(file)
        }
        val q = JSONObject().put("id", UUID.randomUUID().toString()).put("text", text)
          .put("createdAt", System.currentTimeMillis()).put("attachments", files)
        LinkFiles.validate(q)
        if (automatic) {
          LinkStore.enqueue(this, q, targetId)
          runOnUiThread {
            try {
              startForegroundService(Intent(this, TunnelService::class.java))
              Toast.makeText(this, "Tunneling in the background", Toast.LENGTH_SHORT).show()
            } catch (e: Exception) {
              Toast.makeText(this, "Share queued. Open Tunnel to send it.", Toast.LENGTH_LONG).show()
            }
            finish()
          }
        } else {
          if (targetId != null) q.put("serverId", targetId)
          val target = packageManager.getLaunchIntentForPackage(packageName) ?: error("Could not open Tunnel")
          // Keep payloads internal; exported activities must not accept private file paths.
          reviews.add(LinkFiles.store(this, q).toString())
          target.putExtra(REVIEW_SHARE, true)
          target.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          runOnUiThread {
            try { startActivity(target) }
            catch (e: Exception) { Toast.makeText(this, e.message ?: "Could not open Tunnel", Toast.LENGTH_LONG).show() }
            finish()
          }
        }
      } catch (e: Exception) {
        runOnUiThread { Toast.makeText(this, e.message ?: "Could not share", Toast.LENGTH_LONG).show(); finish() }
      } finally {
        imported.forEach { file -> file.delete(); file.parentFile?.delete() }
      }
    }.start()
  }
  companion object {
    const val REVIEW_SHARE = "app.tunnel.REVIEW_SHARE"
    val reviews = java.util.concurrent.ConcurrentLinkedQueue<String>()
  }
}
