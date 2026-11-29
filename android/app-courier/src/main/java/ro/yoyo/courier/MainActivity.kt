package ro.yoyo.courier

import android.Manifest
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import ro.yoyo.core.YoyoAppShell

class MainActivity : ComponentActivity() {
    private val vm: CourierViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val session = (application as CourierApp).session
        setContent {
            val perms = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {}
            LaunchedEffect(Unit) {
                val list = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
                if (Build.VERSION.SDK_INT >= 33) list += Manifest.permission.POST_NOTIFICATIONS
                perms.launch(list.toTypedArray())
            }
            YoyoAppShell(session, title = "Yoyo Curier", subtitle = "Intră cu contul de curier") {
                CourierScreen(vm, onLogout = { session.logout() })
            }
        }
    }
}
