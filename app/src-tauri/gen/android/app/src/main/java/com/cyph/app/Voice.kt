package com.cyph.app

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.util.Base64
import java.io.ByteArrayOutputStream
import kotlin.math.min
import kotlin.math.sqrt

/** Talking with Cyph from the phone: records while you talk (16 kHz mono 16-bit, the form the server's hearing takes) and plays
 *  his answer. The microphone is open only between start() and stop(): never by itself, never in the background. Nothing is
 *  written to disk; the audio goes to the page as one string and from there to your own server. */
object Voice {
  private const val RATE = 16000
  private const val MAX_BYTES = RATE * 2 * 1200        // 20 minutes in memory (38 MB); the page cuts it into pieces for the server
  @Volatile private var recording = false
  @Volatile private var level = 0f
  private var rec: AudioRecord? = null
  private var worker: Thread? = null
  private val pcm = ByteArrayOutputStream()
  private var track: AudioTrack? = null

  @Synchronized fun start(): Boolean {
    if (recording) return true
    val min = AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    if (min <= 0) return false
    val r = try {
      AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, min * 4)
    } catch (_: Exception) { return false }
    if (r.state != AudioRecord.STATE_INITIALIZED) { r.release(); return false }
    stopPlay()
    pcm.reset()
    rec = r
    recording = true
    r.startRecording()
    worker = Thread {
      val buf = ByteArray(3200)
      while (recording) {
        val n = r.read(buf, 0, buf.size)
        if (n <= 0) continue
        synchronized(pcm) { if (pcm.size() < MAX_BYTES) pcm.write(buf, 0, min(n, MAX_BYTES - pcm.size())) }
        var sum = 0.0
        var i = 0
        while (i + 1 < n) { val s = (buf[i].toInt() and 0xff) or (buf[i + 1].toInt() shl 8); sum += (s * s).toDouble(); i += 2 }
        level = min(1f, (sqrt(sum / (n / 2)) / 32768.0 * 8).toFloat())
      }
    }.also { it.isDaemon = true; it.start() }
    return true
  }

  /** Ends the recording and hands back what was said (base64 PCM; "" when nothing usable). */
  @Synchronized fun stop(): String {
    if (!recording && rec == null) return ""
    recording = false
    try { worker?.join(500) } catch (_: Exception) { }
    try { rec?.stop() } catch (_: Exception) { }
    try { rec?.release() } catch (_: Exception) { }
    rec = null
    level = 0f
    val bytes = synchronized(pcm) { pcm.toByteArray().also { pcm.reset() } }
    return if (bytes.size < RATE * 2 / 3) "" else Base64.encodeToString(bytes, Base64.NO_WRAP)   // under 0.3 s is a tap, not speech
  }

  fun isRecording() = recording
  fun level() = level

  // ---- his voice: sentences are queued and played one after the other, so the first can be heard while the rest is still
  // being made. The page paces his text by how many have started.
  private val queue = java.util.concurrent.LinkedBlockingQueue<ByteArray>()
  @Volatile private var epoch = 0
  @Volatile private var queued = 0
  @Volatile private var started = 0
  @Volatile private var finished = 0
  private var player: Thread? = null

  /** Adds a WAV (base64, the 44-byte header the server writes) to the end of what he is saying. Returns its number (0, 1, 2 ...), -1 if unusable. */
  @Synchronized fun enqueue(b64: String): Int {
    val wav = try { Base64.decode(b64, Base64.DEFAULT) } catch (_: Exception) { return -1 }
    if (wav.size <= 44) return -1
    val i = queued++
    queue.put(wav)
    if (player?.isAlive != true) {
      val my = epoch
      player = Thread { playLoop(my) }.also { it.isDaemon = true; it.start() }
    }
    return i
  }

  private fun playLoop(my: Int) {
    while (my == epoch) {
      val wav = queue.poll(1500, java.util.concurrent.TimeUnit.MILLISECONDS) ?: if (queue.isEmpty()) return else continue
      if (my != epoch) return
      try {
        val rate = (wav[24].toInt() and 0xff) or ((wav[25].toInt() and 0xff) shl 8) or ((wav[26].toInt() and 0xff) shl 16) or ((wav[27].toInt() and 0xff) shl 24)
        val data = wav.size - 44
        val t = AudioTrack.Builder()
          .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
          .setAudioFormat(AudioFormat.Builder().setSampleRate(rate).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
          .setBufferSizeInBytes(data).setTransferMode(AudioTrack.MODE_STATIC).build()
        t.write(wav, 44, data)
        synchronized(this) { if (my != epoch) { t.release(); return }; track = t }
        started++
        t.play()
        val frames = data / 2
        val end = System.currentTimeMillis() + frames * 1000L / rate + 600
        while (my == epoch && t.playbackHeadPosition < frames && System.currentTimeMillis() < end) Thread.sleep(20)
        try { t.stop() } catch (_: Exception) { }
        t.release()
      } catch (_: Exception) { }
      if (my == epoch) finished++
    }
  }

  /** How many sentences have begun playing, and how many are done (the numbers start again after stopPlay). */
  fun started() = started
  fun finished() = finished

  @Synchronized fun stopPlay() {
    epoch++
    queue.clear()
    queued = 0; started = 0; finished = 0
    try { track?.stop() } catch (_: Exception) { }
    try { track?.release() } catch (_: Exception) { }
    track = null
  }

  fun speaking() = queued > finished
}
