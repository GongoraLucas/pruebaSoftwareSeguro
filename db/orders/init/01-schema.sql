-- ===================== orders_db (MS Órdenes) =====================
REVOKE ALL ON DATABASE orders_db FROM PUBLIC;
GRANT CONNECT ON DATABASE orders_db TO orders_app;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO orders_app;

CREATE TABLE orders (
  id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  -- customer_id vive en OTRA base (users_db): no puede haber FOREIGN KEY entre bases.
  -- Por eso el MS Órdenes valida al usuario contra el MS Usuarios antes de crear la orden.
  customer_id uuid          NOT NULL,
  total       numeric(12,2) NOT NULL CHECK (total > 0),
  created_at  timestamptz   NOT NULL DEFAULT now()
);
CREATE INDEX idx_orders_customer ON orders (customer_id, created_at DESC);

CREATE TABLE order_items (
  id           uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid          NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id   uuid          NOT NULL,
  -- Copia del producto y de su precio AL MOMENTO de la orden (precio congelado).
  product_sku  varchar(20)   NOT NULL CHECK (product_sku ~ '^[A-Z0-9-]{3,20}$'),
  product_name varchar(100)  NOT NULL CHECK (length(trim(product_name)) >= 2),
  quantity     integer       NOT NULL CHECK (quantity BETWEEN 1 AND 100),
  unit_price   numeric(10,2) NOT NULL CHECK (unit_price > 0 AND unit_price <= 100000),
  subtotal     numeric(12,2) NOT NULL,
  CONSTRAINT chk_item_subtotal CHECK (subtotal = unit_price * quantity),
  CONSTRAINT uq_order_product  UNIQUE (order_id, product_id)
);

-- Integridad de la orden COMPLETA, comprobada al hacer COMMIT (trigger diferido):
-- toda orden tiene al menos un ítem y su total es exactamente la suma de los subtotales.
-- Si no se cumple, la transacción entera se revierte.
CREATE FUNCTION check_order_integrity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_order uuid;
  v_total numeric;
  v_sum   numeric;
  v_count integer;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN v_order := NEW.id; ELSE v_order := NEW.order_id; END IF;
  SELECT total INTO v_total FROM orders WHERE id = v_order;
  SELECT count(*), COALESCE(sum(subtotal), 0) INTO v_count, v_sum FROM order_items WHERE order_id = v_order;
  IF v_count = 0 THEN
    RAISE EXCEPTION 'la orden % no tiene ítems', v_order USING ERRCODE = '23514';
  END IF;
  IF v_total <> v_sum THEN
    RAISE EXCEPTION 'el total % de la orden % no coincide con la suma de ítems %', v_total, v_order, v_sum USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER trg_orders_integrity AFTER INSERT ON orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_integrity();
CREATE CONSTRAINT TRIGGER trg_order_items_integrity AFTER INSERT ON order_items
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_order_integrity();

-- Auditoría de solo inserción.
CREATE TABLE audit_logs (
  id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id varchar(64) NOT NULL CHECK (correlation_id ~ '^[A-Za-z0-9-]{8,64}$'),
  actor_id       uuid,
  action         varchar(30) NOT NULL CHECK (action IN ('ORDER_CREATED','ORDER_REJECTED','ORDER_ACCESS_DENIED')),
  order_id       uuid,
  details        jsonb       NOT NULL DEFAULT '{}',
  ip             varchar(64),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Mínimo privilegio: la aplicación solo crea y consulta. Sin UPDATE, DELETE, TRUNCATE ni DDL:
-- las órdenes y la auditoría no se pueden alterar ni borrar desde el servicio.
GRANT SELECT, INSERT ON orders, order_items, audit_logs TO orders_app;
