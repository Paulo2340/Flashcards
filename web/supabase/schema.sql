-- Flashcards Menta: banco da sincronização na nuvem (Supabase).
-- Cole este arquivo inteiro em Supabase › SQL Editor › New query e clique em Run.
-- Pode rodar de novo sem problemas: tudo é "if not exists" / "or replace".
--
-- Cada linha de "files" é um arquivo do vault do usuário (o mesmo caminho do app desktop):
--   Probabilidade/Teorema de Bayes [1].md   -> texto em "content"
--   _anki.json                              -> texto em "content"
--   media/img_7c61e84ce8f8e2e3.png          -> binário no Storage (bucket "media", em <user_id>/<hash>), "content" vazio
-- Arquivos excluídos não somem da tabela: ficam com deleted = true, para os outros
-- aparelhos saberem que precisam apagá-los também.

create table if not exists public.files (
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  path        text        not null check (char_length(path) between 1 and 1024),
  content     text,
  is_binary   boolean     not null default false,
  hash        text        not null default '',
  size        integer     not null default 0,
  deleted     boolean     not null default false,
  updated_at  timestamptz not null default now(),
  primary key (user_id, path)
);

create index if not exists files_user_updated on public.files (user_id, updated_at);

-- O horário da mudança vem sempre do servidor (os relógios dos aparelhos podem estar errados).
create or replace function public.files_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists files_touch on public.files;
create trigger files_touch before insert or update on public.files
  for each row execute function public.files_touch();

-- Cada usuário só enxerga e altera os próprios arquivos.
alter table public.files enable row level security;

drop policy if exists "files: dono lê" on public.files;
create policy "files: dono lê" on public.files
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "files: dono cria" on public.files;
create policy "files: dono cria" on public.files
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "files: dono altera" on public.files;
create policy "files: dono altera" on public.files
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "files: dono apaga" on public.files;
create policy "files: dono apaga" on public.files
  for delete to authenticated using (user_id = auth.uid());

-- Imagens: bucket privado "media", uma pasta por usuário: <user_id>/<sha1 do arquivo>
insert into storage.buckets (id, name, public, file_size_limit)
values ('media', 'media', false, 10485760) -- 10 MB por imagem
on conflict (id) do nothing;

drop policy if exists "media: dono lê" on storage.objects;
create policy "media: dono lê" on storage.objects
  for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media: dono envia" on storage.objects;
create policy "media: dono envia" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media: dono substitui" on storage.objects;
create policy "media: dono substitui" on storage.objects
  for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "media: dono apaga" on storage.objects;
create policy "media: dono apaga" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
