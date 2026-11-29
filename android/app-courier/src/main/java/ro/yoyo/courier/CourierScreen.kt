package ro.yoyo.courier

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import ro.yoyo.core.*
import java.time.Duration
import java.time.Instant

@Composable
fun CourierScreen(vm: CourierViewModel, onLogout: () -> Unit) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val conn by vm.connection.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(ui.error) { ui.error?.let { snackbar.showSnackbar(it); vm.clearError() } }

    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) }, containerColor = Yoyo.Background,
        bottomBar = {
            NavigationBar(containerColor = Color.White) {
                listOf(Triple(CourierUi.Tab.HOME, "Acasă", Icons.Filled.Map), Triple(CourierUi.Tab.HISTORY, "Curse", Icons.Filled.Receipt), Triple(CourierUi.Tab.EARNINGS, "Câștiguri", Icons.Filled.BarChart)).forEach { (t, l, i) ->
                    NavigationBarItem(ui.tab == t, { vm.setTab(t) }, { Icon(i, l) }, label = { Text(l) }, colors = NavigationBarItemDefaults.colors(selectedIconColor = Yoyo.Primary, selectedTextColor = Yoyo.Primary, indicatorColor = Yoyo.PrimarySoft))
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad).fillMaxSize()) {
            Column(Modifier.fillMaxSize()) {
                ConnectionBanner(if (ui.online) conn else ConnectionState.CONNECTED)
                when (ui.tab) {
                    CourierUi.Tab.HOME -> Home(ui, vm, onLogout)
                    CourierUi.Tab.HISTORY -> History(ui)
                    CourierUi.Tab.EARNINGS -> EarningsTab(ui.earnings)
                }
            }
            ui.offer?.let { OfferSheet(it, ui.busy, onAccept = { vm.accept(it) }, onDecline = { vm.decline(it) }, modifier = Modifier.align(Alignment.BottomCenter)) }
        }
    }
}

@Composable
private fun Home(ui: CourierUi, vm: CourierViewModel, onLogout: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(40.dp).clip(CircleShape).background(Yoyo.Dark).clickable(onClick = onLogout), contentAlignment = Alignment.Center) { Icon(Icons.Filled.Logout, "Ieși", tint = Color.White, modifier = Modifier.size(18.dp)) }
            Spacer(Modifier.weight(1f))
            OnlineToggle(ui.online, vm::setOnline)
        }
        Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeL).background(Yoyo.Dark).padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            Mini("Câștig azi", ui.earnings.todayMinor.lei()); Mini("Curse", "${ui.earnings.todayTrips}", end = true)
        }
        val cur = ui.current
        when {
            cur != null -> ActiveOrder(cur, ui.busy, onPickedUp = { vm.pickedUp(cur) }, onDelivered = { vm.delivered(cur) })
            ui.online -> Waiting("Aștepți comenzi", "Te anunțăm imediat ce apare o ofertă în apropierea ta.")
            else -> Waiting("Ești Offline", "Pornește Online ca să primești oferte.")
        }
    }
}


@Composable
private fun Mini(label: String, value: String, end: Boolean = false) {
    Column(horizontalAlignment = if (end) Alignment.End else Alignment.Start) {
        Text(label, color = Color.White.copy(alpha = 0.7f), fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
        Text(value, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.ExtraBold)
    }
}

@Composable
private fun OnlineToggle(online: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.clip(RoundedCornerShape(99.dp)).background(Color.White).padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(if (online) "Online" else "Offline", fontWeight = FontWeight.ExtraBold, color = if (online) Yoyo.Primary else Yoyo.Muted)
        Spacer(Modifier.width(10.dp))
        Switch(online, onChange, colors = SwitchDefaults.colors(checkedTrackColor = Yoyo.Primary, checkedThumbColor = Color.White))
    }
}

@Composable
private fun ColumnScope.Waiting(title: String, text: String) {
    Column(Modifier.fillMaxWidth().weight(1f).clip(Yoyo.ShapeL).background(Color.White).padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        YoyoLogo(56)
        Spacer(Modifier.height(16.dp))
        Text(title, style = MaterialTheme.typography.titleLarge)
        Text(text, color = Yoyo.Muted, modifier = Modifier.padding(top = 6.dp))
    }
}

private fun navigate(ctx: Context, lat: Double?, lng: Double?, label: String) {
    if (lat == null || lng == null) return
    val uri = Uri.parse("google.navigation:q=$lat,$lng")
    val i = Intent(Intent.ACTION_VIEW, uri).setPackage("com.google.android.apps.maps")
    try { ctx.startActivity(i) } catch (_: Exception) { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("geo:$lat,$lng?q=$lat,$lng(${Uri.encode(label)})"))) }
}

private data class Target(val name: String, val address: String, val lat: Double?, val lng: Double?)

/** Livrarea activă: 4 pași (restaurant, ridicat, la client, livrat). Butonul de jos urmează starea comenzii. */
@Composable
private fun ColumnScope.ActiveOrder(o: OrderDto, busy: Boolean, onPickedUp: () -> Unit, onDelivered: () -> Unit) {
    val ctx = LocalContext.current
    val toRestaurant = o.status in setOf(OrderStatus.PREPARING, OrderStatus.READY_FOR_PICKUP, OrderStatus.ASSIGNED, OrderStatus.ACCEPTED)
    val step = when (o.status) { OrderStatus.PICKED_UP -> 1; OrderStatus.DELIVERING -> 2; else -> 0 }
    var confirmDelivered by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth().weight(1f).clip(Yoyo.ShapeL).background(Color.White).padding(18.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column {
                Text("Comanda #${o.shortCode}", style = MaterialTheme.typography.labelSmall, color = Yoyo.Muted)
                Text(if (toRestaurant) "Mergi la restaurant" else "Mergi la client", style = MaterialTheme.typography.titleLarge)
            }
            StatusPill(o.status.label, o.status.tone())
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) { (0..3).forEach { i -> Box(Modifier.weight(1f).height(5.dp).clip(CircleShape).background(if (i <= step) Yoyo.Primary else Yoyo.Line)) } }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            listOf("Restaurant", "Ridicat", "La client", "Livrat").forEachIndexed { i, l -> Text(l, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (i == step) Yoyo.Primary else Yoyo.Muted) }
        }
        val target = if (toRestaurant) Target(o.restaurantName ?: "Restaurant", o.pickupAddress ?: "", o.pickupLat, o.pickupLng) else Target("Client", o.dropoffAddress, o.dropoffLat, o.dropoffLng)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(44.dp).clip(Yoyo.ShapeM).background(Yoyo.PrimarySoft), contentAlignment = Alignment.Center) { Icon(Icons.Filled.Place, null, tint = Yoyo.Primary) }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) { Text(target.name, fontWeight = FontWeight.Bold); Text(target.address, color = Yoyo.Muted, fontSize = 13.sp) }
            IconButton({ navigate(ctx, target.lat, target.lng, target.name) }) { Icon(Icons.Filled.Navigation, "Navighează", tint = Yoyo.Primary) }
        }
        o.items.forEach { Text("${it.quantity}× ${it.name}", fontSize = 14.sp) }
        o.customerNote?.takeIf { it.isNotBlank() && !toRestaurant }?.let { Text(it, Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Yoyo.WarnSoft).padding(10.dp), color = Yoyo.Warn, fontSize = 13.sp) }
        Spacer(Modifier.weight(1f))
        when (o.status) {
            OrderStatus.PREPARING, OrderStatus.ACCEPTED, OrderStatus.READY_FOR_PICKUP -> Text("Mâncarea nu e încă gata. Poți aștepta la restaurant.", color = Yoyo.Muted)
            OrderStatus.ASSIGNED -> YoyoButton("Am ridicat comanda", onPickedUp, Modifier.fillMaxWidth(), loading = busy)
            OrderStatus.PICKED_UP, OrderStatus.DELIVERING -> YoyoButton("Am livrat comanda", { confirmDelivered = true }, Modifier.fillMaxWidth(), loading = busy)
            else -> Unit
        }
    }
    if (confirmDelivered) AlertDialog(
        onDismissRequest = { confirmDelivered = false }, shape = Yoyo.ShapeL, containerColor = Color.White,
        title = { Text("Confirmi livrarea?", fontWeight = FontWeight.ExtraBold) },
        text = { Text("Comanda #${o.shortCode} a ajuns la ${o.dropoffAddress}.") },
        confirmButton = { YoyoButton("Da, livrat", { confirmDelivered = false; onDelivered() }) },
        dismissButton = { TextButton({ confirmDelivered = false }) { Text("Nu încă") } },
    )
}

/** Oferta nouă: cronometru care scade până la expirare, apoi dispare singură (și serverul o dă următorului curier). */
@Composable
private fun OfferSheet(o: OfferDto, busy: Boolean, onAccept: (OfferDto) -> Unit, onDecline: (OfferDto) -> Unit, modifier: Modifier) {
    val expires = remember(o.deliveryId) { Instant.parse(o.expiresAt) }
    var left by remember(o.deliveryId) { mutableStateOf(Duration.between(Instant.now(), expires).seconds.coerceAtLeast(0)) }
    LaunchedEffect(o.deliveryId) { while (left > 0) { delay(250); left = Duration.between(Instant.now(), expires).seconds.coerceAtLeast(0) }; onDecline(o) }
    val total = 30f
    Column(modifier.fillMaxWidth().clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp)).background(Color.White).padding(18.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Column { StatusPill("Ofertă nouă", PillTone.New); Text(o.restaurantName, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(top = 6.dp)) }
            Box(contentAlignment = Alignment.Center) {
                CircularProgressIndicator(progress = { (left / total).coerceIn(0f, 1f) }, Modifier.size(58.dp), color = Yoyo.Primary, trackColor = Yoyo.Line, strokeWidth = 5.dp)
                Text("${left}s", fontWeight = FontWeight.ExtraBold)
            }
        }
        Row { Icon(Icons.Filled.RadioButtonUnchecked, null, tint = Yoyo.Primary, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(8.dp)); Text("Ridicare · ${o.pickupAddress}", Modifier.weight(1f), fontSize = 13.sp); Text(o.pickupDistanceMeters.km(), color = Yoyo.Muted, fontSize = 13.sp) }
        Row { Icon(Icons.Filled.Circle, null, tint = Yoyo.Dark, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(8.dp)); Text("Predare · ${o.dropoffAddress}", Modifier.weight(1f), fontSize = 13.sp); Text(o.dropoffDistanceMeters.km(), color = Yoyo.Muted, fontSize = 13.sp) }
        Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Yoyo.PrimarySoft).padding(horizontal = 14.dp, vertical = 10.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.Bottom) {
            Column { Text("Câștig estimat", fontSize = 12.sp, color = Yoyo.Muted, fontWeight = FontWeight.SemiBold); Text(o.earningMinor.lei(), fontSize = 26.sp, fontWeight = FontWeight.ExtraBold, color = Yoyo.Primary) }
            Text("${o.itemCount} produse", color = Yoyo.Muted, fontWeight = FontWeight.SemiBold)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            YoyoButton("Refuză", { onDecline(o) }, Modifier.weight(1f), enabled = !busy, outlined = true)
            YoyoButton("Acceptă cursa", { onAccept(o) }, Modifier.weight(1.6f), loading = busy)
        }
    }
}

@Composable
private fun History(ui: CourierUi) {
    LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { Text("Curse încheiate", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 6.dp)) }
        items(ui.history, key = { it.id }) { t ->
            Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Color.White).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("${t.restaurantName} · #${t.shortCode}", fontWeight = FontWeight.Bold)
                    Text("${t.completedAt?.take(16)?.replace('T', ' ').orEmpty()} · ${t.distanceMeters.km()}", color = Yoyo.Muted, fontSize = 12.sp)
                }
                Text((t.earningMinor + t.tipMinor).lei(), fontWeight = FontWeight.ExtraBold)
            }
        }
        if (ui.history.isEmpty()) item { Text("Nu ai încă curse încheiate.", color = Yoyo.Muted) }
    }
}

@Composable
private fun EarningsTab(e: Earnings) {
    Column(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        Text("Câștiguri", style = MaterialTheme.typography.titleLarge)
        Column(Modifier.fillMaxWidth().clip(Yoyo.ShapeL).background(Yoyo.Dark).padding(18.dp)) {
            Text("Ultimele 7 zile", color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            Text(e.weekTotalMinor.lei(), color = Color.White, fontSize = 32.sp, fontWeight = FontWeight.ExtraBold)
            Text("${e.weekTrips} curse", color = Color.White.copy(alpha = 0.85f), fontSize = 13.sp)
        }
        val max = (e.days.maxOfOrNull { it.earnedMinor } ?: 0).coerceAtLeast(1)
        Row(Modifier.fillMaxWidth().height(170.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Bottom) {
            e.days.forEachIndexed { i, d ->
                val last = i == e.days.lastIndex
                Column(Modifier.weight(1f).fillMaxHeight(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom) {
                    Box(Modifier.fillMaxWidth().fillMaxHeight((d.earnedMinor.toFloat() / max).coerceAtLeast(0.03f) * 0.85f).clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp, bottomStart = 3.dp, bottomEnd = 3.dp)).background(if (last) Yoyo.Primary else Color(0xFFDCDDE6)))
                    Text(d.day.takeLast(5).replace('-', '.'), fontSize = 10.sp, fontWeight = FontWeight.Bold, color = if (last) Yoyo.Dark else Yoyo.Muted, modifier = Modifier.padding(top = 6.dp))
                }
            }
        }
    }
}
