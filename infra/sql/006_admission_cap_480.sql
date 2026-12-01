-- 006_admission_cap_480.sql
-- Raises the rolling-24-hour cap in public.open_order_try_admit_inference()
-- from 380 to 480. The function body is 005's body byte for byte except
-- for that one number. Everything else is unchanged: at most 9 admissions
-- in any 60 seconds, the transaction-scoped advisory lock (20261012, 51901),
-- the 25-hour prune, LANGUAGE plpgsql, VOLATILE, SECURITY INVOKER and
-- SET search_path TO 'pg_catalog', 'public'. The table, index, owner and
-- grants are not touched; CREATE OR REPLACE keeps the existing owner and
-- ACL.
--
-- Ordering and ownership: 005 is create-only (it creates the function only
-- when it is absent, with the original 380 body). 006 owns the body: it
-- sets the 480 body on a fresh database and repairs any drift on an
-- existing one. db:apply (scripts/apply-sql.ts) takes no arguments or
-- filters, reads every *.sql file in infra/sql, sorts them by name and
-- applies all of them in one invocation (lines 6-24), so 005 is always
-- followed by 006 and the end state is 480.
--
-- Idempotent: the function is recreated only when it is missing or its
-- body, search_path, language, volatility, security mode or return type
-- differ from the 480 definition; on a database that already matches,
-- this file changes nothing.
--
-- Nothing runs this automatically: db:apply is a manual script and no build,
-- deploy or CI step applies SQL.

begin;

do $do$
declare
  want_src constant text := $body$
DECLARE
  v_now timestamptz;
  v_last_minute integer;
  v_last_day integer;
BEGIN
  -- Serialize across every Vercel instance sharing this PostgreSQL DB.
  PERFORM pg_advisory_xact_lock(20261012, 51901);
  v_now := clock_timestamp();

  DELETE FROM public.open_order_test_model_admissions
  WHERE admitted_at < v_now - interval '25 hours';

  SELECT
    count(*) FILTER (WHERE admitted_at >= v_now - interval '60 seconds')::integer,
    count(*) FILTER (WHERE admitted_at >= v_now - interval '24 hours')::integer
  INTO v_last_minute, v_last_day
  FROM public.open_order_test_model_admissions
  WHERE admitted_at >= v_now - interval '24 hours';

  IF v_last_minute >= 9 OR v_last_day >= 480 THEN
    RETURN false;
  END IF;

  INSERT INTO public.open_order_test_model_admissions (admitted_at)
  VALUES (v_now);
  RETURN true;
END;
$body$;
  want_config constant text[] := array['search_path=pg_catalog, public'];
  fn oid := pg_catalog.to_regprocedure('public.open_order_try_admit_inference()');
begin
  if fn is null or not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_language l on l.oid = p.prolang
    where p.oid = fn
      and p.prosrc = want_src
      and p.proconfig is not distinct from want_config
      and l.lanname = 'plpgsql'
      and p.provolatile = 'v'
      and not p.prosecdef
      and p.prorettype = 'pg_catalog.bool'::pg_catalog.regtype
  ) then
    raise notice '006: (re)creating public.open_order_try_admit_inference() with the 480 cap';
    execute 'CREATE OR REPLACE FUNCTION public.open_order_try_admit_inference()'
      || ' RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER'
      || ' SET search_path TO ''pg_catalog'', ''public'''
      || ' AS ' || pg_catalog.quote_literal(want_src);
  end if;
end
$do$;

commit;
