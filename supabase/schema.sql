create table if not exists public.fg_members (
  user_id uuid primary key references auth.users on delete cascade
);

create table if not exists public.fg_index (
  id text primary key,
  entry jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.fg_scenarios (
  id text primary key references public.fg_index on delete cascade,
  game jsonb not null,
  steps jsonb not null default '[]',
  base jsonb,
  baseline jsonb,
  rev integer not null default 0
);

create table if not exists public.fg_ops (
  scenario_id text not null references public.fg_index on delete cascade,
  seq integer not null,
  op jsonb not null,
  device text not null,
  created_at timestamptz not null default now(),
  primary key (scenario_id, seq)
);

create or replace function public.fg_member() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.fg_members where user_id = auth.uid()) $$;

alter table public.fg_members enable row level security;
alter table public.fg_index enable row level security;
alter table public.fg_scenarios enable row level security;
alter table public.fg_ops enable row level security;

drop policy if exists fg_members_self on public.fg_members;
create policy fg_members_self on public.fg_members for select to authenticated using (user_id = auth.uid());

drop policy if exists fg_index_all on public.fg_index;
create policy fg_index_all on public.fg_index for all to authenticated using (public.fg_member()) with check (public.fg_member());

drop policy if exists fg_scenarios_all on public.fg_scenarios;
create policy fg_scenarios_all on public.fg_scenarios for all to authenticated using (public.fg_member()) with check (public.fg_member());

drop policy if exists fg_ops_read on public.fg_ops;
create policy fg_ops_read on public.fg_ops for select to authenticated using (public.fg_member());

drop policy if exists fg_ops_add on public.fg_ops;
create policy fg_ops_add on public.fg_ops for insert to authenticated with check (public.fg_member());

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'fg_index') then
    alter publication supabase_realtime add table public.fg_index;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'fg_ops') then
    alter publication supabase_realtime add table public.fg_ops;
  end if;
end $$;
