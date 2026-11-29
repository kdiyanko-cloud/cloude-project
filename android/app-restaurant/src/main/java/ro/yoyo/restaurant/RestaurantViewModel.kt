package ro.yoyo.restaurant

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import ro.yoyo.core.*

@Serializable data class TopItem(val name: String, val qty: Int)
@Serializable data class DaySummary(val delivered: Int = 0, val rejected: Int = 0, val salesMinor: Int = 0, val avgOrderMinor: Int = 0, val topItems: List<TopItem> = emptyList())

val PREP_OPTIONS = listOf(10, 15, 20, 30)
val REJECT_REASONS = listOf("Stoc epuizat", "Prea aglomerat", "Închidem curând", "Alt motiv")

data class RestaurantUi(
    val orders: Map<String, OrderDto> = emptyMap(),
    val selectedId: String? = null,
    val prepChoice: Int = 15,
    val busy: Set<String> = emptySet(),
    val rejectingId: String? = null,
    val menu: List<MenuItemDto> = emptyList(),
    val history: List<OrderDto> = emptyList(),
    val summary: DaySummary? = null,
    val isOpen: Boolean = true,
    val error: String? = null,
    val tab: Tab = Tab.ORDERS,
) {
    enum class Tab { ORDERS, MENU, HISTORY, SUMMARY }
    val newOrders get() = orders.values.filter { it.status == OrderStatus.CREATED }.sortedBy { it.createdAt }
    val preparing get() = orders.values.filter { it.status == OrderStatus.ACCEPTED || it.status == OrderStatus.PREPARING }.sortedBy { it.acceptedAt ?: it.createdAt }
    val ready get() = orders.values.filter { it.status == OrderStatus.READY_FOR_PICKUP || it.status == OrderStatus.ASSIGNED }.sortedBy { it.readyAt ?: it.createdAt }
    val selected get() = selectedId?.let { orders[it] }
}

class RestaurantViewModel(app: Application) : AndroidViewModel(app) {
    private val session = (app as RestaurantApp).session
    private val api = session.api
    val alert = AlertPlayer(app)

    private val _ui = MutableStateFlow(RestaurantUi())
    val ui: StateFlow<RestaurantUi> = _ui
    val connection = session.socket.state

    init {
        // 1) Evenimente în timp real.
        viewModelScope.launch {
            session.socket.events.collect { ev ->
                when (ev) {
                    is ServerEvent.OrderCreated -> upsert(ev.order, autoSelectIfNone = true)
                    is ServerEvent.OrderUpdated -> upsert(ev.order)
                    else -> Unit
                }
            }
        }
        // 2) La fiecare (re)conectare refacem lista din server: un eveniment pierdut nu mai contează.
        viewModelScope.launch { session.socket.onConnected.collect { refreshActive() } }
        // 3) Alerta sună cât timp există cel puțin o comandă nouă neconfirmată.
        viewModelScope.launch {
            _ui.map { it.newOrders.isNotEmpty() }.distinctUntilChanged().collect { has -> if (has) alert.start() else alert.stop() }
        }
        // 4) Setările de alertă vin de la server (Admin → Actualizări → configurare).
        viewModelScope.launch {
            session.config.collect { c ->
                val sec = (c["alertRepeatSec"] as? JsonPrimitive)?.intOrNull ?: 8
                val vol = (c["alertVolume"] as? JsonPrimitive)?.content?.toFloatOrNull() ?: 1f
                alert.configure(sec, vol)
            }
        }
        if (session.tokens.accessToken != null) viewModelScope.launch { refreshActive(); loadMenu(); loadSummary() }
    }

    private fun upsert(o: OrderDto, autoSelectIfNone: Boolean = false) = _ui.update { s ->
        val hide = o.status.isFinal || o.status == OrderStatus.PICKED_UP || o.status == OrderStatus.DELIVERING
        val orders = if (hide) s.orders - o.id else s.orders + (o.id to o)
        val sel = when {
            s.selectedId == o.id && hide -> null
            s.selectedId == null && autoSelectIfNone -> o.id
            else -> s.selectedId
        }
        s.copy(orders = orders, selectedId = sel)
    }

    fun refreshActive() = viewModelScope.launch {
        runCatching {
            val list = YoyoJson.decodeFromString(ListSerializer(OrderDto.serializer()), api.getRaw("/api/v1/restaurant/orders?scope=active"))
            _ui.update { s -> s.copy(orders = list.associateBy { it.id }, selectedId = s.selectedId?.takeIf { id -> list.any { it.id == id } } ?: list.firstOrNull { it.status == OrderStatus.CREATED }?.id) }
        }.onFailure { setError(it) }
    }

    fun select(id: String) = _ui.update { it.copy(selectedId = id) }
    fun setPrep(min: Int) = _ui.update { it.copy(prepChoice = min) }
    fun setTab(t: RestaurantUi.Tab) {
        _ui.update { it.copy(tab = t) }
        when (t) { RestaurantUi.Tab.MENU -> loadMenu(); RestaurantUi.Tab.HISTORY -> loadHistory(); RestaurantUi.Tab.SUMMARY -> loadSummary(); else -> Unit }
    }
    fun clearError() = _ui.update { it.copy(error = null) }
    fun askReject(id: String?) = _ui.update { it.copy(rejectingId = id) }

    private fun setError(e: Throwable) = _ui.update { it.copy(error = (e as? ApiException)?.message ?: "Nu mă pot conecta la server") }

    /** Ghid anti-dublu-apăsare: cât timp o comandă are o acțiune în curs, butoanele ei sunt dezactivate. */
    private fun act(id: String, block: suspend () -> OrderDto) {
        if (id in _ui.value.busy) return
        _ui.update { it.copy(busy = it.busy + id) }
        viewModelScope.launch {
            try { upsert(block()) } catch (e: Exception) { setError(e); refreshActive() }
            _ui.update { it.copy(busy = it.busy - id) }
        }
    }

    fun accept(id: String) = act(id) {
        val minutes = _ui.value.prepChoice
        YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/restaurant/orders/$id/accept", """{"prepMinutes":$minutes}"""))
    }

    fun reject(id: String, reason: String) {
        _ui.update { it.copy(rejectingId = null) }
        act(id) { YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/restaurant/orders/$id/reject", """{"reason":${JsonPrimitive(reason)}}""")) }
    }

    fun markReady(id: String) = act(id) { YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/restaurant/orders/$id/ready")) }

    fun loadMenu() = viewModelScope.launch {
        runCatching { _ui.update { s -> s.copy(menu = YoyoJson.decodeFromString(ListSerializer(MenuItemDto.serializer()), api.getRaw("/api/v1/restaurant/menu"))) } }.onFailure(::setError)
    }

    /** Activare / dezactivare produs. Schimbarea apare imediat, iar dacă serverul refuză revine la valoarea veche. */
    fun setAvailable(itemId: String, available: Boolean) {
        val before = _ui.value.menu
        _ui.update { s -> s.copy(menu = s.menu.map { if (it.id == itemId) it.copy(isAvailable = available) else it }) }
        viewModelScope.launch {
            try { api.patchRaw("/api/v1/restaurant/menu/$itemId/availability", """{"isAvailable":$available}""") }
            catch (e: Exception) { _ui.update { it.copy(menu = before) }; setError(e) }
        }
    }

    fun setOpen(open: Boolean) {
        _ui.update { it.copy(isOpen = open) }
        viewModelScope.launch { runCatching { api.putRaw("/api/v1/restaurant/open", """{"isOpen":$open}""") }.onFailure { _ui.update { s -> s.copy(isOpen = !open) }; setError(it) } }
    }

    fun loadHistory() = viewModelScope.launch {
        runCatching { _ui.update { s -> s.copy(history = YoyoJson.decodeFromString(ListSerializer(OrderDto.serializer()), api.getRaw("/api/v1/restaurant/orders?scope=history"))) } }.onFailure(::setError)
    }

    fun loadSummary() = viewModelScope.launch {
        runCatching { _ui.update { s -> s.copy(summary = YoyoJson.decodeFromString(DaySummary.serializer(), api.getRaw("/api/v1/restaurant/summary/today"))) } }.onFailure(::setError)
    }

    override fun onCleared() { alert.stop() }
}
