// Shopee, modelo "Etiqueta de Envio ZPL + Apenas a Lista de Empacotamento": o TXT traz só as etiquetas de envio (imagem
// Z64, 816 × 1218) e o PDF é o "Checklist de carregamento", com TEXTO de verdade: um bloco por pedido ("ID Pedido
// 261201R1DSVWP9 package 1" e a tabela Produto / Variação / Qnt / SKU), dois blocos por página.
// O PDF não traz o rastreio: o par é feito pelo ID do pedido, que está impresso na etiqueta de envio ("Pedido: ...") e
// é lido da imagem (OCR e letras aprendidas, como no par envio/lista do modelo de sempre).
//
// Este módulo lê o PDF, casa os IDs e monta a etiqueta no MESMO layout do modelo de sempre (montagem.ts): envio ao lado,
// cabeçalho "SKU:", "ID Pedido", a tabela Variação | Qnt | SKU e o reforço para conferência — nas três orientações
// (horizontal girado para o rolo 10×15, horizontal e vertical). Só os dados vêm do PDF, em vez da imagem da lista.
import { Gray, crop, drawText, line, minMax, paste, rectangle, textLength, threshold } from './imagem';
import { resumoDaDeclaracao, type ItemDeclaracao } from './declaracao';
import type { PaginaPdf } from './mercadolivre';
import { escrever, larguraTexto } from './zpl-render';
import { conferirParFinais, FINAL, type Leitura } from './identificacao';
import * as layout from './layout';
import { compactar, desenharQuantidade, faixaSku, type Orientacao } from './montagem';
import { destaqueQuantidade } from './quantidade';
import { acrescentarReforco } from './reforco';
import { girarParaRolo } from './rolo';

export interface Checklist {
  /** ID do pedido (AAMMDD + 8 letras/números), como impresso no PDF. */
  id: string;
  pacote: string;
  itens: ItemDeclaracao[];
  pagina: number;
  /** Rastreio (só na planilha XLSX da Shopee, que o traz junto do ID do pedido). */
  rastreio?: string;
  /** Nome do destinatário, quando o PDF da etiqueta traz. */
  destinatario?: string;
}

const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
const textoDe = (paginas: PaginaPdf[]) => normal(paginas.flatMap((p) => p.itens.map((i) => i[3])).join(' '));

export function eChecklist(paginas: PaginaPdf[]) {
  const texto = textoDe(paginas);
  return texto.includes('CHECKLIST DE CARREGAMENTO') && texto.includes('ID PEDIDO');
}

type Item = PaginaPdf['itens'][number];
const ID_PEDIDO = /\b(\d{6}[0-9A-Z]{8})\b(?:\s+package\s+(\d+))?/i;

/** Pedidos do PDF, na ordem das páginas. Cada bloco começa no cabeçalho "Produto" da tabela. Na página girada do PDF, o
 * x do pdf.js anda ao longo das linhas da tabela e o y ao longo das colunas; os blocos lado a lado se separam pelo y.
 * Bloco sem ID de pedido legível é ignorado (contado em `ignoradas`). */
export function checklistsDasPaginas(paginas: PaginaPdf[]): { pedidos: Checklist[]; ignoradas: number } {
  const pedidos: Checklist[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    const cabecalhos = pagina.itens.filter((i) => normal(i[3]) === 'PRODUTO').sort((a, b) => a[1] - b[1]);
    cabecalhos.forEach((produto, k) => {
      // O bloco vai do início da sua primeira coluna (o "✔", 15 pontos antes de "Produto") até o do bloco seguinte.
      const de = produto[1] - 20, ate = k + 1 < cabecalhos.length ? cabecalhos[k + 1][1] - 20 : Infinity;
      const bloco = pagina.itens.filter((i) => i[1] >= de && i[1] < ate);
      const achado = bloco.some((i) => normal(i[3]) === 'ID PEDIDO') ? bloco.map((i) => i[3].match(ID_PEDIDO)).find(Boolean) : null;
      if (!achado) {
        ignoradas++;
        return;
      }
      // Colunas da tabela: onde começa cada rótulo do cabeçalho (mesmo x do "Produto").
      const cab = bloco.filter((i) => Math.abs(i[0] - produto[0]) < 2);
      const colunaDe = (nome: string) => cab.find((i) => normal(i[3]) === nome)?.[1];
      const inicios: [keyof ItemDeclaracao, number][] = [];
      for (const [campo, nome] of [['descricao', 'PRODUTO'], ['variacao', 'VARIACAO'], ['quantidade', 'QNT'], ['sku', 'SKU']] as const) {
        const y = colunaDe(nome);
        if (y !== undefined) inicios.push([campo, y]);
      }
      const campoDe = (y: number) => inicios.reduce((a, b) => (Math.abs(b[1] - y) < Math.abs(a[1] - y) ? b : a))[0];
      // Linhas da tabela: abaixo do cabeçalho (x maior); cada uma começa num número na primeira coluna (antes de "Produto").
      const corpo = bloco.filter((i) => i[0] > produto[0] + 5);
      const inicioLinha = corpo.filter((i) => /^\d+$/.test(i[3]) && i[1] < produto[1] - 5).sort((a, b) => a[0] - b[0]);
      const itens: ItemDeclaracao[] = inicioLinha.map((ini, j) => {
        const fim = j + 1 < inicioLinha.length ? inicioLinha[j + 1][0] - 1.5 : Infinity;
        const campos: ItemDeclaracao = { sku: '', descricao: '', variacao: '', quantidade: '' };
        const partes = corpo.filter((i) => i[0] >= ini[0] - 1.5 && i[0] < fim && i[1] >= produto[1] - 5).sort((a: Item, b: Item) => a[0] - b[0] || a[1] - b[1]);
        for (const i of partes) {
          const c = campoDe(i[1]);
          campos[c] = campos[c] ? `${campos[c]} ${i[3]}` : i[3];
        }
        return { sku: campos.sku, descricao: campos.descricao, variacao: campos.variacao, quantidade: campos.quantidade.replace(/\D/g, '') };
      });
      pedidos.push({ id: achado[1].toUpperCase(), pacote: achado[2] ?? '', itens, pagina: n + 1 });
    });
  });
  return { pedidos, ignoradas };
}

/** Mesmo resumo da declaração: 'SKU | QTD | PRODUTO | VARIAÇÃO' por item e o SKU do cabeçalho. */
export const resumoDoChecklist = (c: Pick<Checklist, 'itens'>) => resumoDaDeclaracao(c);

// ------------------------------------------------------------------ a lista desenhada (vai no meio da etiqueta)

export const LARGURA_LISTA = 800;
const MARGEM = 12;

function caber(texto: string, largura: number, tamanho: number, minimo = 14): [string, number] {
  while (tamanho > minimo && larguraTexto(texto, tamanho) > largura) tamanho--;
  while (larguraTexto(texto, tamanho) > largura && texto.length > 4) texto = texto.slice(0, -2) + '…';
  return [texto, tamanho];
}

/** Quebra o texto em até `maximo` linhas que cabem em `largura` (a última termina em '…' se faltar espaço). */
function quebrar(texto: string, largura: number, tamanho: number, maximo: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(/\s+/).filter(Boolean)) {
    const tentativa = atual ? `${atual} ${palavra}` : palavra;
    if (!atual || larguraTexto(tentativa, tamanho) <= largura) atual = tentativa;
    else {
      linhas.push(atual);
      atual = palavra;
    }
  }
  if (atual) linhas.push(atual);
  if (linhas.length > maximo) {
    const corte = linhas.slice(0, maximo);
    corte[maximo - 1] = caber(corte[maximo - 1] + '…', largura, tamanho, tamanho)[0];
    return corte;
  }
  return linhas;
}

/** A lista do pedido (título, produtos, variação, quantidade e SKU), desenhada em preto e branco. */
export function desenharLista(c: Pick<Checklist, 'id' | 'itens'>): Gray {
  const largura = LARGURA_LISTA - 2 * MARGEM;
  // Poucos itens: fonte maior (a lista ocupa o miolo da etiqueta, ~550 pontos); com muitos, a montagem reduz o conjunto.
  const [fonteNome, fonteDados] = c.itens.length <= 2 ? [30, 40] : c.itens.length <= 4 ? [26, 32] : [24, 30];
  const blocos: { linhas: [string, number][] }[] = c.itens.map((i) => ({
    linhas: [
      ...quebrar(i.descricao || 'PRODUTO NÃO LIDO', largura, fonteNome, 2).map((t): [string, number] => [t, fonteNome]),
      [`${i.variacao ? `${i.variacao}   ` : ''}QNT ${/^[1-9]\d*$/.test(i.quantidade) ? i.quantidade : '?'}   SKU ${i.sku || 'NÃO LIDO'}`, fonteDados],
    ],
  }));
  if (!blocos.length) blocos.push({ linhas: [['NENHUM ITEM LIDO NA LISTA — CONFIRA O PDF', 24]] });
  const alturaBloco = (b: { linhas: [string, number][] }) => b.linhas.reduce((a, [, t]) => a + t + 8, 0) + 14;
  const topo = 40;
  const h = topo + blocos.reduce((a, b) => a + alturaBloco(b), 0) + 6;
  const im = new Gray(LARGURA_LISTA, h);
  escrever(im, `LISTA DE EMPACOTAMENTO • PEDIDO ${c.id}`, MARGEM, 4, 24);
  line(im, MARGEM, topo - 6, LARGURA_LISTA - MARGEM, topo - 6, 0, 2);
  let y = topo;
  for (const b of blocos) {
    for (const [texto, tamanho] of b.linhas) {
      const [t, tam] = caber(texto, largura, tamanho);
      escrever(im, t, MARGEM, y, tam);
      y += tamanho + 8;
    }
    y += 6;
    line(im, MARGEM, y, LARGURA_LISTA - MARGEM, y, 0, 1);
    y += 8;
  }
  return threshold(im);
}

// ------------------------------------------------------------------ par pelo ID do pedido

/** Leitura exata do final do ID de um pedido do checklist, no formato das leituras da etiqueta. */
const leituraExata = (id: string): Leitura => ({ final: [...id.slice(-FINAL)].map((c) => new Set([c])), porDesenhos: false });

export interface Candidato {
  indice: number;
  situacao: string;
}

/** Procura o pedido do checklist da etiqueta de envio. `idLido` é o ID inteiro lido (OCR ou letras), se houver; `leituras`
 * são as leituras do final do ID da imagem. Igualdade do ID inteiro vale 'confirmado'; senão, vale a regra dos FINAL
 * últimos caracteres do par envio/lista, e só se EXATAMENTE UM pedido do checklist for compatível (empate = não liga). */
export function acharPedido(idLido: string, leituras: Leitura[], pedidos: Pick<Checklist, 'id'>[], usados: Set<number> = new Set()): Candidato | null {
  const livres = pedidos.map((p, indice) => ({ p, indice })).filter(({ indice }) => !usados.has(indice));
  const exatos = idLido ? livres.filter(({ p }) => p.id === idLido) : [];
  if (exatos.length === 1) return { indice: exatos[0].indice, situacao: 'confirmado' };
  if (exatos.length > 1) return null;
  const compativeis = livres
    .map(({ p, indice }) => ({ indice, situacao: conferirParFinais(leituras, [leituraExata(p.id)]) }))
    .filter((c) => c.situacao === 'confirmado' || c.situacao === 'provavel');
  const confirmados = compativeis.filter((c) => c.situacao === 'confirmado');
  if (confirmados.length === 1) return confirmados[0];
  if (!confirmados.length && compativeis.length === 1) return compativeis[0];
  return null;
}

// ------------------------------------------------------------------ a etiqueta (mesmo layout do modelo de sempre)

/** Cabe o texto na largura: reduz a fonte até o mínimo e, se ainda não couber, corta com '…'. */
function caberBold(texto: string, largura: number, tamanho: number, minimo = 18): [string, number] {
  while (tamanho > minimo && textLength(texto, tamanho, true) > largura) tamanho--;
  while (textLength(texto, tamanho, true) > largura && texto.length > 4) texto = texto.slice(0, -2) + '…';
  return [texto, tamanho];
}

/** Tabela Variação | Qnt | SKU dos itens do pedido (os mesmos dados do PDF), com grade, na largura dada. */
export function tabelaDoChecklist(itens: Pick<ItemDeclaracao, 'variacao' | 'quantidade' | 'sku'>[], largura: number): Gray {
  const altLinha = 54;
  const wQnt = 110, wSku = Math.min(330, Math.floor(largura * 0.4)), wVar = largura - wQnt - wSku;
  const colunas = [wVar, wQnt, wSku];
  const linhas: string[][] = [['Variação', 'Qnt', 'SKU'], ...itens.map((i) => [i.variacao || '-', /^[1-9]\d*$/.test(i.quantidade) ? i.quantidade : '?', i.sku || 'NÃO LIDO'])];
  const im = new Gray(largura, linhas.length * altLinha + 4);
  rectangle(im, 1, 1, largura - 2, im.h - 2, { outline: 0, width: 2 });
  let x = 1;
  for (const w of colunas.slice(0, -1)) {
    x += w;
    line(im, x, 1, x, im.h - 2, 0, 2);
  }
  linhas.forEach((cel, r) => {
    const y = 2 + r * altLinha;
    if (r > 0) line(im, 1, y, largura - 2, y, 0, 2);
    let cx = 1;
    cel.forEach((texto, c) => {
      const [t, tam] = caberBold(texto, colunas[c] - 20, r === 0 ? 26 : 32);
      drawText(im, t, cx + 10, y + Math.floor((altLinha - tam) / 2) - 2, tam, true);
      cx += colunas[c];
    });
  });
  return threshold(im);
}

export interface OpcoesChecklist {
  orientacao: Orientacao;
  altura: number;
  sku: string;
  resumo: string | null;
  /** Rótulo do identificador impresso acima da tabela (padrão "ID Pedido"; a declaração de conteúdo usa "Rastreio"). */
  rotuloId?: string;
}

/** Etiqueta do pedido do checklist no layout de sempre: horizontal (1728 × 1248, girada para o rolo 10×15 em
 * 'horizontal-rolo') ou vertical (envio e lista empilhados). */
export function juntarChecklist(envio: Gray, c: Pick<Checklist, 'id' | 'itens'>, o: OpcoesChecklist): Gray {
  if (envio.w !== layout.TAMANHO[0] || envio.h !== layout.TAMANHO[1]) throw new Error('Esta versão suporta o modelo Shopee de 816 × 1218 pontos.');
  const skuVal = o.sku.trim();
  if (!skuVal) throw new Error('Informe o SKU antes de gerar a etiqueta.');
  const altura = o.orientacao === 'horizontal-rolo' ? 1248 : o.altura || (o.orientacao === 'vertical' ? 1280 : 1248);
  if (!Number.isInteger(altura) || altura < 1200 || altura > 2400) throw new Error('A altura deve estar entre 1200 e 2400 pontos.');
  const textoId = `${o.rotuloId ?? 'ID Pedido'} ${c.id}`;

  if (o.orientacao === 'vertical') {
    const compacto = compactar(envio);
    const tabela = tabelaDoChecklist(c.itens, envio.w - 32);
    const alerta = destaqueQuantidade(o.resumo);
    const extra = alerta ? 52 : 0;
    if (compacto.h + extra + 50 + tabela.h + 12 > altura)
      throw new Error('A lista não cabe nesta etiqueta sem reduzir os códigos. Use uma etiqueta maior ou mantenha a lista separada.');
    const r = new Gray(envio.w, altura);
    paste(r, compacto, 0, 0);
    desenharQuantidade(r, alerta, 16, compacto.h, envio.w - 32);
    drawText(r, textoId, 16, compacto.h + extra + 6, 30, true);
    paste(r, tabela, 16, compacto.h + extra + 50);
    if (minMax(crop(compacto, 0, 0, compacto.w, 32))[0] !== 255) throw new Error('A margem superior não tem espaço livre para o SKU.');
    paste(r, faixaSku(skuVal), 16, 4);
    return r;
  }

  const largura = 1728;
  const im = new Gray(largura, altura);
  paste(im, envio, 24, 15);
  for (let dash = 32; dash < 1224; dash += 18) line(im, 864, dash, 864, Math.min(dash + 8, 1224), 0, 1);
  const xDir = 888, maxW = largura - xDir - 24;
  const rotulo = textLength('SKU: ', 24, true);
  let fs = 36;
  while (fs > 18 && rotulo + textLength(skuVal, fs, true) > maxW) fs -= 2;
  if (/[\r\n]/.test(o.sku) || rotulo + 6 + textLength(skuVal, fs, true) > maxW)
    throw new Error('Os SKUs não cabem na linha do cabeçalho. Reduza o texto ou use outro layout.');
  const ySku = 35;
  drawText(im, 'SKU:', xDir, ySku, 24, true);
  drawText(im, skuVal, xDir + Math.floor(rotulo) + 6, ySku - Math.floor((fs - 24) / 2), fs, true);
  line(im, xDir, ySku + 50, xDir + maxW, ySku + 50, 0, 2);
  // "ID Pedido <ID>" do próprio PDF (texto exato): a pessoa compara com o "Pedido:" do envio.
  drawText(im, textoId, xDir, ySku + 64, 34, true);
  const tabelaY = ySku + 64 + 52;
  const tabela = tabelaDoChecklist(c.itens, maxW);
  paste(im, tabela, xDir, tabelaY);
  if (o.resumo !== null) acrescentarReforco(im, o.resumo, skuVal, xDir, tabelaY + tabela.h + 32, maxW);
  const horizontal = threshold(im);
  return o.orientacao === 'horizontal-rolo' ? girarParaRolo(horizontal) : horizontal;
}
