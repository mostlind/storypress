-- Add multi-copy quantity and itemized shipping support to print orders.

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS quantity integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS shipping_cents integer NOT NULL DEFAULT 0;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_quantity_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_quantity_check
  CHECK (quantity >= 1 AND quantity <= 25);

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_shipping_cents_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_shipping_cents_check
  CHECK (shipping_cents >= 0);
