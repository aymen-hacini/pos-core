/**
 * Core schema, version 1. Core tables never change per vertical; modules add
 * their own tables that point at core rows (see src/modules/<name>/schema.ts).
 *
 * Conventions (from the spec):
 * - text UUID primary keys, so rows made offline on two devices never collide
 * - created_at / updated_at as ISO-8601 UTC text
 * - deleted_at only where past sales must keep pointing at the row
 * - money is an INTEGER number of dinars
 * - a completed sale is never edited: sale_line and payment are append-only,
 *   and the only allowed change to a sale is completed -> voided/refunded
 */
export const CORE_SCHEMA_V1 = /* sql */ `
CREATE TABLE shop (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  nif TEXT NOT NULL DEFAULT '',
  rc TEXT NOT NULL DEFAULT '',
  business_type TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'ar' CHECK (language IN ('ar','fr')),
  numerals TEXT NOT NULL DEFAULT 'latin' CHECK (numerals IN ('latin','arabic')),
  rounding_step INTEGER NOT NULL DEFAULT 1 CHECK (rounding_step >= 1),
  receipt_footer TEXT NOT NULL DEFAULT '',
  receipt_bilingual INTEGER NOT NULL DEFAULT 0 CHECK (receipt_bilingual IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE device (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE CHECK (length(code) BETWEEN 1 AND 3),
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  is_local INTEGER NOT NULL DEFAULT 0 CHECK (is_local IN (0,1)),
  last_seen_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX device_one_local ON device(is_local) WHERE is_local = 1;

CREATE TABLE module_setting (
  module_key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  config_json TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE app_setting (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE staff (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','staff')),
  pin_hash TEXT,
  color TEXT NOT NULL DEFAULT '#64748b',
  language TEXT CHECK (language IN ('ar','fr')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE permission (
  role TEXT NOT NULL CHECK (role IN ('owner','manager','cashier','staff')),
  action TEXT NOT NULL,
  allowed INTEGER NOT NULL CHECK (allowed IN (0,1)),
  PRIMARY KEY (role, action)
);

CREATE TABLE category (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  name_fr TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  color TEXT NOT NULL DEFAULT '#64748b',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE item (
  id TEXT PRIMARY KEY,
  category_id TEXT REFERENCES category(id),
  name_ar TEXT NOT NULL,
  name_fr TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('product','service')),
  price INTEGER NOT NULL CHECK (price >= 0),
  cost INTEGER CHECK (cost IS NULL OR cost >= 0),
  barcode TEXT,
  track_stock INTEGER NOT NULL DEFAULT 0 CHECK (track_stock IN (0,1)),
  color TEXT NOT NULL DEFAULT '#64748b',
  icon TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX item_category ON item(category_id);
CREATE UNIQUE INDEX item_barcode ON item(barcode) WHERE barcode IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE customer (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  credit_limit INTEGER CHECK (credit_limit IS NULL OR credit_limit >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX customer_phone ON customer(phone);

CREATE TABLE shift (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES device(id),
  opened_by TEXT NOT NULL REFERENCES staff(id),
  opened_at TEXT NOT NULL,
  business_date TEXT NOT NULL,
  opening_float INTEGER NOT NULL CHECK (opening_float >= 0),
  closed_by TEXT REFERENCES staff(id),
  closed_at TEXT,
  counted_cash INTEGER CHECK (counted_cash IS NULL OR counted_cash >= 0),
  counted_json TEXT,
  expected_cash INTEGER,
  note TEXT NOT NULL DEFAULT '',
  CHECK ((closed_at IS NULL) = (closed_by IS NULL)),
  CHECK (closed_at IS NULL OR (counted_cash IS NOT NULL AND expected_cash IS NOT NULL))
);
CREATE UNIQUE INDEX shift_one_open_per_device ON shift(device_id) WHERE closed_at IS NULL;

CREATE TRIGGER shift_closed_is_final BEFORE UPDATE ON shift
WHEN OLD.closed_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'shift is closed'); END;

CREATE TABLE sale (
  id TEXT PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale','refund')),
  refund_of_id TEXT REFERENCES sale(id),
  device_id TEXT NOT NULL REFERENCES device(id),
  shift_id TEXT NOT NULL REFERENCES shift(id),
  cashier_id TEXT NOT NULL REFERENCES staff(id),
  customer_id TEXT REFERENCES customer(id),
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','voided','refunded')),
  subtotal INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  rounding INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL,
  business_date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  void_reason TEXT,
  voided_by TEXT REFERENCES staff(id),
  voided_at TEXT,
  created_at TEXT NOT NULL,
  CHECK (total = subtotal - discount + rounding),
  CHECK ((kind = 'sale' AND refund_of_id IS NULL AND total >= 0)
      OR (kind = 'refund' AND refund_of_id IS NOT NULL AND total <= 0)),
  CHECK (kind = 'sale' OR status = 'completed'),
  CHECK ((status = 'voided') = (voided_at IS NOT NULL))
);
CREATE INDEX sale_shift ON sale(shift_id);
CREATE INDEX sale_business_date ON sale(business_date);
CREATE INDEX sale_customer ON sale(customer_id);
CREATE INDEX sale_refund_of ON sale(refund_of_id);

-- A completed sale is never edited. The only allowed update is the status
-- change completed -> voided (with void fields) or completed -> refunded.
CREATE TRIGGER sale_is_immutable BEFORE UPDATE ON sale
WHEN NOT (
  OLD.status = 'completed' AND NEW.status IN ('voided','refunded')
  AND NEW.id = OLD.id AND NEW.number = OLD.number AND NEW.kind = OLD.kind
  AND NEW.total = OLD.total AND NEW.subtotal = OLD.subtotal
  AND NEW.discount = OLD.discount AND NEW.rounding = OLD.rounding
  AND NEW.shift_id = OLD.shift_id AND NEW.created_at = OLD.created_at
  AND NEW.cashier_id = OLD.cashier_id AND COALESCE(NEW.customer_id,'') = COALESCE(OLD.customer_id,'')
)
BEGIN SELECT RAISE(ABORT, 'a completed sale cannot be edited'); END;

CREATE TRIGGER sale_no_delete BEFORE DELETE ON sale
BEGIN SELECT RAISE(ABORT, 'sales cannot be deleted'); END;

CREATE TABLE sale_line (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  item_id TEXT REFERENCES item(id),
  refund_of_line_id TEXT REFERENCES sale_line(id),
  name_snapshot TEXT NOT NULL,
  kind_snapshot TEXT NOT NULL CHECK (kind_snapshot IN ('product','service')),
  category_id_snapshot TEXT,
  qty INTEGER NOT NULL CHECK (qty <> 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  list_price INTEGER NOT NULL CHECK (list_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL,
  staff_id TEXT REFERENCES staff(id),
  position INTEGER NOT NULL,
  CHECK (line_total = qty * unit_price - discount)
);
CREATE INDEX sale_line_sale ON sale_line(sale_id);
CREATE INDEX sale_line_item ON sale_line(item_id);
CREATE INDEX sale_line_staff ON sale_line(staff_id);
CREATE INDEX sale_line_refund_of ON sale_line(refund_of_line_id);

CREATE TRIGGER sale_line_append_only_u BEFORE UPDATE ON sale_line
BEGIN SELECT RAISE(ABORT, 'sale lines are append-only'); END;
CREATE TRIGGER sale_line_append_only_d BEFORE DELETE ON sale_line
BEGIN SELECT RAISE(ABORT, 'sale lines are append-only'); END;

CREATE TABLE payment (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','credit')),
  amount INTEGER NOT NULL,
  tendered INTEGER,
  change INTEGER NOT NULL DEFAULT 0 CHECK (change >= 0),
  reference TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (method = 'cash' OR (tendered IS NULL AND change = 0)),
  CHECK (tendered IS NULL OR tendered - change = amount)
);
CREATE INDEX payment_sale ON payment(sale_id);

CREATE TRIGGER payment_append_only_u BEFORE UPDATE ON payment
BEGIN SELECT RAISE(ABORT, 'payments are append-only'); END;
CREATE TRIGGER payment_append_only_d BEFORE DELETE ON payment
BEGIN SELECT RAISE(ABORT, 'payments are append-only'); END;

-- Kridi. Positive amount = customer owes more. Balance = SUM(amount).
CREATE TABLE customer_ledger (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customer(id),
  sale_id TEXT REFERENCES sale(id),
  shift_id TEXT REFERENCES shift(id),
  kind TEXT NOT NULL CHECK (kind IN ('credit_sale','repayment','adjustment')),
  method TEXT CHECK (method IS NULL OR method IN ('cash','transfer')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  note TEXT NOT NULL DEFAULT '',
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL,
  CHECK (kind <> 'repayment' OR (amount < 0 AND method IS NOT NULL AND shift_id IS NOT NULL))
);
CREATE INDEX customer_ledger_customer ON customer_ledger(customer_id);
CREATE INDEX customer_ledger_shift ON customer_ledger(shift_id);

CREATE TRIGGER customer_ledger_append_only_u BEFORE UPDATE ON customer_ledger
BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;
CREATE TRIGGER customer_ledger_append_only_d BEFORE DELETE ON customer_ledger
BEGIN SELECT RAISE(ABORT, 'ledger entries are append-only'); END;

CREATE TABLE cash_movement (
  id TEXT PRIMARY KEY,
  shift_id TEXT NOT NULL REFERENCES shift(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  reason TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  created_at TEXT NOT NULL
);
CREATE INDEX cash_movement_shift ON cash_movement(shift_id);

CREATE TRIGGER cash_movement_append_only_u BEFORE UPDATE ON cash_movement
BEGIN SELECT RAISE(ABORT, 'cash movements are append-only'); END;
CREATE TRIGGER cash_movement_append_only_d BEFORE DELETE ON cash_movement
BEGIN SELECT RAISE(ABORT, 'cash movements are append-only'); END;

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  staff_id TEXT REFERENCES staff(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX audit_log_created ON audit_log(created_at);

CREATE TRIGGER audit_log_append_only_u BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER audit_log_append_only_d BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;

-- Filled when cloud sync arrives (phase 3); the table exists now so the
-- schema does not need a breaking change later.
CREATE TABLE sync_outbox (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL CHECK (op IN ('insert','update','delete')),
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  synced_at TEXT
);

CREATE TABLE held_cart (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  staff_id TEXT REFERENCES staff(id),
  created_at TEXT NOT NULL
);
`;

/**
 * Core schema, version 2: product photos.
 *
 * A photo is a small thumbnail (about 200 px, a few KB) stored as a data URL
 * right in the database, so it works offline, goes into every backup and will
 * travel with cloud sync. One row per item; removing the photo deletes the row.
 */
export const CORE_SCHEMA_V2 = /* sql */ `
CREATE TABLE item_photo (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  data_url TEXT NOT NULL CHECK (data_url LIKE 'data:image/%' AND length(data_url) <= 300000),
  updated_at TEXT NOT NULL
);
`;

/**
 * Goods sold by weight. An item with a row here is priced per kilo (item.price)
 * and each sale line records the weight. The line itself stays qty 1 at the
 * price of that weight, so every total and check on sale_line holds unchanged.
 * Stock of a weighed item is counted in grams.
 */
export const CORE_SCHEMA_V3 = /* sql */ `
CREATE TABLE item_weight (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  plu TEXT UNIQUE CHECK (plu IS NULL OR (length(plu) BETWEEN 1 AND 6 AND plu NOT GLOB '*[^0-9]*')),
  updated_at TEXT NOT NULL
);

CREATE TABLE sale_line_weight (
  line_id TEXT PRIMARY KEY REFERENCES sale_line(id),
  grams INTEGER NOT NULL CHECK (grams <> 0),
  price_per_kg INTEGER NOT NULL CHECK (price_per_kg >= 0)
);
CREATE TRIGGER sale_line_weight_append_only_u BEFORE UPDATE ON sale_line_weight
BEGIN SELECT RAISE(ABORT, 'sale_line_weight is append-only'); END;
CREATE TRIGGER sale_line_weight_append_only_d BEFORE DELETE ON sale_line_weight
BEGIN SELECT RAISE(ABORT, 'sale_line_weight is append-only'); END;
`;

/**
 * Options and extras (sizes, sauces, toppings, "no onions", ice cream flavours).
 * A group (Size, Sauces) holds choices with a price added to the item; items
 * are linked to the groups the cashier is asked about. Each sale line keeps a
 * snapshot of the chosen options (name and price at the time), so the receipt
 * and the kitchen ticket stay right if the menu changes later.
 */
export const CORE_SCHEMA_V4 = /* sql */ `
CREATE TABLE option_group (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL DEFAULT '',
  name_fr TEXT NOT NULL DEFAULT '',
  min_select INTEGER NOT NULL DEFAULT 0 CHECK (min_select >= 0),
  -- 0 = no limit.
  max_select INTEGER NOT NULL DEFAULT 1 CHECK (max_select >= 0),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  CHECK (name_ar <> '' OR name_fr <> ''),
  CHECK (max_select = 0 OR max_select >= min_select)
);

CREATE TABLE option_choice (
  id TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES option_group(id),
  name_ar TEXT NOT NULL DEFAULT '',
  name_fr TEXT NOT NULL DEFAULT '',
  price INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  position INTEGER NOT NULL DEFAULT 0,
  deleted_at TEXT,
  CHECK (name_ar <> '' OR name_fr <> '')
);
CREATE INDEX option_choice_group ON option_choice(group_id);

CREATE TABLE item_option_group (
  item_id TEXT NOT NULL REFERENCES item(id),
  group_id TEXT NOT NULL REFERENCES option_group(id),
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (item_id, group_id)
);
CREATE INDEX item_option_group_group ON item_option_group(group_id);

CREATE TABLE sale_line_option (
  id TEXT PRIMARY KEY,
  line_id TEXT NOT NULL REFERENCES sale_line(id),
  choice_id TEXT REFERENCES option_choice(id),
  group_snapshot TEXT NOT NULL,
  name_snapshot TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  position INTEGER NOT NULL
);
CREATE INDEX sale_line_option_line ON sale_line_option(line_id);
CREATE TRIGGER sale_line_option_append_only_u BEFORE UPDATE ON sale_line_option
BEGIN SELECT RAISE(ABORT, 'sale_line_option is append-only'); END;
CREATE TRIGGER sale_line_option_append_only_d BEFORE DELETE ON sale_line_option
BEGIN SELECT RAISE(ABORT, 'sale_line_option is append-only'); END;
`;

/**
 * Sizes and colours (clothing, shoes). A model (T-shirt) is an item whose
 * variants are items of their own (T-shirt M Noir): each has its price,
 * barcode and stock, so sales, stock, reports and refunds work unchanged.
 * The model itself is not sold; the till opens a size and colour grid instead.
 */
export const CORE_SCHEMA_V5 = /* sql */ `
CREATE TABLE item_variant (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  parent_id TEXT NOT NULL REFERENCES item(id),
  size TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  CHECK (item_id <> parent_id),
  CHECK (size <> '' OR color <> ''),
  UNIQUE (parent_id, size, color)
);
CREATE INDEX item_variant_parent ON item_variant(parent_id);
`;

/**
 * Serial numbers, IMEI and warranty (phones, electronics, tools). An item with
 * a rule asks for one serial per unit at the checkout; each sale line keeps
 * its serials and the warranty end date, so a customer coming back can be
 * found by the serial alone.
 */
export const CORE_SCHEMA_V6 = /* sql */ `
CREATE TABLE item_serial_rule (
  item_id TEXT PRIMARY KEY REFERENCES item(id),
  warranty_months INTEGER NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 120),
  updated_at TEXT NOT NULL
);

CREATE TABLE sale_line_serial (
  id TEXT PRIMARY KEY,
  line_id TEXT NOT NULL REFERENCES sale_line(id),
  serial TEXT NOT NULL CHECK (length(serial) BETWEEN 3 AND 40),
  warranty_until TEXT,
  position INTEGER NOT NULL
);
CREATE INDEX sale_line_serial_line ON sale_line_serial(line_id);
CREATE INDEX sale_line_serial_serial ON sale_line_serial(serial);
CREATE TRIGGER sale_line_serial_append_only_u BEFORE UPDATE ON sale_line_serial
BEGIN SELECT RAISE(ABORT, 'sale_line_serial is append-only'); END;
CREATE TRIGGER sale_line_serial_append_only_d BEFORE DELETE ON sale_line_serial
BEGIN SELECT RAISE(ABORT, 'sale_line_serial is append-only'); END;
`;

/**
 * Cloud sync (paid add-on; the offline till never needs it).
 *
 * sync_state is one row: whether sync is switched on, the pull cursor, and two
 * flags the sync engine raises while it writes: `applying` keeps rows that came
 * from the cloud out of the outbox, `bypass` lets it renumber a document whose
 * number another till took first (see src/core/sync/local.ts).
 * sync_own lists numbered documents made on this till, so only their maker
 * renumbers them. sync_conflict parks a row the cloud sent that this till could
 * not store, for the owner to see.
 */
export const CORE_SCHEMA_V7 = /* sql */ `
CREATE TABLE sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  applying INTEGER NOT NULL DEFAULT 0 CHECK (applying IN (0,1)),
  bypass INTEGER NOT NULL DEFAULT 0 CHECK (bypass IN (0,1)),
  cursor INTEGER NOT NULL DEFAULT 0 CHECK (cursor >= 0),
  last_sync_at TEXT,
  last_error TEXT
);
INSERT INTO sync_state (id) VALUES (1);

CREATE TABLE sync_own (
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  PRIMARY KEY (entity, entity_id)
);

CREATE TABLE sync_conflict (
  id TEXT PRIMARY KEY,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  error TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sync_outbox_key ON sync_outbox(entity, entity_id);
`;

/**
 * Discounts the till applies by itself (promotions, coupons, loyalty points)
 * and the cost of each line at the moment of the sale.
 *
 * sale_discount: one row per automatic discount, already included in
 * sale.discount (so every total and check on sale stays as it is). line_id
 * says which line a promotion was for (2 + 1 free on the milk), NULL for a
 * discount on the whole ticket (coupon, points). The receipt lists them by name.
 *
 * sale_line_cost: what the goods on a line cost the shop (purchase cost at the
 * time, times quantity or weight). Negative on refund lines, like the quantity.
 * No row when the item had no cost entered; the profit view says so.
 */
export const CORE_SCHEMA_V8 = /* sql */ `
CREATE TABLE sale_discount (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sale(id),
  line_id TEXT REFERENCES sale_line(id),
  source TEXT NOT NULL,
  ref TEXT,
  label TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX sale_discount_sale ON sale_discount(sale_id);
CREATE INDEX sale_discount_ref ON sale_discount(source, ref);
CREATE TRIGGER sale_discount_append_only_u BEFORE UPDATE ON sale_discount
BEGIN SELECT RAISE(ABORT, 'sale_discount is append-only'); END;
CREATE TRIGGER sale_discount_append_only_d BEFORE DELETE ON sale_discount
BEGIN SELECT RAISE(ABORT, 'sale_discount is append-only'); END;

CREATE TABLE sale_line_cost (
  line_id TEXT PRIMARY KEY REFERENCES sale_line(id),
  cost INTEGER NOT NULL
);
CREATE TRIGGER sale_line_cost_append_only_u BEFORE UPDATE ON sale_line_cost
BEGIN SELECT RAISE(ABORT, 'sale_line_cost is append-only'); END;
CREATE TRIGGER sale_line_cost_append_only_d BEFORE DELETE ON sale_line_cost
BEGIN SELECT RAISE(ABORT, 'sale_line_cost is append-only'); END;
`;

/**
 * Indexes for a shop with years of sales. Without them the profit view, the
 * sales list and a refund each read a whole ledger, and get slower every day.
 */
export const CORE_SCHEMA_V9 = /* sql */ `
CREATE INDEX sale_created ON sale(created_at);
CREATE INDEX sale_day_device ON sale(business_date, device_id);
CREATE INDEX sale_discount_line ON sale_discount(line_id, amount) WHERE line_id IS NOT NULL;
CREATE INDEX customer_ledger_sale ON customer_ledger(sale_id) WHERE sale_id IS NOT NULL;
CREATE INDEX shift_opened ON shift(opened_at);
`;
