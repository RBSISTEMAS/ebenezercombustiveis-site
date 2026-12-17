-- Sistema de pontos Ebenezer Combustíveis — banco de dados (Supabase / PostgreSQL)
-- Rode uma vez no SQL Editor do Supabase. Pode ser rodado de novo sem perder dados.

create table if not exists config (
  id               int primary key default 1 check (id = 1),
  cnpj_posto       char(14) not null,
  pontos_por_litro numeric(10,3) not null default 1 check (pontos_por_litro > 0),
  validade_meses   int check (validade_meses is null or validade_meses > 0)
);
insert into config (cnpj_posto, pontos_por_litro, validade_meses)
values ('53364887000163', 1, null)
on conflict (id) do nothing;

-- Uma linha por nota fiscal importada. A chave de acesso é única: a mesma
-- nota nunca gera pontos duas vezes, mesmo que o XML seja enviado de novo.
create table if not exists notas (
  chave          char(44) primary key,
  modelo         smallint not null,
  cnpj_emitente  char(14) not null,
  cpf            char(11),                -- null: cliente não informou CPF
  emitida_em     timestamptz not null,
  litros         numeric(12,3) not null check (litros >= 0),
  pontos         integer not null check (pontos >= 0),
  itens          jsonb not null,
  cancelada      boolean not null default false,
  cancelada_em   timestamptz,
  importada_em   timestamptz not null default now()
);
create index if not exists notas_cpf on notas (cpf) where cpf is not null;

-- Cancelamento que chegou antes da própria nota.
create table if not exists cancelamentos_pendentes (
  chave       char(44) primary key,
  recebido_em timestamptz not null default now()
);

-- Créditos manuais (exceções, feitos pelo gerente) e resgates de prêmios (negativos).
create table if not exists ajustes (
  id        bigserial primary key,
  cpf       char(11) not null,
  pontos    integer not null check (pontos <> 0),
  tipo      text not null check (tipo in ('credito', 'resgate')),
  motivo    text not null,
  autor     text not null,
  criado_em timestamptz not null default now(),
  check ((tipo = 'credito' and pontos > 0) or (tipo = 'resgate' and pontos < 0))
);
create index if not exists ajustes_cpf on ajustes (cpf);

-- Ninguém de fora lê as tabelas diretamente: só as funções abaixo, chamadas
-- pelas Edge Functions com a chave de serviço.
alter table config enable row level security;
alter table notas enable row level security;
alter table cancelamentos_pendentes enable row level security;
alter table ajustes enable row level security;

create or replace function registrar_nota(p jsonb)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg config;
  v_chave char(44) := p->>'chave';
  v_litros numeric := (p->>'litros')::numeric;
  v_cancelada boolean;
begin
  select * into cfg from config where id = 1;
  if (p->>'cnpj_emitente') is distinct from cfg.cnpj_posto then
    return 'cnpj_de_outro_posto';
  end if;

  v_cancelada := exists (select 1 from cancelamentos_pendentes where chave = v_chave);

  insert into notas (chave, modelo, cnpj_emitente, cpf, emitida_em, litros, pontos, itens, cancelada, cancelada_em)
  values (
    v_chave,
    (p->>'modelo')::smallint,
    p->>'cnpj_emitente',
    nullif(p->>'cpf', ''),
    (p->>'emitida_em')::timestamptz,
    v_litros,
    floor(v_litros * cfg.pontos_por_litro)::int,   -- frações de ponto são descartadas
    coalesce(p->'itens', '[]'::jsonb),
    v_cancelada,
    case when v_cancelada then now() end
  )
  on conflict (chave) do nothing;

  if not found then
    return 'duplicada';
  end if;
  delete from cancelamentos_pendentes where chave = v_chave;
  return case when v_cancelada then 'inserida_cancelada' else 'inserida' end;
end;
$$;

create or replace function cancelar_nota(p_chave text, p_cnpj text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_cnpj is distinct from (select cnpj_posto from config where id = 1) then
    return 'cnpj_de_outro_posto';
  end if;
  update notas set cancelada = true, cancelada_em = now()
   where chave = p_chave and not cancelada;
  if found then return 'cancelada'; end if;
  if exists (select 1 from notas where chave = p_chave) then return 'ja_cancelada'; end if;
  insert into cancelamentos_pendentes (chave) values (p_chave) on conflict do nothing;
  return 'cancelamento_pendente';
end;
$$;

-- Saldo de um CPF. Devolve null se o CPF não tem nenhum registro.
create or replace function consultar_saldo(p_cpf text)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  with cfg as (select validade_meses from config where id = 1),
  creditos as (
    select n.pontos from notas n, cfg
     where n.cpf = p_cpf and not n.cancelada
       and (cfg.validade_meses is null
            or n.emitida_em > now() - make_interval(months => cfg.validade_meses))
  ),
  existe as (
    select 1 from notas where cpf = p_cpf
    union all select 1 from ajustes where cpf = p_cpf
    limit 1
  )
  select case when exists (select 1 from existe) then
    greatest(0,
      coalesce((select sum(pontos) from creditos), 0)
      + coalesce((select sum(pontos) from ajustes where cpf = p_cpf), 0)
    )::int
  end;
$$;

-- As funções são executáveis por qualquer papel por padrão: fechar.
revoke all on function registrar_nota(jsonb) from public, anon, authenticated;
revoke all on function cancelar_nota(text, text) from public, anon, authenticated;
revoke all on function consultar_saldo(text) from public, anon, authenticated;
grant execute on function registrar_nota(jsonb) to service_role;
grant execute on function cancelar_nota(text, text) to service_role;
grant execute on function consultar_saldo(text) to service_role;
