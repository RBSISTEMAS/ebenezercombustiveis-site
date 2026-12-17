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

-- =====================================================================
-- PARTE 2 — clientes (login), reivindicar nota pelo QR code, caixa e prêmios
-- Requer o Supabase Auth (auth.users / auth.uid()).
-- =====================================================================

alter table config add column if not exists prazo_reivindicar_dias int not null default 7;
alter table config add column if not exists prazo_vincular_dias   int not null default 90;

-- Cliente com login: uma conta (e-mail) ligada a um CPF.
create table if not exists clientes (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  cpf       char(11) not null unique,
  aceite_em timestamptz not null default now()
);

-- Equipe com acesso à tela do caixa.
create table if not exists funcionarios (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nome    text not null,
  papel   text not null check (papel in ('caixa', 'gerente')),
  ativo   boolean not null default true
);

create table if not exists premios (
  id     serial primary key,
  nome   text not null,
  custo  integer not null check (custo > 0),
  ativo  boolean not null default true
);
insert into premios (nome, custo)
select v.nome, v.custo from (values
  ('Café na conveniência', 54), ('Lavagem simples', 216),
  ('Desconto na troca de óleo', 540), ('Lavagem completa', 648)) as v(nome, custo)
where not exists (select 1 from premios);

alter table ajustes add column if not exists premio_id int references premios(id);

alter table clientes enable row level security;
alter table funcionarios enable row level security;
alter table premios enable row level security;

create or replace function cpf_valido(p text)
returns boolean language plpgsql immutable as $$
declare c text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); s int; d int; i int;
begin
  if length(c) <> 11 or c ~ '^(\d)\1{10}$' then return false; end if;
  for k in 9..10 loop
    s := 0;
    for i in 1..k loop s := s + substr(c, i, 1)::int * (k + 2 - i); end loop;
    d := (s * 10) % 11; if d = 10 then d := 0; end if;
    if d <> substr(c, k + 1, 1)::int then return false; end if;
  end loop;
  return true;
end $$;

create or replace function _cpf_mascarado(c text) returns text language sql immutable as $$
  select '***.' || substr(c, 4, 3) || '.' || substr(c, 7, 3) || '-**'
$$;

create or replace function _extrato(p_cpf text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'saldo', coalesce(consultar_saldo(p_cpf), 0),
    'notas', coalesce((select jsonb_agg(x order by x.emitida_em desc) from (
        select emitida_em, litros, pontos, cancelada from notas
         where cpf = p_cpf order by emitida_em desc limit 10) x), '[]'::jsonb),
    'ajustes', coalesce((select jsonb_agg(y order by y.criado_em desc) from (
        select a.criado_em, a.pontos, a.tipo, a.motivo from ajustes a
         where a.cpf = p_cpf order by a.criado_em desc limit 10) y), '[]'::jsonb))
$$;

-- ---------- Cliente logado ----------
create or replace function meu_cadastro() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_cpf text;
begin
  if auth.uid() is null then raise exception 'nao_autenticado'; end if;
  select cpf into v_cpf from clientes where user_id = auth.uid();
  if v_cpf is null then return jsonb_build_object('vinculado', false); end if;
  return jsonb_build_object('vinculado', true, 'cpf', _cpf_mascarado(v_cpf)) || _extrato(v_cpf);
end $$;

-- Liga a conta a um CPF. Prova de que o CPF é da pessoa: a chave de acesso
-- (QR code do cupom) de uma nota recente emitida com esse CPF.
create or replace function vincular_cpf(p_cpf text, p_chave text) returns text
language plpgsql security definer set search_path = public as $$
declare c text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
        k text := regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
        prazo int;
begin
  if auth.uid() is null then return 'nao_autenticado'; end if;
  if exists (select 1 from clientes where user_id = auth.uid()) then return 'ja_vinculado'; end if;
  if not cpf_valido(c) then return 'cpf_invalido'; end if;
  if exists (select 1 from clientes where cpf = c) then return 'cpf_ja_cadastrado'; end if;
  select prazo_vincular_dias into prazo from config where id = 1;
  if not exists (select 1 from notas where chave = k and cpf = c and not cancelada
                  and emitida_em > now() - make_interval(days => prazo)) then
    return 'nota_nao_confere';
  end if;
  insert into clientes (user_id, cpf) values (auth.uid(), c);
  return 'vinculado';
end $$;

-- Cliente que esqueceu o CPF na nota: escaneia o QR code e a nota passa a ser dele.
create or replace function reivindicar_nota(p_chave text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k text := regexp_replace(coalesce(p_chave, ''), '\D', '', 'g');
        v_cpf text; n notas; prazo int;
begin
  if auth.uid() is null then return jsonb_build_object('resultado', 'nao_autenticado'); end if;
  select cpf into v_cpf from clientes where user_id = auth.uid();
  if v_cpf is null then return jsonb_build_object('resultado', 'sem_cadastro'); end if;
  select * into n from notas where chave = k;
  if not found then return jsonb_build_object('resultado', 'nao_encontrada'); end if;
  if n.cancelada then return jsonb_build_object('resultado', 'cancelada'); end if;
  if n.cpf = v_cpf then return jsonb_build_object('resultado', 'ja_sua'); end if;
  if n.cpf is not null then return jsonb_build_object('resultado', 'ja_tem_dono'); end if;
  select prazo_reivindicar_dias into prazo from config where id = 1;
  if n.emitida_em < now() - make_interval(days => prazo) then
    return jsonb_build_object('resultado', 'fora_do_prazo', 'dias', prazo);
  end if;
  update notas set cpf = v_cpf where chave = k and cpf is null;
  if not found then return jsonb_build_object('resultado', 'ja_tem_dono'); end if;
  return jsonb_build_object('resultado', 'reivindicada', 'pontos', n.pontos);
end $$;

-- ---------- Equipe (tela do caixa) ----------
create or replace function _funcionario() returns funcionarios
language sql stable security definer set search_path = public as $$
  select * from funcionarios where user_id = auth.uid() and ativo
$$;

create or replace function caixa_eu() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare f funcionarios := _funcionario();
begin
  if f.user_id is null then return null; end if;
  return jsonb_build_object('nome', f.nome, 'papel', f.papel,
    'premios', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'nome', nome, 'custo', custo) order by custo)
                           from premios where ativo), '[]'::jsonb));
end $$;

create or replace function caixa_consultar(p_cpf text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
begin
  if (_funcionario()).user_id is null then raise exception 'sem_permissao'; end if;
  if not cpf_valido(c) then raise exception 'cpf_invalido'; end if;
  return jsonb_build_object('cpf', c, 'tem_login', exists (select 1 from clientes where cpf = c)) || _extrato(c);
end $$;

create or replace function caixa_resgatar(p_cpf text, p_premio int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f funcionarios := _funcionario();
        c text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
        p premios; s int;
begin
  if f.user_id is null then raise exception 'sem_permissao'; end if;
  if not cpf_valido(c) then raise exception 'cpf_invalido'; end if;
  perform pg_advisory_xact_lock(hashtext('saldo:' || c));   -- evita dois resgates simultâneos
  select * into p from premios where id = p_premio and ativo;
  if not found then return jsonb_build_object('ok', false, 'motivo', 'premio_invalido'); end if;
  s := coalesce(consultar_saldo(c), 0);
  if s < p.custo then
    return jsonb_build_object('ok', false, 'motivo', 'saldo_insuficiente', 'saldo', s, 'custo', p.custo);
  end if;
  insert into ajustes (cpf, pontos, tipo, motivo, autor, premio_id)
  values (c, -p.custo, 'resgate', p.nome, f.nome || ' (' || f.papel || ')', p.id);
  return jsonb_build_object('ok', true, 'premio', p.nome, 'saldo', s - p.custo);
end $$;

create or replace function caixa_creditar(p_cpf text, p_pontos int, p_motivo text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f funcionarios := _funcionario();
        c text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
begin
  if f.user_id is null or f.papel <> 'gerente' then raise exception 'sem_permissao'; end if;
  if not cpf_valido(c) then raise exception 'cpf_invalido'; end if;
  if p_pontos is null or p_pontos <= 0 or p_pontos > 100000 then raise exception 'pontos_invalidos'; end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then raise exception 'motivo_obrigatorio'; end if;
  insert into ajustes (cpf, pontos, tipo, motivo, autor)
  values (c, p_pontos, 'credito', trim(p_motivo), f.nome || ' (gerente)');
  return jsonb_build_object('ok', true, 'saldo', coalesce(consultar_saldo(c), 0));
end $$;

-- Permissões: funções de cliente e caixa para usuários logados (elas mesmas
-- conferem quem é quem); funções internas para ninguém de fora.
do $$
declare f text;
begin
  foreach f in array array['cpf_valido(text)', '_cpf_mascarado(text)', '_extrato(text)', '_funcionario()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['meu_cadastro()', 'vincular_cpf(text, text)', 'reivindicar_nota(text)',
                           'caixa_eu()', 'caixa_consultar(text)', 'caixa_resgatar(text, int)',
                           'caixa_creditar(text, int, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
