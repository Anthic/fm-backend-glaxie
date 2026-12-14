-- Order numbers now start at 15,001 (client request, 14 Dec 2026).
-- If an order above 15,000 already exists, numbering simply continues after the highest one.
-- Orders that already have a number keep it. Only the counter for NEW orders moves, so this
-- is instant and takes no table lock. The sequence is looked up from the column itself.
DO $$
DECLARE
  seq text;
BEGIN
  seq := pg_get_serial_sequence('"orders"', 'orderNumber');

  IF seq IS NULL THEN
    SELECT substring(pg_get_expr(d.adbin, d.adrelid) FROM 'nextval\(''([^'']+)''')
      INTO seq
      FROM pg_attrdef d
      JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
     WHERE d.adrelid = '"orders"'::regclass
       AND a.attname = 'orderNumber';
  END IF;

  IF seq IS NULL THEN
    RAISE EXCEPTION 'orders."orderNumber" has no sequence default; cannot set the starting order number';
  END IF;

  PERFORM setval(
    seq::regclass,
    GREATEST(15000, COALESCE((SELECT MAX("orderNumber") FROM "orders"), 0)),
    true
  );
END $$;
