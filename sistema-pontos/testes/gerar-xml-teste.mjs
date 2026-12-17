// Gera XMLs FICTÍCIOS de NFC-e para testes (não são notas reais).
// CPFs usados são números de teste conhecidos, válidos só no dígito verificador.
import { writeFileSync, mkdirSync } from 'node:fs';
import { chaveValida } from '../supabase/functions/_shared/nfce.mjs';

const dir = new URL('./xml/', import.meta.url);
mkdirSync(dir, { recursive: true });

function chave(cnpj, nNF, mod = '65') {
  const base = '23' + '2612' + cnpj + mod + '001' + String(nNF).padStart(9, '0') + '1' + '12345678';
  for (let dv = 0; dv <= 9; dv++) if (chaveValida(base + dv)) return base + dv;
  throw new Error('sem DV');
}

const item = (n, { xProd, uCom, qCom, vProd, anp }) => `
      <det nItem="${n}"><prod><cProd>${n}</cProd><xProd>${xProd}</xProd><NCM>27101259</NCM><CFOP>5656</CFOP>
        <uCom>${uCom}</uCom><qCom>${qCom}</qCom><vUnCom>1.00</vUnCom><vProd>${vProd}</vProd>
        ${anp ? `<comb><cProdANP>${anp}</cProdANP><descANP>${xProd}</descANP><UFCons>CE</UFCons></comb>` : ''}
      </prod></det>`;

function nota({ cnpj = '53364887000163', nNF, cpf, itens, tpAmb = '1', cStat = '100', protocolo = true, ch }) {
  const k = ch ?? chave(cnpj, nNF);
  const nfe = `<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe versao="4.00" Id="NFe${k}">
    <ide><cUF>23</cUF><mod>65</mod><serie>1</serie><nNF>${nNF}</nNF><dhEmi>2026-12-17T08:15:00-03:00</dhEmi><tpAmb>${tpAmb}</tpAmb></ide>
    <emit><CNPJ>${cnpj}</CNPJ><xNome>POSTO TESTE</xNome></emit>
    ${cpf ? `<dest><CPF>${cpf}</CPF></dest>` : ''}
    ${itens.map((it, i) => item(i + 1, it)).join('')}
  </infNFe></NFe>`;
  if (!protocolo) return `<?xml version="1.0" encoding="UTF-8"?>${nfe}`;
  return `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00">${nfe}
  <protNFe versao="4.00"><infProt><tpAmb>${tpAmb}</tpAmb><chNFe>${k}</chNFe><cStat>${cStat}</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe></nfeProc>`;
}

function cancelamento(k, cStat = '135') {
  return `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00">
  <evento versao="1.00"><infEvento Id="ID110111${k}01"><cOrgao>23</cOrgao><tpAmb>1</tpAmb><CNPJ>53364887000163</CNPJ><chNFe>${k}</chNFe><tpEvento>110111</tpEvento></infEvento></evento>
  <retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb><cStat>${cStat}</cStat><chNFe>${k}</chNFe><tpEvento>110111</tpEvento></infEvento></retEvento></procEventoNFe>`;
}

const gasolina = { xProd: 'GASOLINA COMUM', uCom: 'L', qCom: '40.5230', vProd: '255.30', anp: '320102001' };
const etanol = { xProd: 'ETANOL HIDRATADO', uCom: 'L', qCom: '30.0000', vProd: '135.00', anp: '810101001' };
const cafe = { xProd: 'CAFE EXPRESSO', uCom: 'UN', qCom: '2.0000', vProd: '12.00' };

const k1 = chave('53364887000163', 101);
const arquivos = {
  'autorizada-com-cpf.xml': nota({ nNF: 101, cpf: '52998224725', itens: [gasolina, cafe] }),
  'autorizada-cpf-com-zero.xml': nota({ nNF: 102, cpf: '00000000191', itens: [etanol] }),
  'autorizada-sem-cpf.xml': nota({ nNF: 103, itens: [gasolina] }),
  'so-conveniencia.xml': nota({ nNF: 104, cpf: '52998224725', itens: [cafe] }),
  'cancelamento-101.xml': cancelamento(k1),
  'outro-posto.xml': nota({ cnpj: '11222333000181', nNF: 105, cpf: '52998224725', itens: [gasolina] }),
  'homologacao.xml': nota({ nNF: 106, cpf: '52998224725', itens: [gasolina], tpAmb: '2' }),
  'sem-protocolo.xml': nota({ nNF: 107, cpf: '52998224725', itens: [gasolina], protocolo: false }),
  'nao-autorizada.xml': nota({ nNF: 108, cpf: '52998224725', itens: [gasolina], cStat: '302' }),
  'chave-adulterada.xml': nota({ nNF: 109, cpf: '52998224725', itens: [gasolina], ch: k1.slice(0, 43) + ((Number(k1[43]) + 1) % 10) }),
  'cpf-invalido.xml': nota({ nNF: 110, cpf: '12345678900', itens: [etanol] })
};
for (const [nome, xml] of Object.entries(arquivos)) writeFileSync(new URL(nome, dir), xml);
console.log(Object.keys(arquivos).length + ' XMLs de teste gerados em testes/xml/');
