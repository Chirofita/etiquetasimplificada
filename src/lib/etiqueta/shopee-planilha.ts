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
const CORREIOS = /^[A-Z]{2}\d{9}[A-Z]{2}$/;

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
  /** Coluna da página (0 = esquerda): há PDFs com duas etiquetas lado a lado. */
  coluna: number;
  colunas: number;
  /** Produtos do "Checklist de carregamento" impresso embaixo da etiqueta (PDF com etiqueta + checklist), se houver. */
  itens?: ItemDeclaracao[];
  /** Nome impresso logo abaixo de "DESTINATÁRIO" (vazio se não legível). */
  destinatario?: string;
}

/** O PDF é o de etiquetas de envio da Shopee (Central do Vendedor): DESTINATÁRIO, REMETENTE e o documento fiscal da
 * etiqueta: DANFE SIMPLIFICADO (com nota) ou, desde 08/12/2026, DACE RESUMIDA (Declaração Auxiliar de Conteúdo
 * Eletrônica, envio sem nota; mesmo layout, mesmos "Pedido:", rastreio e checklist). Os dois continuam aceitos. */
export function eEtiquetasPdf(paginas: PaginaPdf[]) {
  const texto = normal(paginas.flatMap((p) => p.itens.map((i) => i[3])).join(' '));
  const documento = texto.includes('DANFE SIMPLIFICADO') || texto.includes('DACE RESUMIDA') || texto.includes('DECLARACAO AUXILIAR DE CONTEUDO ELETRONICA');
  return texto.includes('DESTINATARIO') && texto.includes('REMETENTE') && documento;
}

type Item = PaginaPdf['itens'][number];

/** Produtos da tabela do checklist (cabeçalho Produto / SKU / Variação / Quantidade) entre as alturas dadas. */
function itensDoChecklist(itens: Item[]): ItemDeclaracao[] | undefined {
  const cab = itens.filter((i) => normal(i[3]) === 'PRODUTO').sort((a, b) => b[1] - a[1])[0];
  if (!cab) return undefined;
  const coluna = (nome: string) => itens.find((i) => normal(i[3]) === nome && Math.abs(i[1] - cab[1]) < 2)?.[0];
  const xSku = coluna('SKU'), xVar = coluna('VARIACAO'), xQtd = coluna('QUANTIDADE');
  if (xSku === undefined || xVar === undefined || xQtd === undefined) return undefined;
  const corpo = itens.filter((i) => i[1] < cab[1] - 1);
  const linhas = corpo.filter((i) => /^\d+$/.test(i[3]) && i[0] < cab[0] - 10).sort((a, b) => b[1] - a[1]);
  return linhas.map((l, k) => {
    const de = l[1] + 3, ate = k + 1 < linhas.length ? linhas[k + 1][1] + 3 : -Infinity;
    const bloco = corpo.filter((i) => i[1] <= de && i[1] > ate);
    const texto = (x0: number, x1: number) =>
      bloco.filter((i) => i[0] >= x0 - 3 && i[0] < x1 - 3).sort((a, b) => b[1] - a[1] || a[0] - b[0]).map((i) => i[3]).join(' ').trim();
    return { descricao: texto(cab[0], xSku), sku: texto(xSku, xVar), variacao: texto(xVar, xQtd), quantidade: texto(xQtd, Infinity) || '1' };
  }).filter((i) => i.sku || i.descricao);
}

/** Etiquetas do PDF, na ordem (linha a linha, da esquerda para a direita): cada "DESTINATÁRIO" abre uma etiqueta; o ID
 * ("Pedido:") e o rastreio são os textos dela. Se a etiqueta traz o checklist de carregamento embaixo (linha "Corte
 * aqui"), os produtos vêm dele. Etiqueta sem ID ou sem rastreio legível é ignorada (contada em `ignoradas`). */
export function etiquetasDasPaginas(paginas: PaginaPdf[]): { etiquetas: EtiquetaPdf[]; ignoradas: number } {
  const etiquetas: EtiquetaPdf[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    const altura = pagina.altura ?? 842;
    const rotulos = pagina.itens.filter((i) => normal(i[3]) === 'DESTINATARIO');
    // Colunas: posições x distintas dos rótulos (a página se divide em partes iguais).
    const xs: number[] = [];
    for (const r of [...rotulos].sort((a, b) => a[0] - b[0])) if (!xs.some((x) => Math.abs(x - r[0]) < pagina.largura / 4)) xs.push(r[0]);
    const colunas = Math.max(1, xs.length), larguraColuna = pagina.largura / colunas;
    const colunaDe = (x: number) => Math.min(colunas - 1, Math.max(0, Math.floor(x / larguraColuna)));
    // Linhas: alturas distintas dos rótulos, de cima para baixo, contadas EM CADA COLUNA. Há páginas que misturam modelos
    // lado a lado (a etiqueta de sempre e a dos Correios/PAC, com "DESTINATÁRIO" bem mais abaixo e o "ID pedido" acima
    // dele): faixas comuns à página cortavam o rastreio de uma e o ID da outra. A primeira etiqueta da coluna começa no
    // topo da página.
    const achadas: { linha: number; coluna: number; e: EtiquetaPdf | null }[] = [];
    for (let coluna = 0; coluna < colunas; coluna++) {
      const ys: number[] = [];
      for (const r of rotulos.filter((i) => colunaDe(i[0]) === coluna).sort((a, b) => b[1] - a[1])) if (!ys.some((y) => Math.abs(y - r[1]) < 30)) ys.push(r[1]);
      ys.forEach((yRotulo, linha) => {
        const topo = linha === 0 ? altura : Math.min(altura, yRotulo + 12), limite = linha + 1 < ys.length ? ys[linha + 1] + 12 : 0;
        const aqui = pagina.itens.filter((i) => colunaDe(i[0]) === coluna && i[1] < topo && i[1] >= limite);
        const corte = aqui.find((i) => normal(i[3]).startsWith('CORTE AQUI'));
        const base = corte ? corte[1] + 9 : limite;
        const bloco = aqui.filter((i) => i[1] >= base);
        const linhaPedido = bloco.find((i) => normal(i[3]) === 'PEDIDO:' || normal(i[3]) === 'ID PEDIDO:');
        const id = bloco.find((i) => ID_PEDIDO.test(i[3].toUpperCase()) && (!linhaPedido || Math.abs(i[1] - linhaPedido[1]) < 3))?.[3].toUpperCase();
        // A etiqueta dos Correios traz também o objeto dos Correios (AA123456789BR): vale o rastreio da Shopee, se houver.
        const rastreios = bloco.filter((i) => RASTREIO.test(i[3].toUpperCase())).map((i) => i[3].toUpperCase());
        const rastreio = rastreios.find((r) => !CORREIOS.test(r)) ?? rastreios[0];
        if (!id || !rastreio) {
          achadas.push({ linha, coluna, e: null });
          return;
        }
        const rotulo = aqui.find((i) => normal(i[3]) === 'DESTINATARIO' && Math.abs(i[1] - yRotulo) < 30)!;
        const destinatario = bloco.filter((i) => i[1] < rotulo[1] - 1 && normal(i[3]) !== 'DESTINATARIO')
          .sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[3]?.trim() ?? '';
        const itens = corte ? itensDoChecklist(aqui.filter((i) => i[1] < base)) : undefined;
        achadas.push({ linha, coluna, e: { id, rastreio, pagina: n + 1, topo, base, coluna, colunas, destinatario, ...(itens?.length ? { itens } : {}) } });
      });
    }
    // Mesma ordem de antes: linha a linha, da esquerda para a direita.
    for (const a of achadas.sort((x, y) => x.linha - y.linha || x.coluna - y.coluna)) {
      if (a.e) etiquetas.push(a.e);
      else ignoradas++;
    }
  });
  return { etiquetas, ignoradas };
}

const LARGURA = 816, ALTURA = 1218, MARGEM_TOPO = 36;

/** Desenha a etiqueta do PDF na mesma tela das do TXT (816 × 1218, com a margem de cima das etiquetas ZPL, onde o
 * layout vertical coloca o SKU): a largura da metade da página vira 816 pontos. */
export async function desenharEtiquetaPdf(pdf: Uint8Array, e: EtiquetaPdf): Promise<Gray> {
  const faixa = await desenharFaixaDaPagina(pdf, e.pagina, e.topo, e.base, LARGURA * 2);
  const x0 = Math.min(Math.round((faixa.w * e.coluna) / e.colunas), Math.max(0, faixa.w - 1));
  const util = crop(faixa, x0, 0, Math.min(faixa.w, x0 + LARGURA), Math.min(ALTURA - MARGEM_TOPO, faixa.h));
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
