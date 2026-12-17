import { api, modoDemo, extrairChave, cpfValido, soDigitos, mensagem, fmt, fmtData } from './api.js';
import { leitorDisponivel, lerQr } from './qr.js';

const $ = (s) => document.querySelector(s);
const telas = ['entrar', 'vincular', 'conta'];
const mostrar = (nome) => telas.forEach((t) => { $(`[data-tela="${t}"]`).hidden = t !== nome; });
const msg = (texto, tipo = 'info') => { const m = $('[data-msg]'); m.textContent = texto; m.className = 'mensagem mensagem--' + tipo; m.hidden = !texto; };
const ocupado = (form, sim) => form.querySelectorAll('button, input').forEach((el) => { el.disabled = sim; });

if (modoDemo) document.querySelectorAll('[data-demo]').forEach((el) => { el.hidden = false; });

async function atualizar() {
  msg('');
  const sessao = await api.sessao();
  if (!sessao) return mostrar('entrar');
  const dados = await api.meuCadastro();
  if (!dados.vinculado) return mostrar('vincular');
  $('[data-saldo]').textContent = fmt(dados.saldo);
  $('[data-cpf]').textContent = dados.cpf;
  const lista = $('[data-extrato]'); lista.replaceChildren();
  const itens = [
    ...(dados.notas || []).map((n) => ({ quando: n.emitida_em, texto: `Abastecimento · ${Number(n.litros).toLocaleString('pt-BR')} L${n.cancelada ? ' (nota cancelada)' : ''}`, pontos: n.cancelada ? 0 : n.pontos })),
    ...(dados.ajustes || []).map((a) => ({ quando: a.criado_em, texto: (a.tipo === 'resgate' ? 'Resgate · ' : 'Crédito · ') + a.motivo, pontos: a.pontos }))
  ].sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  for (const i of itens) {
    const li = document.createElement('li');
    li.innerHTML = '<span><b></b><small></small></span><em></em>';
    li.querySelector('b').textContent = i.texto;
    li.querySelector('small').textContent = fmtData(i.quando);
    const em = li.querySelector('em');
    if (i.pontos < 0) { em.textContent = '−' + fmt(-i.pontos); em.className = 'neg'; }
    else em.textContent = '+' + fmt(i.pontos);
    lista.append(li);
  }
  $('[data-extrato-vazio]').hidden = itens.length > 0;
  mostrar('conta');
}

let emailAtual = '';
$('[data-form-email]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget;
  emailAtual = $('#email').value.trim();
  ocupado(f, true);
  try {
    await api.enviarCodigo(emailAtual);
    $('[data-email-enviado]').textContent = emailAtual;
    f.hidden = true; $('[data-form-codigo]').hidden = false; $('#codigo').focus(); msg('');
  } catch (err) { msg('Não foi possível enviar o código: ' + err.message, 'erro'); }
  ocupado(f, false);
});
$('[data-trocar-email]').addEventListener('click', () => { $('[data-form-codigo]').hidden = true; $('[data-form-email]').hidden = false; });
$('[data-form-codigo]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget; ocupado(f, true);
  try { await api.confirmarCodigo(emailAtual, soDigitos($('#codigo').value)); await atualizar(); }
  catch (err) { msg(err.message, 'erro'); }
  ocupado(f, false);
});

$('[data-form-vincular]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget;
  const cpf = soDigitos($('#cpf').value);
  if (!cpfValido(cpf)) return msg(mensagem('cpf_invalido'), 'erro');
  const chave = extrairChave($('#chave-vinculo').value);
  if (!chave && !modoDemo) return msg('Chave de acesso inválida. Confira os 44 números ou leia o QR code.', 'erro');
  ocupado(f, true);
  try {
    const r = await api.vincularCpf(cpf, chave);
    if (r === 'vinculado') await atualizar(); else msg(mensagem(r), 'erro');
  } catch (err) { msg(mensagem(err.message), 'erro'); }
  ocupado(f, false);
});

$('[data-form-nota]').addEventListener('submit', async (e) => {
  e.preventDefault(); const f = e.currentTarget;
  const chave = extrairChave($('#chave-nota').value);
  if (!chave) return msg('Chave de acesso inválida. Confira os 44 números ou leia o QR code.', 'erro');
  ocupado(f, true);
  try {
    const r = await api.reivindicarNota(chave);
    if (r.resultado === 'reivindicada') { $('#chave-nota').value = ''; await atualizar(); msg(`Nota adicionada: +${fmt(r.pontos)} pontos.`, 'ok'); }
    else msg(mensagem(r.resultado), 'erro');
  } catch (err) { msg(mensagem(err.message), 'erro'); }
  ocupado(f, false);
});

$('[data-sair]').addEventListener('click', async () => { await api.sair(); mostrar('entrar'); $('[data-form-codigo]').hidden = true; $('[data-form-email]').hidden = false; });

if (leitorDisponivel()) {
  document.querySelectorAll('[data-ler-qr]').forEach((b) => {
    b.hidden = false;
    b.addEventListener('click', () => {
      const alvo = b.dataset.lerQr;
      lerQr($(`[data-video="${alvo}"]`), {
        aoLer: (texto) => {
          const k = extrairChave(texto);
          if (k) { $('#' + alvo).value = k; msg('QR code lido.', 'ok'); } else msg('Este QR code não é de uma NFC-e.', 'erro');
        },
        aoErro: () => msg('Não foi possível abrir a câmera. Digite a chave do cupom.', 'erro')
      });
    });
  });
}

atualizar().catch((err) => { msg('Erro ao carregar: ' + err.message, 'erro'); mostrar('entrar'); });
