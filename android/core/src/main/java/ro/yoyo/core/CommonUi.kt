package ro.yoyo.core

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.border
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.launch

/** Rotund indigo cu inel alb și firul de yo-yo, ca în machetă. */
@Composable
fun YoyoLogo(size: Int = 44, modifier: Modifier = Modifier) {
    Box(modifier.size(size.dp).clip(CircleShape).background(Yoyo.Primary), contentAlignment = Alignment.Center) {
        Box(Modifier.size((size * 0.42f).dp).border(3.dp, Color.White, CircleShape))
    }
}

@Composable
fun YoyoButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, loading: Boolean = false, outlined: Boolean = false, color: Color = Yoyo.Primary) {
    val shape = Yoyo.ShapeM
    if (outlined) {
        OutlinedButton(onClick, modifier.heightIn(min = 52.dp), enabled = enabled && !loading, shape = shape) { Text(text, style = MaterialTheme.typography.labelLarge, color = Yoyo.Dark) }
    } else {
        Button(onClick, modifier.heightIn(min = 52.dp), enabled = enabled && !loading, shape = shape, colors = ButtonDefaults.buttonColors(containerColor = color)) {
            if (loading) CircularProgressIndicator(Modifier.size(20.dp), color = Color.White, strokeWidth = 2.dp) else Text(text, style = MaterialTheme.typography.labelLarge)
        }
    }
}

enum class PillTone(val bg: Color, val fg: Color) {
    New(Yoyo.WarnSoft, Yoyo.Warn), Prep(Yoyo.InfoSoft, Yoyo.Info), Ready(Yoyo.GoodSoft, Yoyo.Good),
    Road(Yoyo.PrimarySoft, Yoyo.Primary), Done(Color(0xFFEEEEF2), Color(0xFF555869)), Bad(Yoyo.BadSoft, Yoyo.Bad),
}

@Composable
fun StatusPill(text: String, tone: PillTone, modifier: Modifier = Modifier) {
    Row(modifier.clip(RoundedCornerShape(99.dp)).background(tone.bg).padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).clip(CircleShape).background(tone.fg))
        Spacer(Modifier.width(6.dp))
        Text(text, color = tone.fg, fontSize = 12.sp, fontWeight = FontWeight.Bold)
    }
}

fun OrderStatus.tone(): PillTone = when (this) {
    OrderStatus.CREATED -> PillTone.New
    OrderStatus.ACCEPTED, OrderStatus.PREPARING -> PillTone.Prep
    OrderStatus.READY_FOR_PICKUP, OrderStatus.ASSIGNED -> PillTone.Ready
    OrderStatus.PICKED_UP, OrderStatus.DELIVERING -> PillTone.Road
    OrderStatus.DELIVERED -> PillTone.Done
    OrderStatus.REJECTED, OrderStatus.CANCELLED -> PillTone.Bad
}

/** Banda de sus când conexiunea în timp real e căzută. Dispare singură la reconectare. */
@Composable
fun ConnectionBanner(state: ConnectionState, modifier: Modifier = Modifier) {
    if (state == ConnectionState.CONNECTED) return
    Row(modifier.fillMaxWidth().background(Yoyo.Dark).padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.WifiOff, null, tint = Yoyo.Accent, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        Text(if (state == ConnectionState.CONNECTING) "Se conectează…" else "Conexiune pierdută, se reîncearcă automat…", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
fun LoginScreen(title: String, subtitle: String, onLogin: suspend (phone: String, password: String) -> Unit) {
    var phone by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(Yoyo.Background).padding(24.dp).widthIn(max = 480.dp), verticalArrangement = Arrangement.Center) {
        YoyoLogo(56)
        Spacer(Modifier.height(20.dp))
        Text(title, style = MaterialTheme.typography.headlineLarge, color = Yoyo.Dark)
        Text(subtitle, color = Yoyo.Muted, modifier = Modifier.padding(top = 4.dp, bottom = 28.dp))
        OutlinedTextField(phone, { phone = it; error = null }, label = { Text("Telefon") }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone))
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(pass, { pass = it; error = null }, label = { Text("Parolă") }, singleLine = true, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM, visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        error?.let { Text(it, color = Yoyo.Bad, modifier = Modifier.padding(top = 10.dp)) }
        Spacer(Modifier.height(20.dp))
        YoyoButton("Intră în cont", {
            loading = true; error = null
            scope.launch {
                try { onLogin(phone.trim(), pass) } catch (e: ApiException) { error = e.message } catch (e: Exception) { error = "Nu mă pot conecta la server" }
                loading = false
            }
        }, Modifier.fillMaxWidth(), enabled = phone.isNotBlank() && pass.isNotBlank(), loading = loading)
    }
}

/**
 * Ecran de actualizare. Dacă e obligatorie, acoperă tot și nu poate fi închis;
 * altfel apare ca dialog cu „Mai târziu”.
 */
@Composable
fun UpdateGate(manager: UpdateManager, content: @Composable () -> Unit) {
    val state by manager.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val info = when (val s = state) {
        is UpdateState.Available -> s.info; is UpdateState.Downloading -> s.info; is UpdateState.Installing -> s.info
        is UpdateState.NeedsPermission -> s.info; is UpdateState.Failed -> s.info; else -> null
    }
    if (info?.mandatory == true) {
        UpdatePanel(state, info, onInstall = { scope.launch { manager.downloadAndInstall() } }, onLater = null)
    } else {
        content()
        if (info != null) {
            Dialog2(onDismiss = { manager.dismiss() }) { UpdatePanel(state, info, onInstall = { scope.launch { manager.downloadAndInstall() } }, onLater = { manager.dismiss() }) }
        }
    }
}

@Composable
private fun Dialog2(onDismiss: () -> Unit, body: @Composable () -> Unit) {
    androidx.compose.ui.window.Dialog(onDismissRequest = onDismiss) { Surface(shape = Yoyo.ShapeL, color = Color.White) { body() } }
}

@Composable
private fun UpdatePanel(state: UpdateState, info: UpdateInfo, onInstall: () -> Unit, onLater: (() -> Unit)?) {
    Column(Modifier.fillMaxWidth().background(Color.White).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        YoyoLogo(48)
        Spacer(Modifier.height(16.dp))
        Text(if (info.mandatory) "Actualizare necesară" else "Versiune nouă disponibilă", style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        if (info.versionName.isNotBlank()) Text("Versiunea ${info.versionName}", color = Yoyo.Muted, modifier = Modifier.padding(top = 4.dp))
        if (info.releaseNotes.isNotBlank()) Text(info.releaseNotes, modifier = Modifier.padding(top = 12.dp), textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        when (state) {
            is UpdateState.Downloading -> { LinearProgressIndicator(progress = { state.percent / 100f }, Modifier.fillMaxWidth(), color = Yoyo.Primary); Text("${state.percent}%", Modifier.padding(top = 8.dp)) }
            is UpdateState.Installing -> Text("Se instalează…", color = Yoyo.Muted)
            is UpdateState.NeedsPermission -> { Text("Permite instalarea din această sursă, apoi revino și apasă din nou.", textAlign = TextAlign.Center); Spacer(Modifier.height(12.dp)); YoyoButton("Încearcă din nou", onInstall, Modifier.fillMaxWidth()) }
            is UpdateState.Failed -> { Text(state.message, color = Yoyo.Bad, textAlign = TextAlign.Center); Spacer(Modifier.height(12.dp)); YoyoButton("Încearcă din nou", onInstall, Modifier.fillMaxWidth()) }
            else -> {
                YoyoButton("Actualizează acum", onInstall, Modifier.fillMaxWidth())
                if (onLater != null) { Spacer(Modifier.height(8.dp)); TextButton(onLater) { Text("Mai târziu", color = Yoyo.Muted) } }
            }
        }
    }
}

@Composable
fun MaintenanceScreen(message: String) {
    Column(Modifier.fillMaxSize().background(Yoyo.Background).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        YoyoLogo(56)
        Spacer(Modifier.height(20.dp))
        Text("Mentenanță", style = MaterialTheme.typography.headlineMedium)
        Text(message.ifBlank { "Revenim în scurt timp." }, color = Yoyo.Muted, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp))
    }
}

/** Împachetează o aplicație: actualizare obligatorie, mentenanță, login, apoi conținutul. */
@Composable
fun YoyoAppShell(session: YoyoSession, title: String, subtitle: String, content: @Composable () -> Unit) {
    val loggedIn by session.loggedIn.collectAsStateWithLifecycle()
    val config by session.config.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { session.resume(); session.loadConfig() }
    YoyoTheme {
        UpdateGate(session.updates) {
            when {
                config["maintenance"]?.let { it.toString() == "true" } == true -> MaintenanceScreen(session.maintenanceMessage)
                !loggedIn -> LoginScreen(title, subtitle) { p, w -> session.login(p, w) }
                else -> content()
            }
        }
    }
}
