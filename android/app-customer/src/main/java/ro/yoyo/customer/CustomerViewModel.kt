package ro.yoyo.customer

import android.annotation.SuppressLint
import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.location.LocationServices
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonPrimitive
import ro.yoyo.core.*

@Serializable data class Quote(val subtotalMinor: Int = 0, val deliveryFeeMinor: Int = 0, val serviceFeeMinor: Int = 0, val discountMinor: Int = 0, val totalMinor: Int = 0, val voucherError: String? = null)
@Serializable private data class RegisterBody(val role: String = "CUSTOMER", val name: String, val phone: String, val password: String)

sealed interface Screen {
    data object Home : Screen
    data class Menu(val restaurant: RestaurantCardDto) : Screen
    data object Checkout : Screen
    data class Track(val orderId: String) : Screen
    data object Orders : Screen
}

data class CustomerUi(
    val screen: Screen = Screen.Home,
    val lat: Double = 44.4268, val lng: Double = 26.1025,
    val address: String = "",
    val restaurants: List<RestaurantCardDto> = emptyList(),
    val menu: List<MenuItemDto> = emptyList(),
    val cartRestaurant: RestaurantCardDto? = null,
    val cart: Map<String, Int> = emptyMap(),
    val voucher: String = "",
    val note: String = "",
    val quote: Quote? = null,
    val orders: Map<String, OrderDto> = emptyMap(),
    val courierPos: Pair<Double, Double>? = null,
    val loading: Boolean = false,
    val placing: Boolean = false,
    val error: String? = null,
) {
    val cartCount get() = cart.values.sum()
    val cartSubtotal get() = menu.sumOf { (cart[it.id] ?: 0) * it.priceMinor }
}

class CustomerViewModel(app: Application) : AndroidViewModel(app) {
    private val session = (app as CustomerApp).session
    private val api = session.api
    private val _ui = MutableStateFlow(CustomerUi())
    val ui: StateFlow<CustomerUi> = _ui
    val connection = session.socket.state

    init {
        viewModelScope.launch {
            session.socket.events.collect { ev ->
                when (ev) {
                    is ServerEvent.OrderUpdated -> _ui.update { it.copy(orders = it.orders + (ev.order.id to ev.order)) }
                    is ServerEvent.CourierLocation -> _ui.update { it.copy(courierPos = ev.location.lat to ev.location.lng) }
                    else -> Unit
                }
            }
        }
        viewModelScope.launch { session.socket.onConnected.collect { loadOrders() } }
        if (session.tokens.accessToken != null) { locate(); loadOrders() }
    }

    private fun setError(e: Throwable) = _ui.update { it.copy(error = (e as? ApiException)?.message ?: "Nu mă pot conecta la server", loading = false, placing = false) }
    fun clearError() = _ui.update { it.copy(error = null) }
    fun go(s: Screen) = _ui.update { it.copy(screen = s) }
    fun setAddress(a: String) = _ui.update { it.copy(address = a) }
    fun setVoucher(v: String) = _ui.update { it.copy(voucher = v) }
    fun setNote(n: String) = _ui.update { it.copy(note = n) }

    /** Poziția pentru lista de restaurante; dacă permisiunea lipsește, rămâne centrul orașului. */
    @SuppressLint("MissingPermission")
    fun locate() {
        try {
            LocationServices.getFusedLocationProviderClient(getApplication<Application>()).lastLocation.addOnSuccessListener { l ->
                if (l != null) _ui.update { it.copy(lat = l.latitude, lng = l.longitude) }
                loadRestaurants()
            }.addOnFailureListener { loadRestaurants() }
        } catch (_: SecurityException) { loadRestaurants() }
    }

    fun loadRestaurants() = viewModelScope.launch {
        _ui.update { it.copy(loading = true) }
        try {
            val s = _ui.value
            val list = YoyoJson.decodeFromString(ListSerializer(RestaurantCardDto.serializer()), api.getRaw("/api/v1/customer/restaurants?lat=${s.lat}&lng=${s.lng}"))
            _ui.update { it.copy(restaurants = list, loading = false) }
        } catch (e: Exception) { setError(e) }
    }

    fun openRestaurant(r: RestaurantCardDto) = viewModelScope.launch {
        // Coșul aparține unui singur restaurant: dacă schimbi restaurantul, începe unul nou.
        if (_ui.value.cartRestaurant?.id != r.id) _ui.update { it.copy(cart = emptyMap(), cartRestaurant = r, quote = null) }
        _ui.update { it.copy(screen = Screen.Menu(r), menu = emptyList(), loading = true) }
        try {
            val m = YoyoJson.decodeFromString(ListSerializer(MenuItemDto.serializer()), api.getRaw("/api/v1/customer/restaurants/${r.id}/menu"))
            _ui.update { it.copy(menu = m, loading = false) }
        } catch (e: Exception) { setError(e) }
    }

    fun add(id: String) = _ui.update { it.copy(cart = it.cart + (id to ((it.cart[id] ?: 0) + 1).coerceAtMost(50)), quote = null) }
    fun remove(id: String) = _ui.update { s ->
        val n = (s.cart[id] ?: 0) - 1
        s.copy(cart = if (n <= 0) s.cart - id else s.cart + (id to n), quote = null)
    }

    private fun orderBody(): String {
        val s = _ui.value
        val items = s.cart.entries.joinToString(",") { """{"menuItemId":"${it.key}","quantity":${it.value}}""" }
        val voucher = if (s.voucher.isBlank()) "" else ""","voucherCode":${JsonPrimitive(s.voucher.trim())}"""
        return """{"restaurantId":"${s.cartRestaurant!!.id}","items":[$items],"dropoffAddress":${JsonPrimitive(s.address.ifBlank { "Adresă nespecificată" })},"dropoffLat":${s.lat},"dropoffLng":${s.lng},"note":${JsonPrimitive(s.note)}$voucher}"""
    }

    /** Previzualizare: totalul afișat vine de la server, cu aceleași reguli ca la comandă. */
    fun goCheckout() {
        _ui.update { it.copy(screen = Screen.Checkout, quote = null) }
        refreshQuote()
    }

    fun refreshQuote() = viewModelScope.launch {
        try { _ui.update { it.copy(quote = YoyoJson.decodeFromString(Quote.serializer(), api.postRaw("/api/v1/customer/orders/quote", orderBody()))) } } catch (e: Exception) { setError(e) }
    }

    fun place() {
        if (_ui.value.placing) return
        _ui.update { it.copy(placing = true) }
        viewModelScope.launch {
            try {
                val o = YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/customer/orders", orderBody()))
                _ui.update { it.copy(orders = it.orders + (o.id to o), cart = emptyMap(), cartRestaurant = null, voucher = "", note = "", quote = null, placing = false, screen = Screen.Track(o.id), courierPos = null) }
            } catch (e: Exception) { setError(e) }
        }
    }

    fun cancel(id: String) = viewModelScope.launch {
        try { val o = YoyoJson.decodeFromString(OrderDto.serializer(), api.postRaw("/api/v1/customer/orders/$id/cancel", "{}")); _ui.update { it.copy(orders = it.orders + (o.id to o)) } } catch (e: Exception) { setError(e) }
    }

    fun loadOrders() = viewModelScope.launch {
        runCatching { val l = YoyoJson.decodeFromString(ListSerializer(OrderDto.serializer()), api.getRaw("/api/v1/customer/orders")); _ui.update { it.copy(orders = l.associateBy { o -> o.id }) } }
    }

    suspend fun register(name: String, phone: String, password: String) {
        api.postRaw("/api/v1/auth/register", YoyoJson.encodeToString(RegisterBody.serializer(), RegisterBody(name = name, phone = phone, password = password))).also { }
        session.login(phone, password)
    }
}
