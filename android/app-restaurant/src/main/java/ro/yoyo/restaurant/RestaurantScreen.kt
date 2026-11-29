package ro.yoyo.restaurant

import androidx.compose.animation.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.delay
import ro.yoyo.core.*
import java.time.Duration
import java.time.Instant

@Composable
fun RestaurantScreen(vm: RestaurantViewModel, onLogout: () -> Unit) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val conn by vm.connection.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(ui.error) { ui.error?.let { snackbar.showSnackbar(it); vm.clearError() } }

    Scaffold(snackbarHost = { SnackbarHost(snackbar) }, containerColor = Yoyo.Background) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            ConnectionBanner(conn)
            TopBar(ui, vm, onLogout)
            if (ui.newOrders.isNotEmpty()) NewOrderAlert(ui.newOrders.size, ui.newOrders.first())
            when (ui.tab) {
                RestaurantUi.Tab.ORDERS -> OrdersSplit(ui, vm)
                RestaurantUi.Tab.MENU -> MenuTab(ui, vm)
                RestaurantUi.Tab.HISTORY -> HistoryTab(ui)
                RestaurantUi.Tab.SUMMARY -> SummaryTab(ui)
            }
        }
    }
    ui.rejectingId?.let { id -> RejectDialog(onPick = { vm.reject(id, it) }, onDismiss = { vm.askReject(null) }) }
}

@Composable
private fun TopBar(ui: RestaurantUi, vm: RestaurantViewModel, onLogout: () -> Unit) {
    Row(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        YoyoLogo(32)
        Spacer(Modifier.width(10.dp))
        Text("Yoyo Restaurant", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp)
        Spacer(Modifier.width(20.dp))
        listOf(RestaurantUi.Tab.ORDERS to "Comenzi", RestaurantUi.Tab.MENU to "Meniu și stoc", RestaurantUi.Tab.HISTORY to "Istoric", RestaurantUi.Tab.SUMMARY to "Sumar zi").forEach { (t, label) ->
            val on = ui.tab == t
            Box(Modifier.padding(end = 4.dp).clip(Yoyo.ShapeM).background(if (on) Yoyo.PrimarySoft else Color.Transparent).clickable { vm.setTab(t) }.padding(horizontal = 14.dp, vertical = 10.dp)) {
                Text(label, color = if (on) Yoyo.Primary else Yoyo.Muted, fontWeight = FontWeight.Bold, fontSize = 14.sp)
            }
        }
        Spacer(Modifier.weight(1f))
        Text(if (ui.isOpen) "Deschis" else "Închis", fontWeight = FontWeight.Bold, modifier = Modifier.padding(end = 8.dp))
        Switch(ui.isOpen, vm::setOpen, colors = SwitchDefaults.colors(checkedTrackColor = Yoyo.Primary))
        TextButton(onLogout) { Text("Ieși", color = Yoyo.Muted) }
    }
}

/** Banda de sus, cât timp există comenzi neconfirmate. Clopoțelul se scutură ca să atragă privirea. */
@Composable
private fun NewOrderAlert(count: Int, first: OrderDto) {
    val t = rememberInfiniteTransition(label = "bell")
    val angle by t.animateFloat(-12f, 12f, infiniteRepeatable(tween(260), RepeatMode.Reverse), label = "a")
    Row(Modifier.fillMaxWidth().background(Yoyo.Primary).padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(30.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.22f)), contentAlignment = Alignment.Center) {
            Icon(Icons.Filled.NotificationsActive, null, tint = Color.White, modifier = Modifier.size(18.dp).rotate(angle))
        }
        Spacer(Modifier.width(14.dp))
        Text(if (count == 1) "Comandă nouă #${first.shortCode} · ${first.items.sumOf { it.quantity }} produse · ${first.totalMinor.lei()}" else "$count comenzi noi de confirmat", color = Color.White, fontWeight = FontWeight.Bold)
        Spacer(Modifier.weight(1f))
        Text("Alerta sună până o accepți sau o respingi", color = Color.White.copy(alpha = 0.9f), fontSize = 12.sp)
    }
}

@Composable
private fun OrdersSplit(ui: RestaurantUi, vm: RestaurantViewModel) {
    Row(Modifier.fillMaxSize()) {
        Row(Modifier.weight(1f).fillMaxHeight().padding(16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Lane("Noi", ui.newOrders, ui, vm, Modifier.weight(1f), highlight = true)
            Lane("În preparare", ui.preparing, ui, vm, Modifier.weight(1f))
            Lane("Gata de ridicare", ui.ready, ui, vm, Modifier.weight(1f))
        }
        Box(Modifier.width(380.dp).fillMaxHeight().background(Color.White)) {
            val sel = ui.selected
            if (sel == null) EmptyDetail() else OrderDetail(sel, ui, vm)
        }
    }
}

@Composable
private fun Lane(title: String, list: List<OrderDto>, ui: RestaurantUi, vm: RestaurantViewModel, modifier: Modifier, highlight: Boolean = false) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(Modifier.padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, fontWeight = FontWeight.ExtraBold)
            Spacer(Modifier.width(8.dp))
            Text("${list.size}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = if (highlight && list.isNotEmpty()) Yoyo.AccentInk else Color.Black,
                modifier = Modifier.clip(RoundedCornerShape(99.dp)).background(if (highlight && list.isNotEmpty()) Yoyo.Accent else Color(0xFFE7E7EE)).padding(horizontal = 9.dp, vertical = 2.dp))
        }
        LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            items(list, key = { it.id }) { OrderCard(it, it.id == ui.selectedId) { vm.select(it.id) } }
            if (list.isEmpty()) item { Text("Nimic aici", color = Yoyo.Muted, modifier = Modifier.padding(8.dp)) }
        }
    }
}

@Composable
private fun OrderCard(o: OrderDto, selected: Boolean, onClick: () -> Unit) {
    Card(onClick, shape = Yoyo.ShapeL, colors = CardDefaults.cardColors(containerColor = Color.White), border = if (selected) BorderStroke(2.dp, Yoyo.Primary) else null) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("#${o.shortCode}", fontWeight = FontWeight.ExtraBold, fontSize = 17.sp)
                when (o.status) {
                    OrderStatus.CREATED -> WaitTimer(o.createdAt)
                    OrderStatus.ASSIGNED -> StatusPill("Curier la ușă", PillTone.Ready)
                    OrderStatus.READY_FOR_PICKUP -> StatusPill("Gata", PillTone.Ready)
                    else -> PrepTimer(o)
                }
            }
            Text("${o.items.sumOf { it.quantity }} produse · ${o.totalMinor.lei()}", color = Yoyo.Muted, fontSize = 13.sp)
            if (o.status == OrderStatus.ACCEPTED || o.status == OrderStatus.PREPARING) PrepProgress(o)
        }
    }
}

@Composable
private fun rememberNow(): Instant {
    var now by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(Unit) { while (true) { delay(1000); now = Instant.now() } }
    return now
}

/** Cât a așteptat comanda nouă; devine galbenă după 60 s ca să nu fie uitată. */
@Composable
private fun WaitTimer(createdAt: String) {
    val secs = Duration.between(Instant.parse(createdAt), rememberNow()).seconds.coerceAtLeast(0)
    val warn = secs >= 60
    Text("%d:%02d".format(secs / 60, secs % 60), fontSize = 12.sp, fontWeight = FontWeight.Medium,
        color = if (warn) Yoyo.Warn else Color.Black, modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(if (warn) Yoyo.WarnSoft else Color(0xFFF0F0F5)).padding(horizontal = 8.dp, vertical = 2.dp))
}

private fun prepFraction(o: OrderDto, now: Instant): Pair<Long, Float> {
    val total = (o.prepMinutes ?: 15) * 60L
    val elapsed = Duration.between(Instant.parse(o.acceptedAt ?: o.createdAt), now).seconds.coerceAtLeast(0)
    return elapsed / 60 to (elapsed.toFloat() / total).coerceIn(0f, 1f)
}

@Composable
private fun PrepTimer(o: OrderDto) {
    val (min, f) = prepFraction(o, rememberNow())
    val late = f >= 0.85f
    Text("$min / ${o.prepMinutes ?: 15} min", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = if (late) Yoyo.Warn else Color.Black,
        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(if (late) Yoyo.WarnSoft else Color(0xFFF0F0F5)).padding(horizontal = 8.dp, vertical = 2.dp))
}

@Composable
private fun PrepProgress(o: OrderDto) {
    val (_, f) = prepFraction(o, rememberNow())
    LinearProgressIndicator(progress = { f }, Modifier.fillMaxWidth().height(4.dp).clip(CircleShape), color = Yoyo.Primary, trackColor = Color(0xFFECECF2))
}

@Composable
private fun EmptyDetail() {
    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        YoyoLogo(48)
        Spacer(Modifier.height(14.dp))
        Text("Alege o comandă din listă", fontWeight = FontWeight.Bold)
        Text("Detaliile apar aici.", color = Yoyo.Muted)
    }
}

@Composable
private fun OrderDetail(o: OrderDto, ui: RestaurantUi, vm: RestaurantViewModel) {
    val busy = o.id in ui.busy
    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Column {
                Text(if (o.status == OrderStatus.CREATED) "COMANDĂ NOUĂ" else o.status.label.uppercase(), style = MaterialTheme.typography.labelSmall, color = Yoyo.Muted)
                Text("#${o.shortCode}", style = MaterialTheme.typography.headlineMedium)
            }
            StatusPill(o.status.label, o.status.tone())
        }
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            o.items.forEach { i ->
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                    Text("${i.quantity}×", color = Yoyo.Primary, fontWeight = FontWeight.ExtraBold, modifier = Modifier.width(36.dp))
                    Column(Modifier.weight(1f)) { Text(i.name); i.note?.let { Text(it, color = Yoyo.Muted, fontSize = 12.sp) } }
                    Text((i.unitPriceMinor * i.quantity).lei(), fontWeight = FontWeight.Bold)
                }
                HorizontalDivider(color = Yoyo.Line)
            }
            o.customerNote?.takeIf { it.isNotBlank() }?.let {
                Text("Notă client: $it", Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Yoyo.WarnSoft).padding(10.dp), color = Yoyo.Warn, fontSize = 13.sp)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text("Total", fontWeight = FontWeight.ExtraBold, fontSize = 16.sp); Text(o.subtotalMinor.lei(), fontWeight = FontWeight.ExtraBold, fontSize = 16.sp) }
        }
        when (o.status) {
            OrderStatus.CREATED -> {
                Text("TIMP DE PREPARARE", style = MaterialTheme.typography.labelSmall, color = Yoyo.Muted)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PREP_OPTIONS.forEach { m ->
                        val on = ui.prepChoice == m
                        Box(Modifier.weight(1f).heightIn(min = 52.dp).clip(Yoyo.ShapeM).background(if (on) Yoyo.Dark else Color(0xFFF2F2F6)).clickable { vm.setPrep(m) }, contentAlignment = Alignment.Center) {
                            Text("$m", color = if (on) Color.White else Color.Black, fontWeight = FontWeight.ExtraBold, fontSize = 16.sp)
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    YoyoButton("Respinge", { vm.askReject(o.id) }, Modifier.weight(1f), enabled = !busy, outlined = true)
                    YoyoButton("Acceptă · ${ui.prepChoice} min", { vm.accept(o.id) }, Modifier.weight(1.6f), loading = busy)
                }
            }
            OrderStatus.ACCEPTED, OrderStatus.PREPARING -> YoyoButton("Gata de ridicare", { vm.markReady(o.id) }, Modifier.fillMaxWidth(), loading = busy)
            OrderStatus.READY_FOR_PICKUP -> Text("Se caută un curier…", color = Yoyo.Muted)
            OrderStatus.ASSIGNED -> Text("Curierul vine să ridice comanda.", color = Yoyo.Good, fontWeight = FontWeight.Bold)
            else -> Unit
        }
    }
}

@Composable
private fun RejectDialog(onPick: (String) -> Unit, onDismiss: () -> Unit) {
    AlertDialog(onDismissRequest = onDismiss, shape = Yoyo.ShapeL, containerColor = Color.White,
        title = { Text("De ce respingi comanda?", fontWeight = FontWeight.ExtraBold) },
        text = { Column(verticalArrangement = Arrangement.spacedBy(8.dp)) { REJECT_REASONS.forEach { r -> YoyoButton(r, { onPick(r) }, Modifier.fillMaxWidth(), outlined = true) } } },
        confirmButton = {}, dismissButton = { TextButton(onDismiss) { Text("Înapoi") } })
}

@Composable
private fun MenuTab(ui: RestaurantUi, vm: RestaurantViewModel) {
    Column(Modifier.fillMaxSize().padding(20.dp)) {
        Text("Meniu și stoc", style = MaterialTheme.typography.titleLarge)
        Text("Oprește un produs când s-a terminat. Clienții nu îl mai pot comanda imediat.", color = Yoyo.Muted, modifier = Modifier.padding(bottom = 12.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            val groups = ui.menu.groupBy { it.category }
            groups.forEach { (cat, list) ->
                item(key = "h$cat") { Text(cat.uppercase(), style = MaterialTheme.typography.labelSmall, color = Yoyo.Muted, modifier = Modifier.padding(top = 10.dp)) }
                items(list, key = { it.id }) { m ->
                    Card(shape = Yoyo.ShapeM, colors = CardDefaults.cardColors(containerColor = Color.White)) {
                        Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(m.name, fontWeight = FontWeight.Bold, color = if (m.isAvailable) Color.Black else Yoyo.Muted)
                                Text(m.priceMinor.lei(), color = Yoyo.Muted, fontSize = 13.sp)
                            }
                            Text(if (m.isAvailable) "Disponibil" else "Indisponibil", color = if (m.isAvailable) Yoyo.Good else Yoyo.Bad, fontWeight = FontWeight.Bold, fontSize = 13.sp, modifier = Modifier.padding(end = 12.dp))
                            Switch(m.isAvailable, { vm.setAvailable(m.id, it) }, colors = SwitchDefaults.colors(checkedTrackColor = Yoyo.Primary))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryTab(ui: RestaurantUi) {
    Column(Modifier.fillMaxSize().padding(20.dp)) {
        Text("Istoric comenzi", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(bottom = 12.dp))
        LazyColumn(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ui.history, key = { it.id }) { o ->
                Card(shape = Yoyo.ShapeM, colors = CardDefaults.cardColors(containerColor = Color.White)) {
                    Row(Modifier.fillMaxWidth().padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("#${o.shortCode}", fontWeight = FontWeight.ExtraBold, modifier = Modifier.width(80.dp))
                        Text(o.createdAt.take(16).replace('T', ' '), color = Yoyo.Muted, modifier = Modifier.weight(1f))
                        StatusPill(o.status.label, o.status.tone())
                        Text(o.totalMinor.lei(), fontWeight = FontWeight.Bold, modifier = Modifier.width(110.dp).padding(start = 12.dp))
                    }
                }
            }
            if (ui.history.isEmpty()) item { Text("Nu există încă comenzi încheiate.", color = Yoyo.Muted) }
        }
    }
}

@Composable
private fun SummaryTab(ui: RestaurantUi) {
    val s = ui.summary
    Column(Modifier.fillMaxSize().padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Text("Sumar de azi", style = MaterialTheme.typography.titleLarge)
        if (s == null) { CircularProgressIndicator(color = Yoyo.Primary); return }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Stat("Vânzări", s.salesMinor.lei(), Modifier.weight(1f), primary = true)
            Stat("Comenzi livrate", "${s.delivered}", Modifier.weight(1f))
            Stat("Respinse / anulate", "${s.rejected}", Modifier.weight(1f))
            Stat("Comandă medie", s.avgOrderMinor.lei(), Modifier.weight(1f))
        }
        Text("Cele mai comandate", fontWeight = FontWeight.Bold)
        s.topItems.forEach { t -> Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) { Text(t.name, Modifier.weight(1f)); Text("${t.qty} buc.", fontWeight = FontWeight.Bold) }; HorizontalDivider(color = Yoyo.Line) }
        if (s.topItems.isEmpty()) Text("Încă nu sunt date pentru azi.", color = Yoyo.Muted)
    }
}

@Composable
private fun Stat(label: String, value: String, modifier: Modifier, primary: Boolean = false) {
    Column(modifier.clip(Yoyo.ShapeL).background(if (primary) Yoyo.Primary else Color.White).padding(16.dp)) {
        Text(label, color = if (primary) Color.White.copy(alpha = 0.85f) else Yoyo.Muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
        Text(value, color = if (primary) Color.White else Yoyo.Dark, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
    }
}
