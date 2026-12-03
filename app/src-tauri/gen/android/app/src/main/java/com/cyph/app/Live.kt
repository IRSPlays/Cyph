package com.cyph.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import org.json.JSONObject
import kotlin.math.min
import kotlin.math.sqrt

/** Realtime Mode on the phone. The microphone and the speaker are used here, in this process, and the audio travels over one
 *  socket to your own server, which hands it to the Omni model on your PC (and sends his voice back the same way). Nothing is
 *  recorded or written to disk. The microphone is open only while a session is on, and a session ends the moment the app leaves
 *  the screen. The page only starts, mutes and stops it, and reads `status()`. */
object Live {
  private const val IN_RATE = 16000
  private const val OUT_RATE = 24000
  private const val CHUNK = 3200                       // 100 ms of microphone

  @Volatile private var gen = 0
  @Volatile private var phase = "off"
  @Volatile private var who = "quiet"
  @Volatile private var text = ""
  @Volatile private var err = ""
  @Volatile private var ended = ""
  @Volatile private var muted = false
  @Volatile private var level = 0f
  @Volatile private var playUntil = 0L
  @Volatile private var ws: Ws? = null
  private var rec: AudioRecord? = null
  private var track: AudioTrack? = null
  private var am: AudioManager? = null
  private var oldMode = AudioManager.MODE_NORMAL
  private val fx = ArrayList<android.media.audiofx.AudioEffect>()

  @Synchronized fun start(ctx: Context): Boolean {
    if (phase != "off") return true
    val server = Server.load(ctx) ?: return false
    gen++
    val my = gen
    phase = "loading"; who = "quiet"; text = ""; err = ""; ended = ""; muted = false; level = 0f; playUntil = 0
    val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    am = audio
    oldMode = audio.mode
    audio.mode = AudioManager.MODE_IN_COMMUNICATION          // lets the phone cancel his voice out of its own microphone
    Thread { run(server, my) }.also { it.isDaemon = true; it.name = "cyph-live"; it.start() }
    return true
  }

  @Synchronized fun stop() {
    if (phase == "off" && ws == null && rec == null) return
    gen++
    val w = ws
    try { w?.send(JSONObject().put("type", "end").toString()) } catch (_: Exception) { }
    cleanup()
    phase = "off"; who = "quiet"; level = 0f
  }

  fun mute(on: Boolean) {
    muted = on
    if (on) level = 0f
    try { ws?.send(JSONObject().put("type", "mute").put("on", on).toString()) } catch (_: Exception) { }
  }

  /** One small JSON line for the page: phase, who is talking, his words, mute, the microphone level, errors. */
  fun status(): String = JSONObject()
    .put("phase", phase).put("who", if (phase == "live" && System.currentTimeMillis() < playUntil) "him" else who).put("text", text).put("muted", muted).put("level", level.toDouble())
    .put("err", err).put("ended", ended).toString()

  private fun cleanup() {
    try { ws?.close() } catch (_: Exception) { }
    ws = null
    for (e in fx) try { e.release() } catch (_: Exception) { }
    fx.clear()
    try { rec?.stop() } catch (_: Exception) { }
    try { rec?.release() } catch (_: Exception) { }
    rec = null
    try { track?.pause(); track?.flush() } catch (_: Exception) { }
    try { track?.release() } catch (_: Exception) { }
    track = null
    try { am?.mode = oldMode } catch (_: Exception) { }
    am = null
  }

  private fun fail(my: Int, why: String, ended: String = "") {
    synchronized(this) {
      if (my != gen) return
      gen++
      if (ended.isEmpty()) err = why else this.ended = ended
      cleanup()
      phase = "off"; who = "quiet"; level = 0f
    }
  }

  private fun run(server: Server, my: Int) {
    try {
      val minIn = AudioRecord.getMinBufferSize(IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val r = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minIn, CHUNK) * 4)
      if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); return fail(my, "The microphone is busy.") }
      val minOut = AudioTrack.getMinBufferSize(OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val t = AudioTrack.Builder()
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setAudioFormat(AudioFormat.Builder().setSampleRate(OUT_RATE).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
        .setBufferSizeInBytes(maxOf(minOut, OUT_RATE * 2)).setTransferMode(AudioTrack.MODE_STREAM).build()
      synchronized(this) {
        if (my != gen) { r.release(); t.release(); return }
        rec = r; track = t
      }
      try { if (AcousticEchoCanceler.isAvailable()) fx.add(AcousticEchoCanceler.create(r.audioSessionId).also { it.enabled = true }) } catch (_: Exception) { }
      try { if (NoiseSuppressor.isAvailable()) fx.add(NoiseSuppressor.create(r.audioSessionId).also { it.enabled = true }) } catch (_: Exception) { }

      val s = Ws(server)
      s.connect("/live")
      ws = s
      s.send(JSONObject().put("type", "auth").put("token", server.token).toString())
      t.play()
      r.startRecording()
      Thread { micLoop(s, r, my) }.also { it.isDaemon = true; it.name = "cyph-live-mic"; it.start() }
      while (my == gen) {
        val f = try { s.recvFrame(1000) } catch (_: java.net.SocketTimeoutException) { continue } ?: break
        if (f.first) onState(String(f.second, Charsets.UTF_8), t) else playChunk(t, f.second)
      }
      if (my == gen) fail(my, "", "the connection to your server dropped")
    } catch (e: Exception) {
      fail(my, if (e is java.io.IOException) "Cannot reach your server." else "Could not start: ${e.javaClass.simpleName}")
    }
  }

  private fun micLoop(s: Ws, r: AudioRecord, my: Int) {
    val buf = ByteArray(CHUNK)
    try {
      while (my == gen) {
        val n = r.read(buf, 0, buf.size)
        if (n <= 0) continue
        var sum = 0.0
        var i = 0
        while (i + 1 < n) { val v = (buf[i].toInt() and 0xff) or (buf[i + 1].toInt() shl 8); sum += (v * v).toDouble(); i += 2 }
        if (muted) { level = 0f; continue }
        level = min(1f, (sqrt(sum / (n / 2)) / 32768.0 * 8).toFloat())
        s.sendBinary(if (n == buf.size) buf else buf.copyOf(n))
      }
    } catch (_: Exception) { if (my == gen) fail(my, "", "the connection to your server dropped") }
  }

  private fun playChunk(t: AudioTrack, pcm: ByteArray) {
    if (pcm.size < 2) return
    t.write(pcm, 0, pcm.size and 1.inv())
    val now = System.currentTimeMillis()
    playUntil = maxOf(playUntil, now) + (pcm.size / 2) * 1000L / OUT_RATE
  }

  private fun onState(raw: String, t: AudioTrack) {
    val o = try { JSONObject(raw) } catch (_: Exception) { return }
    when (o.optString("type")) {
      "clear" -> { try { t.pause(); t.flush(); t.play() } catch (_: Exception) { }; playUntil = 0 }
      "state" -> {
        val p = o.optString("phase", "loading")
        if (p == "off") {
          if (o.optString("err").isNotEmpty()) fail(gen, o.optString("err")) else fail(gen, "", o.optString("ended").ifEmpty { "Realtime Mode ended" })
          return
        }
        phase = if (p == "live") "live" else "loading"
        who = o.optString("who", "quiet")           // (status() says "him" while his voice is still playing on the phone)
        text = o.optString("text", "")
        if (o.has("muted") && o.optBoolean("muted") != muted) muted = o.optBoolean("muted")
      }
    }
  }
}
