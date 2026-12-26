-- Sincronización del navegador por cuenta (pestañas y accesos). Pegar en Supabase > SQL Editor > Run.
create table if not exists public.codeide_browser_sync (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.codeide_browser_sync enable row level security;

drop policy if exists "sync_select_own" on public.codeide_browser_sync;
drop policy if exists "sync_insert_own" on public.codeide_browser_sync;
drop policy if exists "sync_update_own" on public.codeide_browser_sync;
drop policy if exists "sync_delete_own" on public.codeide_browser_sync;
create policy "sync_select_own" on public.codeide_browser_sync for select using (auth.uid() = user_id);
create policy "sync_insert_own" on public.codeide_browser_sync for insert with check (auth.uid() = user_id);
create policy "sync_update_own" on public.codeide_browser_sync for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "sync_delete_own" on public.codeide_browser_sync for delete using (auth.uid() = user_id);
