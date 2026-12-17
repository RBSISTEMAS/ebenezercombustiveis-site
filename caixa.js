import { api, modoDemo, cpfValido, soDigitos, formatarCpf, mensagem, fmt, fmtData } from './api.js';

const $ = (s) => document.querySelector(s);
const mostrar = (nome) => ['entrar', 'caixa'].forEach((t) => { $(`[data-tela="${t}"]`).hidden = t !== nome; });
const msg = (texto, tipo = 'info') => { const m = $('[data-msg]'); m.textContent = texto; m.className = 'mensagem mensagem--' + tipo; m.hidden = !texto; };
const ocupado = (form, sim) => form.querySelectorAll('button, input').forEach((el) => { el.disabled = sim; });
if (modoDemo) document.querySelectorAll('[data-demo]').forEach((el) => { el.hidden = false; });

let eu = null, cpfAtual = null;

async function iniciar() {
  const sessao = await api.sessao();
  eu = sessao ? await api.caixaEu() : null;
  if (!eu) {
    if (sessao) { msg('Este usuário não tem acesso ao caixa.', 'erro'); await api.sair(); }
    $('[data-usuario]').textContent = '';
    return mostrar('entrar');
  }
  $('[data-usuario]').textContent = `${eu.nome} · ${eu.papel}`;
  $('[data-credito]').hidden = eu.papel !== 'gerente';
  $('[data-simulador]').hidden = !modoDemo;
  mostrar('caixa');
}

async function carregarCliente(cpf) {
  const d = await api.caixaConsultar(cpf);
  cpfAtual = d.cpf;
  $('[data-cliente]').hidden = false;
  $('[data-cliente-cpf]').textContent = formatarCpf(d.cpf);
  $('[data-cliente-saldo]').textContent = fmt(d.saldo);
  $('[data-cliente-login]').textContent = 'pontos · ' + (d.tem_login ? 'cliente com cadastro no site' : 'ainda sem cadastro no site');

  const ul = $('[data-premios]'); ul.replaceChildren();
  for (const p of eu.premios) {
    const li = document.createElement('li');
    li.innerHTML = '<span><b></b><small></small></span><button class="btn btn--laranja" type="button">Resgatar</button>';
    li.querySelector('b').textContent = p.nome;
    li.querySelector('small').textContent = fmt(p.custo) + ' pontos';
    const b = li.querySelector('button');
    b.disabled = d.saldo < p.custo;
    if (b.disabled) b.title = 'Saldo insuficiente';
    b.addEventListener('click', () => resgatar(p));
    ul.append(li);
  }

  const ex = $('[data-extrato]'); ex.replaceChildren();
  const itens = [
    ...(d.notas || []).map((n) => ({ q: n.emitida_em, t: `Abastecimento · ${Number(n.litros).toLocaleString('pt-BR')} L${n.cancelada ? ' (cancelada)' : ''}`, p: n.cancelada ? 0 : n.pontos })),
    ...(d.ajustes || []).map((a) => ({ q: a.criado_em, t: (a.tipo === 'resgate' ? 'Resgate · ' : 'Crédito · ') + a.motivo, p: a.pontos }))
  ].sort((a, b) => String(b.q).localeCompare(String(a.q)));
  for (const i of itens) {
    const li = document.createElement('li');
    li.innerHTML = '<span><b></b><small></small></span><em></em>';
    li.querySelector('b').textContent = i.t; li.querySelector('small').textContent = fmtData(i.q);
    const em = li.querySelector('em');
    if (i.p < 0) { em.textContent = '−' + fmt(-i.p); em.className = 'neg'; } else em.textContent = '+' + fmt(i.p);
    ex.append(li);
  }
  $('[data-extrato-vazio]').hidden = itens.length > 0;
}

async function resgatar(p) {
  if (!confirm(`Confirmar resgate de "${p.nome}" (${fmt(p.custo)} pontos) para o CPF ${formatarCpf(cpfAtual)}?`)) return;
  try {
    const r = await api.caixaResgatar(cpfAtual, p.id);
    if (r.ok) { await carregarCliente(cpfAtual); msg(`Resgate feito: ${r.premio}. Novo saldo: ${fmt(r.saldo)} pontos. Entregue o prêmio ao cliente.`, 'ok'); }
    else msg(mensagem(r.motivo), 'erro');
  } catch (err) { msg(mensagem(err.message), 'erro'); }
}

$('[data-form-login]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget; ocupado(f, true);
  try { await api.entrarSenha($('#email').value.trim(), $('#senha').value); msg(''); await iniciar(); }
  catch (err) { msg(err.message, 'erro'); }
  ocupado(f, false);
});

$('[data-form-cpf]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget;
  const cpf = soDigitos($('#cpf').value);
  if (!cpfValido(cpf)) return msg(mensagem('cpf_invalido'), 'erro');
  ocupado(f, true);
  try { await carregarCliente(cpf); msg(''); } catch (err) { msg(mensagem(err.message), 'erro'); }
  ocupado(f, false);
});

$('[data-form-credito]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget;
  const pontos = parseInt($('#pontos').value, 10), motivo = $('#motivo').value;
  if (!confirm(`Creditar ${fmt(pontos)} pontos para ${formatarCpf(cpfAtual)}?`)) return;
  ocupado(f, true);
  try { const r = await api.caixaCreditar(cpfAtual, pontos, motivo); f.reset(); await carregarCliente(cpfAtual); msg(`Crédito feito. Novo saldo: ${fmt(r.saldo)} pontos.`, 'ok'); }
  catch (err) { msg(mensagem(err.message), 'erro'); }
  ocupado(f, false);
});

$('[data-form-simular]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget; ocupado(f, true);
  try {
    const n = await api.simularNota($('#sim-cpf').value.trim() || null, $('#sim-litros').value);
    const el = $('[data-sim-chave]'); el.hidden = false;
    el.textContent = `Nota gerada: ${n.litros.toLocaleString('pt-BR')} L = ${fmt(n.pontos)} pontos` + (n.cpf ? '.' : `, sem CPF. Chave para adicionar na área do cliente: ${n.chave}`);
    if (n.cpf && n.cpf === cpfAtual) await carregarCliente(cpfAtual);
  } catch (err) { msg(mensagem(err.message), 'erro'); }
  ocupado(f, false);
});
$('[data-zerar]').addEventListener('click', async () => {
  if (!confirm('Apagar todos os dados da demonstração neste navegador?')) return;
  await api.zerar(); location.reload();
});
$('[data-sair]').addEventListener('click', async () => { await api.sair(); $('[data-cliente]').hidden = true; await iniciar(); });

iniciar().catch((err) => { msg('Erro ao carregar: ' + err.message, 'erro'); mostrar('entrar'); });
