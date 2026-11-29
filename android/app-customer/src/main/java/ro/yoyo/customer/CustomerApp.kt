package ro.yoyo.customer

import android.app.Application
import ro.yoyo.core.Role
import ro.yoyo.core.YoyoSession

class CustomerApp : Application() {
    lateinit var session: YoyoSession
        private set

    override fun onCreate() {
        super.onCreate()
        session = YoyoSession(this, Role.CUSTOMER, appName = "CUSTOMER", versionCode = BuildConfig.VERSION_CODE)
    }
}
