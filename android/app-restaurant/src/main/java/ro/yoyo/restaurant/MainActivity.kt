package ro.yoyo.restaurant

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import ro.yoyo.core.YoyoAppShell

class MainActivity : ComponentActivity() {
    private val vm: RestaurantViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Tableta din bucătărie nu trebuie să adoarmă: o comandă nouă nu are voie să treacă neobservată.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val session = (application as RestaurantApp).session
        setContent {
            YoyoAppShell(session, title = "Yoyo Restaurant", subtitle = "Intră cu contul restaurantului") {
                RestaurantScreen(vm, onLogout = { session.logout() })
            }
        }
    }
}
