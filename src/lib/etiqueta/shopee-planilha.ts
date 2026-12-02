// Shopee, modelo "Planilha de pedidos (XLSX) + etiquetas em PDF" (PDF "Central do Vendedor"):
//  - o XLSX (aba "orders") traz, por pedido, o rastreio (tracking_number), o ID do pedido (order_sn) e os produtos
//    (product_info: nome, variação, quantidade e SKU);
//  - o PDF traz as etiquetas de envio, duas por página (metade de cima e de baixo da A4), com o rastreio e o
//    "Pedido: <ID>" em TEXTO de verdade.
// O par é exato (ID do pedido e rastreio impressos na etiqueta contra a planilha): não há OCR nem leitura de código de barras.
import { Gray, crop, paste } from './imagem';
import type { ItemDeclaracao } from './declaracao';
import type { Checklist } from './checklist';
import { desenharFaixaDaPagina, type PaginaPdf } from './mercadolivre';
import { lerZip } from './zip';

const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
const ID_PEDIDO = /^\d{6}[0-9A-Z]{8}$/;
const RASTREIO = /^[A-Z]{2}\d{9,}[A-Z]{0,2}$/;

const decodificar = (t: string) =>
  t.replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'amp') return '&';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
  });
const textoDeTags = (xml: string) => decodificar([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

/** Quantidade, SKU e variação de cada produto do campo product_info: "[1] Product Name:...; Variation Name:...;
 * Price: ...; Quantity: 1; SKU Reference No.: X; Parent SKU Reference No.: Y; [2] ...". */
export function itensDoProductInfo(info: string): ItemDeclaracao[] {
  return info.split(/\[\d+\]\s*/).map((b) => b.trim()).filter(Boolean).flatMap((b) => {
    const campo = (nome: string) => b.match(new RegExp(`(?:^|;\\s*)${nome}:\\s*([^;]*)`, 'i'))?.[1].trim() ?? '';
    const sku = campo('SKU Reference No\\.');
    const descricao = campo('Product Name');
    if (!sku && !descricao) return [];
    return [{ sku, descricao, variacao: campo('Variation Name'), quantidade: campo('Quantity') || '1' }];
  });
}

/** Linhas (células por coluna, A, B, C…) da primeira aba do XLSX. */
function linhasDaAba(xml: string, compartilhadas: string[]): string[][] {
  const linhas: string[][] = [];
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const linha: string[] = [];
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = c[1].match(/\br="([A-Z]+)\d+"/)?.[1] ?? '';
      let col = 0;
      for (const ch of ref) col = col * 26 + ch.charCodeAt(0) - 64;
      const tipo = c[1].match(/\bt="([^"]*)"/)?.[1] ?? '';
      const corpo = c[2] ?? '';
      let valor = '';
      if (tipo === 's') valor = compartilhadas[Number(corpo.match(/<v>(\d+)<\/v>/)?.[1])] ?? '';
      else if (tipo === 'inlineStr') valor = textoDeTags(corpo);
      else valor = decodificar(corpo.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? '');
      if (col) linha[col - 1] = valor.trim();
    }
    linhas.push(linha);
  }
  return linhas;
}

/** Os pedidos (ID, rastreio e produtos) da planilha de pedidos da Shopee. `null` se o XLSX não é essa planilha
 * (sem as colunas order_sn, tracking_number e product_info). */
export async function lerPlanilhaShopee(bytes: Uint8Array): Promise<Checklist[] | null> {
  let entradas: { nome: string; dados: Uint8Array }[];
  try {
    entradas = await lerZip(bytes);
  } catch {
    return null;
  }
  const texto = (nome: string) => {
    const e = entradas.find((x) => x.nome.toLowerCase() === nome);
    return e ? new TextDecoder().decode(e.dados) : '';
  };
  const folhas = entradas.filter((e) => /^xl\/worksheets\/[^/]+\.xml$/i.test(e.nome)).sort((a, b) => a.nome.localeCompare(b.nome, undefined, { numeric: true }));
  if (!folhas.length) return null;
  const compartilhadas = [...texto('xl/sharedstrings.xml').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textoDeTags(m[1]));
  for (const folha of folhas) {
    const linhas = linhasDaAba(new TextDecoder().decode(folha.dados), compartilhadas);
    const cab = (linhas[0] ?? []).map((c) => (c ?? '').toLowerCase());
    const iId = cab.indexOf('order_sn'), iRastreio = cab.indexOf('tracking_number'), iInfo = cab.indexOf('product_info');
    if (iId < 0 || iRastreio < 0 || iInfo < 0) continue;
    const pedidos: Checklist[] = [];
    for (const l of linhas.slice(1)) {
      const id = (l[iId] ?? '').toUpperCase();
      if (!ID_PEDIDO.test(id)) continue;
      pedidos.push({ id, pacote: '', itens: itensDoProductInfo(l[iInfo] ?? ''), pagina: 0, rastreio: (l[iRastreio] ?? '').toUpperCase() });
    }
    return pedidos;
  }
  return null;
}

export interface EtiquetaPdf {
  id: string;
  rastreio: string;
  pagina: number; // 1 = primeira
  /** Faixa da página (coordenadas do PDF, origem embaixo) onde a etiqueta está. */
  topo: number;
  base: number;
}

/** O PDF é o de etiquetas de envio da Shopee (Central do Vendedor): DESTINATÁRIO, REMETENTE e DANFE SIMPLIFICADO. */
export function eEtiquetasPdf(paginas: PaginaPdf[]) {
  const texto = normal(paginas.flatMap((p) => p.itens.map((i) => i[3])).join(' '));
  return texto.includes('DESTINATARIO') && texto.includes('REMETENTE') && texto.includes('DANFE SIMPLIFICADO');
}

/** Etiquetas do PDF, na ordem: cada "Pedido:" fica numa metade da página (a de cima ou a de baixo); o ID e o rastreio
 * são os textos dessa metade. Etiqueta sem ID ou sem rastreio legível é ignorada (contada em `ignoradas`). */
export function etiquetasDasPaginas(paginas: PaginaPdf[]): { etiquetas: EtiquetaPdf[]; ignoradas: number } {
  const etiquetas: EtiquetaPdf[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    const altura = pagina.altura ?? 842;
    const rotulos = pagina.itens.filter((i) => normal(i[3]) === 'DESTINATARIO').sort((a, b) => b[1] - a[1]);
    rotulos.forEach((dest, k) => {
      // A etiqueta vai do seu "DESTINATÁRIO" (logo abaixo do topo) até o "DESTINATÁRIO" seguinte (ou o pé da página).
      const topo = Math.min(altura, dest[1] + 12);
      const base = k + 1 < rotulos.length ? rotulos[k + 1][1] + 12 : 0;
      const bloco = pagina.itens.filter((i) => i[1] < topo && i[1] >= base);
      const linhaPedido = bloco.find((i) => normal(i[3]) === 'PEDIDO:');
      const id = bloco.find((i) => ID_PEDIDO.test(i[3].toUpperCase()) && (!linhaPedido || Math.abs(i[1] - linhaPedido[1]) < 3))?.[3].toUpperCase();
      const rastreio = bloco.find((i) => RASTREIO.test(i[3].toUpperCase()))?.[3].toUpperCase();
      if (!id || !rastreio) {
        ignoradas++;
        return;
      }
      etiquetas.push({ id, rastreio, pagina: n + 1, topo, base });
    });
  });
  return { etiquetas, ignoradas };
}

const LARGURA = 816, ALTURA = 1218, MARGEM_TOPO = 36;

/** Desenha a etiqueta do PDF na mesma tela das do TXT (816 × 1218, com a margem de cima das etiquetas ZPL, onde o
 * layout vertical coloca o SKU): a largura da metade da página vira 816 pontos. */
export async function desenharEtiquetaPdf(pdf: Uint8Array, e: EtiquetaPdf): Promise<Gray> {
  const faixa = await desenharFaixaDaPagina(pdf, e.pagina, e.topo, e.base, LARGURA * 2);
  const util = crop(faixa, 0, 0, Math.min(LARGURA, faixa.w), Math.min(ALTURA - MARGEM_TOPO, faixa.h));
  const tela = new Gray(LARGURA, ALTURA);
  tela.d.fill(255);
  paste(tela, util, 0, MARGEM_TOPO);
  return tela;
}

/** Liga cada etiqueta do PDF ao pedido da planilha: pelo ID do pedido; o rastreio impresso tem de bater com o da planilha. */
export function parear(etiquetas: EtiquetaPdf[], planilha: Checklist[]) {
  const porId = new Map(planilha.map((c) => [c.id, c]));
  const pares: { etiqueta: EtiquetaPdf; dados: Checklist }[] = [];
  const semPlanilha: string[] = [];
  const rastreioDiferente: string[] = [];
  for (const etiqueta of etiquetas) {
    const dados = porId.get(etiqueta.id);
    if (!dados) semPlanilha.push(etiqueta.id);
    else if (dados.rastreio && dados.rastreio !== etiqueta.rastreio) rastreioDiferente.push(etiqueta.id);
    else pares.push({ etiqueta, dados });
  }
  return { pares, semPlanilha, rastreioDiferente };
}
