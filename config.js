/* ============================================================
   CONFIGURAÇÃO DO PROGRAMA — altere aqui (vale para todas as páginas)
   ============================================================ */
window.EBENEZER_CONFIG = {
  // Pontos por litro abastecido (qualquer combustível). Ainda a definir.
  pontosPorLitro: 1,

  // Prêmios mostrados no site e usados no modo demonstração.
  // Com o Supabase ligado, o caixa usa a tabela "premios" do banco.
  premios: [
    { id: 1, nome: 'Café na conveniência', custo: 54 },
    { id: 2, nome: 'Lavagem simples', custo: 216 },
    { id: 3, nome: 'Desconto na troca de óleo', custo: 540 },
    { id: 4, nome: 'Lavagem completa', custo: 648 }
  ],

  // Supabase (veja sistema-pontos/LEIA-ME.md). Enquanto ficar vazio, o site
  // funciona em MODO DEMONSTRAÇÃO: tudo começa zerado e os dados ficam só
  // neste navegador.
  supabaseUrl: '',
  supabaseAnonKey: ''
};
