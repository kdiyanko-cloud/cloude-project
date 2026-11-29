package ro.yoyo.courier

import android.annotation.SuppressLint
import android.app.*
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.*
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import ro.yoyo.core.ConnectionState
import ro.yoyo.core.LocationUpdate
import ro.yoyo.core.YoyoJson
import java.time.Instant

/**
 * Serviciu în prim-plan (cu notificare) care trimite poziția curierului cât timp e Online.
 * Interval: 5 s în cursă, 15 s când e liber (configurabil din Admin).
 * Dacă WebSocket-ul e căzut, punctele se țin într-o coadă (maxim 600) și se trimit în ordine la reconectare.
 */
class LocationService : Service() {
    private lateinit var fused: FusedLocationProviderClient
    private val queue = ArrayDeque<LocationUpdate>()
    private var callback: LocationCallback? = null
    private var movingMode = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        fused = LocationServices.getFusedLocationProviderClient(this)
        val ch = NotificationChannel(CHANNEL, "Locație curier", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(ch)
        startForeground(1, NotificationCompat.Builder(this, CHANNEL)
            .setContentTitle("Yoyo Curier · Online")
            .setContentText("Trimit locația ta către dispecerat")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setOngoing(true).build())
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val moving = intent?.getBooleanExtra(EXTRA_MOVING, false) ?: false
        if (callback == null || moving != movingMode) { movingMode = moving; restartUpdates() }
        return START_STICKY
    }

    private fun intervalSec(): Long {
        val cfg = (application as CourierApp).session.config.value
        val key = if (movingMode) "gpsIntervalMovingSec" else "gpsIntervalIdleSec"
        return ((cfg[key] as? JsonPrimitive)?.intOrNull ?: if (movingMode) 5 else 15).coerceIn(2, 120).toLong()
    }

    @SuppressLint("MissingPermission")
    private fun restartUpdates() {
        callback?.let { fused.removeLocationUpdates(it) }
        val req = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalSec() * 1000).setMinUpdateIntervalMillis(2000).build()
        callback = object : LocationCallback() {
            override fun onLocationResult(r: LocationResult) {
                r.locations.forEach { l ->
                    queue.addLast(LocationUpdate(l.latitude, l.longitude, if (l.hasBearing()) l.bearing else null, if (l.hasSpeed()) l.speed else null, if (l.hasAccuracy()) l.accuracy else null, Instant.ofEpochMilli(l.time).toString()))
                    while (queue.size > 600) queue.removeFirst()
                }
                flush()
            }
        }
        try { fused.requestLocationUpdates(req, callback!!, Looper.getMainLooper()) } catch (_: SecurityException) { stopSelf() }
    }

    /** Trimite coada în ordine; se oprește la primul eșec și reia la următorul punct sau la reconectare. */
    private fun flush() {
        val socket = (application as CourierApp).session.socket
        if (socket.state.value != ConnectionState.CONNECTED) return
        while (queue.isNotEmpty()) {
            val p = queue.first()
            if (!socket.send("location.update", YoyoJson.encodeToString(LocationUpdate.serializer(), p))) return
            queue.removeFirst()
        }
    }

    override fun onDestroy() {
        callback?.let { fused.removeLocationUpdates(it) }
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "location"
        private const val EXTRA_MOVING = "moving"
        fun start(c: Context, moving: Boolean) = c.startForegroundService(Intent(c, LocationService::class.java).putExtra(EXTRA_MOVING, moving))
        fun stop(c: Context) { c.stopService(Intent(c, LocationService::class.java)) }
    }
}
