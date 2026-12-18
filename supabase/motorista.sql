-- Agente Rodoviário · Link do motorista (rodar 1 vez no SQL Editor)
-- Só cria itens novos: 2 tabelas, 3 funções e 1 pasta privada de fotos.
begin;

create table if not exists public.motorista_links (
  id           uuid primary key default gen_random_uuid(),
  token        text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  processos    jsonb not null check (jsonb_typeof(processos) = 'array' and jsonb_array_length(processos) between 1 and 60),
  motorista    text check (length(motorista) <= 120),
  contato      text check (length(contato) <= 40),
  placa        text check (length(placa) <= 40),
  expira_em    timestamptz not null,
  cancelado_em timestamptz,
  criado_em    timestamptz not null default now(),
  criado_por   text default (auth.jwt() ->> 'email')
);

create table if not exists public.motorista_avisos (
  id          uuid primary key default gen_random_uuid(),
  envio_id    uuid not null,
  link_id     uuid not null references public.motorista_links (id),
  cliente     text not null default '',
  refs        text[] not null,
  etapa       text not null check (etapa in ('terminal','carregado','transito','cliente','descarga','finalizado','problema','fotos')),
  obs         text not null default '' check (length(obs) <= 500),
  fotos       text[] not null default '{}',
  ocorrido_em timestamptz not null default now(),
  criado_em   timestamptz not null default now(),
  tratado_em  timestamptz,
  tratado_por text,
  unique (envio_id, cliente)
);
create index if not exists motorista_avisos_pendentes on public.motorista_avisos (criado_em) where tratado_em is null;
create index if not exists motorista_avisos_link on public.motorista_avisos (link_id);

alter table public.motorista_links  enable row level security;
alter table public.motorista_avisos enable row level security;
revoke all on public.motorista_links, public.motorista_avisos from anon, authenticated;
grant select, insert, update on public.motorista_links to authenticated;
grant select, update on public.motorista_avisos to authenticated;

-- só a equipe logada com o e-mail da empresa enxerga
create policy motorista_links_equipe on public.motorista_links for all to authenticated
  using (lower(auth.jwt() ->> 'email') like '%@pinho.com.br') with check (lower(auth.jwt() ->> 'email') like '%@pinho.com.br');
create policy motorista_avisos_equipe on public.motorista_avisos for all to authenticated
  using (lower(auth.jwt() ->> 'email') like '%@pinho.com.br') with check (lower(auth.jwt() ->> 'email') like '%@pinho.com.br');

-- o motorista não lê tabela nenhuma: passa só por estas funções, com o código do link
create or replace function public.motorista_pode_enviar(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.motorista_links l where l.token = p_token and l.cancelado_em is null and l.expira_em > now())
     and (select count(*) from storage.objects o where o.bucket_id = 'motorista-fotos' and o.name like p_token || '/%') < 150;
$$;

create or replace function public.motorista_abrir(p_token text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select jsonb_build_object('ok', true, 'motorista', l.motorista, 'placa', l.placa, 'expira_em', l.expira_em,
      'processos', (select jsonb_agg(jsonb_build_object('ref', p ->> 'ref', 'coleta', p ->> 'coleta', 'entrega', p ->> 'entrega', 'data', p ->> 'data')) from jsonb_array_elements(l.processos) p),
      'avisos', coalesce((select jsonb_agg(jsonb_build_object('etapa', a.etapa, 'refs', a.refs, 'em', a.ocorrido_em, 'fotos', cardinality(a.fotos)) order by a.ocorrido_em)
                          from public.motorista_avisos a where a.link_id = l.id), '[]'::jsonb))
    from public.motorista_links l where l.token = p_token and l.cancelado_em is null and l.expira_em > now()
  ), jsonb_build_object('ok', false));
$$;

create or replace function public.motorista_avisar(p_token text, p_envio uuid, p_refs text[], p_etapa text, p_obs text, p_fotos text[], p_quando timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.motorista_links; q timestamptz; n int;
begin
  select * into l from public.motorista_links where token = p_token and cancelado_em is null and expira_em > now() for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'link'); end if;
  if (select count(*) from public.motorista_avisos where link_id = l.id) >= 300 then return jsonb_build_object('ok', false, 'motivo', 'limite'); end if;
  if cardinality(coalesce(p_fotos, '{}')) > 10 or exists (select 1 from unnest(coalesce(p_fotos, '{}')) f where f not like p_token || '/%' or length(f) > 200) then
    return jsonb_build_object('ok', false, 'motivo', 'fotos'); end if;
  -- hora em que ele tocou no botão (pode ter ficado sem sinal), nunca no futuro nem muito antiga
  q := case when p_quando between now() - interval '24 hours' and now() then p_quando else now() end;
  insert into public.motorista_avisos (envio_id, link_id, cliente, refs, etapa, obs, fotos, ocorrido_em)
  select p_envio, l.id, coalesce(p ->> 'cliente', ''), array_agg(p ->> 'ref'), p_etapa, left(coalesce(p_obs, ''), 500), coalesce(p_fotos, '{}'), q
    from jsonb_array_elements(l.processos) p where p ->> 'ref' = any (p_refs) group by 3
  on conflict (envio_id, cliente) do nothing;
  get diagnostics n = row_count;
  if n = 0 and not exists (select 1 from public.motorista_avisos where envio_id = p_envio and link_id = l.id) then return jsonb_build_object('ok', false, 'motivo', 'processo'); end if;
  return jsonb_build_object('ok', true, 'em', q);
end $$;

revoke all on function public.motorista_pode_enviar(text), public.motorista_abrir(text), public.motorista_avisar(text, uuid, text[], text, text, text[], timestamptz) from public;
grant execute on function public.motorista_pode_enviar(text), public.motorista_abrir(text), public.motorista_avisar(text, uuid, text[], text, text, text[], timestamptz) to anon, authenticated;

-- fotos: pasta privada, até 8 MB, só imagem. O motorista envia; só a equipe vê.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('motorista-fotos', 'motorista-fotos', false, 8388608, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;
create policy motorista_fotos_enviar on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'motorista-fotos' and public.motorista_pode_enviar((storage.foldername(name))[1]));
create policy motorista_fotos_equipe on storage.objects for select to authenticated
  using (bucket_id = 'motorista-fotos' and lower(auth.jwt() ->> 'email') like '%@pinho.com.br');

-- aviso chega na hora nas telas abertas
alter publication supabase_realtime add table public.motorista_avisos;
commit;

-- 18/12/2026 · O cadastro do sistema é aberto e não confirma o e-mail, então "@pinho.com.br" sozinho não prova nada.
-- Só entram as contas que já existiam nesta data. Para liberar um colega novo, inclua o e-mail dele na função.
begin;
create or replace function public.motorista_equipe() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and lower(u.email) like '%@pinho.com.br'
    and u.created_at < timestamptz '2026-12-18 00:00-03');
$$;
revoke all on function public.motorista_equipe() from public, anon;
grant execute on function public.motorista_equipe() to authenticated;
alter policy motorista_links_equipe  on public.motorista_links  using (public.motorista_equipe()) with check (public.motorista_equipe());
alter policy motorista_avisos_equipe on public.motorista_avisos using (public.motorista_equipe()) with check (public.motorista_equipe());
alter policy motorista_fotos_equipe  on storage.objects using (bucket_id = 'motorista-fotos' and public.motorista_equipe());
commit;
