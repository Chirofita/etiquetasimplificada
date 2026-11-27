// Modo "Horizontal girado (rolo 10x15)": a horizontal 1728 × 1248 recortada, reduzida a 2/3, girada 90° no
// sentido horário (envio em cima, lista embaixo) e centralizada em 816 × 1200 para térmica de 4".
// O código de barras principal (módulo de 3 pontos) é reduzido por vizinho mais próximo com fase alinhada: vira 2.
import { Gray, crop, fillBox, paste, resizeLanczos, resizeNearest, rotate270, threshold } from './imagem';

export const LARGURA_ROLO = 816, ALTURA_ROLO = 1200;
const CAIXA_CONTEUDO = [24, 15, 1704, 1233] as const; // 1680 × 1218 -> 1120 × 812
const JANELA_BARRAS = [20, 640, 600, 860] as const;
const MIN_TRANSICOES = 40;
const MARGEM_LIMPA = 3;

export function localizarBarras(im: Gray, janela: readonly [number, number, number, number] = JANELA_BARRAS): [number, number, number, number] | null {
  const [esq, topo] = janela;
  const dir = Math.min(janela[2], im.w), base = Math.min(janela[3], im.h);
  const preto = (x: number, y: number) => im.d[y * im.w + x] < 128;
  const linhas: number[] = [];
  for (let y = topo; y < base; y++) {
    let trocas = 0;
    for (let x = esq + 1; x < dir; x++) if (preto(x, y) !== preto(x - 1, y)) trocas++;
    if (trocas >= MIN_TRANSICOES) linhas.push(y);
  }
  if (!linhas.length) return null;
  const faixas: [number, number][] = [];
  let inicio = linhas[0];
  for (let i = 1; i < linhas.length; i++)
    if (linhas[i] !== linhas[i - 1] + 1) {
      faixas.push([inicio, linhas[i - 1] + 1]);
      inicio = linhas[i];
    }
  faixas.push([inicio, linhas[linhas.length - 1] + 1]);
  const [y0, y1] = faixas.reduce((a, b) => (b[1] - b[0] > a[1] - a[0] ? b : a));
  if (y1 - y0 < 20) return null;
  const colunas: number[] = [];
  for (let x = esq; x < dir; x++) {
    let n = 0;
    for (let y = y0; y < y1; y++) if (preto(x, y)) n++;
    if (n > (y1 - y0) * 0.8) colunas.push(x);
  }
  if (!colunas.length) return null;
  return [colunas[0], y0, colunas[colunas.length - 1] + 1, y1];
}

export function reduzirBarras(bloco: Gray) {
  const largura = Math.floor((bloco.w * 2 + 2) / 3);
  const altura = Math.max(1, Math.round((bloco.h * 2) / 3));
  const colunas = resizeNearest(bloco, bloco.w, altura);
  const saida = new Gray(largura, altura);
  for (let j = 0; j < largura; j++) {
    const origem = Math.min(bloco.w - 1, Math.floor((3 * j) / 2));
    for (let y = 0; y < altura; y++) saida.d[y * largura + j] = colunas.d[y * colunas.w + origem];
  }
  return saida;
}

export function girarParaRolo(horizontal: Gray): Gray {
  if (horizontal.w < CAIXA_CONTEUDO[2] || horizontal.h < CAIXA_CONTEUDO[3])
    throw new Error('O modo horizontal girado exige a etiqueta horizontal de 1728 × 1248 pontos.');
  const recorte = crop(horizontal, ...CAIXA_CONTEUDO);
  const largura = Math.floor((recorte.w * 2) / 3), altura = Math.floor((recorte.h * 2) / 3);
  const reduzida = threshold(resizeLanczos(recorte, largura, altura));
  const barras = localizarBarras(recorte);
  if (barras) {
    const [x0, y0] = barras;
    const bloco = reduzirBarras(crop(recorte, ...barras));
    const dx = Math.round((x0 * 2) / 3), dy = Math.round((y0 * 2) / 3);
    fillBox(reduzida, dx - MARGEM_LIMPA, dy - MARGEM_LIMPA, dx + bloco.w + MARGEM_LIMPA, dy + bloco.h + MARGEM_LIMPA, 255);
    paste(reduzida, bloco, dx, dy);
  }
  const girada = rotate270(reduzida);
  const rolo = new Gray(LARGURA_ROLO, ALTURA_ROLO);
  paste(rolo, girada, Math.floor((LARGURA_ROLO - girada.w) / 2), Math.floor((ALTURA_ROLO - girada.h) / 2));
  return threshold(rolo);
}
