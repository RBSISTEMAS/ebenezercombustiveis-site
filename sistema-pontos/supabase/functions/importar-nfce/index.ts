// Edge Function: recebe o XML de uma NFC-e (ou de um cancelamento) e registra os pontos.
// Chamada pelo programa enviar-xml.ps1 no computador do posto.
// Deploy: supabase functions deploy importar-nfce --no-verify-jwt
// Segredo: supabase secrets set IMPORT_TOKEN=<token longo e aleatório>
import { createClient } from 'npm:@supabase/supabase-js@2';
import { XMLParser } from 'npm:fast-xml-parser@4.5.0';
import { lerDocumento, ErroNota, OPCOES_XML } from '../_shared/nfce.mjs';

const TOKEN = Deno.env.get('IMPORT_TOKEN') ?? '';
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false }
});
const MAX_BYTES = 2 * 1024 * 1024;

const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

function tokenConfere(recebido: string | null): boolean {
  if (!TOKEN || !recebido || recebido.length !== TOKEN.length) return false;
  let dif = 0;
  for (let i = 0; i < TOKEN.length; i++) dif |= TOKEN.charCodeAt(i) ^ recebido.charCodeAt(i);
  return dif === 0;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { erro: 'Use POST.' });
  if (!TOKEN) return json(500, { erro: 'IMPORT_TOKEN não configurado.' });
  if (!tokenConfere(req.headers.get('x-token-importacao'))) return json(401, { erro: 'Token inválido.' });

  const xml = await req.text();
  if (xml.length > MAX_BYTES) return json(413, { erro: 'Arquivo grande demais.' });

  let doc;
  try {
    doc = lerDocumento(xml, new XMLParser(OPCOES_XML));
  } catch (e) {
    if (e instanceof ErroNota) return json(422, { erro: e.message, codigo: e.codigo });
    throw e;
  }

  if (doc.tipo === 'cancelamento') {
    const { data, error } = await db.rpc('cancelar_nota', { p_chave: doc.chave, p_cnpj: doc.cnpj_emitente });
    if (error) return json(500, { erro: error.message });
    return json(data === 'cnpj_de_outro_posto' ? 422 : 200, { resultado: data, chave: doc.chave });
  }

  const nota = doc.nota!;
  const { data, error } = await db.rpc('registrar_nota', { p: nota });
  if (error) return json(500, { erro: error.message });
  return json(data === 'cnpj_de_outro_posto' ? 422 : 200, {
    resultado: data,
    chave: nota.chave,
    com_cpf: Boolean(nota.cpf),
    litros: nota.litros
  });
});
