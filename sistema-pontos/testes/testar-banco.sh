#!/usr/bin/env bash
# Testa o schema.sql numa PostgreSQL local temporária. Uso: bash testes/testar-banco.sh
set -euo pipefail
# A PostgreSQL não roda como root: reexecuta como um usuário comum.
if [ "$(id -u)" = 0 ]; then
  id pgteste >/dev/null 2>&1 || useradd -m pgteste
  exec su pgteste -s /bin/bash -c "PATH='$PATH' bash '$(realpath "$0")'"
fi
AQUI="$(cd "$(dirname "$0")" && pwd)"
BIN="${PG_BIN:-/usr/lib/postgresql/16/bin}"
TMP="$(mktemp -d)"; PORTA=55432
trap '"$BIN/pg_ctl" -D "$TMP/db" stop -m fast >/dev/null 2>&1 || true; rm -rf "$TMP"' EXIT
"$BIN/initdb" -D "$TMP/db" -U postgres -A trust >/dev/null
"$BIN/pg_ctl" -D "$TMP/db" -o "-p $PORTA -k $TMP" -l "$TMP/log" start >/dev/null
P() { psql -h "$TMP" -p $PORTA -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
P -c "create role anon; create role authenticated; create role service_role;"
# Imitação mínima do Supabase Auth: auth.users e auth.uid() lendo o "sub" do token.
P -c "create schema auth; create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as \$\$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid \$\$;
      grant usage on schema auth to anon, authenticated, service_role; grant execute on function auth.uid() to public;"
P -f "$AQUI/../supabase/schema.sql"
P -f "$AQUI/../supabase/schema.sql"   # rodar duas vezes não pode quebrar nem duplicar

node "$AQUI/testar-nfce.mjs" "$TMP/docs.json" >/dev/null
VAL() { P -At -c "$1"; }
igual() { [ "$1" = "$2" ] || { echo "FALHOU: $3 (esperado '$2', veio '$1')"; exit 1; }; }
doc() { node -e "const d=require('$TMP/docs.json').find(x=>x.arquivo==='$1');process.stdout.write(JSON.stringify(d.nota??d))"; }
reg() { VAL "set role service_role; select registrar_nota('$(doc "$1")'::jsonb)"; }

igual "$(VAL 'select count(*) from config')" 1 "config única após 2 execuções"
igual "$(reg autorizada-com-cpf.xml)" inserida "nota com CPF"
igual "$(reg autorizada-com-cpf.xml)" duplicada "mesma nota de novo"
igual "$(reg autorizada-cpf-com-zero.xml)" inserida "CPF com zero"
igual "$(reg autorizada-sem-cpf.xml)" inserida "nota sem CPF"
igual "$(reg so-conveniencia.xml)" inserida "só conveniência"
igual "$(reg outro-posto.xml)" cnpj_de_outro_posto "outro CNPJ"
S() { VAL "set role service_role; select coalesce(consultar_saldo('$1')::text,'null')"; }
igual "$(S 52998224725)" 40 "40,523 L -> 40 pontos (+0 da conveniência)"
igual "$(S 00000000191)" 30 "30 L de etanol"
igual "$(S 11144477735)" null "CPF sem registro"

C=$(node -e "process.stdout.write(require('$TMP/docs.json').find(x=>x.arquivo==='cancelamento-101.xml').chave)")
igual "$(VAL "set role service_role; select cancelar_nota('$C','53364887000163')")" cancelada "cancelamento"
igual "$(VAL "set role service_role; select cancelar_nota('$C','53364887000163')")" ja_cancelada "cancelamento repetido"
igual "$(S 52998224725)" 0 "nota cancelada sai do saldo"

# Cancelamento que chega antes da nota
P -c "delete from notas where chave='$C'"
igual "$(VAL "set role service_role; select cancelar_nota('$C','53364887000163')")" cancelamento_pendente "cancelamento antes da nota"
igual "$(reg autorizada-com-cpf.xml)" inserida_cancelada "nota chega já cancelada"
igual "$(S 52998224725)" 0 "continua sem pontos"

# Regra de pontos por litro vale para notas importadas depois da mudança
P -c "update config set pontos_por_litro = 2; delete from notas where cpf='00000000191'"
igual "$(reg autorizada-cpf-com-zero.xml)" inserida "reimportação"
igual "$(S 00000000191)" 60 "2 pontos por litro"

# Ajustes: crédito manual e resgate; saldo nunca negativo
P -c "insert into ajustes (cpf,pontos,tipo,motivo,autor) values ('00000000191',10,'credito','teste','gerente'),('00000000191',-50,'resgate','Lavagem simples','caixa 1')"
igual "$(S 00000000191)" 20 "60 + 10 - 50"

# Validade: notas mais velhas que o prazo não contam
P -c "update config set validade_meses = 6; update notas set emitida_em = now() - interval '7 months' where cpf='00000000191'"
igual "$(S 00000000191)" 0 "pontos vencidos (10-50 => piso 0)"

# Segurança: papéis públicos não leem tabelas nem chamam funções
for papel in anon authenticated; do
  if VAL "set role $papel; select count(*) from notas" >/dev/null 2>&1; then echo "FALHOU: $papel leu notas"; exit 1; fi
  if VAL "set role $papel; select consultar_saldo('52998224725')" >/dev/null 2>&1; then echo "FALHOU: $papel chamou função"; exit 1; fi
done
# ================= PARTE 2: login, QR code, caixa =================
P -c "update config set pontos_por_litro = 1, validade_meses = null; delete from ajustes; delete from notas"
U1=11111111-1111-1111-1111-111111111111; U2=22222222-2222-2222-2222-222222222222
CX=33333333-3333-3333-3333-333333333333; GE=44444444-4444-4444-4444-444444444444
P -c "insert into auth.users values ('$U1'),('$U2'),('$CX'),('$GE');
      insert into funcionarios values ('$CX','Ana','caixa',true),('$GE','Bruno','gerente',true);"
COMO() { VAL "set role authenticated; set request.jwt.claim.sub = '$1'; $2"; }
J() { node -e "const o=JSON.parse(process.argv[1]);process.stdout.write(String(process.argv[2].split('.').reduce((a,k)=>a?.[k],o)))" "$1" "$2"; }

igual "$(reg autorizada-com-cpf.xml)" inserida "nota do cliente 1 (40 pts)"
igual "$(reg autorizada-sem-cpf.xml)" inserida "nota sem CPF (40 pts)"
K1=$(node -e "process.stdout.write(require('$TMP/docs.json').find(x=>x.arquivo==='autorizada-com-cpf.xml').nota.chave)")
K3=$(node -e "process.stdout.write(require('$TMP/docs.json').find(x=>x.arquivo==='autorizada-sem-cpf.xml').nota.chave)")

igual "$(J "$(COMO $U1 'select meu_cadastro()')" vinculado)" false "conta nova sem CPF"
igual "$(COMO $U1 "select vincular_cpf('529.982.247-25', '$K3')")" nota_nao_confere "chave de nota sem esse CPF não prova nada"
igual "$(COMO $U1 "select vincular_cpf('529.982.247-24', '$K1')")" cpf_invalido "CPF inválido"
igual "$(COMO $U1 "select vincular_cpf('529.982.247-25', '$K1')")" vinculado "vínculo com chave certa"
igual "$(COMO $U1 "select vincular_cpf('529.982.247-25', '$K1')")" ja_vinculado "vínculo repetido"
igual "$(COMO $U2 "select vincular_cpf('529.982.247-25', '$K1')")" cpf_ja_cadastrado "outra conta não pega o mesmo CPF"
M=$(COMO $U1 'select meu_cadastro()')
igual "$(J "$M" cpf)" "***.982.247-**" "CPF mascarado"; igual "$(J "$M" saldo)" 40 "saldo no login"

igual "$(J "$(COMO $U1 "select reivindicar_nota('$K3')")" resultado)" reivindicada "reivindicar nota sem CPF"
igual "$(J "$(COMO $U1 "select reivindicar_nota('$K3')")" resultado)" ja_sua "de novo"
igual "$(J "$(COMO $U2 "select reivindicar_nota('$K3')")" resultado)" sem_cadastro "conta sem CPF não reivindica"
igual "$(J "$(COMO $U1 "select reivindicar_nota('2326125336488700016365001000000999112345678')")" resultado)" nao_encontrada "nota inexistente"
igual "$(J "$(COMO $U1 'select meu_cadastro()')" saldo)" 80 "40 + 40 reivindicados"
P -c "update notas set cpf = null, emitida_em = now() - interval '8 days' where chave = '$K3'"
igual "$(J "$(COMO $U1 "select reivindicar_nota('$K3')")" resultado)" fora_do_prazo "mais de 7 dias"
P -c "update notas set cpf = '52998224725', emitida_em = now() where chave = '$K3'"

if COMO $U1 "select caixa_consultar('52998224725')" >/dev/null 2>&1; then echo "FALHOU: cliente usou o caixa"; exit 1; fi
igual "$(COMO $U1 'select coalesce(caixa_eu()::text, $$null$$)')" null "cliente não é funcionário"
igual "$(J "$(COMO $CX 'select caixa_eu()')" premios.length)" 4 "prêmios no caixa"
C=$(COMO $CX "select caixa_consultar('529.982.247-25')")
igual "$(J "$C" saldo)" 80 "caixa vê saldo"; igual "$(J "$C" tem_login)" true "caixa vê que tem login"
P1=$(VAL "select id from premios where custo = 54"); P4=$(VAL "select id from premios where custo = 648")
igual "$(J "$(COMO $CX "select caixa_resgatar('52998224725', $P4)")" motivo)" saldo_insuficiente "648 > 80"
R=$(COMO $CX "select caixa_resgatar('52998224725', $P1)")
igual "$(J "$R" ok)" true "resgate do café"; igual "$(J "$R" saldo)" 26 "80 - 54"
igual "$(VAL "select autor from ajustes where tipo='resgate'")" "Ana (caixa)" "resgate registra quem fez"
if COMO $CX "select caixa_creditar('52998224725', 10, 'teste')" >/dev/null 2>&1; then echo "FALHOU: caixa creditou"; exit 1; fi
if COMO $GE "select caixa_creditar('52998224725', 10, '')" >/dev/null 2>&1; then echo "FALHOU: crédito sem motivo"; exit 1; fi
igual "$(J "$(COMO $GE "select caixa_creditar('52998224725', 10, 'Nota perdida 12/12')")" saldo)" 36 "gerente credita"
P -c "update funcionarios set ativo = false where user_id = '$CX'"
if COMO $CX "select caixa_consultar('52998224725')" >/dev/null 2>&1; then echo "FALHOU: funcionário inativo"; exit 1; fi
for papel in anon; do
  if VAL "set role $papel; select meu_cadastro()" >/dev/null 2>&1; then echo "FALHOU: anon chamou meu_cadastro"; exit 1; fi
done
if COMO $U1 "select consultar_saldo('52998224725')" >/dev/null 2>&1; then echo "FALHOU: cliente consultou CPF alheio direto"; exit 1; fi
igual "$(VAL "select cpf_valido('00000000191')::text || cpf_valido('11111111111')::text")" truefalse "cpf_valido"

echo "banco: todos os testes passaram"
