-- Yoyo Food: schema inițială. Rulează automat la prima pornire a containerului PostGIS.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE role_enum AS ENUM ('ADMIN','RESTAURANT','COURIER','CUSTOMER');
CREATE TYPE approval_enum AS ENUM ('PENDING','APPROVED','REJECTED');
CREATE TYPE order_status_enum AS ENUM ('CREATED','ACCEPTED','PREPARING','READY_FOR_PICKUP','ASSIGNED','PICKED_UP','DELIVERING','DELIVERED','REJECTED','CANCELLED');
CREATE TYPE delivery_status_enum AS ENUM ('OFFERED','ACCEPTED','DECLINED','EXPIRED','PICKED_UP','DELIVERED','CANCELLED');
CREATE TYPE app_kind_enum AS ENUM ('CUSTOMER','COURIER','RESTAURANT','ADMIN');
CREATE TYPE voucher_type_enum AS ENUM ('PERCENT','FIXED');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role role_enum NOT NULL,
  name text NOT NULL,
  phone text NOT NULL UNIQUE,
  email text UNIQUE,
  password_hash text NOT NULL,
  approval_status approval_enum NOT NULL DEFAULT 'PENDING',
  restaurant_id uuid,
  vehicle text,
  is_online boolean NOT NULL DEFAULT false,
  refresh_token_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE restaurants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text NOT NULL,
  location geography(Point,4326) NOT NULL,
  delivery_zone geography(Polygon,4326),
  is_open boolean NOT NULL DEFAULT false,
  approval_status approval_enum NOT NULL DEFAULT 'PENDING',
  commission_percent numeric(5,2) NOT NULL DEFAULT 20,
  image_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX restaurants_location_gix ON restaurants USING gist (location);
ALTER TABLE users ADD CONSTRAINT users_restaurant_fk FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

CREATE TABLE menu_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id uuid NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price_minor int NOT NULL CHECK (price_minor > 0),
  category text NOT NULL DEFAULT 'Altele',
  is_available boolean NOT NULL DEFAULT true
);
CREATE INDEX menu_items_restaurant_idx ON menu_items (restaurant_id);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  short_code serial UNIQUE,
  restaurant_id uuid NOT NULL REFERENCES restaurants(id),
  customer_id uuid NOT NULL REFERENCES users(id),
  courier_id uuid REFERENCES users(id),
  status order_status_enum NOT NULL DEFAULT 'CREATED',
  subtotal_minor int NOT NULL,
  delivery_fee_minor int NOT NULL,
  service_fee_minor int NOT NULL DEFAULT 0,
  discount_minor int NOT NULL DEFAULT 0,
  total_minor int NOT NULL,
  voucher_code text,
  prep_minutes int,
  reject_reason text,
  cancel_reason text,
  customer_note text,
  dropoff_address text NOT NULL,
  dropoff_location geography(Point,4326) NOT NULL,
  distance_meters int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz, ready_at timestamptz, picked_up_at timestamptz, delivered_at timestamptz,
  version int NOT NULL DEFAULT 1
);
CREATE INDEX orders_restaurant_idx ON orders (restaurant_id, status);
CREATE INDEX orders_customer_idx ON orders (customer_id, created_at DESC);
CREATE INDEX orders_courier_idx ON orders (courier_id, status);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  menu_item_id uuid NOT NULL,
  name_snapshot text NOT NULL,
  unit_price_minor int NOT NULL,
  quantity int NOT NULL CHECK (quantity > 0),
  note text
);
CREATE INDEX order_items_order_idx ON order_items (order_id);

CREATE TABLE order_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status order_status_enum,
  to_status order_status_enum NOT NULL,
  actor text NOT NULL,
  actor_id uuid,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_status_history_order_idx ON order_status_history (order_id);

CREATE TABLE deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  courier_id uuid NOT NULL REFERENCES users(id),
  status delivery_status_enum NOT NULL DEFAULT 'OFFERED',
  offered_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  responded_at timestamptz,
  pickup_distance_meters int NOT NULL,
  dropoff_distance_meters int NOT NULL,
  courier_earning_minor int NOT NULL,
  tip_minor int NOT NULL DEFAULT 0,
  completed_at timestamptz
);
CREATE INDEX deliveries_order_idx ON deliveries (order_id);
CREATE INDEX deliveries_courier_idx ON deliveries (courier_id, status);
-- Cel mult o livrare activă (acceptată/ridicată) pe comandă: împiedică dublă acceptare chiar și la cursă.
CREATE UNIQUE INDEX deliveries_one_active_per_order ON deliveries (order_id) WHERE status IN ('ACCEPTED','PICKED_UP');

CREATE TABLE courier_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  courier_id uuid NOT NULL REFERENCES users(id),
  location geography(Point,4326) NOT NULL,
  heading real, speed real, accuracy real,
  order_id uuid,
  recorded_at timestamptz NOT NULL
);
CREATE INDEX courier_locations_courier_idx ON courier_locations (courier_id, recorded_at DESC);

CREATE TABLE pricing_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  base_fee_minor int NOT NULL DEFAULT 699,
  per_km_minor int NOT NULL DEFAULT 150,
  free_km numeric(4,1) NOT NULL DEFAULT 2,
  min_order_minor int NOT NULL DEFAULT 3000,
  service_fee_percent numeric(5,2) NOT NULL DEFAULT 0,
  default_commission_percent numeric(5,2) NOT NULL DEFAULT 20,
  courier_base_minor int NOT NULL DEFAULT 900,
  courier_per_km_minor int NOT NULL DEFAULT 180,
  max_delivery_km numeric(4,1) NOT NULL DEFAULT 8,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO pricing_settings (id) VALUES (1);

CREATE TABLE vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  type voucher_type_enum NOT NULL,
  value int NOT NULL,
  max_discount_minor int,
  min_order_minor int NOT NULL DEFAULT 0,
  max_uses int,
  used_count int NOT NULL DEFAULT 0,
  restaurant_id uuid REFERENCES restaurants(id),
  valid_from timestamptz, valid_to timestamptz,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app app_kind_enum NOT NULL,
  version_code int NOT NULL,
  version_name text NOT NULL,
  channel text NOT NULL DEFAULT 'stable',
  file_name text NOT NULL,
  storage_path text NOT NULL,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL,
  release_notes text NOT NULL DEFAULT '',
  min_supported_version_code int NOT NULL DEFAULT 0,
  rollout_percent int NOT NULL DEFAULT 100 CHECK (rollout_percent BETWEEN 0 AND 100),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app, version_code)
);

CREATE TABLE remote_config (
  app app_kind_enum NOT NULL,
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app, key)
);

CREATE TABLE device_sessions (
  device_id text PRIMARY KEY,
  app app_kind_enum NOT NULL,
  user_id uuid,
  version_code int NOT NULL DEFAULT 0,
  version_name text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  os_version text NOT NULL DEFAULT '',
  online boolean NOT NULL DEFAULT false,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX device_sessions_app_idx ON device_sessions (app);
