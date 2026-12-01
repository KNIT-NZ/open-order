-- 005_tester_admission.sql
-- Tester-lane admission counter used by lib/ai/tester-admission.ts
-- (SELECT public.open_order_try_admit_inference()). Reproduces the deployed
-- table, index and function exactly: LANGUAGE plpgsql, VOLATILE, SECURITY
-- INVOKER, SET search_path TO 'pg_catalog', 'public', EXECUTE revoked from
-- PUBLIC (only the owner can execute). Limits as deployed and unchanged
-- here: at most 9 admissions in any 60 seconds and at most 380 in any
-- rolling 24 hours, serialised by a transaction-scoped advisory lock; rows
-- older than 25 hours are pruned on each call.
--
-- Idempotent and non-rewriting: the table and index use "if not exists"; the
-- function is (re)created only when it is missing or its body, search_path,
-- language, volatility or security mode differ; EXECUTE is revoked from
-- PUBLIC only when PUBLIC holds it. Owner and any table grants are
-- environment-specific and are not set here.
--
-- Nothing runs this automatically: db:apply is a manual script and no build,
-- deploy or CI step applies SQL.

begin;

create table if not exists public.open_order_test_model_admissions (
  id bigint generated always as identity primary key,
  admitted_at timestamptz not null default clock_timestamp()
);

create index if not exists open_order_test_model_admissions_at_idx
  on public.open_order_test_model_admissions using btree (admitted_at);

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

  IF v_last_minute >= 9 OR v_last_day >= 380 THEN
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
    raise notice '005: (re)creating public.open_order_try_admit_inference()';
    execute 'CREATE OR REPLACE FUNCTION public.open_order_try_admit_inference()'
      || ' RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY INVOKER'
      || ' SET search_path TO ''pg_catalog'', ''public'''
      || ' AS ' || pg_catalog.quote_literal(want_src);
    fn := pg_catalog.to_regprocedure('public.open_order_try_admit_inference()');
  end if;

  if pg_catalog.has_function_privilege('public', fn, 'EXECUTE') then
    revoke all on function public.open_order_try_admit_inference() from public;
  end if;
end
$do$;

commit;
