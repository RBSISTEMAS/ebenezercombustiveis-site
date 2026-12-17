# Ebenezer Pontos — pontos automáticos pelo XML da NFC-e

O cliente pede **CPF na nota**. De hora em hora, um programa no computador do posto
envia os XMLs das notas para o sistema de pontos, que credita os litros de
combustível daquele CPF. O cliente consulta o saldo no site.

```
AppPosto emite NFC-e ──► pasta de XML no computador do posto
                                │  (de hora em hora)
                     posto/enviar-xml.ps1
                                │  HTTPS + token
                     Supabase: função importar-nfce ──► banco (notas, pontos)
                                                              │
                     Site "Consulte seu saldo" ──► função saldo
```

## Regras que o sistema aplica

| Situação | O que acontece |
|---|---|
| Nota autorizada do CNPJ 53.364.887/0001-63 com CPF | Pontos = litros de combustível × pontos por litro, sem frações |
| Mesma nota enviada de novo | Ignorada (a chave de acesso é única) |
| Itens sem código ANP (café, lavagem, produtos) | Não pontuam |
| Nota sem CPF ou com CPF inválido | Guardada sem dono (para um futuro "reivindicar pelo QR code") |
| Nota cancelada (XML do evento de cancelamento) | Pontos daquela nota saem do saldo |
| Nota de outro CNPJ, de teste (homologação), sem protocolo, chave adulterada | Recusada |

Configuração no banco (tabela `config`): `pontos_por_litro` (hoje 1), `validade_meses` (hoje sem validade).
Mudar `pontos_por_litro` vale para notas importadas **depois** da mudança.

## Instalação (uma vez)

### 1. Banco e funções no Supabase
1. Crie uma conta em supabase.com e um projeto (região **South America (São Paulo)**). O plano gratuito atende para começar.
2. No projeto, abra **SQL Editor**, cole todo o arquivo `supabase/schema.sql` e clique **Run**.
3. Num computador com Node.js instalado, dentro da pasta `sistema-pontos`:
   ```
   npx supabase login
   npx supabase link --project-ref SEU_PROJECT_REF
   npx supabase secrets set IMPORT_TOKEN=UM_TOKEN_LONGO_E_ALEATORIO
   npx supabase secrets set SITE_ORIGEM=https://renansilllva256-gif.github.io
   npx supabase functions deploy importar-nfce --no-verify-jwt
   npx supabase functions deploy saldo --no-verify-jwt
   ```
   Para gerar o token no PowerShell: `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | % {[char]$_})`
   Guarde o token: ele vai no `config.json` do posto. **Não coloque o token no GitHub.**

### 2. Computador do posto (onde o AppPosto grava os XMLs)
1. Descubra a pasta onde o AppPosto salva os XMLs das NFC-e (configuração do emissor ou suporte do AppPosto).
2. Copie a pasta `posto` para o computador, por exemplo `C:\EbenezerPontos`.
3. Copie `config.exemplo.json` para `config.json` e preencha:
   - `pastaXml`: a pasta do passo 1
   - `url`: `https://SEU_PROJECT_REF.supabase.co/functions/v1/importar-nfce`
   - `token`: o IMPORT_TOKEN
4. Teste uma vez: `powershell -ExecutionPolicy Bypass -File C:\EbenezerPontos\enviar-xml.ps1` e veja `enviar-xml.log`.
5. Como Administrador: `powershell -ExecutionPolicy Bypass -File C:\EbenezerPontos\instalar-tarefa.ps1`.
   A partir daí roda sozinho de hora em hora, mesmo sem ninguém logado.

O programa envia só os XMLs dos últimos `diasParaTras` dias (10) que ainda não foram aceitos,
não reenvia o que já foi, espera 2 minutos depois que o arquivo é gravado e tenta de novo na
próxima hora se a internet ou o servidor falharem.

### 3. Site
No `script.js` do site, preencha `apiSaldo: 'https://SEU_PROJECT_REF.supabase.co/functions/v1/saldo'`.

## Operação do dia a dia
- Frentista: perguntar **"CPF na nota?"** em todo abastecimento.
- Resgate de prêmio e crédito manual (por enquanto pelo SQL Editor do Supabase; a tela do caixa ainda será feita):
  ```sql
  insert into ajustes (cpf, pontos, tipo, motivo, autor)
  values ('52998224725', -216, 'resgate', 'Lavagem simples', 'Gerente Fulano');
  select consultar_saldo('52998224725');
  ```

## Limites conhecidos
- **GNV** é vendido em m³: conta 1 ponto por m³ (como litro).
- Com validade ligada, os resgates são descontados do total, não das notas mais antigas primeiro.
- Quem souber um CPF consegue ver o saldo dele no site (só o número de pontos). Para esconder,
  será preciso login do cliente.
- **LGPD**: o sistema guarda CPF. Publique uma política de privacidade e cite o uso do CPF no regulamento.

## Testes
```
cd testes && npm install && npm test      # leitura dos XMLs (Node)
bash testes/testar-banco.sh               # banco, numa PostgreSQL 16 local
```
Os XMLs em `testes/xml/` são **fictícios**, gerados por `gerar-xml-teste.mjs`.
