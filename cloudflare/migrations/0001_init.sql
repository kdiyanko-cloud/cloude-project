-- Yoyo Food: schema pentru D1 (SQLite). Echivalentul lui 001_init.sql din varianta PostgreSQL.
-- Diferențe: id-urile sunt UUID text generate de aplicație, timpii sunt text ISO-8601 (UTC),
-- pozițiile sunt perechi lat/lng (distanța se calculează cu haversine), booleenii sunt 0/1.

CREATE TABLE restaurants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  is_open INTEGER NOT NULL DEFAULT 0,
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  commission_percent REAL NOT NULL DEFAULT 20,
  image_url TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('ADMIN','RESTAURANT','COURIER','CUSTOMER')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
  restaurant_id TEXT REFERENCES restaurants(id),
  vehicle TEXT,
  is_online INTEGER NOT NULL DEFAULT 0,
  refresh_token_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX users_role_idx ON users (role, approval_status);

CREATE TABLE menu_items (
  id TEXT PRIMARY KEY,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL CHECK (price_minor > 0),
  category TEXT NOT NULL DEFAULT 'Altele',
  is_available INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX menu_items_restaurant_idx ON menu_items (restaurant_id);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  short_code INTEGER NOT NULL UNIQUE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  customer_id TEXT NOT NULL REFERENCES users(id),
  courier_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','ACCEPTED','PREPARING','READY_FOR_PICKUP','ASSIGNED','PICKED_UP','DELIVERING','DELIVERED','REJECTED','CANCELLED')),
  subtotal_minor INTEGER NOT NULL,
  delivery_fee_minor INTEGER NOT NULL,
  service_fee_minor INTEGER NOT NULL DEFAULT 0,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL,
  voucher_code TEXT,
  prep_minutes INTEGER,
  reject_reason TEXT,
  cancel_reason TEXT,
  customer_note TEXT,
  dropoff_address TEXT NOT NULL,
  dropoff_lat REAL NOT NULL,
  dropoff_lng REAL NOT NULL,
  distance_meters INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  accepted_at TEXT, ready_at TEXT, picked_up_at TEXT, delivered_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX orders_restaurant_idx ON orders (restaurant_id, status);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
CREATE INDEX orders_courier_idx ON orders (courier_id, status);
CREATE INDEX orders_status_idx ON orders (status);

CREATE TABLE order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  unit_price_minor INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  note TEXT
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

CREATE TABLE order_status_history (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_id TEXT,
  reason TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id);

CREATE TABLE deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  courier_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'OFFERED' CHECK (status IN ('OFFERED','ACCEPTED','DECLINED','EXPIRED','PICKED_UP','DELIVERED','CANCELLED')),
  offered_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  responded_at TEXT,
  pickup_distance_meters INTEGER NOT NULL,
  dropoff_distance_meters INTEGER NOT NULL,
  courier_earning_minor INTEGER NOT NULL,
  tip_minor INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT
);
CREATE INDEX deliveries_order_idx ON deliveries (order_id);
CREATE INDEX deliveries_courier_idx ON deliveries (courier_id, status);
-- Cel mult o livrare activă (acceptată/ridicată) pe comandă: împiedică dubla acceptare chiar și la cursă.
CREATE UNIQUE INDEX deliveries_one_active_per_order ON deliveries (order_id) WHERE status IN ('ACCEPTED','PICKED_UP');

CREATE TABLE courier_locations (
  id TEXT PRIMARY KEY,
  courier_id TEXT NOT NULL REFERENCES users(id),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  heading REAL, speed REAL, accuracy REAL,
  order_id TEXT,
  recorded_at TEXT NOT NULL
);
CREATE INDEX courier_locations_courier_idx ON courier_locations (courier_id, recorded_at DESC);

CREATE TABLE pricing_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  base_fee_minor INTEGER NOT NULL DEFAULT 699,
  per_km_minor INTEGER NOT NULL DEFAULT 150,
  free_km REAL NOT NULL DEFAULT 2,
  min_order_minor INTEGER NOT NULL DEFAULT 3000,
  service_fee_percent REAL NOT NULL DEFAULT 0,
  default_commission_percent REAL NOT NULL DEFAULT 20,
  courier_base_minor INTEGER NOT NULL DEFAULT 900,
  courier_per_km_minor INTEGER NOT NULL DEFAULT 180,
  max_delivery_km REAL NOT NULL DEFAULT 8,
  updated_at TEXT NOT NULL DEFAULT ''
);
INSERT INTO pricing_settings (id, updated_at) VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));

CREATE TABLE vouchers (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('PERCENT','FIXED')),
  value INTEGER NOT NULL,
  max_discount_minor INTEGER,
  min_order_minor INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  restaurant_id TEXT REFERENCES restaurants(id),
  valid_from TEXT, valid_to TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE app_releases (
  id TEXT PRIMARY KEY,
  app TEXT NOT NULL CHECK (app IN ('CUSTOMER','COURIER','RESTAURANT','ADMIN')),
  version_code INTEGER NOT NULL,
  version_name TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'stable',
  file_name TEXT NOT NULL,
  storage_key TEXT,            -- cheia în R2; null dacă fișierul e găzduit extern
  external_url TEXT,           -- adresă de descărcare externă (de ex. GitHub Releases)
  sha256 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  release_notes TEXT NOT NULL DEFAULT '',
  min_supported_version_code INTEGER NOT NULL DEFAULT 0,
  rollout_percent INTEGER NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (app, version_code)
);

CREATE TABLE remote_config (
  app TEXT NOT NULL CHECK (app IN ('CUSTOMER','COURIER','RESTAURANT','ADMIN')),
  key TEXT NOT NULL,
  value TEXT NOT NULL,         -- JSON
  updated_by TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (app, key)
);

CREATE TABLE device_sessions (
  device_id TEXT PRIMARY KEY,
  app TEXT NOT NULL CHECK (app IN ('CUSTOMER','COURIER','RESTAURANT','ADMIN')),
  user_id TEXT,
  version_code INTEGER NOT NULL DEFAULT 0,
  version_name TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  os_version TEXT NOT NULL DEFAULT '',
  online INTEGER NOT NULL DEFAULT 0,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX device_sessions_app_idx ON device_sessions (app);
