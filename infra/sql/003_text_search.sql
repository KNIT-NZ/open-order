-- Stronger lexical search support for Open Order.
-- Key change: index procedural identity, not just heading/body.
-- We keep sections as the surfaced retrieval unit and chunks as hidden support.
--
-- Run-once guard: each table's block runs only while that table has no
-- search_tsv column. Re-running db:apply therefore never drops, re-adds or
-- rewrites an existing search_tsv column or its indexes. 004 converges the
-- column to the deployed expression.

begin;

do $do$
begin
  if exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'public.sections'::regclass
      and attname = 'search_tsv' and not attisdropped
  ) then
    raise notice '003: sections.search_tsv already exists; skipping';
  else
    -- array_to_string(anyarray, text) is STABLE, and PostgreSQL rejects a
    -- generated column whose expression is not IMMUTABLE. This wrapper takes
    -- text[] only, whose text output does not depend on session settings, so
    -- it is safe to mark IMMUTABLE. It returns exactly what array_to_string
    -- returns.
    create or replace function public.open_order_text_array_to_string(text[], text)
    returns text
    language sql
    immutable
    strict
    parallel safe
    as $fn$ select pg_catalog.array_to_string($1, $2) $fn$;

    drop index if exists public.idx_sections_search_tsv;
    drop index if exists public.idx_sections_lower_section_key;
    drop index if exists public.idx_sections_compact_citation_label;

    alter table public.sections
    add column search_tsv tsvector generated always as (
      setweight(to_tsvector('english', coalesce(citation_label, '')), 'A') ||
      setweight(to_tsvector('simple',  coalesce(section_key, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(heading, '')), 'A') ||
      setweight(to_tsvector('english', coalesce(public.open_order_text_array_to_string(path, ' '), '')), 'B') ||
      setweight(to_tsvector('english', coalesce(content, '')), 'C')
    ) stored;

    create index if not exists idx_sections_search_tsv
      on public.sections
      using gin (search_tsv);

    create index if not exists idx_sections_lower_section_key
      on public.sections (lower(section_key));

    create index if not exists idx_sections_compact_citation_label
      on public.sections ((lower(regexp_replace(citation_label, '\s+', '', 'g'))));
  end if;

  if exists (
    select 1 from pg_catalog.pg_attribute
    where attrelid = 'public.chunks'::regclass
      and attname = 'search_tsv' and not attisdropped
  ) then
    raise notice '003: chunks.search_tsv already exists; skipping';
  else
    drop index if exists public.idx_chunks_search_tsv;

    alter table public.chunks
    add column search_tsv tsvector generated always as (
      to_tsvector('english', coalesce(content, ''))
    ) stored;

    create index if not exists idx_chunks_search_tsv
      on public.chunks
      using gin (search_tsv);
  end if;
end
$do$;

commit;
