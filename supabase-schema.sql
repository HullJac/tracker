-- Run this once in the SQL editor of your Supabase project.
create table if not exists public.life_tracker (
  id text not null default 'main' check (id = 'main'),
  user_id uuid not null references auth.users (id) on delete cascade,
  data jsonb not null default '{"expenses":[],"incomes":[],"recurringExpenses":[],"routines":[],"routineLogs":[],"events":[],"reminders":[],"goals":[],"balance":{"scores":{},"hours":{},"sleep":7.5,"work":40,"fixed":35},"preferences":null}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.life_tracker enable row level security;
grant select, insert, update on public.life_tracker to authenticated;

create policy "Users can read their own tracker"
  on public.life_tracker for select
  using (auth.uid() = user_id);

create policy "Users can create their own tracker"
  on public.life_tracker for insert
  with check (auth.uid() = user_id);

create policy "Users can update their own tracker"
  on public.life_tracker for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
