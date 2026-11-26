// TikTok Shop: arquivo "Shipping label + Packing slip" (ZPL ^GFA com compressão ASCII da Zebra) — tradução de
// src/tiktok.py do programa de desktop.
//
// Cada pedido vem em duas imagens de 808 × 1127 pontos: a etiqueta de envio e a Packing List. Girado (padrão) e
// Horizontal: envio e painel lado a lado (no girado, envio reduzido a 2/3 e os códigos que a redução estraga são
// redesenhados). Vertical: envio inteiro + faixa embaixo. Pedido que não cabe ganha etiquetas extras com a lista.
// Dados lidos da Packing List: Order ID (2 vezes), Product Name, SKU (= variação), Seller SKU e Qty; destinatário no
// envio. O par envio/lista é conferido pelo rastreio: o envio o traz no código de barras, a lista em "Tracking number".
import { readBarcodes } from 'zxing-wasm/reader';
import { Gray, crop, drawText, fimDoTexto, inkBBox, line, minMax, paste, rectangle, resizeLanczos, rotate270, textLength, threshold, toImageData } from './imagem';
import { desenhar } from './code128';
import { criarReforco, linhasReforco } from './reforco';
import { ampliar, ocr } from './ocr';
import { extrairQnt, prepararQnt } from './quantidade';
import type { Controle } from './controle';
import * as letras from './letras';

export const TAMANHO = [808, 1127] as const; // envio e Packing List
export const ROLO = [816, 1200] as const; // rolo 10x15 a 203 DPI
export const FAIXA = [4, 1131, 812, 1196] as const; // faixa abaixo do envio (o envio ocupa y 0-1126)

// Colunas da tabela da Packing List (x inicial, x final).
export const COLUNA_PRODUTO = [25, 340] as const;
export const COLUNA_VARIACAO = [340, 468] as const; // a coluna "SKU" da TikTok é a variação
export const COLUNA_SKU = [468, 700] as const; // "Seller SKU"
export const COLUNA_QNT = [700, 795] as const;
export const COLUNAS = [COLUNA_PRODUTO, COLUNA_VARIACAO, COLUNA_QNT, COLUNA_SKU] as const; // ordem do resumo da Shopee
export const RECORTES_PEDIDO: readonly (readonly [number, number, number, number])[] = [[25, 62, 430, 90], [470, 336, 795, 362]]; // "Order ID: ..." topo e rodapé
export const RECORTE_DESTINATARIO = [60, 318, 640, 352] as const; // 1ª linha abaixo de "DESTINATÁRIO"
// "Tracking number: ..." da Packing List: o único dado em comum com o envio (medido em 19 pedidos reais: 19/19).
export const RECORTE_RASTREIO = [25, 150, 430, 186] as const;
const ID_PEDIDO = /(?<!\d)(\d{15,20})(?!\d)/g;

// ---------------------------------------------------------------- arquivo

function repeticao(c: string) {
  if (c >= 'G' && c <= 'Y') return c.charCodeAt(0) - 71 + 1;
  if (c >= 'g' && c <= 'z') return (c.charCodeAt(0) - 103 + 1) * 20;
  return 0;
}

/** ^GFA em hexadecimal com a compressão ASCII da Zebra (G-Y/g-z repetem, ',' completa a linha com 0, '!' com 1,
 * ':' repete a linha anterior). Preto = 0. */
export function decodificarGfa(dados: string, total: number, porLinha: number): Gray {
  const largura = porLinha * 2;
  const linhas: string[] = [];
  let atual = '', repete = 0;
  const fecha = (preenche: string) => {
    linhas.push((atual + preenche.repeat(largura)).slice(0, largura));
    atual = '';
  };
  for (const c of dados) {
    if (/\s/.test(c)) continue;
    const n = repeticao(c);
    if (n) repete += n;
    else if (/[0-9A-Fa-f]/.test(c)) {
      atual += c.toUpperCase().repeat(repete || 1);
      repete = 0;
      while (atual.length >= largura) {
        linhas.push(atual.slice(0, largura));
        atual = atual.slice(largura);
      }
    } else if (c === ',') fecha('0');
    else if (c === '!') fecha('F');
    else if (c === ':') {
      if (atual) fecha('0');
      linhas.push(linhas.length ? linhas[linhas.length - 1] : '0'.repeat(largura));
    } else throw new Error(`Caractere inesperado na imagem ZPL: ${JSON.stringify(c)}.`);
  }
  if (atual) fecha('0');
  const esperadas = Math.floor(total / porLinha);
  if (total % porLinha || linhas.length < esperadas) throw new Error('Imagem ZPL da TikTok incompleta ou corrompida.');
  const w = porLinha * 8;
  const im = new Gray(w, esperadas);
  for (let y = 0; y < esperadas; y++) {
    const hex = linhas[y];
    for (let b = 0; b < porLinha; b++) {
      const byte = parseInt(hex.slice(b * 2, b * 2 + 2), 16);
      for (let k = 0; k < 8; k++) if ((byte >> (7 - k)) & 1) im.d[y * w + b * 8 + k] = 0; // bit 1 = ponto preto
    }
  }
  return im;
}

export function eArquivoTiktok(texto: string) {
  return texto.includes('^GFA') && !texto.includes('~DG');
}

const BLOCO = /\^XA,?\^FS\s*\^FO0,0\s*\^GFA,(\d+),(\d+),(\d+),([^^]*)\^FS,?\^XZ\s*/g;

/** Imagens do arquivo, na ordem: envio 1, Packing List 1, envio 2, Packing List 2... */
export function lerArquivo(texto: string): Gray[] {
  const blocos = [...texto.matchAll(BLOCO)];
  if (!blocos.length || texto.replace(BLOCO, '').trim())
    throw new Error('Este arquivo da TikTok tem comandos diferentes do modelo suportado. A conversão foi interrompida para evitar perda de dados.');
  if (blocos.length % 2) throw new Error('O arquivo da TikTok precisa ter pares completos: etiqueta de envio e Packing List.');
  if (blocos.length > 200) throw new Error('Limite de 100 pedidos por arquivo.');
  const imagens = blocos.map((b) => decodificarGfa(b[4], parseInt(b[2], 10), parseInt(b[3], 10)));
  if (imagens.some((im) => im.w !== TAMANHO[0] || im.h !== TAMANHO[1]))
    throw new Error('Esta versão suporta a etiqueta TikTok Shop de 808 × 1127 pontos.');
  return imagens;
}

export function eTiktok(envio: Gray, lista: Gray) {
  return [envio, lista].every((im) => im.w === TAMANHO[0] && im.h === TAMANHO[1]);
}

// ---------------------------------------------------------------- tabela da Packing List

/** Linhas horizontais da Packing List: [primeiro y, último y]. */
export function linhasDaGrade(lista: Gray): [number, number][] {
  const grade: [number, number][] = [];
  for (let y = 0; y < lista.h; y++) {
    let pretos = 0;
    for (let x = 0; x < lista.w; x += 2) if (lista.d[y * lista.w + x] < 128) pretos++;
    if (pretos > lista.w / 4) {
      const ultima = grade[grade.length - 1];
      if (ultima && y <= ultima[1] + 1) ultima[1] = y;
      else grade.push([y, y]);
    }
  }
  return grade;
}

const temTinta = (im: Gray) => minMax(im)[0] < 128;

/** [topo, base] de cada produto: entre a linha sob o cabeçalho e a linha de "Qty Total" (a primeira sem nada na
 * coluna de produto). */
export function linhasDeProduto(lista: Gray): [number, number][] {
  const grade = linhasDaGrade(lista);
  const produtos: [number, number][] = [];
  for (let i = 0; i + 1 < grade.length; i++) {
    const topo = grade[i][1] + 2, base = grade[i + 1][0] - 1;
    if (base - topo < 8) continue;
    if (!temTinta(crop(lista, COLUNA_PRODUTO[0], topo, COLUNA_PRODUTO[1], base))) break; // "Qty Total": fim da tabela
    produtos.push([topo, base]);
  }
  if (!produtos.length) throw new Error('Tabela de produtos não localizada na Packing List da TikTok.');
  return produtos;
}

export function celulas(lista: Gray, coluna: readonly [number, number]) {
  return linhasDeProduto(lista).map(([topo, base]) => crop(lista, coluna[0], topo, coluna[1], base));
}

// ---------------------------------------------------------------- par envio / Packing List

/** O envio e a Packing List são do mesmo pedido? Compara o rastreio do código de barras do envio (exato) com o
 * "Tracking number" escrito na lista (OCR). Rastreios do mesmo lote diferem em poucos dígitos (medido: 3), então só o
 * número IGUAL confirma. Devolve [estado, aviso]: confirmado / provavel / diferente / nao_confirmado. */
export function conferirPar(rastreioEnvio: string, textoLista: string): [string, string] {
  const lido = (textoLista || '').replace(/\D/g, '');
  if (!rastreioEnvio)
    return ['nao_confirmado', 'Par envio/lista não confirmado: o código de barras do rastreio não foi lido no envio. Compare o "Tracking number" da Packing List com o "Pedido:" do envio.'];
  if (lido === rastreioEnvio) return ['confirmado', ''];
  if (lido.length !== rastreioEnvio.length)
    return ['nao_confirmado', 'Par envio/lista não confirmado: o "Tracking number" da Packing List não foi lido. Compare com o "Pedido:" do envio.'];
  let diferentes = 0;
  for (let i = 0; i < lido.length; i++) if (lido[i] !== rastreioEnvio[i]) diferentes++;
  if (diferentes === 1)
    return ['provavel', 'Par envio/lista não confirmado: o "Tracking number" da Packing List foi lido com 1 dígito diferente do rastreio do envio. Compare os dois números.'];
  return ['diferente', 'O rastreio do envio difere do "Tracking number" da Packing List: a lista pode ser de outro pedido. Confira antes de imprimir.'];
}

// No site, o OCR é o Tesseract, que troca dígitos dessa linha (medido no sintético: "999..." lido "898..."). Por isso o
// número da Packing List é lido, quando possível, pelos DESENHOS dos dígitos (aprendidos só quando o OCR leu
// exatamente o rastreio do código de barras: duas fontes independentes concordando). Só a leitura por desenhos
// confirmados pode acusar "lista de outro pedido"; o Tesseract sozinho, no máximo, deixa o par "não confirmado".

/** Desenhos (chaves) dos últimos `n` glifos da linha do "Tracking number" — os dígitos do rastreio. */
function chavesDoRastreio(lista: Gray, n: number): string[] | null {
  const faixas = letras.linhasDeTexto(crop(lista, ...RECORTE_RASTREIO));
  if (faixas.length !== 1) return null;
  const glifos = letras.segmentar(faixas[0]);
  if (glifos.length < n) return null;
  return letras.chaves(glifos).slice(-n);
}

/** O número da Packing List lido só por dígitos confirmados (null se algum ainda não foi visto 3 vezes). */
export function rastreioPorDesenhos(lista: Gray, n: number): string | null {
  const ks = chavesDoRastreio(lista, n);
  if (!ks) return null;
  const d = letras.padrao();
  const lidos = ks.map((k) => d.letra(k, letras.CONFIRMADA));
  return lidos.every((l) => l !== null && /^\d$/.test(l)) ? lidos.join('') : null;
}

/** OCR leu exatamente o rastreio do código de barras: os desenhos dos dígitos ganham +1. */
export function aprenderRastreio(lista: Gray, rastreio: string) {
  const ks = chavesDoRastreio(lista, rastreio.length);
  if (ks) letras.padrao().aprenderChaves(ks.map((k, i) => [k, rastreio[i]]));
}

/** Par no site: desenhos confirmados decidem como no desktop; só OCR nunca acusa "diferente". */
export function conferirParSite(rastreio: string, porDesenhos: string | null, textosOcr: string[]): [string, string] {
  if (rastreio && porDesenhos !== null) return conferirPar(rastreio, porDesenhos);
  const estados = textosOcr.map((t) => conferirPar(rastreio, t));
  const melhor = estados.find(([e]) => e === 'confirmado') ?? estados.find(([e]) => e === 'provavel');
  if (melhor) return melhor;
  if (!rastreio) return estados[0];
  return ['nao_confirmado', 'Par envio/lista não confirmado: o "Tracking number" da Packing List não foi lido com segurança. Compare com o "Pedido:" do envio e clique em Conferido (F2).'];
}

export interface CodigosEnvio {
  rastreio: string;
  chave: string;
}

/** [rastreio, chave fiscal]: o rastreio aparece no código de barras e no QR; a chave tem 44 dígitos. */
export async function codigosDoEnvio(envio: Gray): Promise<CodigosEnvio> {
  const lidos = await readBarcodes(toImageData(envio), { tryHarder: true, maxNumberOfSymbols: 12 });
  const textos = lidos.map((c) => c.text);
  const rastreio = textos.find((t) => textos.filter((u) => u === t).length >= 2) ?? '';
  const chave = lidos.find((c) => c.format === 'Code128' && /^\d{44}$/.test(c.text))?.text ?? '';
  return { rastreio, chave };
}

// ---------------------------------------------------------------- leitura

const limpar = (t: string) => (t || '').split(/\s+/).filter(Boolean).join(' ');

/** Apaga do recorte o que não é letra: traços pretos longos na horizontal (bordas, a caixa preta "DESTINATÁRIO" — com
 * as letras brancas dentro dela) e na vertical (as linhas que separam os quadros). Sem isso, o Tesseract lê as bordas
 * como "|", "—", "=" e a caixa como letras soltas (medido no lote real: 19 de 19 nomes com lixo). */
export function semBordas(im: Gray, minHorizontal = 40, minVertical = 24): Gray {
  const out = im.clone();
  const apagar = (indices: number[]) => indices.forEach((k) => (out.d[k] = 255));
  for (let y = 0; y < im.h; y++) {
    let corrida: number[] = [];
    for (let x = 0; x <= im.w; x++) {
      const k = y * im.w + x;
      if (x < im.w && im.d[k] < 128) corrida.push(k);
      else {
        if (corrida.length >= minHorizontal) apagar(corrida);
        corrida = [];
      }
    }
  }
  for (let x = 0; x < im.w; x++) {
    let corrida: number[] = [];
    for (let y = 0; y <= im.h; y++) {
      const k = y * im.w + x;
      if (y < im.h && im.d[k] < 128) corrida.push(k);
      else {
        if (corrida.length >= minVertical) apagar(corrida);
        corrida = [];
      }
    }
  }
  return out;
}

/** Nome do destinatário sem o lixo que sobra do OCR: só letras (com acento), espaço, ponto, apóstrofo e hífen; palavras
 * com menos de 2 letras (sobras de borda: "|", "—", ":") saem; nas pontas, também as de 2 letras — nome não começa nem
 * termina em "os", "um", "Em" (sobras do recorte; medido no lote real: 6 de 19). "da", "de", "dos" no meio ficam. */
export function limparNome(texto: string) {
  const letrasDe = (p: string) => (p.match(/\p{L}/gu) || []).length;
  const palavras = limpar((texto || '').replace(/[^\p{L}\s.'-]/gu, ' ')).split(' ').filter((p) => letrasDe(p) >= 2);
  while (palavras.length > 1 && letrasDe(palavras[0]) <= 2) palavras.shift();
  while (palavras.length > 1 && letrasDe(palavras[palavras.length - 1]) <= 2) palavras.pop();
  return palavras.join(' ');
}

/** Mesmo formato de lerControle: { pedido, destinatario, resumo, aviso, par } e o SKU do pedido (vazio se algum SKU
 * não foi lido com segurança). */
export async function lerDados(envio: Gray, lista: Gray, rastreio: string): Promise<{ dados: Controle; sku: string }> {
  const produtos = linhasDeProduto(lista);
  const recortes: Gray[] = [semBordas(crop(envio, ...RECORTE_DESTINATARIO)), ...RECORTES_PEDIDO.map((c) => crop(lista, ...c)), crop(lista, ...RECORTE_RASTREIO)];
  const primeiroProduto = recortes.length;
  for (const [topo, base] of produtos)
    for (const coluna of COLUNAS) recortes.push(crop(lista, coluna[0], topo, coluna[1], base));
  const textos = await Promise.all(
    recortes.map((r, i) => {
      // Um "1" sozinho é ignorado pelo OCR: a quantidade vai com a legenda "QNT:", como na Shopee.
      const ehQnt = i >= primeiroProduto && (i - primeiroProduto) % 4 === 2;
      const entrada = ehQnt ? prepararQnt(r) : r;
      return inkBBox(entrada, 160) ? ocr(ampliar(entrada, 3), 'bloco').then((x) => x.texto) : Promise.resolve('');
    }),
  );
  const dicionario = letras.padrao();
  const avisos: string[] = [], incompletos: string[] = [], linhas: string[] = [], skus: string[] = [];
  const ids = textos.slice(1, 3).map((t) => [...t.replace(/\s/g, '').matchAll(ID_PEDIDO)].map((m) => m[1])).filter((i) => i.length).map((i) => i[0]);
  const pedido = ids.length && ids.every((i) => i === ids[0]) ? ids[0] : '';
  if (ids.length && !pedido) avisos.push('Os dois "Order ID" da Packing List foram lidos diferentes. Confira o ID do pedido.');
  const porDesenhos = rastreio ? rastreioPorDesenhos(lista, rastreio.length) : null;
  const leiturasOcr = [textos[3]];
  if (rastreio && porDesenhos === null && textos[3].replace(/\D/g, '') !== rastreio)
    leiturasOcr.push((await ocr(ampliar(recortes[3], 2), 'bloco')).texto); // segunda ampliação: outra chance de leitura exata
  const [par, avisoPar] = conferirParSite(rastreio, porDesenhos, leiturasOcr);
  if (par === 'confirmado' && porDesenhos === null) aprenderRastreio(lista, rastreio);
  if (avisoPar) avisos.push(avisoPar);
  for (let inicio = primeiroProduto, numero = 1; inicio < textos.length; inicio += 4, numero++) {
    const celula = (i: number) => dicionario.lerCelula(recortes[i], textos[i].split(/\r?\n/));
    const produto = celula(inicio) ?? limpar(textos[inicio]);
    let variacao = celula(inicio + 1);
    if (variacao === null) {
      variacao = `${limpar(textos[inicio + 1])} [CONFERIR]`.trim();
      incompletos.push(`variação do produto ${numero}`);
    }
    const quantidade = extrairQnt(limpar(textos[inicio + 2]));
    // Os números da coluna Qty também aprendem: OCR e desenho concordando somam +1 (a trava da quantidade libera).
    if (/^\d+$/.test(quantidade)) dicionario.lerCelula(recortes[inicio + 2], [quantidade]);
    const sku = celula(inicio + 3);
    if (!sku) incompletos.push(`SKU do produto ${numero}`);
    skus.push(sku || '');
    linhas.push([sku || 'NÃO LIDO', quantidade, produto, variacao].map((v) => v.replace(/\|/g, '/')).join(' | '));
  }
  dicionario.salvar();
  if (incompletos.length) avisos.push(`O OCR leu só parte de: ${incompletos.join(', ')}. Confira na aba Lista original.`);
  const destinatario = limparNome(textos[0]);
  if (!pedido || !destinatario || linhas.some((l) => l.includes('NÃO LI'))) avisos.push('Há campos não reconhecidos; você pode corrigir os dados de controle.');
  return {
    dados: { pedido, destinatario, resumo: linhas.join('\n'), aviso: avisos.join(' '), par },
    sku: skus.every(Boolean) ? skus.join(' | ') : '',
  };
}

// ---------------------------------------------------------------- desenho

/** Diminui a fonte até caber; se ainda não couber, corta com '…'. */
function textoQueCabe(texto: string, largura: number, tamanho: number, minimo = 14, negrito = true): [string, number] {
  while (tamanho > minimo && textLength(texto, tamanho, negrito) > largura) tamanho--;
  while (textLength(texto, tamanho, negrito) > largura && texto.length > 4) texto = texto.slice(0, -2) + '…';
  return [texto, tamanho];
}

/** Texto branco (sobre fundo preto): desenha em preto num painel e acende esses pontos na imagem. */
function textoBranco(im: Gray, texto: string, x: number, y: number, tamanho: number, negrito = true) {
  const w = Math.ceil(textLength(texto, tamanho, negrito)) + 4, h = Math.ceil(tamanho * 1.4) + 4;
  const p = new Gray(w, h);
  drawText(p, texto, 0, 0, tamanho, negrito);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (p.d[j * w + i] < 128) im.set(Math.round(x) + i, Math.round(y) + j, 255);
}

export const unidadesDe = (linhas: ReturnType<typeof linhasReforco>) => {
  const total = linhas.some(([, q]) => q === '?') ? null : linhas.reduce((a, [, q]) => a + parseInt(q, 10), 0);
  return total === null ? 'UNIDADES A CONFERIR' : `${total} UNIDADE` + (total !== 1 ? 'S' : '');
};

/** Recorte da tabela da Packing List: do cabeçalho até a linha de "Qty Total". */
export function tabela(lista: Gray) {
  const grade = linhasDaGrade(lista);
  const produtos = linhasDeProduto(lista);
  const ultimo = produtos[produtos.length - 1][1];
  const fim = (grade.find((g) => g[0] > ultimo + 8)?.[1] ?? ultimo + 40) + 3;
  return crop(lista, 20, Math.max(0, grade[0][0] - 32), 795, Math.min(lista.h, fim));
}

// ---------------------------------------------------------------- painel como o da Shopee (desktop: tiktok.py)
export const AMPLIACAO_MAXIMA = 2.0; // como na Shopee: até 2× o original
export const AMPLIACAO_MINIMA = 0.8; // abaixo disso não compensa: volta para a tabela inteira
export const FOLGA_COLUNA = 14; // pontos mantidos depois do texto mais longo da coluna
export const ESCALA_RASTREIO = 1.2; // recorte "Tracking number" (17 pontos de altura no original)
export const BRANCO_MAXIMO = 10; // pontos de branco mantidos entre linhas de texto na tabela recortada

/** Pixels originais de "Tracking number: <rastreio>" da Packing List (nunca lido por OCR), ou null. Vai impresso no
 * painel: é o mesmo número do "Pedido:" do envio — a pessoa compara os dois na própria etiqueta. */
export function recorteRastreio(lista: Gray): Gray | null {
  const [esq, cima, , baixo] = RECORTE_RASTREIO;
  const area = crop(lista, esq, cima, COLUNA_QNT[1], baixo);
  if (letras.linhasDeTexto(area).length !== 1) return null;
  const caixa = inkBBox(area);
  if (!caixa) return null;
  return crop(area, Math.max(0, caixa[0] - 3), Math.max(0, caixa[1] - 3), Math.min(area.w, caixa[2] + 3), Math.min(area.h, caixa[3] + 3));
}

/** Encurta faixas totalmente brancas para BRANCO_MAXIMO pontos: a linha do produto é alta por causa do "Product Name"
 * (até 4 linhas), que não entra no recorte — o branco que sobra nas outras colunas só gastaria altura. */
export function semBrancosLongos(im: Gray): Gray {
  const linhas: number[] = [];
  let branco = 0;
  for (let y = 0; y < im.h; y++) {
    let vazio = true;
    for (let x = 0; x < im.w && vazio; x++) if (im.d[y * im.w + x] < 128) vazio = false;
    branco = vazio ? branco + 1 : 0;
    if (!vazio || branco <= BRANCO_MAXIMO) linhas.push(y);
  }
  const out = new Gray(im.w, linhas.length);
  linhas.forEach((origem, destino) => out.d.set(im.d.subarray(origem * im.w, (origem + 1) * im.w), destino * im.w));
  return out;
}

/** Só as colunas que se conferem — SKU (variação/tamanho) | Seller SKU | Qty — com os pixels originais, ampliadas
 * (como a declaração ampliada da Shopee). "Product Name" e a linha "Qty Total" ficam de fora; SKU e Seller SKU são
 * cortadas logo depois do texto mais longo. null se não couber com pelo menos AMPLIACAO_MINIMA. */
export function tabelaAmpliada(lista: Gray, largura: number, alturaLivre: number): Gray | null {
  const grade = linhasDaGrade(lista);
  const produtos = linhasDeProduto(lista);
  const topo = Math.max(0, grade[0][0] - 32); // inclui o cabeçalho
  const ultimo = produtos[produtos.length - 1][1];
  const linhaSob = grade.find((g) => g[0] >= ultimo); // a linha da grade sob o último produto ("Qty Total" fica de fora)
  const fim = linhaSob ? linhaSob[1] + 1 : ultimo + 2;
  const pecas: Gray[] = [];
  for (const [[a, b], cortar] of [[COLUNA_VARIACAO, true], [COLUNA_SKU, true], [COLUNA_QNT, false]] as const) {
    const corte = cortar ? Math.min(b, a + fimDoTexto(crop(lista, a, topo, b, fim)) + FOLGA_COLUNA) : b;
    pecas.push(crop(lista, a - 3, topo, corte, fim));
  }
  let junta = new Gray(pecas.reduce((s, p) => s + p.w, 0), fim - topo);
  let x = 0;
  for (const p of pecas) {
    paste(junta, p, x, 0);
    x += p.w;
  }
  junta = semBrancosLongos(junta);
  const r = Math.min(AMPLIACAO_MAXIMA, largura / junta.w, alturaLivre / junta.h);
  if (r < AMPLIACAO_MINIMA) return null;
  return resizeLanczos(junta, Math.round(junta.w * r), Math.round(junta.h * r));
}

export interface Composicao {
  imagem: Gray;
  /** O pedido precisa da etiqueta seguinte com a lista de produtos (não couberam no painel / faixa). */
  listaExtra: boolean;
}

export function comporPainel(envio: Gray, lista: Gray, resumo: string, sku: string, girado: boolean, codigos: CodigosEnvio | null): Composicao {
  if (envio.w !== TAMANHO[0] || envio.h !== TAMANHO[1]) throw new Error('Etiqueta de envio TikTok com tamanho inesperado.');
  let largura: number, altura: number, envioFinal: Gray, margem: number;
  if (girado) {
    [largura, altura] = [ROLO[1], ROLO[0]]; // monta deitado (1200 × 816) e gira no fim
    envioFinal = threshold(resizeLanczos(envio, Math.floor((envio.w * 2) / 3), Math.floor((envio.h * 2) / 3)));
    margem = 16;
  } else {
    [largura, altura] = [1728, 1248];
    envioFinal = envio;
    margem = 24;
  }
  const folha = new Gray(largura, altura);
  paste(folha, envioFinal, margem, Math.floor((altura - envioFinal.h) / 2));
  const tracejado = margem + envioFinal.w + 14;
  for (let y = 20; y < altura - 16; y += 18) line(folha, tracejado, y, tracejado, Math.min(y + 8, altura - 16));
  const x0 = tracejado + 16;
  const w = largura - x0 - margem;
  let y = margem;
  // Cabeçalho com o SKU
  drawText(folha, 'SKU:', x0, y + 6, 22, true);
  const [texto, t] = textoQueCabe(sku || 'CONFERIR SKU', w - 70, 34);
  drawText(folha, texto, x0 + 64, y, t, true);
  y += 48;
  line(folha, x0, y, x0 + w, y, 0, 2);
  y += 10;
  // "Tracking number" com os pixels da própria Packing List: o mesmo número do "Pedido:" do envio (prova do par).
  const rec = recorteRastreio(lista);
  if (rec) {
    const escala = Math.min(ESCALA_RASTREIO, w / rec.w);
    const ampliado = threshold(resizeLanczos(rec, Math.round(rec.w * escala), Math.round(rec.h * escala)), 150);
    paste(folha, ampliado, x0, y);
    y += ampliado.h + 8;
  }
  // Códigos redesenhados (só no girado, onde a redução estraga as barras do envio)
  const bloco: [string, Gray, string][] = [];
  if (girado && codigos) {
    if (codigos.rastreio) bloco.push(['RASTREIO', desenhar(codigos.rastreio, 3, 64), codigos.rastreio]);
    if (codigos.chave) bloco.push(['CHAVE DE ACESSO', desenhar(codigos.chave, 2, 46), '']);
  }
  const alturaBloco = bloco.reduce((a, [, c, legenda]) => a + 18 + c.h + (legenda ? 26 : 4), 0);
  const linhas = (resumo || '').split(/\r?\n/).filter((l) => l.trim());
  const painel = criarReforco((linhas.length ? linhas : [`${sku} | ? | | `]).join('\n'), sku, w);
  // Tabela: só SKU | Seller SKU | Qty, ampliadas no espaço que sobra (com o reforço inteiro; se não couber, com a faixa
  // "VER LISTA"); pedido que nem assim cabe volta para a tabela inteira reduzida, como antes.
  let tab: Gray | null = null;
  for (const reservado of [painel.h + 6, 84]) {
    tab = tabelaAmpliada(lista, w, altura - margem - y - 10 - reservado - alturaBloco);
    if (tab) break;
  }
  if (!tab) {
    tab = tabela(lista);
    const fator = Math.min(1, w / tab.w);
    if (fator !== 1) tab = resizeLanczos(tab, Math.floor(tab.w * fator), Math.floor(tab.h * fator));
  }
  tab = threshold(tab, 150);
  paste(folha, tab, x0, y);
  y += tab.h + 10;
  // Reforço: todos os produtos, se couberem; senão, resumo + etiqueta seguinte com a lista
  const listaExtra = y + painel.h + alturaBloco > altura - margem;
  if (listaExtra) {
    const resumoLinhas = linhasReforco(resumo);
    rectangle(folha, x0, y, x0 + w, y + 74, { fill: 0 });
    const [tt, tam] = textoQueCabe(`${resumoLinhas.length} ITENS • ${unidadesDe(resumoLinhas)}`, w - 24, 30);
    textoBranco(folha, tt, x0 + 12, y + 6, tam);
    textoBranco(folha, 'VER LISTA NA ETIQUETA SEGUINTE', x0 + 12, y + 44, 18);
    y += 84;
  } else {
    paste(folha, painel, x0, y);
    y += painel.h + 6;
  }
  for (const [titulo, codigo, legenda] of bloco) {
    drawText(folha, titulo, x0, y, 14, true);
    y += 18;
    paste(folha, codigo, x0 + Math.floor((w - codigo.w) / 2), y);
    y += codigo.h + 2;
    if (legenda) {
      drawText(folha, legenda, x0 + Math.floor((w - textLength(legenda, 18, true)) / 2), y, 18, true);
      y += 24;
    } else y += 2;
  }
  if (y > altura - Math.floor(margem / 2)) throw new Error('O painel do pedido não coube na etiqueta. Use a orientação Vertical para este pedido.');
  return { imagem: threshold(girado ? rotate270(folha) : folha), listaExtra };
}

/** Etiqueta 816 × 1200: envio inteiro (sem redução) + faixa com SKU, variação e quantidade. */
export function comporFaixa(envio: Gray, resumo: string, sku: string): Gray {
  if (envio.w !== TAMANHO[0] || envio.h !== TAMANHO[1]) throw new Error('Etiqueta de envio TikTok com tamanho inesperado.');
  const rolo = new Gray(ROLO[0], ROLO[1]);
  paste(rolo, envio, FAIXA[0], 0);
  const [x0, y0, x1, y1] = FAIXA;
  if (minMax(crop(rolo, x0, y0, x1, y1))[0] < 128) throw new Error('A área da faixa contém informações do envio; nada foi sobrescrito.');
  rectangle(rolo, x0, y0, x1, y1, { fill: 0 });
  const linhas = linhasReforco(resumo || (sku ? `${sku} | ? | | ` : ''));
  const caixa = [x1 - 122, y0 + 5, x1 - 6, y1 - 5] as const;
  let rotulo: string, valor: string;
  if (linhas.length === 1) {
    const [codigo, quantidade, variacao] = linhas[0];
    let [t, tam] = textoQueCabe(`SKU ${codigo}`, caixa[0] - x0 - 24, 30);
    textoBranco(rolo, t, x0 + 12, y0 + 5, tam);
    [t, tam] = textoQueCabe(variacao, caixa[0] - x0 - 24, 20);
    textoBranco(rolo, t, x0 + 12, y0 + 40, tam);
    [rotulo, valor] = ['QNT', quantidade];
  } else {
    const [t, tam] = textoQueCabe(`${linhas.length} ITENS • ${unidadesDe(linhas)}`, caixa[0] - x0 - 24, 30);
    textoBranco(rolo, t, x0 + 12, y0 + 5, tam);
    textoBranco(rolo, 'VER LISTA NA ETIQUETA SEGUINTE', x0 + 12, y0 + 40, 18);
    [rotulo, valor] = ['ITENS', String(linhas.length)];
  }
  rectangle(rolo, caixa[0], caixa[1], caixa[2], caixa[3], { fill: 255 });
  drawText(rolo, rotulo, caixa[0] + 8, caixa[1] + 4, 14, true);
  const deslocamento = rotulo === 'QNT' ? 46 : 60;
  const [t, tam] = textoQueCabe(valor, caixa[2] - caixa[0] - deslocamento - 4, 44);
  drawText(rolo, t, caixa[0] + deslocamento, caixa[1] + 4, tam, true);
  return threshold(rolo);
}

/** Etiqueta TikTok conforme a orientação escolhida. Antes de desenhar, a trava (como na Shopee) troca cada SKU,
 * quantidade e variação pela leitura exata da Packing List; o que não for certeza sai com [CONFERIR]. */
export function compor(envio: Gray, lista: Gray, resumo: string, sku: string, orientacao: string, codigos: CodigosEnvio | null, travar: (resumo: string, sku: string) => { resumo: string; sku: string }): Composicao {
  const t = travar(resumo, sku);
  if (orientacao === 'vertical') return { imagem: comporFaixa(envio, t.resumo, t.sku), listaExtra: linhasReforco(t.resumo).length > 1 };
  return comporPainel(envio, lista, t.resumo, t.sku, orientacao !== 'horizontal', codigos);
}

/** Etiquetas extras (816 × 1200) com o reforço de todos os produtos, só para pedidos com mais de um produto. */
export function paginasExtras(resumoOriginal: string, sku = '', pedido = ''): Gray[] {
  const linhas = (resumoOriginal || '').split(/\r?\n/).filter((l) => l.trim());
  if (linhas.length <= 1) return [];
  const fecha = (itens: string[], numero: number, total: number) => {
    const pagina = new Gray(ROLO[0], ROLO[1]);
    const titulo = `LISTA DO PEDIDO ${pedido}`.trim() + (total > 1 ? `  (${numero}/${total})` : '');
    const [t, tam] = textoQueCabe(titulo, 780, 26);
    drawText(pagina, t, 18, 16, tam, true);
    const painel = criarReforco(itens.join('\n'), sku, 780);
    if (70 + painel.h > ROLO[1]) throw new Error('Um produto não coube na lista do pedido. Confira os dados de controle.');
    paste(pagina, painel, 18, 64);
    return threshold(pagina);
  };
  // Reparte os produtos em páginas que caibam no rolo.
  const grupos: string[][] = [];
  let atual: string[] = [];
  for (const l of linhas) {
    if (atual.length && 70 + criarReforco([...atual, l].join('\n'), sku, 780).h > ROLO[1]) {
      grupos.push(atual);
      atual = [];
    }
    atual.push(l);
  }
  grupos.push(atual);
  return grupos.map((g, n) => fecha(g, n + 1, grupos.length));
}
