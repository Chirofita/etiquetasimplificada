// TikTok Shop, arquivo "Shipping label + Packing slip" em PDF (A6, 298 × 420 pt): para cada pedido, uma página com a
// etiqueta de envio (J&T) e a página seguinte com a Packing List. Os dois são TEXTO de verdade: o rastreio está nas duas
// páginas e é ele que liga a etiqueta à lista; Order ID, Product Name, SKU (= variação), Seller SKU e Qty vêm da lista.
// Não há OCR nem leitura de código de barras: os dados são exatos.
import { Gray, crop, paste } from './imagem';
import type { PaginaPdf } from './mercadolivre';
import { desenharFaixaDaPagina } from './mercadolivre';
import { TAMANHO } from './tiktok';

type Item = PaginaPdf['itens'][number];
const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
const ehLista = (p: PaginaPdf) => p.itens.some((i) => normal(i[3]) === 'PACKING LIST');
const ehEtiqueta = (p: PaginaPdf) => p.itens.some((i) => normal(i[3]) === 'DESTINATARIO') && p.itens.some((i) => normal(i[3]).startsWith('REMETENTE'));

/** O PDF é o da TikTok Shop: Packing List com "Seller SKU" e etiquetas com DESTINATÁRIO / REMETENTE. */
export function eTiktokPdf(paginas: PaginaPdf[]) {
  const listas = paginas.filter(ehLista);
  return listas.length > 0 && listas.some((p) => p.itens.some((i) => normal(i[3]) === 'SELLER SKU')) && paginas.some(ehEtiqueta);
}

export interface ProdutoTiktok {
  produto: string;
  variacao: string; // a coluna "SKU" da TikTok
  sku: string; // "Seller SKU"
  quantidade: string;
}
export interface PedidoTiktokPdf {
  rastreio: string;
  pedido: string; // Order ID
  destinatario: string;
  chave: string; // chave fiscal (44 dígitos) da etiqueta, se houver
  produtos: ProdutoTiktok[];
  /** Páginas (1 = primeira) da etiqueta e da Packing List. */
  paginaEtiqueta: number;
  paginaLista: number;
}

const RASTREIO = /^\d{10,20}$/;

function lerLista(p: PaginaPdf): { rastreio: string; pedido: string; produtos: ProdutoTiktok[] } | null {
  const it = p.itens;
  const idxRot = it.findIndex((i) => /^TRACKING NUMBER:/.test(normal(i[3])));
  let rastreio = '';
  if (idxRot >= 0) {
    const rot = it[idxRot];
    rastreio = rot[3].replace(/\D/g, '') || it.find((i) => Math.abs(i[1] - rot[1]) < 2 && i !== rot && RASTREIO.test(i[3]))?.[3] || '';
  }
  const pedido = it.map((i) => i[3].match(/^Order ID:\s*(\d{10,25})/i)?.[1]).find(Boolean) ?? '';
  const cab = it.find((i) => normal(i[3]) === 'PRODUCT NAME');
  const col = (nome: string) => it.find((i) => normal(i[3]) === nome && cab && Math.abs(i[1] - cab[1]) < 2)?.[0];
  const xVar = col('SKU'), xSku = col('SELLER SKU'), xQtd = col('QTY');
  if (!rastreio || !cab || xVar === undefined || xSku === undefined || xQtd === undefined) return null;
  const total = it.find((i) => normal(i[3]).startsWith('QTY TOTAL'));
  const piso = total ? total[1] + 3 : -Infinity;
  const corpo = it.filter((i) => i[1] < cab[1] - 1 && i[1] > piso);
  const linhas = corpo.filter((i) => /^\d+$/.test(i[3]) && i[0] >= xQtd - 6).sort((a, b) => b[1] - a[1]);
  const produtos = linhas.map((l, k) => {
    const de = l[1] + 3, ate = k + 1 < linhas.length ? linhas[k + 1][1] + 3 : -Infinity;
    const bloco = corpo.filter((i) => i[1] <= de && i[1] > ate);
    const texto = (x0: number, x1: number) =>
      bloco.filter((i) => i[0] >= x0 - 3 && i[0] < x1 - 3).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((i) => i[3]).join(' ').trim();
    return { produto: texto(cab[0], xVar), variacao: texto(xVar, xSku), sku: texto(xSku, xQtd - 6), quantidade: l[3] };
  });
  return { rastreio, pedido, produtos };
}

function lerEtiqueta(p: PaginaPdf): { rastreio: string; destinatario: string; chave: string } | null {
  const it = p.itens;
  const rot = it.find((i) => normal(i[3]) === 'DESTINATARIO');
  const linhaPedido = it.find((i) => normal(i[3]) === 'PEDIDO:');
  if (!rot || !linhaPedido) return null;
  const rastreio = it.find((i) => Math.abs(i[1] - linhaPedido[1]) < 2 && i !== linhaPedido && RASTREIO.test(i[3]))?.[3] ?? '';
  const nome = it.filter((i) => i[1] < rot[1] - 1 && i[0] < p.largura * 0.5).sort((a, b) => b[1] - a[1])[0]?.[3] ?? '';
  const chave = it.find((i) => /^\d{44}$/.test(i[3]))?.[3] ?? '';
  return rastreio ? { rastreio, destinatario: nome, chave } : null;
}

/** Pedidos do PDF: cada etiqueta é ligada à Packing List de mesmo rastreio (em qualquer ordem das páginas).
 * `semPar` conta etiquetas sem lista e listas sem etiqueta (o rastreio não está nas duas). */
export function pedidosTiktokDasPaginas(paginas: PaginaPdf[]): { pedidos: PedidoTiktokPdf[]; semPar: number; ilegiveis: number } {
  const listas = new Map<string, { pedido: string; produtos: ProdutoTiktok[]; pagina: number }>();
  const etiquetas: { rastreio: string; destinatario: string; chave: string; pagina: number }[] = [];
  let ilegiveis = 0;
  paginas.forEach((p, n) => {
    if (ehLista(p)) {
      const l = lerLista(p);
      if (!l || !l.produtos.length) ilegiveis++;
      else if (listas.has(l.rastreio)) ilegiveis++;
      else listas.set(l.rastreio, { pedido: l.pedido, produtos: l.produtos, pagina: n + 1 });
    } else if (ehEtiqueta(p)) {
      const e = lerEtiqueta(p);
      if (e) etiquetas.push({ ...e, pagina: n + 1 });
      else ilegiveis++;
    }
  });
  const pedidos: PedidoTiktokPdf[] = [];
  let semPar = 0;
  for (const e of etiquetas) {
    const l = listas.get(e.rastreio);
    if (!l) {
      semPar++;
      continue;
    }
    listas.delete(e.rastreio);
    pedidos.push({ rastreio: e.rastreio, pedido: l.pedido, destinatario: e.destinatario, chave: e.chave, produtos: l.produtos, paginaEtiqueta: e.pagina, paginaLista: l.pagina });
  }
  return { pedidos, semPar: semPar + listas.size, ilegiveis };
}

/** Resumo de controle (SKU | QTD | PRODUTO | VARIAÇÃO, uma linha por produto) e o SKU do cabeçalho (Seller SKU). */
export function resumoTiktok(produtos: ProdutoTiktok[]): { resumo: string; sku: string } {
  const limpo = (t: string) => t.replace(/\|/g, '/');
  return {
    resumo: produtos.map((p) => [p.sku, p.quantidade, p.produto, p.variacao].map(limpo).join(' | ')).join('\n'),
    sku: produtos.map((p) => p.sku).join(' | '),
  };
}

/** Desenha a página do PDF na mesma tela do arquivo ZPL da TikTok (808 × 1127): a largura da página vira 808 pontos. */
export async function desenharPaginaTiktok(pdf: Uint8Array, pagina: number, altura = 420): Promise<Gray> {
  const inteira = await desenharFaixaDaPagina(pdf, pagina, altura, 0, TAMANHO[0]);
  const tela = new Gray(TAMANHO[0], TAMANHO[1]);
  tela.d.fill(255);
  paste(tela, crop(inteira, 0, 0, Math.min(TAMANHO[0], inteira.w), Math.min(TAMANHO[1], inteira.h)), 0, 0);
  return tela;
}
