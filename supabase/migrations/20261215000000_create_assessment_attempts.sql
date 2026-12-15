create table if not exists public.assessment_attempts (
  id text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  test_type text not null check (test_type in ('alphabet', 'numbers')),
  level smallint not null check (level between 1 and 3),
  trial_number integer not null check (trial_number > 0),
  completed_at timestamptz not null,
  responses jsonb not null check (jsonb_typeof(responses) = 'array')
);

create index if not exists assessment_attempts_user_filter_idx
  on public.assessment_attempts (user_id, test_type, level, completed_at);

alter table public.assessment_attempts enable row level security;

drop policy if exists "Users can read their own assessment attempts"
  on public.assessment_attempts;
create policy "Users can read their own assessment attempts"
  on public.assessment_attempts
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own assessment attempts"
  on public.assessment_attempts;
create policy "Users can add their own assessment attempts"
  on public.assessment_attempts
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own assessment attempts"
  on public.assessment_attempts;
create policy "Users can delete their own assessment attempts"
  on public.assessment_attempts
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, delete on public.assessment_attempts to authenticated;
