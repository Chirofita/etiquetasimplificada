// Montagem da etiqueta simplificada: envio + lista de produtos numa folha (horizontal, girada ou vertical).
import {
  Gray, crop, drawText, inkBBox, line, minMax, paste, rectangle, resizeLanczos, rotate270, rowMin, textHeight,
  textLength, threshold,
} from './imagem';
import * as layout from './layout';
import { destaqueQuantidade } from './quantidade';
import { acrescentarReforco, criarReforco } from './reforco';
import * as letras from './letras';
import { girarParaRolo } from './rolo';
import { travar } from './trava';

export type Orientacao = 'horizontal' | 'horizontal-rolo' | 'vertical';
export const ORIENTACOES: Record<Orientacao, string> = {
  'horizontal-rolo': 'Horizontal girado • rolo 10×15 (816 × 1200)',
  horizontal: 'Horizontal (1728 × 1248)',
  vertical: 'Vertical • empilhado (816 × 1280)',
};

/** Lista de produtos deitada (como é lida a tabela). */
export function listaGirada(lista: Gray) {
  return rotate270(lista);
}

function conferirTamanho(envio: Gray, lista: Gray) {
  if (envio.w !== layout.TAMANHO[0] || envio.h !== layout.TAMANHO[1] || lista.w !== layout.TAMANHO[0] || lista.h !== layout.TAMANHO[1])
    throw new Error('Esta versão suporta o modelo Shopee de 816 × 1218 pontos.');
}

function recortarTabela(horizontal: Gray, top: number) {
  if (!(top >= 0 && top < horizontal.h)) throw new Error('O início da tabela deve estar entre 0 e 815.');
  const tabela = crop(horizontal, 0, top, horizontal.w, horizontal.h);
  const bbox = inkBBox(tabela);
  if (!bbox) throw new Error('Nenhum produto encontrado no recorte selecionado.');
  return crop(tabela, ...bbox);
}

/** Remove apenas linhas totalmente brancas; mantém 32 pontos por intervalo. */
export function compactar(im: Gray) {
  const rows: number[] = [];
  let y = 0;
  while (y < im.h) {
    if (rowMin(im, y) === 255) {
      const inicio = y;
      while (y < im.h && rowMin(im, y) === 255) y++;
      for (let k = inicio; k < Math.min(y, inicio + 32); k++) rows.push(k);
    } else rows.push(y++);
  }
  const out = new Gray(im.w, rows.length);
  rows.forEach((src, dst) => out.d.set(im.d.subarray(src * im.w, (src + 1) * im.w), dst * im.w));
  return out;
}

function desenharQuantidade(im: Gray, texto: string, x: number, y: number, largura: number) {
  if (!texto) return;
  let size = 28;
  while (size > 16 && textLength(texto, size, true) > largura - 20) size--;
  rectangle(im, x, y, x + largura - 1, y + 43, { fill: 0 });
  // Texto branco sobre a faixa preta: desenha em preto num painel e inverte.
  const faixa = new Gray(largura, 44);
  drawText(faixa, texto, 10, 8, size, true);
  for (let j = 0; j < 44; j++) for (let i = 0; i < largura; i++) if (faixa.d[j * largura + i] < 128) im.set(x + i, y + j, 255);
}

export function faixaSku(sku: string) {
  if (!sku.trim()) throw new Error('Informe o SKU antes de gerar a etiqueta.');
  const header = new Gray(784, 24);
  const texto = 'SKU: ' + sku.trim();
  if (textLength(texto, 24) > header.w || textHeight(24) > 30) throw new Error('O texto do SKU não cabe na linha superior.');
  drawText(header, texto, 0, 0, 24);
  return threshold(header);
}

export function juntarVertical(envio: Gray, lista: Gray, top: number, sku: string, altura: number, resumo: string | null) {
  if (!Number.isInteger(altura) || altura < 1200 || altura > 2400) throw new Error('A altura deve estar entre 1200 e 2400 pontos.');
  conferirTamanho(envio, lista);
  const horizontal = listaGirada(lista);
  let tabela = recortarTabela(horizontal, top);
  const largura = envio.w - 32;
  tabela = threshold(resizeLanczos(tabela, largura, Math.round((tabela.h * largura) / tabela.w)), 160);
  const compacto = compactar(envio);
  // Trava (como no desktop): cabeçalho e reforço só mostram o que bate com a leitura exata da declaração.
  const t = travar(horizontal, resumo ?? '', sku);
  if (resumo !== null) resumo = t.resumo;
  sku = t.sku;
  const alerta = destaqueQuantidade(resumo);
  const extra = alerta ? 52 : 0;
  if (compacto.h + tabela.h + extra + 12 > altura)
    throw new Error('A lista não cabe nesta etiqueta sem reduzir os códigos. Use uma etiqueta maior ou mantenha a lista separada.');
  const r = new Gray(envio.w, altura);
  paste(r, compacto, 0, 0);
  desenharQuantidade(r, alerta, 16, compacto.h, envio.w - 32);
  paste(r, tabela, 16, compacto.h + extra);
  if (minMax(crop(compacto, 0, 0, compacto.w, 32))[0] !== 255) throw new Error('A margem superior não tem espaço livre para o SKU.');
  paste(r, faixaSku(sku), 16, 4);
  return r;
}

export function juntarHorizontal(envio: Gray, lista: Gray, top: number, sku: string, altura = 1248, largura = 1728, resumo: string | null = null) {
  if (!Number.isInteger(altura) || altura < 1200 || altura > 2400) throw new Error('A altura deve estar entre 1200 e 2400 pontos.');
  conferirTamanho(envio, lista);
  if (altura < 1248) throw new Error('O formato horizontal exige altura mínima de 1248 pontos para preservar o envio e as margens.');
  if (largura < 1728) throw new Error('O formato horizontal exige largura mínima de 1728 pontos.');
  const horizontal = listaGirada(lista);
  const tabela = recortarTabela(horizontal, top);
  if (!sku.trim()) throw new Error('Informe o SKU antes de gerar a etiqueta.');
  // Trava (como no desktop): cabeçalho e reforço só mostram o que bate com a leitura exata da declaração.
  const t = travar(horizontal, resumo ?? '', sku);
  if (resumo !== null) resumo = t.resumo;
  sku = t.sku;
  const skuVal = sku.trim();

  const c = new Gray(largura, altura);
  paste(c, envio, 24, 15);
  for (let dash = 32; dash < 1224; dash += 18) line(c, 864, dash, 864, Math.min(dash + 8, 1224), 0, 1);

  const xDir = 888;
  const maxW = largura - xDir - 24;
  const lblW = textLength('SKU: ', 24, true);
  let fs = 36;
  while (fs > 18 && lblW + textLength(skuVal, fs, true) > maxW) fs -= 2;
  if (/[\r\n]/.test(sku) || lblW + 6 + textLength(skuVal, fs, true) > maxW)
    throw new Error('Os SKUs não cabem na linha do cabeçalho. Reduza o texto ou use outro layout.');
  const ySku = 35;
  drawText(c, 'SKU:', xDir, ySku, 24, true);
  drawText(c, skuVal, xDir + Math.floor(lblW) + 6, ySku - Math.floor((fs - 24) / 2), fs, true);
  line(c, xDir, ySku + 50, xDir + maxW, ySku + 50, 0, 2);

  let tabelaY = ySku + 75;
  // "ID Pedido ..." com os pixels originais da própria declaração (nunca lido por OCR): a pessoa compara com o
  // "Pedido:" do envio, e a etiqueta impressa prova de qual pedido era a declaração (como no desktop).
  const recorteId = recorteIdLista(horizontal);
  if (recorteId) {
    const ampliado = resizeLanczos(recorteId, Math.round(recorteId.w * 1.6), Math.round(recorteId.h * 1.6));
    paste(c, threshold(ampliado, 160), xDir, ySku + 62);
    tabelaY = ySku + 62 + ampliado.h + 14;
  }
  const reforcoH = resumo !== null ? criarReforco(resumo, skuVal, maxW).h + 32 : 0;
  let pecas = declaracaoAmpliada(horizontal, top, maxW, altura - tabelaY - 24 - reforcoH);
  if (!pecas) {
    // Pedido grande: a tabela inteira, reduzida para caber (como antes).
    const dispH = altura - tabelaY - 24;
    const ratio = Math.min(maxW / tabela.w, dispH / tabela.h, 1);
    pecas = [ratio === 1 ? tabela : resizeLanczos(tabela, Math.round(tabela.w * ratio), Math.round(tabela.h * ratio))];
  }
  let y = tabelaY;
  for (const peca of pecas) {
    paste(c, threshold(peca, 160), xDir, y);
    y += peca.h + 12;
  }
  const th = y - 12 - tabelaY;
  if (resumo !== null) acrescentarReforco(c, resumo, skuVal, xDir, tabelaY + th + 32, maxW);
  return threshold(c);
}

// ------------------------------------------------------------------ declaração ampliada (como no desktop)
export const AMPLIACAO_MAXIMA = 2.0; // Variação | Qnt | SKU: até 2× o original (medido: ~1,75× no lote real)
export const AMPLIACAO_MINIMA = 0.8; // abaixo disso não compensa: volta para a tabela inteira
export const FOLGA_VARIACAO = 14; // pontos mantidos depois do texto mais longo da coluna Variação
export const ROTULO_ID_LISTA = 74; // x onde começa a caixa preta "ID Pedido" na lista girada

/** Maior x com tinta na área, ignorando as linhas horizontais da grade (0 se não houver texto). */
export function fimDoTexto(area: Gray) {
  let fim = 0;
  for (let y = 0; y < area.h; y++) {
    let ultimo = -1, pretos = 0;
    for (let x = 0; x < area.w; x++)
      if (area.d[y * area.w + x] < 128) {
        pretos++;
        ultimo = x;
      }
    if (pretos && pretos <= area.w * 0.6) fim = Math.max(fim, ultimo);
  }
  return fim;
}

/** Só as colunas que se conferem — Variação | Qnt | SKU — com os pixels originais da declaração, ampliadas. A coluna
 * Variação é cortada logo depois do texto mais longo, o que deixa a tabela mais estreita e permite ampliar mais.
 * null se não couber. */
export function declaracaoAmpliada(horizontal: Gray, top: number, largura: number, alturaLivre: number): Gray[] | null {
  const tabela = crop(horizontal, 0, top, horizontal.w, horizontal.h);
  const bbox = inkBBox(tabela);
  if (!bbox) return null;
  const cima = top + bbox[1], direita = bbox[2], baixo = top + bbox[3];
  const [v0, v1] = layout.COLUNA_VARIACAO;
  const corte = Math.min(v1, v0 + fimDoTexto(crop(horizontal, v0, cima, v1, baixo)) + FOLGA_VARIACAO);
  const variacao = crop(horizontal, v0 - 3, cima, corte, baixo);
  const resto = crop(horizontal, v1, cima, Math.min(direita, layout.COLUNA_SKU[1] + 4), baixo); // grade + Qnt + SKU
  const junta = new Gray(variacao.w + resto.w, variacao.h);
  paste(junta, variacao, 0, 0);
  paste(junta, resto, variacao.w, 0);
  const r = Math.min(AMPLIACAO_MAXIMA, largura / junta.w, alturaLivre / junta.h);
  if (r < AMPLIACAO_MINIMA) return null;
  return [resizeLanczos(junta, Math.round(junta.w * r), Math.round(junta.h * r))];
}

/** Pixels originais de "ID Pedido <ID>" da lista girada (sem o que vem depois do ID), ou null se não achar. */
export function recorteIdLista(horizontal: Gray): Gray | null {
  if (horizontal.w !== layout.TAMANHO_LISTA_GIRADA[0] || horizontal.h !== layout.TAMANHO_LISTA_GIRADA[1]) return null;
  const [esq, cima, , baixo] = layout.RECORTE_ID_LISTA;
  const faixas = letras.linhasDeTexto(crop(horizontal, esq, cima, esq + 460, baixo));
  if (faixas.length !== 1) return null;
  const glifos = letras.segmentar(faixas[0]);
  if (!glifos.length) return null;
  let fim = glifos[glifos.length - 1].x1;
  for (let i = 1; i < glifos.length; i++)
    if (glifos[i].x0 - glifos[i - 1].x1 >= letras.ESPACO_MIN) {
      fim = glifos[i - 1].x1;
      break;
    }
  const recorte = crop(horizontal, ROTULO_ID_LISTA, cima - 4, esq + fim + 4, baixo + 4);
  return minMax(recorte)[0] < 128 ? recorte : null;
}

export interface OpcoesMontagem {
  top: number;
  sku: string;
  orientacao: Orientacao;
  altura: number;
  resumo: string | null;
}

export function juntar(envio: Gray, lista: Gray, o: OpcoesMontagem): Gray {
  if (o.orientacao === 'vertical') return juntarVertical(envio, lista, o.top, o.sku, o.altura || 1280, o.resumo);
  if (o.orientacao === 'horizontal-rolo') return girarParaRolo(juntarHorizontal(envio, lista, o.top, o.sku, 1248, 1728, o.resumo));
  return juntarHorizontal(envio, lista, o.top, o.sku, o.altura || 1248, 1728, o.resumo);
}
