/* ============================================================
   CONFIGURAÇÃO DO PROGRAMA — altere aqui
   ============================================================ */
const CONFIG = {
  // Pontos por litro abastecido (qualquer combustível). Ainda a definir.
  pontosPorLitro: 1,

  // Prêmios e custo em pontos. Valores de exemplo.
  premios: [
    { nome: 'Café na conveniência', custo: 54 },
    { nome: 'Lavagem simples', custo: 216 },
    { nome: 'Desconto na troca de óleo', custo: 540 },
    { nome: 'Lavagem completa', custo: 648 }
  ],

  // Endereço da função "saldo" do Supabase (veja sistema-pontos/LEIA-ME.md), ex.:
  // 'https://SEU-PROJETO.supabase.co/functions/v1/saldo'
  // Enquanto estiver vazio, a consulta mostra um saldo de DEMONSTRAÇÃO.
  apiSaldo: ''
};
/* ============================================================ */

function cpfValido(c) {
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (base) => {
    let soma = 0;
    for (let i = 0; i < base.length; i++) soma += Number(base[i]) * (base.length + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(c.slice(0, 9)) === Number(c[9]) && dv(c.slice(0, 10)) === Number(c[10]);
}

const fmt = (n) => Math.floor(n).toLocaleString('pt-BR');
const ppl = Number(CONFIG.pontosPorLitro);

document.addEventListener('DOMContentLoaded', () => {
  // Regra no texto
  document.querySelectorAll('[data-ppl]').forEach((el) => { el.textContent = ppl.toLocaleString('pt-BR'); });
  document.querySelectorAll('[data-ppl-label]').forEach((el) => { el.textContent = ppl === 1 ? 'ponto' : 'pontos'; });

  // Tela do app no celular (exemplo)
  let saldoApp = 0;
  document.querySelectorAll('[data-app-pts]').forEach((el) => {
    const pts = Math.floor(Number(el.dataset.appPts) * ppl);
    saldoApp += pts;
    el.textContent = '+' + fmt(pts);
  });
  const meta = CONFIG.premios[1] ? CONFIG.premios[1].custo : saldoApp;
  document.querySelector('[data-app-saldo]').textContent = fmt(saldoApp);
  document.querySelector('[data-app-faltam]').textContent = fmt(Math.max(meta - saldoApp, 0));
  document.querySelector('[data-app-barra]').style.width = Math.min(100, Math.round((saldoApp / Math.max(meta, 1)) * 100)) + '%';

  // Prêmios
  const icone = '<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="8" width="18" height="13" rx="1"/><path d="M12 8v13M3 12h18M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>';
  const lista = document.querySelector('[data-premios]');
  CONFIG.premios.forEach((p) => {
    const card = document.createElement('article');
    card.className = 'card premio';
    card.innerHTML = '<span class="icone">' + icone + '</span><h3></h3><strong></strong>';
    card.querySelector('h3').textContent = p.nome;
    card.querySelector('strong').textContent = fmt(p.custo) + ' pts';
    lista.appendChild(card);
  });

  // Simulador
  const litros = document.getElementById('litros');
  const atualizar = () => {
    const v = parseFloat(String(litros.value).replace(',', '.'));
    const l = isFinite(v) && v > 0 ? v : 0;
    document.querySelectorAll('[data-sim]').forEach((el) => {
      el.textContent = fmt(l * ppl * Number(el.dataset.sim));
    });
  };
  litros.addEventListener('input', atualizar);
  atualizar();

  // Menu no celular
  const btn = document.querySelector('.menu-btn');
  const menu = document.getElementById('menu');
  btn.addEventListener('click', () => {
    const aberto = menu.classList.toggle('aberto');
    btn.setAttribute('aria-expanded', String(aberto));
    btn.setAttribute('aria-label', aberto ? 'Fechar menu' : 'Abrir menu');
  });
  menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => {
    menu.classList.remove('aberto');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Abrir menu');
  }));

  // Consulta de saldo
  const form = document.querySelector('.saldo__form');
  const doc = document.getElementById('doc');
  const res = document.querySelector('[data-saldo-res]');
  const erro = document.querySelector('[data-saldo-erro]');
  const mostrarErro = (msg) => { res.hidden = true; erro.textContent = msg; erro.hidden = false; };
  const mostrarSaldo = (rotulo, valor) => {
    erro.hidden = true;
    res.innerHTML = '<span></span><strong></strong>';
    res.querySelector('span').textContent = rotulo;
    res.querySelector('strong').textContent = fmt(valor) + ' pontos';
    res.hidden = false;
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const digitos = doc.value.replace(/\D/g, '');
    if (!cpfValido(digitos)) {
      mostrarErro('CPF inválido. Confira os 11 números.');
      return;
    }
    if (!CONFIG.apiSaldo) {
      mostrarSaldo('Saldo (demonstração)', saldoApp);
      return;
    }
    try {
      const r = await fetch(CONFIG.apiSaldo + '?cpf=' + encodeURIComponent(digitos), { headers: { Accept: 'application/json' } });
      if (r.status === 404) { mostrarErro('Ainda não há pontos para este CPF. Peça CPF na nota no próximo abastecimento.'); return; }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const dados = await r.json();
      if (typeof dados.saldo !== 'number' || !isFinite(dados.saldo)) throw new Error('resposta inválida');
      mostrarSaldo('Seu saldo', dados.saldo);
    } catch (err) {
      mostrarErro('Não foi possível consultar agora. Tente novamente em alguns minutos.');
    }
  });
});
