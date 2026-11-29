package ro.yoyo.core

import android.util.Log
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import okhttp3.*
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.min
import kotlin.random.Random

/**
 * WebSocket cu reconectare automată: așteptare exponențială 1, 2, 4 ... maxim 30 s, cu puțin jitter.
 * La fiecare (re)conectare emite [onConnected], iar aplicațiile reîncarcă starea prin REST,
 * deci un eveniment pierdut în timpul căderii nu lasă ecranul greșit.
 */
class YoyoSocket(private val api: ApiClient, private val scope: CoroutineScope) {
    private val _state = MutableStateFlow(ConnectionState.DISCONNECTED)
    val state: StateFlow<ConnectionState> = _state

    private val _events = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 64)
    val events: SharedFlow<ServerEvent> = _events

    private val _connected = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    /** Emite la fiecare conexiune reușită. */
    val onConnected: SharedFlow<Unit> = _connected

    private var ws: WebSocket? = null
    private var job: Job? = null
    private val attempts = AtomicInteger(0)
    @Volatile private var wanted = false

    fun start() {
        if (wanted) return
        wanted = true
        job = scope.launch(Dispatchers.IO) { loop() }
    }

    fun stop() {
        wanted = false
        job?.cancel(); job = null
        ws?.close(1000, "bye"); ws = null
        _state.value = ConnectionState.DISCONNECTED
    }

    /** Trimite un mesaj; întoarce false dacă nu suntem conectați (apelantul pune în coadă dacă îl interesează). */
    fun send(type: String, dataJson: String): Boolean {
        val msg = """{"type":"$type","id":"c_${System.nanoTime()}","ts":"${java.time.Instant.now()}","data":$dataJson}"""
        return ws?.send(msg) ?: false
    }

    private suspend fun loop() {
        while (wanted && currentCoroutineContext().isActive) {
            val closed = CompletableDeferred<Int>()
            val token = api.tokens.accessToken
            if (token == null) { delay(2000); continue }
            _state.value = if (attempts.get() == 0) ConnectionState.CONNECTING else ConnectionState.RECONNECTING
            val wsUrl = api.baseUrl.replaceFirst("http", "ws").trimEnd('/') + "/ws?token=$token&app=${api.appName}&v=${api.versionCode}&device=${api.tokens.deviceId}"
            ws = api.http.newWebSocket(Request.Builder().url(wsUrl).build(), object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    attempts.set(0); _state.value = ConnectionState.CONNECTED; _connected.tryEmit(Unit)
                }
                override fun onMessage(webSocket: WebSocket, text: String) { handle(text) }
                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.complete(code) }
                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    Log.w("YoyoSocket", "căzut: ${t.message}"); closed.complete(response?.code ?: -1)
                }
            })
            val code = closed.await()
            ws = null
            if (!wanted) break
            if (code == 4401) refreshTokenQuietly() // token expirat: îl reîmprospătăm printr-o cerere autentificată
            val n = attempts.incrementAndGet()
            _state.value = ConnectionState.RECONNECTING
            delay(min(30_000L, 1000L shl min(n - 1, 5)) + Random.nextLong(0, 500))
        }
    }

    private suspend fun refreshTokenQuietly() { runCatching { api.getRaw("/api/v1/auth/me") } }

    private fun handle(text: String) {
        try {
            val env = YoyoJson.decodeFromString(Envelope.serializer(), text)
            val d = env.data
            val ev: ServerEvent? = when (env.type) {
                "order.created" -> ServerEvent.OrderCreated(YoyoJson.decodeFromJsonElement(OrderDto.serializer(), d!!), env.id)
                "order.updated" -> ServerEvent.OrderUpdated(YoyoJson.decodeFromJsonElement(OrderDto.serializer(), d!!))
                "offer.new" -> ServerEvent.OfferNew(YoyoJson.decodeFromJsonElement(OfferDto.serializer(), d!!))
                "offer.expired" -> ServerEvent.OfferExpired(d!!.jsonObject["deliveryId"].toString().trim('"'))
                "courier.location" -> ServerEvent.CourierLocation(YoyoJson.decodeFromJsonElement(CourierLocationDto.serializer(), d!!))
                "app.update_available" -> ServerEvent.UpdateAvailable
                "app.config_changed" -> ServerEvent.ConfigChanged((d as JsonObject)["config"]?.jsonObject ?: emptyMap())
                "app.command" -> ServerEvent.Command(d!!.jsonObject["command"].toString().trim('"'))
                "ping" -> { ws?.send("""{"type":"pong","id":"p","ts":"","data":{}}"""); null }
                else -> null
            }
            ev?.let { _events.tryEmit(it) }
            // Confirmare pentru comenzile noi: restaurantul spune serverului că a primit-o.
            if (ev is ServerEvent.OrderCreated) send("ack", """{"eventId":"${env.id}"}""")
        } catch (e: Exception) { Log.w("YoyoSocket", "mesaj ignorat: ${e.message}") }
    }
}
