package ro.yoyo.restaurant

import android.app.Application
import ro.yoyo.core.Role
import ro.yoyo.core.YoyoSession

class RestaurantApp : Application() {
    lateinit var session: YoyoSession
        private set

    override fun onCreate() {
        super.onCreate()
        session = YoyoSession(this, Role.RESTAURANT, appName = "RESTAURANT", versionCode = BuildConfig.VERSION_CODE)
    }
}
