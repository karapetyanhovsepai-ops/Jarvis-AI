-- Orbit: облачное хранилище настроек (данные зашифрованы на устройстве, сервер видит только шифртекст)
create table if not exists public.vaults (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  ciphertext text not null,
  salt       text not null,
  kdf        jsonb not null default '{}'::jsonb,
  version    int  not null default 1,
  updated_at timestamptz not null default now()
);
alter table public.vaults enable row level security;
create policy "vault_select_own" on public.vaults for select using (auth.uid() = user_id);
create policy "vault_insert_own" on public.vaults for insert with check (auth.uid() = user_id);
create policy "vault_update_own" on public.vaults for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "vault_delete_own" on public.vaults for delete using (auth.uid() = user_id);
