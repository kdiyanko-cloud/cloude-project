package ro.yoyo.customer

import android.Manifest
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch
import ro.yoyo.core.*

class MainActivity : ComponentActivity() {
    private val vm: CustomerViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val session = (application as CustomerApp).session
        setContent {
            val perm = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { vm.locate() }
            LaunchedEffect(Unit) { session.resume(); session.loadConfig(); perm.launch(Manifest.permission.ACCESS_FINE_LOCATION) }
            val loggedIn by session.loggedIn.collectAsStateWithLifecycle()
            val config by session.config.collectAsStateWithLifecycle()
            YoyoTheme {
                UpdateGate(session.updates) {
                    when {
                        config["maintenance"]?.toString() == "true" -> MaintenanceScreen(session.maintenanceMessage)
                        !loggedIn -> CustomerAuth(onLogin = { p, w -> session.login(p, w) }, onRegister = { n, p, w -> vm.register(n, p, w) })
                        else -> CustomerRoot(vm, onLogout = { session.logout() })
                    }
                }
            }
        }
    }
}

/** Clienții își creează singuri contul; curierii și restaurantele sunt create/aprobate din Admin. */
@Composable
private fun CustomerAuth(onLogin: suspend (String, String) -> Unit, onRegister: suspend (String, String, String) -> Unit) {
    var register by remember { mutableStateOf(false) }
    if (!register) {
        Box { LoginScreen("Yoyo Food", "Comandă mâncare în câteva atingeri", onLogin); TextButton({ register = true }, Modifier.align(Alignment.BottomCenter).padding(bottom = 24.dp)) { Text("Nu ai cont? Creează unul") } }
        return
    }
    var name by remember { mutableStateOf("") }; var phone by remember { mutableStateOf("") }; var pass by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }; var loading by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center) {
        YoyoLogo(56); Spacer(Modifier.height(16.dp))
        Text("Cont nou", style = MaterialTheme.typography.headlineLarge); Spacer(Modifier.height(20.dp))
        OutlinedTextField(name, { name = it }, label = { Text("Nume") }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM); Spacer(Modifier.height(10.dp))
        OutlinedTextField(phone, { phone = it }, label = { Text("Telefon") }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone)); Spacer(Modifier.height(10.dp))
        OutlinedTextField(pass, { pass = it }, label = { Text("Parolă (minimum 8 caractere)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM, visualTransformation = PasswordVisualTransformation())
        error?.let { Text(it, color = Yoyo.Bad, modifier = Modifier.padding(top = 8.dp)) }
        Spacer(Modifier.height(16.dp))
        YoyoButton("Creează cont", { loading = true; error = null; scope.launch { try { onRegister(name.trim(), phone.trim(), pass) } catch (e: ApiException) { error = e.message } catch (e: Exception) { error = "Nu mă pot conecta la server" }; loading = false } }, Modifier.fillMaxWidth(), enabled = name.isNotBlank() && phone.isNotBlank() && pass.length >= 8, loading = loading)
        TextButton({ register = false }) { Text("Am deja cont") }
    }
}
