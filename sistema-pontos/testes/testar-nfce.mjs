// Testa a leitura dos XMLs de teste. Uso: node testes/testar-nfce.mjs [saida.json]
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { XMLParser } from 'fast-xml-parser';
import { lerDocumento, OPCOES_XML, cpfValido, chaveValida } from '../supabase/functions/_shared/nfce.mjs';

const ler = (nome) => {
  const xml = readFileSync(new URL('./xml/' + nome, import.meta.url), 'utf8');
  return lerDocumento(xml, new XMLParser(OPCOES_XML));
};
const falha = (nome, codigo) => assert.throws(() => ler(nome), (e) => e.codigo === codigo, `${nome} deveria falhar com ${codigo}`);

assert.ok(cpfValido('529.982.247-25')); assert.ok(cpfValido('00000000191'));
assert.ok(!cpfValido('12345678900')); assert.ok(!cpfValido('11111111111'));

const a = ler('autorizada-com-cpf.xml');
assert.equal(a.tipo, 'nota'); assert.equal(a.nota.cpf, '52998224725');
assert.equal(a.nota.litros, 40.523, 'só a gasolina conta; o café não');
assert.equal(a.nota.itens.length, 1); assert.ok(chaveValida(a.nota.chave));
assert.equal(a.nota.cnpj_emitente, '53364887000163'); assert.equal(a.nota.emitida_em, '2026-12-17T11:15:00.000Z');

assert.equal(ler('autorizada-cpf-com-zero.xml').nota.cpf, '00000000191', 'zeros à esquerda preservados');
assert.equal(ler('autorizada-sem-cpf.xml').nota.cpf, null);
assert.equal(ler('so-conveniencia.xml').nota.litros, 0);
const inval = ler('cpf-invalido.xml').nota; assert.equal(inval.cpf, null); assert.equal(inval.cpf_informado_invalido, true);
const c = ler('cancelamento-101.xml'); assert.equal(c.tipo, 'cancelamento'); assert.equal(c.chave, a.nota.chave);
assert.equal(ler('outro-posto.xml').nota.cnpj_emitente, '11222333000181', 'o banco é que recusa outro CNPJ');

falha('homologacao.xml', 'homologacao');
falha('sem-protocolo.xml', 'sem_protocolo');
falha('nao-autorizada.xml', 'nao_autorizada');
falha('chave-adulterada.xml', 'chave_invalida');
assert.throws(() => lerDocumento('não é xml', new XMLParser(OPCOES_XML)), (e) => e.codigo === 'nao_xml');

if (process.argv[2]) {
  const docs = ['autorizada-com-cpf.xml', 'autorizada-cpf-com-zero.xml', 'autorizada-sem-cpf.xml', 'so-conveniencia.xml', 'outro-posto.xml', 'cancelamento-101.xml']
    .map((n) => ({ arquivo: n, ...ler(n) }));
  writeFileSync(process.argv[2], JSON.stringify(docs));
}
console.log('nfce: todos os testes passaram');
