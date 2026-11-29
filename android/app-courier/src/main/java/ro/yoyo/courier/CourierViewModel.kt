package ro.yoyo.courier

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import ro.yoyo.core.*

@Serializable data class EarningDay(val day: String, val earnedMinor: Int, val trips: Int)
@Serializable data class Earnings(val days: List<EarningDay> = emptyList(), val weekTotalMinor: Int = 0, val weekTrips: Int = 0, val todayMinor: Int = 0, val todayTrips: Int = 0)
@Serializable data class TripDto(val id: String, val shortCode: Int, val restaurantName: String, val completedAt: String? = null, val distanceMeters: Int = 0, val earningMinor: Int = 0, val tipMinor: Int = 0)

data class CourierUi(
    val online: Boolean = false,
    val offer: OfferDto? = null,
    val active: List<OrderDto> = emptyList(),
    val busy: Boolean = false,
    val history: List<TripDto> = emptyList(),
    val earnings: Earnings = Earnings(),
    val tab: Tab = Tab.HOME,
    val error: String? = null,
) {
    enum class Tab { HOME, HISTORY, EARNINGS }
    /** Comanda pe care lucrează acum: prima în ordinea creării. */
    val current get() = active.firstOrNull()
    val moving get() = active.any { it.status in setOf(OrderStatus.ASSIGNED, OrderStatus.PICKED_UP, OrderStatus.DELIVERING) }
}

class CourierViewModel(app: Application) : AndroidViewModel(app) {
    private val ctx = app
    private val session = (app as CourierApp).session
    private val api = session.api
    private val _ui = MutableStateFlow(CourierUi())
    val ui: StateFlow<CourierUi> = _ui
    val connection = session.socket.state

    init {
        viewModelScope.launch {
            session.socket.events.collect { ev ->
                when (ev) {
                    is ServerEvent.OfferNew -> if (_ui.value.online) _ui.update { it.copy(offer = ev.offer) }
                    is ServerEvent.OfferExpired -> _ui.update { if (it.offer?.deliveryId == ev.deliveryId) it.copy(offer = null) else it }
                    is ServerEvent.OrderUpdated -> onOrderUpdated(ev.order)
                    else -> Unit
                }
            }
        }
        // La reconectare: refacem comenzile active din server (un „livrat” pierdut nu rămâne agățat pe ecran).
        viewModelScope.launch { session.socket.onConnected.collect { refreshActive() } }
        // GPS: interval scurt când e în cursă, lung când e liber.
        viewModelScope.launch {
            _ui.map { it.online to it.moving }.distinctUntilChanged().collect { (online, moving) ->
                if (online) LocationService.start(ctx, moving) else LocationService.stop(ctx)
            }
        }
        if (session.tokens.accessToken != null) viewModelScope.launch { refreshActive(); loadEarnings() }
    }

    private fun onOrderUpdated(o: OrderDto) = _ui.update { s ->
        val mine = o.courierId == session.tokens.user?.let { runCatching { YoyoJson.decodeFromString(UserProfile.serializer(), it).id }.getOrNull() }
        val drop = o.status.isFinal || !mine
        val list = if (drop) s.active.filter { it.id != o.id } else if (s.active.any { it.id == o.id }) s.active.map { if (it.id == o.id) o.merge(it) else it } else s.active + o
        s.copy(active = list)
    }

    /** Evenimentul nu poartă datele restaurantului; le păstrăm din versiunea veche. */
    private fun OrderDto.merge(old: OrderDto) = copy(restaurantName = restaurantName ?: old.restaurantName, pickupAddress = pickupAddress ?: old.pickupAddress, pickupLat = pickupLat ?: old.pickupLat, pickupLng = pickupLng ?: old.pickupLng)

    fun refreshActive() = viewModelScope.launch {
        runCatching {
            val list = YoyoJson.decodeFromString(ListSerializer(OrderDto.serializer()), api.getRaw("/api/v1/courier/orders/active"))
            _ui.update { it.copy(active = list) }
        }.onFailure(::setError)
    }

    fun setTab(t: CourierUi.Tab) {
        _ui.update { it.copy(tab = t) }
        if (t == CourierUi.Tab.HISTORY) loadHistory()
        if (t == CourierUi.Tab.EARNINGS) loadEarnings()
    }

    fun clearError() = _ui.update { it.copy(error = null) }
    private fun setError(e: Throwable) = _ui.update { it.copy(error = (e as? ApiException)?.message ?: "Nu mă pot conecta la server") }

    /** Online / Offline. Se aplică pe ecran doar după ce serverul a confirmat. */
    fun setOnline(on: Boolean) {
        if (!on && _ui.value.active.isNotEmpty()) { _ui.update { it.copy(error = "Termină livrările active înainte să te pui Offline") }; return }
        viewModelScope.launch {
            try {
                api.putRaw("/api/v1/courier/online", """{"online":$on}""")
                _ui.update { it.copy(online = on, offer = if (on) it.offer else null) }
            } catch (e: Exception) { setError(e) }
        }
    }

    fun accept(offer: OfferDto) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true) }
        viewModelScope.launch {
            try {
                val o = YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/courier/offers/${offer.deliveryId}/accept"))
                // Completăm cu datele din ofertă (sunt mai complete decât răspunsul).
                val full = o.copy(restaurantName = offer.restaurantName, pickupAddress = offer.pickupAddress, pickupLat = offer.pickupLat, pickupLng = offer.pickupLng)
                _ui.update { s -> s.copy(offer = null, active = (s.active.filter { it.id != full.id } + full)) }
            } catch (e: Exception) { _ui.update { it.copy(offer = null) }; setError(e) }
            _ui.update { it.copy(busy = false) }
        }
    }

    fun decline(offer: OfferDto) {
        _ui.update { it.copy(offer = null) }
        viewModelScope.launch { runCatching { api.postRaw("/api/v1/courier/offers/${offer.deliveryId}/decline") } }
    }

    fun pickedUp(o: OrderDto) = step("/api/v1/courier/orders/${o.id}/picked-up")
    fun delivered(o: OrderDto) = step("/api/v1/courier/orders/${o.id}/delivered") { loadEarnings() }

    private fun step(path: String, after: () -> Unit = {}) {
        if (_ui.value.busy) return
        _ui.update { it.copy(busy = true) }
        viewModelScope.launch {
            try {
                val o = YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw(path))
                onOrderUpdated(o); after()
            } catch (e: Exception) { setError(e); refreshActive() }
            _ui.update { it.copy(busy = false) }
        }
    }

    fun loadHistory() = viewModelScope.launch {
        runCatching { _ui.update { s -> s.copy(history = YoyoJson.decodeFromString(ListSerializer(TripDto.serializer()), api.getRaw("/api/v1/courier/history"))) } }.onFailure(::setError)
    }

    fun loadEarnings() = viewModelScope.launch {
        runCatching { _ui.update { s -> s.copy(earnings = YoyoJson.decodeFromString(Earnings.serializer(), api.getRaw("/api/v1/courier/earnings"))) } }.onFailure(::setError)
    }

    override fun onCleared() { LocationService.stop(ctx) }
}
