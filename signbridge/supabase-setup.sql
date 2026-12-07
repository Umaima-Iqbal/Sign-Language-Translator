-- Supabase Dashboard > SQL Editor > New query > paste everything here > Run.

create table if not exists public.room_members (
  room_code text not null,
  uid text not null,
  display_name text,
  role text,
  last_joined_at timestamptz not null default now(),
  primary key (room_code, uid)
);

create table if not exists public.messages (
  id text primary key,
  room_code text not null,
  sender_uid text,
  sender_name text,
  sender_role text,
  kind text,
  text text not null,
  urdu_label text,
  confidence real,
  source text,
  latency_ms integer,
  sign_tokens jsonb,
  created_at timestamptz not null default now()
);

create index if not exists messages_room_idx on public.messages (room_code, created_at);
create index if not exists room_members_uid_idx on public.room_members (uid, last_joined_at desc);

alter table public.room_members enable row level security;
alter table public.messages enable row level security;

-- Only our server (using the publishable key) uses these tables.
drop policy if exists "server rw members" on public.room_members;
drop policy if exists "server rw messages" on public.messages;
create policy "server rw members" on public.room_members for all to anon using (true) with check (true);
create policy "server rw messages" on public.messages for all to anon using (true) with check (true);
