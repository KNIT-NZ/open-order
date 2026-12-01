-- 004_search_tsv_converge.sql
-- Converges the text-search columns and the sections/documents lookup
-- indexes to the deployed database's structure.
--
-- The deployed generation expressions (as pg_get_expr prints them) are:
--   sections.search_tsv: heading at weight A, content at weight B
--   chunks.search_tsv:   content, unweighted
-- A column is dropped and re-added only when its current expression differs
-- from the deployed one, so on a database that already matches this file
-- rewrites nothing. Every other statement is "if exists" / "if not exists".
--
-- Nothing runs this automatically: db:apply is a manual script and no build,
-- deploy or CI step applies SQL.

begin;

do $do$
declare
  want_sections constant text :=
    '(setweight(to_tsvector(''english''::regconfig, COALESCE(heading, ''''::text)), ''A''::"char") || '
    || 'setweight(to_tsvector(''english''::regconfig, COALESCE(content, ''''::text)), ''B''::"char"))';
  want_chunks constant text :=
    'to_tsvector(''english''::regconfig, COALESCE(content, ''''::text))';
  have text;
begin
  select pg_catalog.pg_get_expr(d.adbin, d.adrelid) into have
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = 'public.sections'::regclass
    and a.attname = 'search_tsv' and a.attgenerated = 's' and not a.attisdropped;

  if have is distinct from want_sections then
    raise notice '004: converging sections.search_tsv';
    drop index if exists public.idx_sections_search_tsv;
    alter table public.sections drop column if exists search_tsv;
    alter table public.sections
    add column search_tsv tsvector generated always as (
      setweight(to_tsvector('english'::regconfig, coalesce(heading, ''::text)), 'A'::"char") ||
      setweight(to_tsvector('english'::regconfig, coalesce(content, ''::text)), 'B'::"char")
    ) stored;
  end if;

  have := null;
  select pg_catalog.pg_get_expr(d.adbin, d.adrelid) into have
  from pg_catalog.pg_attribute a
  join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = 'public.chunks'::regclass
    and a.attname = 'search_tsv' and a.attgenerated = 's' and not a.attisdropped;

  if have is distinct from want_chunks then
    raise notice '004: converging chunks.search_tsv';
    drop index if exists public.idx_chunks_search_tsv;
    alter table public.chunks drop column if exists search_tsv;
    alter table public.chunks
    add column search_tsv tsvector generated always as (
      to_tsvector('english'::regconfig, coalesce(content, ''::text))
    ) stored;
  end if;
end
$do$;

create index if not exists idx_sections_search_tsv
  on public.sections using gin (search_tsv);
create index if not exists idx_chunks_search_tsv
  on public.chunks using gin (search_tsv);

-- 003's path wrapper has no remaining dependents once sections.search_tsv
-- uses the deployed expression. No CASCADE: an unexpected dependent aborts
-- the transaction instead of being dropped.
drop function if exists public.open_order_text_array_to_string(text[], text);

-- Lookup indexes: the deployed database has these four and does not have
-- 003's idx_sections_lower_section_key (same expression as
-- idx_sections_section_key_lower) or idx_sections_compact_citation_label.
drop index if exists public.idx_sections_lower_section_key;
drop index if exists public.idx_sections_compact_citation_label;
create index if not exists idx_sections_section_key_lower
  on public.sections using btree (lower(section_key));
create index if not exists idx_sections_citation_label_lower
  on public.sections using btree (lower(citation_label));
create index if not exists idx_sections_heading_lower
  on public.sections using btree (lower(heading));
create index if not exists idx_documents_corpus
  on public.documents using btree (corpus);

commit;
