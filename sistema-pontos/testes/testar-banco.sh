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
echo "banco: todos os testes passaram"
