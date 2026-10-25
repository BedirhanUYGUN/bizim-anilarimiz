-- Additive query indexes only. Existing memory rows and applied migrations stay intact.
-- Scope equality followed by a unique order supports bounded feed pages in each branch.
create index if not exists idx_memories_couple_page
    on public.memories (couple_id, happened_at desc, id desc)
    where couple_id is not null;

create index if not exists idx_memories_solo_page
    on public.memories (owner_profile_id, happened_at desc, id desc)
    where couple_id is null;

-- Literal substring searches need an expression index; a normal B-tree cannot support %text%.
-- The trusted extension ships with PostgreSQL17. Creation requires database CREATE privilege.
create extension if not exists pg_trgm with schema public;

create index if not exists idx_memories_search_trgm
    on public.memories using gin
    (lower(translate(coalesce(body, ''), 'Iİ', 'ıi')) gin_trgm_ops);
