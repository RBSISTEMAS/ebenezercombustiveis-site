// Edge Function pública: GET ?cpf=00000000000 -> { "saldo": 123 }
// Usada pela página "Consulte seu saldo" do site.
// Deploy: supabase functions deploy saldo --no-verify-jwt
// Opcional: supabase secrets set SITE_ORIGEM=https://renansilllva256-gif.github.io
import { createClient } from 'npm:@supabase/supabase-js@2';
import { cpfValido } from '../_shared/nfce.mjs';

const ORIGEM = Deno.env.get('SITE_ORIGEM') ?? '*';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false }
});
const cabecalhos = {
  'access-control-allow-origin': ORIGEM,
  'access-control-allow-methods': 'GET, OPTIONS',
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store'
};
const json = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: cabecalhos });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cabecalhos });
  if (req.method !== 'GET') return json(405, { erro: 'Use GET.' });
  const cpf = (new URL(req.url).searchParams.get('cpf') ?? '').replace(/\D/g, '');
  if (!cpfValido(cpf)) return json(400, { erro: 'CPF inválido.' });

  const { data, error } = await db.rpc('consultar_saldo', { p_cpf: cpf });
  if (error) return json(500, { erro: 'Falha na consulta.' });
  if (data === null) return json(404, { erro: 'Nenhum ponto encontrado para este CPF.' });
  return json(200, { saldo: data });
});
