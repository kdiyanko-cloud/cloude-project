package ro.yoyo.courier

import android.app.Application
import ro.yoyo.core.Role
import ro.yoyo.core.YoyoSession

class CourierApp : Application() {
    lateinit var session: YoyoSession
        private set

    override fun onCreate() {
        super.onCreate()
        session = YoyoSession(this, Role.COURIER, appName = "COURIER", versionCode = BuildConfig.VERSION_CODE)
    }
}
