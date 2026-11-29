package ro.yoyo.core

import android.content.Context
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive

/**
 * Tot ce are nevoie o aplicație: token-uri, REST, WebSocket, actualizări și configurare la distanță.
 * Se creează o singură dată în Application și se dă ViewModel-urilor.
 */
class YoyoSession(context: Context, val role: Role, appName: String, versionCode: Int) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val tokens = TokenStore(context)
    private val _loggedIn = MutableStateFlow(tokens.accessToken != null)
    val loggedIn: StateFlow<Boolean> = _loggedIn

    val api = ApiClient(tokens, appName = appName, versionCode = versionCode, onSessionExpired = { _loggedIn.value = false })
    val socket = YoyoSocket(api, scope)
    val updates = UpdateManager(context, api)

    private val _config = MutableStateFlow<Map<String, JsonElement>>(emptyMap())
    val config: StateFlow<Map<String, JsonElement>> = _config
    val maintenance: Boolean get() = _config.value["maintenance"]?.jsonPrimitive?.booleanOrNull == true
    val maintenanceMessage: String get() = _config.value["maintenanceMessage"]?.jsonPrimitive?.content.orEmpty()

    init {
        scope.launch { socket.events.collect { ev ->
            when (ev) {
                is ServerEvent.UpdateAvailable -> updates.check()
                is ServerEvent.ConfigChanged -> _config.value = ev.config
                is ServerEvent.Command -> when (ev.command) {
                    "CHECK_UPDATE" -> updates.check()
                    "RELOAD_CONFIG" -> loadConfig()
                    "LOGOUT" -> logout()
                }
                else -> Unit
            }
        } }
        // Verificăm actualizarea la pornire și la 6 ore; configurarea se reia la fiecare reconectare.
        scope.launch { while (isActive) { updates.check(); delay(6 * 3600_000L) } }
        scope.launch { socket.onConnected.collect { loadConfig() } }
    }

    suspend fun loadConfig() {
        runCatching {
            val txt = api.getRaw("/api/v1/apps/${api.appName.lowercase()}/config", auth = false)
            _config.value = YoyoJson.parseToJsonElement(txt).let { (it as kotlinx.serialization.json.JsonObject).toMap() }
        }
    }

    suspend fun login(phone: String, password: String) {
        api.login(phone, password, role)
        _loggedIn.value = true
        socket.start()
    }

    fun resume() { if (tokens.accessToken != null) { _loggedIn.value = true; socket.start() } }

    fun logout() {
        scope.launch { socket.stop(); api.logout(); _loggedIn.value = false }
    }

    fun userName(): String = tokens.user?.let { runCatching { YoyoJson.decodeFromString(UserProfile.serializer(), it).name }.getOrNull() } ?: ""
}
