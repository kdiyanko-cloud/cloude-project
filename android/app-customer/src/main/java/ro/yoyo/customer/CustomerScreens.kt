package ro.yoyo.customer

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ro.yoyo.core.*
import kotlin.math.*

@Composable
fun CustomerRoot(vm: CustomerViewModel, onLogout: () -> Unit) {
    val ui by vm.ui.collectAsStateWithLifecycle()
    val conn by vm.connection.collectAsStateWithLifecycle()
    val snackbar = remember { SnackbarHostState() }
    LaunchedEffect(ui.error) { ui.error?.let { snackbar.showSnackbar(it); vm.clearError() } }
    BackHandler(ui.screen != Screen.Home) { vm.go(Screen.Home) }

    Scaffold(snackbarHost = { SnackbarHost(snackbar) }, containerColor = Yoyo.Background) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            ConnectionBanner(conn)
            when (val s = ui.screen) {
                Screen.Home -> Home(ui, vm, onLogout)
                is Screen.Menu -> MenuScreen(s.restaurant, ui, vm)
                Screen.Checkout -> Checkout(ui, vm)
                is Screen.Track -> Track(ui.orders[s.orderId], ui, vm)
                Screen.Orders -> OrdersList(ui, vm)
            }
        }
    }
}

@Composable
private fun Header(title: String, onBack: (() -> Unit)?, trailing: @Composable () -> Unit = {}) {
    Row(Modifier.fillMaxWidth().background(Color.White).padding(horizontal = 8.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Înapoi") } else Spacer(Modifier.width(12.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
        trailing()
    }
}

@Composable
private fun Home(ui: CustomerUi, vm: CustomerViewModel, onLogout: () -> Unit) {
    val active = ui.orders.values.filter { !it.status.isFinal }.maxByOrNull { it.createdAt }
    Column(Modifier.fillMaxSize()) {
        Header("Yoyo Food", null) {
            TextButton({ vm.go(Screen.Orders) }) { Text("Comenzile mele") }
            IconButton(onLogout) { Icon(Icons.Filled.Logout, "Ieși") }
        }
        active?.let { o ->
            Row(Modifier.fillMaxWidth().padding(16.dp).clip(Yoyo.ShapeL).background(Yoyo.Primary).clickable { vm.go(Screen.Track(o.id)) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) { Text("Comanda #${o.shortCode}", color = Color.White.copy(alpha = 0.8f), fontSize = 12.sp); Text(o.status.label, color = Color.White, fontWeight = FontWeight.ExtraBold, fontSize = 18.sp) }
                Text("Urmărește", color = Color.White, fontWeight = FontWeight.Bold)
            }
        }
        if (ui.loading && ui.restaurants.isEmpty()) Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(color = Yoyo.Primary) }
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item { Text("Restaurante lângă tine", style = MaterialTheme.typography.titleMedium) }
            items(ui.restaurants, key = { it.id }) { r ->
                Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeL).background(Color.White).clickable(enabled = r.isOpen) { vm.openRestaurant(r) }.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(52.dp).clip(Yoyo.ShapeM).background(Yoyo.PrimarySoft), contentAlignment = Alignment.Center) { Icon(Icons.Filled.Restaurant, null, tint = Yoyo.Primary) }
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(r.name, fontWeight = FontWeight.ExtraBold, color = if (r.isOpen) Color.Black else Yoyo.Muted)
                        Text("${r.distanceMeters.km()} · livrare ${r.deliveryFeeMinor.lei()}", color = Yoyo.Muted, fontSize = 13.sp)
                    }
                    if (!r.isOpen) StatusPill("Închis", PillTone.Done)
                }
            }
            if (!ui.loading && ui.restaurants.isEmpty()) item { Text("Nu există restaurante deschise în zona ta acum.", color = Yoyo.Muted) }
        }
    }
}

@Composable
private fun MenuScreen(r: RestaurantCardDto, ui: CustomerUi, vm: CustomerViewModel) {
    Column(Modifier.fillMaxSize()) {
        Header(r.name, { vm.go(Screen.Home) })
        if (ui.loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = Yoyo.Primary)
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            ui.menu.groupBy { it.category }.forEach { (cat, list) ->
                item(key = "h$cat") { Text(cat.uppercase(), style = MaterialTheme.typography.labelSmall, color = Yoyo.Muted, modifier = Modifier.padding(top = 8.dp)) }
                items(list, key = { it.id }) { m ->
                    val n = ui.cart[m.id] ?: 0
                    Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Color.White).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(m.name, fontWeight = FontWeight.Bold, color = if (m.isAvailable) Color.Black else Yoyo.Muted)
                            Text(if (m.isAvailable) m.priceMinor.lei() else "Indisponibil acum", color = if (m.isAvailable) Yoyo.Muted else Yoyo.Bad, fontSize = 13.sp)
                        }
                        if (m.isAvailable) {
                            if (n > 0) { IconButton({ vm.remove(m.id) }) { Icon(Icons.Filled.RemoveCircleOutline, "Scoate", tint = Yoyo.Primary) }; Text("$n", fontWeight = FontWeight.ExtraBold) }
                            IconButton({ vm.add(m.id) }) { Icon(Icons.Filled.AddCircle, "Adaugă", tint = Yoyo.Primary) }
                        }
                    }
                }
            }
        }
        if (ui.cartCount > 0) Box(Modifier.background(Color.White).padding(16.dp)) {
            YoyoButton("Vezi coșul · ${ui.cartCount} produse · ${ui.cartSubtotal.lei()}", { vm.goCheckout() }, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun Checkout(ui: CustomerUi, vm: CustomerViewModel) {
    Column(Modifier.fillMaxSize()) {
        Header("Finalizează comanda", { vm.go(ui.cartRestaurant?.let { Screen.Menu(it) } ?: Screen.Home) })
        LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(ui.menu.filter { (ui.cart[it.id] ?: 0) > 0 }, key = { it.id }) { m ->
                Row(Modifier.fillMaxWidth()) { Text("${ui.cart[m.id]}× ${m.name}", Modifier.weight(1f)); Text(((ui.cart[m.id] ?: 0) * m.priceMinor).lei(), fontWeight = FontWeight.Bold) }
            }
            item { HorizontalDivider(color = Yoyo.Line) }
            item { OutlinedTextField(ui.address, vm::setAddress, label = { Text("Adresa de livrare (stradă, număr, bloc, apartament)") }, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM) }
            item { OutlinedTextField(ui.note, vm::setNote, label = { Text("Notă pentru restaurant sau curier") }, modifier = Modifier.fillMaxWidth(), shape = Yoyo.ShapeM) }
            item {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(ui.voucher, vm::setVoucher, label = { Text("Cod voucher") }, singleLine = true, modifier = Modifier.weight(1f), shape = Yoyo.ShapeM)
                    YoyoButton("Aplică", { vm.refreshQuote() }, outlined = true)
                }
            }
            ui.quote?.let { q ->
                item {
                    Column(Modifier.fillMaxWidth().clip(Yoyo.ShapeL).background(Color.White).padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Line("Produse", q.subtotalMinor.lei()); Line("Livrare", q.deliveryFeeMinor.lei())
                        if (q.serviceFeeMinor > 0) Line("Taxă serviciu", q.serviceFeeMinor.lei())
                        if (q.discountMinor > 0) Line("Voucher", "-" + q.discountMinor.lei(), Yoyo.Good)
                        q.voucherError?.let { Text("Voucher invalid: $it", color = Yoyo.Bad, fontSize = 12.sp) }
                        HorizontalDivider(color = Yoyo.Line)
                        Line("Total", q.totalMinor.lei(), bold = true)
                    }
                }
            }
        }
        Box(Modifier.background(Color.White).padding(16.dp)) {
            YoyoButton("Trimite comanda · ${ui.quote?.totalMinor?.lei() ?: "…"}", { vm.place() }, Modifier.fillMaxWidth(), enabled = ui.quote != null && ui.address.isNotBlank(), loading = ui.placing)
        }
    }
}

@Composable
private fun Line(label: String, value: String, color: Color = Color.Unspecified, bold: Boolean = false) {
    Row(Modifier.fillMaxWidth()) {
        Text(label, Modifier.weight(1f), fontWeight = if (bold) FontWeight.ExtraBold else FontWeight.Normal)
        Text(value, color = color, fontWeight = if (bold) FontWeight.ExtraBold else FontWeight.Bold)
    }
}

private fun meters(aLat: Double, aLng: Double, bLat: Double, bLng: Double): Int {
    val r = 6371000.0; val dLat = Math.toRadians(bLat - aLat); val dLng = Math.toRadians(bLng - aLng)
    val h = sin(dLat / 2).pow(2) + cos(Math.toRadians(aLat)) * cos(Math.toRadians(bLat)) * sin(dLng / 2).pow(2)
    return (2 * r * asin(sqrt(h))).toInt()
}

@Composable
private fun Track(o: OrderDto?, ui: CustomerUi, vm: CustomerViewModel) {
    Column(Modifier.fillMaxSize()) {
        Header(if (o != null) "Comanda #${o.shortCode}" else "Comandă", { vm.go(Screen.Home) })
        if (o == null) { Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator(color = Yoyo.Primary) }; return }
        val stages = listOf("Trimisă" to OrderStatus.CREATED, "Acceptată" to OrderStatus.ACCEPTED, "Se prepară" to OrderStatus.PREPARING, "Curier asignat" to OrderStatus.ASSIGNED, "În livrare" to OrderStatus.DELIVERING, "Livrată" to OrderStatus.DELIVERED)
        val idx = when (o.status) { OrderStatus.CREATED -> 0; OrderStatus.ACCEPTED -> 1; OrderStatus.PREPARING -> 2; OrderStatus.READY_FOR_PICKUP -> 2; OrderStatus.ASSIGNED -> 3; OrderStatus.PICKED_UP, OrderStatus.DELIVERING -> 4; OrderStatus.DELIVERED -> 5; else -> -1 }
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(Modifier.fillMaxWidth().clip(Yoyo.ShapeL).background(Yoyo.Dark).padding(18.dp)) {
                Text(o.status.label, color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.ExtraBold)
                when {
                    o.status == OrderStatus.REJECTED -> Text("Motiv: ${o.rejectReason ?: "nespecificat"}", color = Color.White.copy(alpha = 0.85f))
                    o.status == OrderStatus.ACCEPTED || o.status == OrderStatus.PREPARING -> o.prepMinutes?.let { Text("Pregătire estimată: $it min", color = Color.White.copy(alpha = 0.85f)) }
                    (o.status == OrderStatus.DELIVERING || o.status == OrderStatus.PICKED_UP) && ui.courierPos != null ->
                        Text("Curierul e la ${meters(ui.courierPos.first, ui.courierPos.second, o.dropoffLat, o.dropoffLng).km()} de tine", color = Color.White.copy(alpha = 0.85f))
                }
            }
            if (idx >= 0) stages.forEachIndexed { i, (label, _) ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(22.dp).clip(CircleShape).background(if (i <= idx) Yoyo.Primary else Yoyo.Line), contentAlignment = Alignment.Center) { if (i < idx) Icon(Icons.Filled.Check, null, tint = Color.White, modifier = Modifier.size(14.dp)) }
                    Spacer(Modifier.width(12.dp))
                    Text(label, fontWeight = if (i == idx) FontWeight.ExtraBold else FontWeight.Normal, color = if (i <= idx) Color.Black else Yoyo.Muted)
                }
            }
            Text("Total ${o.totalMinor.lei()} · ${o.dropoffAddress}", color = Yoyo.Muted, fontSize = 13.sp)
            if (o.status == OrderStatus.CREATED) YoyoButton("Anulează comanda", { vm.cancel(o.id) }, Modifier.fillMaxWidth(), outlined = true)
        }
    }
}

@Composable
private fun OrdersList(ui: CustomerUi, vm: CustomerViewModel) {
    Column(Modifier.fillMaxSize()) {
        Header("Comenzile mele", { vm.go(Screen.Home) })
        LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ui.orders.values.sortedByDescending { it.createdAt }, key = { it.id }) { o ->
                Row(Modifier.fillMaxWidth().clip(Yoyo.ShapeM).background(Color.White).clickable { vm.go(Screen.Track(o.id)) }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text("#${o.shortCode}", fontWeight = FontWeight.ExtraBold); Text(o.createdAt.take(16).replace('T', ' '), color = Yoyo.Muted, fontSize = 12.sp) }
                    StatusPill(o.status.label, o.status.tone())
                    Text(o.totalMinor.lei(), fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 12.dp))
                }
            }
            if (ui.orders.isEmpty()) item { Text("Nu ai încă nicio comandă.", color = Yoyo.Muted) }
        }
    }
}
