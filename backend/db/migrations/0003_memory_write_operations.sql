-- Optional operation identities make create/append retries atomic and safe.
-- Keep tombstones after a memory is deleted so old requests cannot recreate it.
create table public.memory_write_operations (
    actor_profile_id uuid not null references public.profiles(id) on delete cascade,
    operation_id uuid not null,
    kind text not null check (kind in ('create', 'append')),
    request_hash text not null check (length(request_hash) = 64),
    memory_id uuid references public.memories(id) on delete set null,
    couple_id uuid references public.couples(id) on delete set null,
    created_at timestamptz not null default now(),
    primary key (actor_profile_id, operation_id)
);

create index idx_memory_write_operations_memory on public.memory_write_operations(memory_id);
create index idx_memory_write_operations_couple on public.memory_write_operations(couple_id);
