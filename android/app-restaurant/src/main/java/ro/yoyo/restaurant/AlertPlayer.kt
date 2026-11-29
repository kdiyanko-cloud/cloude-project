package ro.yoyo.restaurant

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.RingtoneManager
import android.media.ToneGenerator
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator

/**
 * Alertă sonoră repetitivă pentru comenzi noi. Sună la fiecare [repeatSec] secunde cât timp
 * există cel puțin o comandă neconfirmată și se oprește singură când nu mai există.
 * Volumul canalului de alarmă e ridicat la maxim cât timp sună, ca să nu se piardă o comandă în bucătărie.
 */
class AlertPlayer(private val context: Context) {
    private val handler = Handler(Looper.getMainLooper())
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private var running = false
    private var repeatMs = 8000L
    private var volume = 1.0f
    private var originalVolume = -1

    private val tick = object : Runnable {
        override fun run() {
            if (!running) return
            playOnce()
            handler.postDelayed(this, repeatMs)
        }
    }

    fun configure(repeatSec: Int, volume: Float) { repeatMs = repeatSec.coerceIn(3, 60) * 1000L; this.volume = volume.coerceIn(0.1f, 1f) }

    fun start() {
        if (running) return
        running = true
        originalVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        audio.setStreamVolume(AudioManager.STREAM_ALARM, (audio.getStreamMaxVolume(AudioManager.STREAM_ALARM) * volume).toInt().coerceAtLeast(1), 0)
        handler.post(tick)
    }

    fun stop() {
        if (!running) return
        running = false
        handler.removeCallbacks(tick)
        if (originalVolume >= 0) audio.setStreamVolume(AudioManager.STREAM_ALARM, originalVolume, 0)
    }

    private fun playOnce() {
        try {
            val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION) ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            val r = RingtoneManager.getRingtone(context, uri)
            r.audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
            r.play()
        } catch (_: Exception) {
            ToneGenerator(AudioManager.STREAM_ALARM, 100).startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 1200)
        }
        val v = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        v?.vibrate(VibrationEffect.createWaveform(longArrayOf(0, 400, 200, 400), -1))
    }
}
