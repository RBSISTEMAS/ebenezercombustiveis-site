// Leitura de XML de NFC-e (modelo 65) e NF-e (modelo 55), layout 4.00.
// Puro JavaScript: roda no Deno (Supabase Edge Functions) e no Node (testes).
// O parser XML é injetado (fast-xml-parser) para o mesmo código servir aos dois.

// Opções do fast-xml-parser. parseTagValue:false mantém tudo como texto:
// sem isso, CPFs e chaves que começam com zero perderiam os zeros.
export const OPCOES_XML = {
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (nome) => nome === 'det'
};

const so_digitos = (v) => String(v ?? '').replace(/\D/g, '');

export function cpfValido(cpf) {
  const c = so_digitos(cpf);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(c.slice(0, 9)) === Number(c[9]) && dv(c.slice(0, 10)) === Number(c[10]);
}

// Dígito verificador da chave de acesso (módulo 11, pesos 2..9 da direita).
export function chaveValida(chave) {
  const c = so_digitos(chave);
  if (c.length !== 44) return false;
  let soma = 0, peso = 2;
  for (let i = 42; i >= 0; i--) {
    soma += Number(c[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  const dv = r < 2 ? 0 : 11 - r;
  return dv === Number(c[43]);
}

class ErroNota extends Error {
  constructor(codigo, mensagem) { super(mensagem); this.codigo = codigo; }
}
export { ErroNota };

const exigir = (cond, codigo, msg) => { if (!cond) throw new ErroNota(codigo, msg); };

function numero(v, campo) {
  const n = Number(String(v ?? '').trim());
  exigir(Number.isFinite(n) && n >= 0, 'campo_invalido', `Campo ${campo} inválido: ${v}`);
  return n;
}

/**
 * Lê um XML e devolve:
 *  { tipo: 'nota', nota: {...} }          — nota autorizada (nfeProc com protocolo)
 *  { tipo: 'cancelamento', chave: '...' } — evento de cancelamento homologado
 * Lança ErroNota para qualquer outro documento ou dado inconsistente.
 */
export function lerDocumento(xmlTexto, parser) {
  exigir(typeof xmlTexto === 'string' && xmlTexto.trim().startsWith('<'), 'nao_xml', 'Conteúdo não é XML.');
  let raiz;
  try { raiz = parser.parse(xmlTexto); } catch (e) { throw new ErroNota('xml_malformado', 'XML malformado: ' + e.message); }

  // Evento de cancelamento
  const proc = raiz.procEventoNFe;
  if (proc) {
    const ev = proc.evento?.infEvento;
    const ret = proc.retEvento?.infEvento;
    exigir(ev && ret, 'evento_incompleto', 'Evento sem infEvento/retEvento.');
    exigir(String(ev.tpEvento) === '110111', 'evento_ignorado', `Evento ${ev.tpEvento} não é cancelamento.`);
    exigir(['135', '155'].includes(String(ret.cStat)), 'evento_nao_homologado', `Cancelamento não homologado (cStat ${ret.cStat}).`);
    exigir(String(ev.tpAmb) === '1', 'homologacao', 'Evento de ambiente de homologação (teste).');
    const chave = so_digitos(ev.chNFe);
    exigir(chaveValida(chave), 'chave_invalida', 'Chave de acesso inválida no evento.');
    return { tipo: 'cancelamento', chave, cnpj_emitente: chave.slice(6, 20) };
  }

  // Nota autorizada
  const nfeProc = raiz.nfeProc;
  exigir(nfeProc, 'sem_protocolo', 'XML não é uma nota autorizada (falta nfeProc com protocolo).');
  const inf = nfeProc.NFe?.infNFe;
  const prot = nfeProc.protNFe?.infProt;
  exigir(inf && prot, 'nota_incompleta', 'Nota sem infNFe ou protNFe.');
  exigir(['100', '150'].includes(String(prot.cStat)), 'nao_autorizada', `Nota não autorizada (cStat ${prot.cStat}).`);

  const chave = so_digitos(prot.chNFe || String(inf['@_Id'] ?? '').replace(/^NFe/, ''));
  exigir(chaveValida(chave), 'chave_invalida', 'Chave de acesso inválida.');
  exigir(so_digitos(inf['@_Id']) === chave, 'chave_divergente', 'Chave do protocolo diferente da chave da nota.');

  const ide = inf.ide ?? {};
  const modelo = String(ide.mod);
  exigir(modelo === '65' || modelo === '55', 'modelo_ignorado', `Modelo ${modelo} não suportado.`);
  exigir(String(ide.tpAmb) === '1', 'homologacao', 'Nota de ambiente de homologação (teste).');
  const emitida = new Date(String(ide.dhEmi));
  exigir(!Number.isNaN(emitida.getTime()), 'data_invalida', 'Data de emissão inválida.');

  const cnpj = so_digitos(inf.emit?.CNPJ);
  exigir(cnpj.length === 14, 'cnpj_invalido', 'Nota sem CNPJ do emitente.');
  exigir(chave.slice(6, 20) === cnpj, 'chave_divergente', 'CNPJ da chave diferente do emitente.');

  const cpfBruto = so_digitos(inf.dest?.CPF);
  const cpf = cpfBruto && cpfValido(cpfBruto) ? cpfBruto : null;

  // Só itens com o grupo <comb> são combustível (exigência do layout para
  // produtos com código ANP). Conveniência, lavagem etc. não pontuam.
  const itens = [];
  for (const det of inf.det ?? []) {
    const p = det.prod;
    if (!p || !p.comb) continue;
    itens.push({
      codigo_anp: String(p.comb.cProdANP ?? ''),
      descricao: String(p.xProd ?? p.comb.descANP ?? ''),
      unidade: String(p.uCom ?? ''),
      quantidade: numero(p.qCom, 'qCom'),
      valor: numero(p.vProd, 'vProd')
    });
  }
  const litros = Math.round(itens.reduce((s, i) => s + i.quantidade, 0) * 1000) / 1000;

  return {
    tipo: 'nota',
    nota: {
      chave,
      modelo: Number(modelo),
      cnpj_emitente: cnpj,
      cpf,
      cpf_informado_invalido: Boolean(cpfBruto) && !cpf,
      emitida_em: emitida.toISOString(),
      litros,
      itens
    }
  };
}
