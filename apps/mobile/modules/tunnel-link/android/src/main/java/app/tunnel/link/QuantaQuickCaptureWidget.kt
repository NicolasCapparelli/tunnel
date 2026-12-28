package app.tunnel.link

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.RemoteViews

/**
 * Android home-screen Quick Capture widget for Quanta.
 * Uses dynamic resource lookup via `context.packageName` so this library module
 * compiles cleanly alongside the host application namespace (`app.tunnel.mobile`).
 */
class QuantaQuickCaptureWidget : AppWidgetProvider() {

  override fun onUpdate(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetIds: IntArray,
  ) {
    for (widgetId in appWidgetIds) {
      updateWidget(context, appWidgetManager, widgetId)
    }
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    super.onAppWidgetOptionsChanged(context, appWidgetManager, appWidgetId, newOptions)
    updateWidget(context, appWidgetManager, appWidgetId)
  }

  companion object {
    private const val URI_PRISM = "quanta://quick-capture?mode=prism"
    private const val URI_CAMERA = "quanta://quick-capture?mode=camera"
    private const val URI_OCR = "quanta://quick-capture?mode=ocr"
    private const val URI_SINGULARITY = "quanta://quick-capture?mode=singularity"
    private const val URI_SEARCH = "quanta://quick-capture?mode=search"

    private const val REQ_PRISM = 4101
    private const val REQ_CAMERA = 4102
    private const val REQ_OCR = 4103
    private const val REQ_SINGULARITY = 4104
    private const val REQ_SEARCH = 4105

    fun updateWidget(
      context: Context,
      appWidgetManager: AppWidgetManager,
      appWidgetId: Int,
    ) {
      val layoutId = context.resources.getIdentifier(
        "quanta_widget",
        "layout",
        context.packageName,
      )
      if (layoutId == 0) return

      val views = RemoteViews(context.packageName, layoutId)

      bindAction(context, views, "widget_capture_bar", URI_PRISM, REQ_PRISM)
      bindAction(context, views, "widget_btn_camera", URI_CAMERA, REQ_CAMERA)
      bindAction(context, views, "widget_btn_ocr", URI_OCR, REQ_OCR)
      bindAction(context, views, "widget_btn_singularity", URI_SINGULARITY, REQ_SINGULARITY)
      bindAction(context, views, "widget_btn_search", URI_SEARCH, REQ_SEARCH)

      appWidgetManager.updateAppWidget(appWidgetId, views)
    }

    private fun bindAction(
      context: Context,
      views: RemoteViews,
      viewIdName: String,
      uriString: String,
      requestCode: Int,
    ) {
      val viewId = context.resources.getIdentifier(
        viewIdName,
        "id",
        context.packageName,
      )
      if (viewId == 0) return

      val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uriString)).apply {
        `package` = context.packageName
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP
      }

      val pending = PendingIntent.getActivity(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      views.setOnClickPendingIntent(viewId, pending)
    }
  }
}
