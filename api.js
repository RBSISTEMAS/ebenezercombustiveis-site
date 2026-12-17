// Camada de dados das páginas "Área do cliente" e "Caixa".
// Com Supabase configurado usa o banco real; sem ele, MODO DEMONSTRAÇÃO
// (dados fictícios guardados só neste navegador, começando zerados).
const CFG = window.EBENEZER_CONFIG || {};
export const modoDemo = !(CFG.supabaseUrl && CFG.supabaseAnonKey);
// Cada página tem a sua sessão: entrar no caixa não entra na área do cliente e vice-versa.
const PAPEL = document.documentElement.dataset.papel === 'caixa' ? 'caixa' : 'cliente';

export const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
export function cpfValido(cpf) {
  const c = soDigitos(cpf);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += +b[i] * (b.length + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(c.slice(0, 9)) === +c[9] && dv(c.slice(0, 10)) === +c[10];
}
export function chaveValida(chave) {
  const c = soDigitos(chave);
  if (c.length !== 44) return false;
  let s = 0, p = 2;
  for (let i = 42; i >= 0; i--) { s += +c[i] * p; p = p === 9 ? 2 : p + 1; }
  const r = s % 11; return (r < 2 ? 0 : 11 - r) === +c[43];
}
// Acha a chave de acesso em qualquer texto: o próprio número, ou a URL do QR code (…?p=CHAVE|2|1|…)
export function extrairChave(texto) {
  const t = String(texto ?? '');
  const grupos = t.replace(/\s+/g, '').match(/\d{44}/g) || [];
  for (const g of grupos) if (chaveValida(g)) return g;
  const d = soDigitos(t);
  return d.length === 44 && chaveValida(d) ? d : null;
}
export const formatarCpf = (c) => soDigitos(c).replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
export const mascararCpf = (c) => { const d = soDigitos(c); return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`; };

/* ------------------------- Supabase (real) ------------------------- */
let _sb;
async function sb() {
  if (!_sb) {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2.45.4');
    _sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, storageKey: 'ebenezer-' + PAPEL } });
  }
  return _sb;
}
async function rpc(nome, args) {
  const { data, error } = await (await sb()).rpc(nome, args);
  if (error) throw new Error(error.message);
  return data;
}
const real = {
  async sessao() { const { data } = await (await sb()).auth.getSession(); return data.session ? { email: data.session.user.email } : null; },
  async enviarCodigo(email) { const { error } = await (await sb()).auth.signInWithOtp({ email, options: { shouldCreateUser: true } }); if (error) throw new Error(error.message); },
  async confirmarCodigo(email, codigo) { const { error } = await (await sb()).auth.verifyOtp({ email, token: codigo, type: 'email' }); if (error) throw new Error('Código inválido ou vencido.'); },
  async entrarSenha(email, senha) { const { error } = await (await sb()).auth.signInWithPassword({ email, password: senha }); if (error) throw new Error('E-mail ou senha incorretos.'); },
  async sair() { await (await sb()).auth.signOut(); },
  meuCadastro: () => rpc('meu_cadastro'),
  vincularCpf: (cpf, chave) => rpc('vincular_cpf', { p_cpf: cpf, p_chave: chave }),
  reivindicarNota: (chave) => rpc('reivindicar_nota', { p_chave: chave }),
  caixaEu: () => rpc('caixa_eu'),
  caixaConsultar: (cpf) => rpc('caixa_consultar', { p_cpf: cpf }),
  caixaResgatar: (cpf, premio) => rpc('caixa_resgatar', { p_cpf: cpf, p_premio: premio }),
  caixaCreditar: (cpf, pontos, motivo) => rpc('caixa_creditar', { p_cpf: cpf, p_pontos: pontos, p_motivo: motivo })
};

/* --------------------- Demonstração (navegador) --------------------- */
const CHAVE_LS = 'ebenezer-demo-v1';
const carregar = () => { try { return JSON.parse(localStorage.getItem(CHAVE_LS)) || null; } catch { return null; } };
const vazio = () => ({ sessoes: {}, codigos: {}, clientes: {}, notas: [], ajustes: [], seq: 1 });
let D = carregar() || vazio();
D.sessoes = D.sessoes || {};
const S = () => D.sessoes[PAPEL] || null;
const salvar = () => localStorage.setItem(CHAVE_LS, JSON.stringify(D));
const espera = () => new Promise((r) => setTimeout(r, 250));
const saldoDe = (cpf) => Math.max(0,
  D.notas.filter((n) => n.cpf === cpf && !n.cancelada).reduce((s, n) => s + n.pontos, 0) +
  D.ajustes.filter((a) => a.cpf === cpf).reduce((s, a) => s + a.pontos, 0));
const extrato = (cpf) => ({
  saldo: saldoDe(cpf),
  notas: D.notas.filter((n) => n.cpf === cpf).slice(-10).reverse(),
  ajustes: D.ajustes.filter((a) => a.cpf === cpf).slice(-10).reverse()
});
function gerarChave(nNF) {
  const base = '23' + new Date().toISOString().slice(2, 4) + new Date().toISOString().slice(5, 7) +
    '53364887000163' + '65' + '001' + String(nNF).padStart(9, '0') + '1' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
  for (let dv = 0; dv <= 9; dv++) if (chaveValida(base + dv)) return base + dv;
}
const FUNC_DEMO = { nome: 'Gerente (demonstração)', papel: 'gerente' };
const demo = {
  async sessao() { return S() ? { email: S().email } : null; },
  async enviarCodigo(email) { await espera(); D.codigos[email] = true; salvar(); },
  async confirmarCodigo(email, codigo) {
    await espera();
    if (!D.codigos[email] || !/^\d{6}$/.test(codigo)) throw new Error('Código inválido ou vencido.');
    D.sessoes[PAPEL] = { email }; salvar();
  },
  async entrarSenha(email, senha) { await espera(); if (!email || !senha) throw new Error('E-mail ou senha incorretos.'); D.sessoes[PAPEL] = { email, caixa: true }; salvar(); },
  async sair() { delete D.sessoes[PAPEL]; salvar(); },
  async meuCadastro() {
    await espera();
    if (!S()) throw new Error('nao_autenticado');
    const cpf = D.clientes[S().email];
    return cpf ? { vinculado: true, cpf: mascararCpf(cpf), ...extrato(cpf) } : { vinculado: false };
  },
  async vincularCpf(cpf) {
    await espera();
    const c = soDigitos(cpf);
    if (D.clientes[S().email]) return 'ja_vinculado';
    if (!cpfValido(c)) return 'cpf_invalido';
    if (Object.values(D.clientes).includes(c)) return 'cpf_ja_cadastrado';
    D.clientes[S().email] = c; salvar(); return 'vinculado';
  },
  async reivindicarNota(chave) {
    await espera();
    const cpf = D.clientes[S()?.email];
    if (!cpf) return { resultado: 'sem_cadastro' };
    const n = D.notas.find((x) => x.chave === chave);
    if (!n) return { resultado: 'nao_encontrada' };
    if (n.cancelada) return { resultado: 'cancelada' };
    if (n.cpf === cpf) return { resultado: 'ja_sua' };
    if (n.cpf) return { resultado: 'ja_tem_dono' };
    n.cpf = cpf; salvar(); return { resultado: 'reivindicada', pontos: n.pontos };
  },
  async caixaEu() { await espera(); return S()?.caixa ? { ...FUNC_DEMO, premios: CFG.premios || [] } : null; },
  async caixaConsultar(cpf) {
    await espera();
    const c = soDigitos(cpf); if (!cpfValido(c)) throw new Error('cpf_invalido');
    return { cpf: c, tem_login: Object.values(D.clientes).includes(c), ...extrato(c) };
  },
  async caixaResgatar(cpf, premioId) {
    await espera();
    const c = soDigitos(cpf); const p = (CFG.premios || []).find((x) => x.id === premioId);
    if (!p) return { ok: false, motivo: 'premio_invalido' };
    const s = saldoDe(c);
    if (s < p.custo) return { ok: false, motivo: 'saldo_insuficiente', saldo: s, custo: p.custo };
    D.ajustes.push({ cpf: c, pontos: -p.custo, tipo: 'resgate', motivo: p.nome, criado_em: new Date().toISOString() }); salvar();
    return { ok: true, premio: p.nome, saldo: s - p.custo };
  },
  async caixaCreditar(cpf, pontos, motivo) {
    await espera();
    const c = soDigitos(cpf);
    if (!cpfValido(c)) throw new Error('cpf_invalido');
    if (!(pontos > 0)) throw new Error('pontos_invalidos');
    if (String(motivo || '').trim().length < 3) throw new Error('motivo_obrigatorio');
    D.ajustes.push({ cpf: c, pontos, tipo: 'credito', motivo: motivo.trim(), criado_em: new Date().toISOString() }); salvar();
    return { ok: true, saldo: saldoDe(c) };
  },
  // Só na demonstração: simula a chegada do XML de um abastecimento.
  async simularNota(cpf, litros) {
    await espera();
    const c = cpf ? soDigitos(cpf) : null;
    if (c && !cpfValido(c)) throw new Error('cpf_invalido');
    const l = Math.round(Number(litros) * 1000) / 1000;
    if (!(l > 0)) throw new Error('litros_invalidos');
    const n = { chave: gerarChave(D.seq++), cpf: c, litros: l, pontos: Math.floor(l * (CFG.pontosPorLitro || 1)), cancelada: false, emitida_em: new Date().toISOString() };
    D.notas.push(n); salvar(); return n;
  },
  async zerar() { D = vazio(); salvar(); }
};

export const api = modoDemo ? demo : real;

export const MENSAGENS = {
  cpf_invalido: 'CPF inválido. Confira os 11 números.',
  cpf_ja_cadastrado: 'Este CPF já está ligado a outra conta. Procure o caixa do posto.',
  nota_nao_confere: 'Não encontramos uma nota recente com este CPF e essa chave. Use o cupom de um abastecimento em que você pediu CPF na nota (pode levar até 1 hora para a nota chegar).',
  ja_vinculado: 'Sua conta já está ligada a um CPF.',
  nao_encontrada: 'Nota ainda não encontrada. As notas chegam ao sistema em até 1 hora; tente de novo mais tarde.',
  cancelada: 'Esta nota foi cancelada e não gera pontos.',
  ja_sua: 'Esta nota já está na sua conta.',
  ja_tem_dono: 'Esta nota já foi usada por outro CPF.',
  fora_do_prazo: 'O prazo para adicionar esta nota já passou.',
  sem_cadastro: 'Ligue seu CPF à conta antes de adicionar notas.',
  saldo_insuficiente: 'Saldo insuficiente para este prêmio.',
  premio_invalido: 'Prêmio indisponível.',
  sem_permissao: 'Seu usuário não tem permissão para esta ação.',
  motivo_obrigatorio: 'Informe o motivo do crédito.',
  pontos_invalidos: 'Informe uma quantidade de pontos válida.',
  litros_invalidos: 'Informe os litros.'
};
export const mensagem = (codigo) => MENSAGENS[String(codigo).replace(/^.*?(\w+)$/, '$1')] || String(codigo);
export const fmt = (n) => Math.floor(Number(n) || 0).toLocaleString('pt-BR');
export const fmtData = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
