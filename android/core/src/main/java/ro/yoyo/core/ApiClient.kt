package ro.yoyo.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

/** Eroare întoarsă de server: `code` e stabil (INVALID_TRANSITION, OFFER_NOT_AVAILABLE ...), `message` e pentru utilizator. */
class ApiException(val status: Int, val code: String, override val message: String) : IOException(message)

val YoyoJson = Json { ignoreUnknownKeys = true; explicitNulls = false; encodeDefaults = true; isLenient = true }

/**
 * Client REST. Adaugă JWT-ul, iar la 401 reîmprospătează o singură dată (cu mutex, ca mai multe cereri
 * paralele să nu consume refresh-ul de mai multe ori) și reia cererea.
 */
class ApiClient(
    val tokens: TokenStore,
    val baseUrl: String = BuildConfig.API_BASE,
    val appName: String,
    val versionCode: Int,
    private val onSessionExpired: () -> Unit = {},
) {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS).readTimeout(20, TimeUnit.SECONDS).writeTimeout(20, TimeUnit.SECONDS)
        .pingInterval(25, TimeUnit.SECONDS)
        .build()
    private val json = "application/json; charset=utf-8".toMediaType()
    private val refreshLock = Mutex()

    private fun build(path: String, method: String, body: String?, auth: Boolean): Request {
        val b = Request.Builder().url(baseUrl.trimEnd('/') + path)
            .header("X-App", appName).header("X-App-Version", versionCode.toString()).header("X-Device-Id", tokens.deviceId)
        if (auth) tokens.accessToken?.let { b.header("Authorization", "Bearer $it") }
        b.method(method, body?.toRequestBody(json) ?: if (method == "GET") null else "".toRequestBody(json))
        return b.build()
    }

    private suspend fun execute(path: String, method: String, body: String?, auth: Boolean, retry: Boolean = true): String =
        withContext(Dispatchers.IO) {
            val sentToken = tokens.accessToken
            http.newCall(build(path, method, body, auth)).execute().use { resp ->
                val text = resp.body?.string().orEmpty()
                if (resp.isSuccessful) return@withContext text
                if (resp.code == 401 && auth && retry && tokens.refreshToken != null) {
                    if (refresh(sentToken)) return@withContext execute(path, method, body, auth, retry = false)
                    onSessionExpired()
                }
                throw parseError(resp.code, text)
            }
        }

    private fun parseError(status: Int, text: String): ApiException = try {
        val o: JsonObject = YoyoJson.parseToJsonElement(text).jsonObject
        // NestJS întoarce {code,message} direct sau {message:{code,message}}
        val inner = (o["message"] as? JsonObject) ?: o
        ApiException(status, inner["code"]?.jsonPrimitive?.content ?: "HTTP_$status", inner["message"]?.jsonPrimitive?.content ?: "Eroare $status")
    } catch (_: Exception) {
        ApiException(status, "HTTP_$status", if (status >= 500) "Serverul nu răspunde. Încearcă din nou." else "Eroare $status")
    }

    /** `sentToken`: dacă altă cerere a reîmprospătat deja între timp, nu mai consumăm refresh-ul. */
    private suspend fun refresh(sentToken: String?): Boolean = refreshLock.withLock {
        if (tokens.accessToken != sentToken) return true
        val rt = tokens.refreshToken ?: return false
        try {
            val txt = withContext(Dispatchers.IO) {
                http.newCall(build("/api/v1/auth/refresh", "POST", YoyoJson.encodeToString(RefreshRequest.serializer(), RefreshRequest(rt)), false)).execute().use {
                    if (!it.isSuccessful) return@withContext null
                    it.body?.string()
                }
            } ?: return false
            val a = YoyoJson.decodeFromString(AuthResponse.serializer(), txt)
            tokens.accessToken = a.accessToken; tokens.refreshToken = a.refreshToken
            true
        } catch (_: IOException) { false }
    }

    suspend fun <T> get(path: String, s: KSerializer<T>, auth: Boolean = true): T = YoyoJson.decodeFromString(s, execute(path, "GET", null, auth))
    suspend fun <T, B> post(path: String, body: B?, bs: KSerializer<B>?, s: KSerializer<T>, auth: Boolean = true): T =
        YoyoJson.decodeFromString(s, execute(path, "POST", if (body != null && bs != null) YoyoJson.encodeToString(bs, body) else null, auth))
    suspend fun <T> post(path: String, s: KSerializer<T>): T = YoyoJson.decodeFromString(s, execute(path, "POST", null, true))
    suspend fun postRaw(path: String, jsonBody: String? = null): String = execute(path, "POST", jsonBody, true)
    suspend fun putRaw(path: String, jsonBody: String): String = execute(path, "PUT", jsonBody, true)
    suspend fun patchRaw(path: String, jsonBody: String): String = execute(path, "PATCH", jsonBody, true)
    suspend fun getRaw(path: String, auth: Boolean = true): String = execute(path, "GET", null, auth)

    suspend fun login(phone: String, password: String, role: Role): AuthResponse {
        val a = post("/api/v1/auth/login", LoginRequest(phone, password, role.name), LoginRequest.serializer(), AuthResponse.serializer(), auth = false)
        tokens.accessToken = a.accessToken; tokens.refreshToken = a.refreshToken
        tokens.user = YoyoJson.encodeToString(UserProfile.serializer(), a.user)
        return a
    }

    suspend fun logout() {
        runCatching { postRaw("/api/v1/auth/logout") }
        tokens.clear()
    }

    suspend fun checkUpdate(): UpdateInfo =
        get("/api/v1/apps/${appName.lowercase()}/update?versionCode=$versionCode&deviceId=${tokens.deviceId}", UpdateInfo.serializer(), auth = false)
}
