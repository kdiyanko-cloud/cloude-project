package ro.yoyo.core

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

/** Contractul cu backend-ul (vezi backend/src/realtime/events.ts). Sumele sunt în bani: 1 leu = 100. */

enum class Role { ADMIN, RESTAURANT, COURIER, CUSTOMER }

@Serializable
enum class OrderStatus {
    CREATED, ACCEPTED, PREPARING, READY_FOR_PICKUP, ASSIGNED, PICKED_UP, DELIVERING, DELIVERED, REJECTED, CANCELLED;

    val label: String get() = when (this) {
        CREATED -> "Nouă"; ACCEPTED -> "Acceptată"; PREPARING -> "În preparare"; READY_FOR_PICKUP -> "Gata de ridicare"
        ASSIGNED -> "Curier asignat"; PICKED_UP -> "Ridicată"; DELIVERING -> "În livrare"; DELIVERED -> "Livrată"
        REJECTED -> "Respinsă"; CANCELLED -> "Anulată"
    }
    val isFinal: Boolean get() = this == DELIVERED || this == REJECTED || this == CANCELLED
}

@Serializable data class UserProfile(val id: String, val role: String, val name: String, val phone: String, val restaurantId: String? = null, val approvalStatus: String = "APPROVED")
@Serializable data class LoginRequest(val phone: String, val password: String, val role: String)
@Serializable data class RegisterRequest(val role: String, val name: String, val phone: String, val password: String, val vehicle: String? = null)
@Serializable data class RefreshRequest(val refreshToken: String)
@Serializable data class AuthResponse(val accessToken: String, val refreshToken: String, val expiresIn: Int, val user: UserProfile)

@Serializable data class OrderItemDto(val menuItemId: String, val name: String, val unitPriceMinor: Int, val quantity: Int, val note: String? = null)

@Serializable
data class OrderDto(
    val id: String, val shortCode: Int, val status: OrderStatus,
    val restaurantId: String, val customerId: String, val courierId: String? = null,
    val items: List<OrderItemDto> = emptyList(),
    val subtotalMinor: Int, val deliveryFeeMinor: Int, val discountMinor: Int = 0, val totalMinor: Int,
    val prepMinutes: Int? = null, val rejectReason: String? = null, val customerNote: String? = null,
    val dropoffAddress: String, val dropoffLat: Double, val dropoffLng: Double,
    val createdAt: String, val acceptedAt: String? = null, val readyAt: String? = null,
    val pickedUpAt: String? = null, val deliveredAt: String? = null,
    val previousStatus: OrderStatus? = null,
    // doar în /courier/orders/active:
    val restaurantName: String? = null, val pickupAddress: String? = null, val pickupLat: Double? = null, val pickupLng: Double? = null,
)

@Serializable
data class OfferDto(
    val deliveryId: String, val orderId: String, val shortCode: Int, val restaurantName: String,
    val pickupAddress: String, val pickupLat: Double, val pickupLng: Double,
    val dropoffAddress: String, val dropoffLat: Double, val dropoffLng: Double,
    val pickupDistanceMeters: Int, val dropoffDistanceMeters: Int, val itemCount: Int,
    val earningMinor: Int, val expiresAt: String,
)

@Serializable data class CourierLocationDto(val courierId: String, val orderId: String? = null, val lat: Double, val lng: Double, val heading: Float? = null)
@Serializable data class LocationUpdate(val lat: Double, val lng: Double, val heading: Float? = null, val speed: Float? = null, val accuracy: Float? = null, val recordedAt: String)

@Serializable data class MenuItemDto(val id: String, val name: String, val description: String = "", val priceMinor: Int, val category: String = "", val isAvailable: Boolean = true)
@Serializable data class RestaurantCardDto(val id: String, val name: String, val address: String, val isOpen: Boolean, val imageUrl: String? = null, val distanceMeters: Int, val deliveryFeeMinor: Int)

@Serializable data class UpdateInfo(
    val available: Boolean, val mandatory: Boolean, val versionCode: Int, val versionName: String = "",
    val releaseNotes: String = "", val downloadUrl: String? = null, val sha256: String? = null,
    val sizeBytes: Long = 0, val minSupportedVersionCode: Int = 0,
)

@Serializable data class AppCommandDto(val app: String, val command: String)
@Serializable data class AppConfigChanged(val app: String, val config: Map<String, JsonElement> = emptyMap())

/** Plicul WebSocket; `data` rămâne JSON brut și se decodează după `type`. */
@Serializable data class Envelope(val type: String, val id: String, val ts: String, val data: JsonElement? = null)

sealed interface ServerEvent {
    data class OrderCreated(val order: OrderDto, val eventId: String) : ServerEvent
    data class OrderUpdated(val order: OrderDto) : ServerEvent
    data class OfferNew(val offer: OfferDto) : ServerEvent
    data class OfferExpired(val deliveryId: String) : ServerEvent
    data class CourierLocation(val location: CourierLocationDto) : ServerEvent
    data object UpdateAvailable : ServerEvent
    data class ConfigChanged(val config: Map<String, JsonElement>) : ServerEvent
    data class Command(val command: String) : ServerEvent
}

enum class ConnectionState { CONNECTING, CONNECTED, RECONNECTING, DISCONNECTED }

fun Int.lei(): String = "%d,%02d lei".format(this / 100, this % 100)
fun Int.km(): String = if (this < 1000) "$this m" else "%.1f km".format(this / 1000.0)
