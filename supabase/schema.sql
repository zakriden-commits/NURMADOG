-- SASFC persistence for Render Free + Supabase Free.
-- Run this once in the Supabase SQL Editor for the project used by the website.

create table if not exists public.sasfc_fighters (
  id text primary key,
  status text not null default 'free' check (status in ('free', 'busy')),
  owner text not null default '',
  note text not null default '',
  photo text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.sasfc_applications (
  id text primary key,
  content text not null,
  created_at timestamptz not null default now()
);

-- Website visitors use the Node server only. No anon/authenticated access to
-- applicant data or roster overrides is granted. The server's service-role key
-- is stored only in Render environment variables and bypasses RLS server-side.
alter table public.sasfc_fighters enable row level security;
alter table public.sasfc_applications enable row level security;

-- Public read-only bucket for fighter portraits. Uploads still go through the
-- Node server using its service-role key; applicant TXT files are never stored here.
insert into storage.buckets (id, name, public)
values ('sasfc-fighter-images', 'sasfc-fighter-images', true)
on conflict (id) do update set public = true;
