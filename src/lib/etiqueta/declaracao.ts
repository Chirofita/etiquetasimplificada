// Shopee, modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo": o TXT traz só a etiqueta de envio (imagem Z64) e a
// declaração vem num PDF com TEXTO de verdade (gerado pelo Chromium). O par é exato, sem OCR: o rastreio do código de
// barras do envio é o mesmo "Código de Rastreamento" escrito na declaração; SKU, variação e quantidade vêm do texto.
// Medido no arquivo real de 26/11 (1 pedido): rastreio do envio = rastreio do PDF.
//
// Etiqueta: desde 07/12/2026 sai no mesmo layout das outras (`juntarChecklist`, em checklist.ts): SKU, tabela Variação |
// Qnt | SKU e reforço, com os bens lidos daqui e as três orientações. O desenho da declaração (recorteDaDeclaracao)
// continua servindo à aba "Declaração (PDF)" para conferir. `comporDeclaracao` é o layout antigo do rolo 10x15 (envio
// girado a 2/3, declaração em pé e faixa); o lote não o usa mais, mas ele fica aqui.
import { Gray, crop, fillBox, line, paste, resizeLanczos, rotate270, threshold } from './imagem';
import { localizarBarras, reduzirBarras } from './rolo';
import { desenharFaixa, desenharFaixaDaPagina, ROLO, type PaginaPdf } from './mercadolivre';

export interface ItemDeclaracao {
  sku: string;
  descricao: string;
  variacao: string;
  quantidade: string;
}
export interface Declaracao {
  rastreio: string;
  destinatario: string;
  itens: ItemDeclaracao[];
  /** Página do PDF (1 = primeira) e a faixa da página a imprimir (do título até os totais), em coordenadas do PDF. */
  pagina: number;
  topo: number;
  base: number;
}

/** A declaração imprime variação numérica como decimal ("44.0"): na etiqueta aparece "44". Só vale para "<número>.0". */
export const variacaoLimpa = (v: string) => v.trim().replace(/^(\d+)\.0+$/, '$1');

const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
const TITULO = 'DECLARACAO DE CONTEUDO';

export function eDeclaracao(paginas: PaginaPdf[]) {
  const texto = normal(paginas.flatMap((p) => p.itens.map((i) => i[3])).join(' '));
  return texto.includes(TITULO) && texto.includes('IDENTIFICACAO DOS BENS');
}

type Item = PaginaPdf['itens'][number];
/** Início (x) de uma palavra dentro de um texto que o pdf.js juntou ("Nº CÓDIGO (SKU)"): proporcional à posição. */
function inicioDe(item: Item, palavra: string): number | null {
  const k = normal(item[3]).indexOf(palavra);
  if (k < 0) return null;
  const largura = item[4] || item[3].length * item[2] * 0.55;
  return item[0] + (largura * k) / item[3].length;
}

const COLUNAS = [['n', 'N'], ['sku', 'CODIGO'], ['descricao', 'DESCRICAO'], ['variacao', 'VARIACAO'], ['quantidade', 'QTD'], ['valor', 'VALOR']] as const;
type Coluna = (typeof COLUNAS)[number][0];

/** Declarações do PDF, uma por página que tem o título e o rastreio. Página sem isso é ignorada (contada em `ignoradas`). */
export function declaracoesDasPaginas(paginas: PaginaPdf[]): { declaracoes: Declaracao[]; ignoradas: number } {
  const declaracoes: Declaracao[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    const itens = pagina.itens;
    const titulo = itens.find((i) => normal(i[3]).includes(TITULO));
    const rastreio = itens.map((i) => i[3].replace(/\s+/g, '').match(/BR[A-Z0-9]{10,20}/)?.[0]).find(Boolean);
    const cabecalho = itens.find((i) => normal(i[3]).includes('CODIGO (SKU)'));
    if (!titulo || !rastreio || !cabecalho) {
      ignoradas++;
      return;
    }
    // Colunas da tabela: onde começa cada rótulo do cabeçalho (mesma linha do "CÓDIGO (SKU)").
    const linhaCab = itens.filter((i) => Math.abs(i[1] - cabecalho[1]) < 2);
    const inicios: [Coluna, number][] = [];
    for (const [coluna, palavra] of COLUNAS)
      for (const i of linhaCab) {
        const x = coluna === 'n' ? (/^N[º°O]/.test(normal(i[3]).trim()) ? i[0] : null) : inicioDe(i, palavra);
        if (x !== null) {
          inicios.push([coluna, x]);
          break;
        }
      }
    const colunaDe = (x: number) => inicios.reduce((a, b) => (Math.abs(b[1] - x) < Math.abs(a[1] - x) ? b : a))[0];
    // Linhas dos bens: abaixo do cabeçalho (y menor) e acima dos totais.
    const totais = itens.find((i) => normal(i[3]).startsWith('TOTAIS') || normal(i[3]).startsWith('PESO TOTAL'));
    const limite = totais ? totais[1] + 2 : -Infinity;
    const corpo = itens.filter((i) => i[1] < cabecalho[1] - 2 && i[1] > limite).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    const grupos: Item[][] = [];
    for (const i of corpo) {
      const ultimo = grupos[grupos.length - 1];
      if (ultimo && Math.abs(ultimo[0][1] - i[1]) < 2) ultimo.push(i);
      else grupos.push([i]);
    }
    const bens: ItemDeclaracao[] = [];
    for (const g of grupos) {
      const campos: Partial<Record<Coluna, string>> = {};
      for (const i of g) {
        const c = colunaDe(i[0]);
        campos[c] = campos[c] ? `${campos[c]} ${i[3]}` : i[3];
      }
      if (campos.n && /^\d+$/.test(campos.n.trim()))
        bens.push({ sku: campos.sku ?? '', descricao: campos.descricao ?? '', variacao: variacaoLimpa(campos.variacao ?? ''), quantidade: (campos.quantidade ?? '').replace(/\D/g, '') });
      else if (bens.length) {
        // Continuação (texto que quebrou de linha) do bem anterior.
        const b = bens[bens.length - 1];
        for (const c of ['sku', 'descricao', 'variacao'] as const) if (campos[c]) b[c] = `${b[c]} ${campos[c]}`.trim();
        b.variacao = variacaoLimpa(b.variacao);
      }
    }
    // Destinatário: o "NOME:" mais à direita (coluna do destinatário) e o que vem depois dele, na mesma linha.
    // O pdf.js às vezes junta o rótulo e o nome ("NOME: Maria").
    const nomes = itens.filter((i) => normal(i[3]).trim().startsWith('NOME:')).sort((a, b) => b[0] - a[0]);
    const destinatario = nomes.length
      ? [nomes[0][3].trim().slice(5), ...itens.filter((i) => Math.abs(i[1] - nomes[0][1]) < 1.5 && i[0] > nomes[0][0]).sort((a, b) => a[0] - b[0]).map((i) => i[3])]
        .join(' ').replace(/\s+/g, ' ').trim()
      : '';
    const fimTabela = totais ? totais[1] - totais[2] * 0.6 - 26 : Math.min(...corpo.map((i) => i[1])) - 10;
    declaracoes.push({ rastreio, destinatario, itens: bens, pagina: n + 1, topo: titulo[1] + titulo[2] * 1.3, base: fimTabela });
  });
  return { declaracoes, ignoradas };
}

/** Mesmo formato do resumo da Shopee: 'SKU | QTD | PRODUTO | VARIAÇÃO' por bem, e o SKU do cabeçalho. */
export function resumoDaDeclaracao(d: Pick<Declaracao, 'itens'>): [string, string] {
  const limpa = (v: string) => v.split('|').join('/').trim();
  const linhas = d.itens.map((i) =>
    [i.sku || 'NÃO LIDO', /^[1-9]\d*$/.test(i.quantidade) ? i.quantidade : 'NÃO LIDA', i.descricao, i.variacao].map(limpa).join(' | '));
  const skus = d.itens.map((i) => i.sku.trim());
  return [linhas.join('\n'), skus.length && skus.every(Boolean) ? skus.join(' | ') : ''];
}

export const LARGURA_DECLARACAO = 800;

/** A parte da declaração que vai na etiqueta (título, remetente, destinatário e bens), desenhada do PDF. */
export function recorteDaDeclaracao(pdf: Uint8Array, d: Declaracao): Promise<Gray> {
  return desenharFaixaDaPagina(pdf.slice(), d.pagina, d.topo, d.base, LARGURA_DECLARACAO);
}

/** Envio reduzido a 2/3 como no modo girado da Shopee: o código de barras principal reduzido em fase (barras inteiras). */
function envioReduzido(envio: Gray): Gray {
  const largura = Math.floor((envio.w * 2) / 3), altura = Math.floor((envio.h * 2) / 3);
  const reduzida = threshold(resizeLanczos(envio, largura, altura));
  const barras = localizarBarras(envio, [0, 0, envio.w, envio.h]);
  if (barras) {
    const [x0, y0] = barras;
    const bloco = reduzirBarras(crop(envio, ...barras));
    const dx = Math.round((x0 * 2) / 3), dy = Math.round((y0 * 2) / 3);
    fillBox(reduzida, dx - 3, dy - 3, dx + bloco.w + 3, dy + bloco.h + 3, 255);
    paste(reduzida, bloco, dx, dy);
  }
  return reduzida;
}

/** Etiqueta 10x15: envio (girado) em cima, a declaração em pé no meio e a faixa embaixo. */
export function comporDeclaracao(envio: Gray, recorte: Gray, resumo: string, sku: string): Gray {
  const rolo = new Gray(ROLO[0], ROLO[1]);
  const girado = rotate270(envioReduzido(envio));
  if (girado.w > ROLO[0]) throw new Error('Etiqueta de envio da Shopee maior que o esperado; não coube no rolo 10x15.');
  paste(rolo, girado, Math.floor((ROLO[0] - girado.w) / 2), 0);
  let y = girado.h + 6;
  line(rolo, 8, y, ROLO[0] - 8, y, 0, 2);
  y += 8;
  const yFaixa = ROLO[1] - 84;
  const altura = yFaixa - 10 - y;
  let decl = recorte;
  if (decl.h > altura || decl.w > ROLO[0] - 16) {
    const r = Math.min(altura / decl.h, (ROLO[0] - 16) / decl.w);
    decl = threshold(resizeLanczos(decl, Math.round(decl.w * r), Math.round(decl.h * r)), 160);
  }
  paste(rolo, decl, Math.floor((ROLO[0] - decl.w) / 2), y);
  line(rolo, 8, yFaixa - 6, ROLO[0] - 8, yFaixa - 6, 0, 2);
  desenharFaixa(rolo, yFaixa, resumo, sku, 'CONFIRA OS ITENS NA DECLARAÇÃO ACIMA');
  return threshold(rolo);
}
