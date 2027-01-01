-- Vector Studio — projects table + private storage bucket with RLS.
-- Apply with:  supabase db push        (linked project)
--        or:   supabase db reset       (local stack)
--        or:   paste into the Supabase SQL editor.

create extension if not exists pgcrypto;

create table if not exists public.projects (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  name        text not null default 'Untitled',
  settings    jsonb not null default '{}'::jsonb,
  source_path text,
  svg_path    text,
  eps_path    text,
  created_at  timestamptz not null default now()
);

alter table public.projects enable row level security;

drop policy if exists "own projects can be read"   on public.projects;
drop policy if exists "own projects can be created" on public.projects;
drop policy if exists "own projects can be updated" on public.projects;
drop policy if exists "own projects can be deleted" on public.projects;

create policy "own projects can be read"
  on public.projects for select
  using (auth.uid() = user_id);

create policy "own projects can be created"
  on public.projects for insert
  with check (auth.uid() = user_id);

create policy "own projects can be updated"
  on public.projects for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "own projects can be deleted"
  on public.projects for delete
  using (auth.uid() = user_id);

create index if not exists projects_user_created_idx
  on public.projects (user_id, created_at desc);

-- Private bucket; objects live under "<user_id>/..." so RLS can scope by folder.
insert into storage.buckets (id, name, public)
values ('project-files', 'project-files', false)
on conflict (id) do nothing;

drop policy if exists "own files can be read"   on storage.objects;
drop policy if exists "own files can be created" on storage.objects;
drop policy if exists "own files can be updated" on storage.objects;
drop policy if exists "own files can be deleted" on storage.objects;

create policy "own files can be read"
  on storage.objects for select
  using (
    bucket_id = 'project-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own files can be created"
  on storage.objects for insert
  with check (
    bucket_id = 'project-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own files can be updated"
  on storage.objects for update
  using (
    bucket_id = 'project-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'project-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "own files can be deleted"
  on storage.objects for delete
  using (
    bucket_id = 'project-files'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
