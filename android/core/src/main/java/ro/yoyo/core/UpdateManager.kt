package ro.yoyo.core

import android.app.PendingIntent
import android.content.*
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.security.MessageDigest

sealed interface UpdateState {
    data object Idle : UpdateState
    data class Available(val info: UpdateInfo) : UpdateState
    data class Downloading(val info: UpdateInfo, val percent: Int) : UpdateState
    data class Installing(val info: UpdateInfo) : UpdateState
    data class NeedsPermission(val info: UpdateInfo) : UpdateState
    data class Failed(val info: UpdateInfo, val message: String) : UpdateState
}

/**
 * Actualizare direct de la serverul tău (fără Google Play).
 * Descarcă APK-ul, verifică SHA-256 primit de la server și îl instalează cu PackageInstaller.
 * Android refuză instalarea dacă APK-ul nu e semnat cu aceeași cheie ca aplicația instalată.
 * Pe tabletele configurate ca „device owner” instalarea e silențioasă; altfel utilizatorul confirmă o dată.
 */
class UpdateManager(private val context: Context, private val api: ApiClient) {
    private val _state = MutableStateFlow<UpdateState>(UpdateState.Idle)
    val state: StateFlow<UpdateState> = _state

    /** true dacă serverul cere actualizarea înainte de orice altă folosire. */
    val isBlocking: Boolean get() = (_state.value as? UpdateState.Available)?.info?.mandatory == true ||
        (_state.value as? UpdateState.Downloading)?.info?.mandatory == true ||
        (_state.value as? UpdateState.Failed)?.info?.mandatory == true ||
        (_state.value as? UpdateState.NeedsPermission)?.info?.mandatory == true

    suspend fun check() {
        val info = runCatching { api.checkUpdate() }.getOrNull() ?: return
        _state.value = if (info.available || info.mandatory) UpdateState.Available(info) else UpdateState.Idle
    }

    fun dismiss() { if (!isBlocking) _state.value = UpdateState.Idle }

    suspend fun downloadAndInstall() {
        val info = when (val s = _state.value) {
            is UpdateState.Available -> s.info
            is UpdateState.Failed -> s.info
            is UpdateState.NeedsPermission -> s.info
            else -> return
        }
        val url = info.downloadUrl ?: return
        if (Build.VERSION.SDK_INT >= 26 && !context.packageManager.canRequestPackageInstalls()) {
            _state.value = UpdateState.NeedsPermission(info)
            context.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            return
        }
        try {
            val file = download(info, url)
            _state.value = UpdateState.Installing(info)
            install(file)
        } catch (e: Exception) {
            _state.value = UpdateState.Failed(info, e.message ?: "Actualizarea a eșuat")
        }
    }

    private suspend fun download(info: UpdateInfo, url: String): File = withContext(Dispatchers.IO) {
        val dir = File(context.cacheDir, "updates").apply { mkdirs(); listFiles()?.forEach { it.delete() } }
        val out = File(dir, "update-${info.versionCode}.apk")
        val md = MessageDigest.getInstance("SHA-256")
        api.http.newCall(Request.Builder().url(url).build()).execute().use { resp ->
            if (!resp.isSuccessful) error("Descărcarea a eșuat (${resp.code})")
            val body = resp.body ?: error("Răspuns gol")
            val total = if (info.sizeBytes > 0) info.sizeBytes else body.contentLength()
            var read = 0L
            body.byteStream().use { input ->
                out.outputStream().use { o ->
                    val buf = ByteArray(64 * 1024)
                    while (true) {
                        val n = input.read(buf); if (n < 0) break
                        o.write(buf, 0, n); md.update(buf, 0, n); read += n
                        if (total > 0) _state.value = UpdateState.Downloading(info, (read * 100 / total).toInt())
                    }
                }
            }
        }
        val actual = md.digest().joinToString("") { "%02x".format(it) }
        if (!actual.equals(info.sha256, ignoreCase = true)) { out.delete(); error("Fișier corupt (SHA-256 diferit). Încearcă din nou.") }
        out
    }

    private fun install(apk: File) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { session ->
            apk.inputStream().use { input -> session.openWrite("yoyo.apk", 0, apk.length()).use { o -> input.copyTo(o); session.fsync(o) } }
            val intent = Intent(context, InstallResultReceiver::class.java).setPackage(context.packageName)
            val pi = PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            session.commit(pi.intentSender)
        }
    }
}

/** Primește rezultatul instalării; dacă Android cere confirmarea utilizatorului, deschide dialogul. */
class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                confirm?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let(context::startActivity)
            }
            else -> Unit // la succes aplicația e repornită de sistem
        }
    }
}
