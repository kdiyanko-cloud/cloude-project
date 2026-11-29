package ro.yoyo.core

import android.content.Context
import android.provider.Settings
import java.util.UUID

/** Token-urile stau în SharedPreferences private ale aplicației. */
class TokenStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences("yoyo_auth", Context.MODE_PRIVATE)
    private val appContext = context.applicationContext

    var accessToken: String?
        get() = prefs.getString("access", null)
        set(v) = prefs.edit().putString("access", v).apply()
    var refreshToken: String?
        get() = prefs.getString("refresh", null)
        set(v) = prefs.edit().putString("refresh", v).apply()
    var user: String?
        get() = prefs.getString("user", null)
        set(v) = prefs.edit().putString("user", v).apply()

    fun clear() = prefs.edit().clear().apply()

    /** Identificator stabil al dispozitivului, folosit la lansarea treptată și la lista de dispozitive din Admin. */
    val deviceId: String
        get() = prefs.getString("device", null) ?: run {
            val androidId = Settings.Secure.getString(appContext.contentResolver, Settings.Secure.ANDROID_ID)
            val id = androidId?.takeIf { it.isNotBlank() } ?: UUID.randomUUID().toString()
            prefs.edit().putString("device", id).apply()
            id
        }
}
