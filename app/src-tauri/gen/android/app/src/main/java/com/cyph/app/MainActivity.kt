package com.cyph.app

import android.Manifest
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    Notifier.ensureChannels(this)
    ListenService.start(this)
  }

  override fun onStart() { super.onStart(); AppState.visible = true }
  override fun onStop() { super.onStop(); AppState.visible = false; Voice.stop(); Voice.stopPlay(); Live.stop() }   // nothing records or talks in the background

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(Bridge(this), "CyphNative")
  }

  /** What the page can ask of the phone: widgets, reminders and notifications. Strings in, strings out. */
  class Bridge(private val a: MainActivity) {
    @JavascriptInterface fun snapshot(json: String) {
      a.getSharedPreferences("cyph_native", Context.MODE_PRIVATE).edit().putString("snap", json).apply()
      Widgets.updateAll(a)
    }

    @JavascriptInterface fun schedule(json: String) {
      try { Scheduler.set(a, JSONArray(json)) } catch (_: Exception) { }
    }

    @JavascriptInterface fun notify(json: String) {
      try {
        val o = JSONObject(json)
        Notifier.show(a, o.optString("kind", "quiet"), o.optString("title", "Cyph"), o.optString("text"), o.optString("mood", "rest"), o.optString("key", "n" + System.nanoTime()))
      } catch (_: Exception) { }
    }

    /** "granted" or "denied" for showing notifications */
    @JavascriptInterface fun notifyState(): String = if (NotificationManagerCompat.from(a).areNotificationsEnabled()) "granted" else "denied"

    @JavascriptInterface fun askNotify() {
      if (Build.VERSION.SDK_INT >= 33 && a.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
        a.runOnUiThread { a.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 41) }
      }
    }

    /** Talk: the microphone is only ever open between micStart and micStop, and only while the app is in front. */
    @JavascriptInterface fun micState(): String = if (a.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) "granted" else "denied"
    @JavascriptInterface fun askMic() { a.runOnUiThread { a.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), 42) } }
    @JavascriptInterface fun micStart(): Boolean = micState() == "granted" && Voice.start()
    @JavascriptInterface fun micStop(): String = Voice.stop()
    @JavascriptInterface fun micLevel(): Float = Voice.level()
    @JavascriptInterface fun enqueue(wavBase64: String): Int = Voice.enqueue(wavBase64)
    @JavascriptInterface fun started(): Int = Voice.started()
    @JavascriptInterface fun finished(): Int = Voice.finished()
    @JavascriptInterface fun stopPlay() { Voice.stopPlay() }
    @JavascriptInterface fun speaking(): Boolean = Voice.speaking()

    /** Realtime Mode: one session over the server to the PC's Omni. The microphone is open only while it is on. */
    @JavascriptInterface fun liveStart(): Boolean = micState() == "granted" && Voice.stop().let { Voice.stopPlay(); Live.start(a) }
    @JavascriptInterface fun liveStop() { Live.stop() }
    @JavascriptInterface fun liveMute(on: Boolean) { Live.mute(on) }
    @JavascriptInterface fun liveStatus(): String = Live.status()

    @JavascriptInterface fun listenState(): Boolean = AppState.enabled(a)
    @JavascriptInterface fun setListen(on: Boolean) { AppState.setEnabled(a, on); if (on) ListenService.start(a) else ListenService.stop(a) }

    /** The system page for the quiet "listening" line: Android only lets the user hide it, so we take them there */
    @JavascriptInterface fun openServiceChannel() {
      try {
        a.startActivity(Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, a.packageName).putExtra(Settings.EXTRA_CHANNEL_ID, "cyph_service").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) { }
    }

    /** Xiaomi's own "autostart" screen, where it decides whether an app may wake up for an alarm; else the app's settings page */
    @JavascriptInterface fun openAutostart() {
      val tries = listOf(
        Intent().setComponent(ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity")),
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.parse("package:" + a.packageName)),
      )
      for (i in tries) { try { a.startActivity(i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return } catch (_: Exception) { } }
    }

    /** Home-screen widgets: how many of one kind are placed, and asking the launcher to place one (HyperOS may say no) */
    private val widgetNames = setOf("Widget4x2", "Widget2x2", "Widget2x1", "WidgetFace", "WidgetBoop", "WidgetSnack", "WidgetBall", "WidgetCoin", "WidgetNap", "WidgetExcuse", "WidgetBusy", "WidgetBattery")
    @JavascriptInterface fun widgetCount(name: String): Int =
      if (name !in widgetNames) 0 else try { AppWidgetManager.getInstance(a).getAppWidgetIds(ComponentName(a, "com.cyph.app.$name")).size } catch (_: Exception) { 0 }
    @JavascriptInterface fun pinWidget(name: String): Boolean {
      if (name !in widgetNames || Build.VERSION.SDK_INT < 26) return false
      val m = AppWidgetManager.getInstance(a)
      return try { m.isRequestPinAppWidgetSupported && m.requestPinAppWidget(ComponentName(a, "com.cyph.app.$name"), null, null) } catch (_: Exception) { false }
    }
  }
}
