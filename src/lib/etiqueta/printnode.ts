// Envio opcional das etiquetas (o mesmo ZPL do TXT) para uma impressora pelo PrintNode (api.printnode.com).
// A chave fica no armazenamento deste navegador. O PrintNode confirma que recebeu; não confirma a impressão física.
import { sha256Hex } from './identidade';

const URL_API = 'https://api.printnode.com';
const LIMITE_ZPL = 15 * 1024 * 1024; // corpo máximo da API: 50 MB; base64 aumenta 33%
const CHAVE_CONFIG = 'etiqueta-simplificada:printnode';

export interface ConfigPrintNode {
  chave: string;
  impressoraId: number | null;
  impressoraNome: string;
}

export class ErroPrintNode extends Error {
  status?: number;
  constructor(m: string, status?: number) {
    super(m);
    this.status = status;
  }
}

const MENSAGENS: Record<number, string> = {
  401: 'Chave da API do PrintNode inválida ou revogada.',
  403: 'Esta chave do PrintNode não tem permissão para esta operação.',
  404: 'Impressora não encontrada no PrintNode. Escolha a impressora de novo.',
  409: 'Este mesmo conteúdo já foi enviado a esta impressora nas últimas 24 horas.',
  413: 'O envio ficou grande demais para o PrintNode.',
  429: 'Muitas requisições ao PrintNode em pouco tempo. Aguarde alguns segundos e tente de novo.',
};

export function carregarConfig(): ConfigPrintNode {
  try {
    const c = JSON.parse(localStorage.getItem(CHAVE_CONFIG) || 'null');
    if (c) return c;
  } catch {
    /* sem configuração */
  }
  return { chave: '', impressoraId: null, impressoraNome: '' };
}
export function salvarConfig(c: ConfigPrintNode) {
  localStorage.setItem(CHAVE_CONFIG, JSON.stringify(c));
}
export function apagarConfig() {
  localStorage.removeItem(CHAVE_CONFIG);
}

async function pedir(chave: string, metodo: string, caminho: string, corpo?: unknown, cab: Record<string, string> = {}) {
  if (!chave.trim()) throw new ErroPrintNode('Informe a chave da API do PrintNode.');
  let resp: Response;
  try {
    resp = await fetch(URL_API + caminho, {
      method: metodo,
      headers: {
        Authorization: 'Basic ' + btoa(chave.trim() + ':'),
        Accept: 'application/json',
        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...cab,
      },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
  } catch (e) {
    throw new ErroPrintNode(`Sem conexão com o PrintNode (${(e as Error).message}). Confira a internet.`);
  }
  const texto = await resp.text();
  if (!resp.ok) {
    let detalhe = '';
    try {
      detalhe = JSON.parse(texto).message || '';
    } catch {
      /* sem detalhe */
    }
    const m = MENSAGENS[resp.status] || `O PrintNode recusou o pedido (HTTP ${resp.status}).`;
    throw new ErroPrintNode(m + (detalhe && ![401, 409].includes(resp.status) ? `\n\nDetalhe: ${detalhe}` : ''), resp.status);
  }
  try {
    return texto.trim() ? JSON.parse(texto) : null;
  } catch {
    throw new ErroPrintNode('Resposta inesperada do PrintNode.');
  }
}

export async function impressoras(chave: string) {
  const lista = ((await pedir(chave, 'GET', '/printers')) || []) as { id: number; name?: string; state?: string; computer?: { name?: string } }[];
  return lista.map((p) => ({ id: p.id, nome: p.name || `Impressora ${p.id}`, computador: p.computer?.name || '', estado: p.state || '' }));
}

function base64Ascii(t: string) {
  let bin = '';
  for (let i = 0; i < t.length; i += 0x8000) bin += t.slice(i, i + 0x8000);
  return btoa(bin);
}

export function dividir(zpls: string[], limite = LIMITE_ZPL) {
  const grupos: number[][] = [];
  let atual: number[] = [], tam = 0;
  zpls.forEach((z, i) => {
    if (atual.length && tam + z.length > limite) {
      grupos.push(atual);
      atual = [];
      tam = 0;
    }
    atual.push(i);
    tam += z.length;
  });
  if (atual.length) grupos.push(atual);
  return grupos;
}

/** Envia em um ou mais trabalhos. Se um falhar, os anteriores já foram aceitos. */
export async function enviar(config: ConfigPrintNode, zpls: string[], titulo: string, forcar = false) {
  const grupos = dividir(zpls);
  const enviados: { grupo: number[]; trabalho: number }[] = [];
  for (let n = 0; n < grupos.length; n++) {
    const conteudo = grupos[n].map((i) => zpls[i]).join('');
    const nome = grupos.length === 1 ? titulo : `${titulo} (${n + 1}/${grupos.length})`;
    // Mesmo conteúdo + mesma impressora = mesma chave: um clique repetido não imprime duas vezes (24 h).
    const idem = forcar ? crypto.randomUUID() : await sha256Hex(`${config.impressoraId}\n${conteudo}`);
    try {
      let r = await pedir(config.chave, 'POST', '/printjobs', {
        printerId: Number(config.impressoraId), title: nome, source: 'Etiqueta Simplificada', qty: 1,
        contentType: 'raw_base64', content: base64Ascii(conteudo),
      }, { 'X-Idempotency-Key': idem });
      if (r && typeof r === 'object') r = r.id;
      if (typeof r !== 'number') throw new ErroPrintNode('O PrintNode não devolveu o número do trabalho de impressão.');
      enviados.push({ grupo: grupos[n], trabalho: r });
    } catch (e) {
      return { enviados, erro: e as ErroPrintNode };
    }
  }
  return { enviados, erro: null as ErroPrintNode | null };
}
