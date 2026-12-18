-- Agente Rodoviário · Localização do motorista (rodar 1 vez no SQL Editor, depois de motorista.sql)
-- Só com a autorização dele. As posições são apagadas quando os processos do link finalizam.
begin;
create table public.motorista_locais (
  id      bigint generated always as identity primary key,
  link_id uuid not null references public.motorista_links (id) on delete cascade,
  em      timestamptz not null,
  lat     double precision not null check (lat between -90 and 90),
  lng     double precision not null check (lng between -180 and 180),
  precisao integer,
  etapa   text,
  unique (link_id, em)
);
alter table public.motorista_locais enable row level security;
revoke all on public.motorista_locais from public, anon, authenticated; -- ninguém lê direto: só pelas funções abaixo

alter table public.motorista_links add column gps_aceito_em timestamptz, add column gps_parado_em timestamptz;

-- acabou = link cancelado/vencido, ou todos os processos finalizados (aviso do motorista ou status na planilha)
create function public.motorista_acabou(p_link uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select l.cancelado_em is not null or l.expira_em <= now() or not exists (
    select 1 from jsonb_array_elements(l.processos) p
    where not exists (select 1 from public.motorista_avisos a where a.link_id = l.id and a.etapa = 'finalizado' and p ->> 'ref' = any (a.refs) and a.cliente = coalesce(p ->> 'cliente', ''))
      and not coalesce((select bool_and(upper(coalesce(r.status, '')) like 'FINALIZADO%' or upper(coalesce(r.status, '')) like 'CANCELADO%') from public.relatorios_dados r
                        where r.referencia = p ->> 'ref' and coalesce(r.cliente, '') = coalesce(p ->> 'cliente', '') and coalesce(r.origem_planilha, 'atual') = 'atual'), false))
    from public.motorista_links l where l.id = p_link), true);
$$;

create function public.motorista_limpar_locais() returns void
language sql security definer set search_path = '' as $$
  delete from public.motorista_locais x using (select distinct link_id from public.motorista_locais) d
  where x.link_id = d.link_id and public.motorista_acabou(d.link_id);
$$;

-- apaga na hora quando o motorista finaliza ou a equipe cancela o link
create function public.motorista_apos_mudar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.motorista_limpar_locais(); return null;
end $$;
create trigger motorista_limpa_aviso after insert on public.motorista_avisos for each row when (new.etapa = 'finalizado') execute function public.motorista_apos_mudar();
create trigger motorista_limpa_link after update on public.motorista_links for each row when (new.cancelado_em is not null and old.cancelado_em is null) execute function public.motorista_apos_mudar();

-- motorista: aceita, para ou consulta
create function public.motorista_gps(p_token text, p_acao text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.motorista_links;
begin
  select * into l from public.motorista_links where token = p_token and cancelado_em is null and expira_em > now() for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'link'); end if;
  if public.motorista_acabou(l.id) then return jsonb_build_object('ok', false, 'motivo', 'fim'); end if;
  if p_acao = 'aceitar' then update public.motorista_links set gps_aceito_em = now(), gps_parado_em = null where id = l.id returning * into l;
  elsif p_acao = 'parar' then update public.motorista_links set gps_parado_em = now() where id = l.id and gps_aceito_em is not null returning * into l; end if;
  return jsonb_build_object('ok', true, 'ligado', l.gps_aceito_em is not null and l.gps_parado_em is null);
end $$;

-- motorista: manda posições (só com o aceite valendo)
create function public.motorista_local(p_token text, p_pontos jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare l public.motorista_links; n int;
begin
  select * into l from public.motorista_links where token = p_token and cancelado_em is null and expira_em > now() for update;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'link'); end if;
  if public.motorista_acabou(l.id) then return jsonb_build_object('ok', false, 'motivo', 'fim'); end if;
  if l.gps_aceito_em is null or l.gps_parado_em is not null then return jsonb_build_object('ok', false, 'motivo', 'aceite'); end if;
  if jsonb_typeof(p_pontos) is distinct from 'array' or jsonb_array_length(p_pontos) not between 1 and 100 then return jsonb_build_object('ok', false, 'motivo', 'dados'); end if;
  if (select count(*) from public.motorista_locais where link_id = l.id) >= 10000 then return jsonb_build_object('ok', false, 'motivo', 'limite'); end if;
  insert into public.motorista_locais (link_id, em, lat, lng, precisao, etapa)
  select l.id, date_trunc('second', x.em), round(x.lat::numeric, 5), round(x.lng::numeric, 5), least(greatest(x.prec, 0), 100000)::int,
         case when x.etapa in ('terminal','carregado','transito','cliente','descarga','problema','fotos') then x.etapa end
    from jsonb_to_recordset(p_pontos) as x(em timestamptz, lat double precision, lng double precision, prec double precision, etapa text)
   where x.lat between -90 and 90 and x.lng between -180 and 180 and x.em >= l.gps_aceito_em - interval '5 minutes' and x.em <= now() + interval '2 minutes'
  on conflict (link_id, em) do update set etapa = coalesce(excluded.etapa, public.motorista_locais.etapa);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- equipe: última posição de cada link valendo; com p_links, também o caminho
create function public.motorista_rastreio(p_links uuid[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not public.motorista_equipe() then raise exception 'sem acesso' using errcode = '42501'; end if;
  perform public.motorista_limpar_locais();
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'motorista', l.motorista, 'placa', l.placa, 'contato', l.contato, 'token', l.token,
      'refs', (select jsonb_agg(p ->> 'ref') from jsonb_array_elements(l.processos) p),
      'acabou', public.motorista_acabou(l.id), 'aceito_em', l.gps_aceito_em, 'parado_em', l.gps_parado_em,
      'ultima', (select jsonb_build_object('em', x.em, 'lat', x.lat, 'lng', x.lng, 'prec', x.precisao) from public.motorista_locais x where x.link_id = l.id order by x.em desc limit 1),
      'pontos', case when l.id = any (p_links) then (select jsonb_agg(jsonb_build_object('em', x.em, 'lat', x.lat, 'lng', x.lng, 'etapa', x.etapa) order by x.em) from (select * from public.motorista_locais y where y.link_id = l.id order by y.em desc limit 3000) x) end) order by l.criado_em desc)
    from public.motorista_links l where l.cancelado_em is null and l.expira_em > now() and (p_links is null or l.id = any (p_links))), '[]'::jsonb);
end $$;

revoke all on function public.motorista_acabou(uuid), public.motorista_limpar_locais(), public.motorista_apos_mudar(), public.motorista_gps(text, text), public.motorista_local(text, jsonb), public.motorista_rastreio(uuid[]) from public, anon, authenticated;
grant execute on function public.motorista_gps(text, text), public.motorista_local(text, jsonb) to anon, authenticated;
grant execute on function public.motorista_rastreio(uuid[]) to authenticated;
commit;
