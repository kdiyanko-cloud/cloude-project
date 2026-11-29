import { User } from './user.entity';
import { Restaurant } from './restaurant.entity';
import { MenuItem } from './menu-item.entity';
import { Order } from './order.entity';
import { OrderItem } from './order-item.entity';
import { OrderStatusHistory } from './order-status-history.entity';
import { Delivery } from './delivery.entity';
import { CourierLocation } from './courier-location.entity';
import { PricingSettings } from './pricing-settings.entity';
import { Voucher } from './voucher.entity';
import { AppRelease } from './app-release.entity';
import { RemoteConfig } from './remote-config.entity';
import { DeviceSession } from './device-session.entity';

export {
  User, Restaurant, MenuItem, Order, OrderItem, OrderStatusHistory, Delivery, CourierLocation,
  PricingSettings, Voucher, AppRelease, RemoteConfig, DeviceSession,
};

export const ALL_ENTITIES = [
  User, Restaurant, MenuItem, Order, OrderItem, OrderStatusHistory, Delivery, CourierLocation,
  PricingSettings, Voucher, AppRelease, RemoteConfig, DeviceSession,
];
