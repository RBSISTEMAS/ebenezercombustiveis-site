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
     Área do cliente (login por código no e-mail) ──► saldo, extrato, adicionar nota pelo QR code
     Tela do caixa (login da equipe) ──► consultar CPF, resgatar prêmio, crédito manual (gerente)
```

**Modo demonstração:** enquanto `config.js` não tiver os dados do Supabase, o site inteiro
funciona sem servidor, com tudo zerado e dados fictícios guardados só no navegador.
Para demonstrar: abra `caixa.html` (qualquer e-mail/senha), use "Simular abastecimento",
e depois `cliente.html` (qualquer e-mail, qualquer código de 6 números).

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
   npx supabase functions deploy importar-nfce --no-verify-jwt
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

### 3. Login do cliente e da equipe (Supabase → Authentication)
1. **Sign In / Providers → Email**: deixe ativo.
2. **Email Templates → Magic Link**: troque o texto para mostrar o código, por exemplo:
   `Seu código de acesso Ebenezer Pontos: {{ .Token }}`
3. **URL Configuration → Site URL**: `https://renansilllva256-gif.github.io/ebenezercombustiveis-site/`
4. Para enviar muitos e-mails, configure um SMTP próprio (Authentication → SMTP); o envio padrão do Supabase tem limite baixo por hora.
5. **Equipe do caixa**: em Authentication → Users → *Add user*, crie o usuário com e-mail e senha.
   Depois, no SQL Editor (troque o e-mail, o nome e o papel `caixa` ou `gerente`):
   ```sql
   insert into funcionarios (user_id, nome, papel)
   select id, 'Ana', 'caixa' from auth.users where email = 'ana@exemplo.com';
   ```
   Para tirar o acesso: `update funcionarios set ativo = false where nome = 'Ana';`

### 4. Site
Em `config.js`, preencha `supabaseUrl` e `supabaseAnonKey` (Project Settings → API: "Project URL" e a chave **anon public**;
nunca a service_role). O site sai do modo demonstração na hora.

### 5. Domínio próprio (opcional)
1. Registre o domínio (ex.: `ebenezercombustiveis.com.br` em registro.br).
2. No GitHub: repositório → Settings → Pages → Custom domain → digite o domínio → Save.
3. No registro.br, crie os registros DNS que o GitHub mostrar (4 registros A para `185.199.108.153`,
   `185.199.109.153`, `185.199.110.153`, `185.199.111.153` e um CNAME `www` para `renansilllva256-gif.github.io`).
4. Quando o GitHub confirmar, marque **Enforce HTTPS** e troque o Site URL do passo 3.

## Operação do dia a dia
- Frentista: perguntar **"CPF na nota?"** em todo abastecimento.
- Resgate de prêmio: `caixa.html` → CPF do cliente → Resgatar (confere o saldo e registra quem fez).
- Crédito manual (só gerente): mesma tela, com motivo obrigatório.
- Prêmios e custos: tabela `premios` no Supabase (Table Editor).
- Cliente que esqueceu o CPF: entra em `cliente.html` e adiciona a nota pelo QR code em até 7 dias
  (`config.prazo_reivindicar_dias`). Para ligar o CPF à conta, ele usa a chave de um cupom recente com CPF
  na nota: isso impede que alguém se cadastre com o CPF de outra pessoa.

## Limites conhecidos
- **GNV** é vendido em m³: conta 1 ponto por m³ (como litro).
- Com validade ligada, os resgates são descontados do total, não das notas mais antigas primeiro.
- O leitor de QR code pela câmera funciona no Chrome/Edge (Android e computador). No iPhone o cliente
  digita os 44 números da chave impressos no cupom.
- **LGPD**: a política está em `privacidade.html`; preencha o e-mail do encarregado e peça a um advogado para revisar.

## Testes
```
cd testes && npm install && npm test      # leitura dos XMLs (Node)
bash testes/testar-banco.sh               # banco, numa PostgreSQL 16 local
```
Os XMLs em `testes/xml/` são **fictícios**, gerados por `gerar-xml-teste.mjs`.
