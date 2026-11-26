// Desenha etiquetas ZPL "de texto" (Mercado Livre) numa imagem, sem impressora — tradução de zpl_render.py do desktop.
//
// Suporta só os comandos usados nos modelos testados; um comando desconhecido interrompe a leitura com aviso, em vez de
// desenhar uma etiqueta incompleta sem avisar. Códigos de barras e QR são GERADOS a partir dos dados do ZPL (não
// reduzidos de uma imagem): em qualquer escala, as barras têm largura inteira e o conteúdo é exatamente o original.
//
// Comandos: ^XA ^XZ ^LH ^FO ^FD ^FS ^FH ^FX ^CI ^MC ^PW ^LL ^A0 (fonte escalável) ^FB ^FR ^GB ^GFA ^BY ^BC ^BQ.
// Texto: a fonte 0 da Zebra (condensada) é imitada com Arial Bold estreitada a 82% (como no desktop), sem kerning, com a linha de base
// onde o Pillow a põe; fica muito parecido com o desktop, não idêntico (o desenho das letras é do navegador).
import { Gray, crop, fonte, invert, novoCanvas, paste, rectangle, threshold } from './imagem';
import { decodificarGfa } from './tiktok';
import { codigoBarras } from './gerador';

export const LARGURA = 812; // 4 x 6 pol. a 203 DPI (o ZPL do Mercado Livre não define ^PW/^LL)
export const ALTURA = 1218;
const IGNORADOS = new Set(['MC', 'CI', 'FX', 'PQ', 'PR', 'MD', 'MT', 'MM', 'MN', 'PO', 'LT', 'LS', 'JM', 'MU']);

export type Comando = [nome: string, parametros: string];

/** round() do Python: o meio vai para o par (2.5 → 2, 3.5 → 4). As posições saem iguais às do desktop. */
export function pyRound(x: number) {
  const f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

// ---------------------------------------------------------------- leitura dos comandos

/** Lista de (comando, parâmetros). ^FD guarda o texto até ^FS. ^A0 vira ['A', '0N,24,24']. */
export function comandos(texto: string): Comando[] {
  const saida: Comando[] = [];
  let i = 0;
  while (i < texto.length) {
    if (texto[i] !== '^' && texto[i] !== '~') {
      i++;
      continue;
    }
    let nome = texto.slice(i + 1, i + 3).toUpperCase();
    if (nome === 'FD') {
      let fim = texto.indexOf('^FS', i);
      if (fim < 0) fim = texto.length;
      saida.push(['FD', texto.slice(i + 3, fim)]);
      i = fim;
      continue;
    }
    if (nome === 'FX') {
      const fim = texto.indexOf('^', i + 3);
      i = fim < 0 ? texto.length : fim;
      continue;
    }
    let inicio: number;
    if (nome.slice(0, 1) === 'A' && nome.slice(1, 2) !== '' && nome.slice(1, 2) !== '@') {
      nome = 'A'; // ^A0N,24,24 -> fonte '0'
      inicio = i + 2;
    } else inicio = i + 3;
    let fim = texto.length;
    for (const marca of ['^', '~']) {
      const achou = texto.indexOf(marca, inicio);
      if (achou >= 0) fim = Math.min(fim, achou);
    }
    saida.push([nome, texto.slice(inicio, fim).replace(/^[\r\n]+|[\r\n]+$/g, '')]);
    i = fim;
  }
  return saida;
}

/** Divide o arquivo em etiquetas (^XA ... ^XZ), cada uma como lista de comandos. */
export function rotulos(texto: string): Comando[][] {
  const etiquetas: Comando[][] = [];
  let atual: Comando[] | null = null;
  for (const [nome, param] of comandos(texto)) {
    if (nome === 'XA') atual = [];
    else if (nome === 'XZ') {
      if (atual !== null) etiquetas.push(atual);
      atual = null;
    } else if (atual !== null) atual.push([nome, param]);
  }
  return etiquetas;
}

/** Padrão de número com casas decimais (o `3.0` do Python); número simples = inteiro. */
export class Real {
  constructor(readonly valor: number) {}
}
export type Padrao = number | string | Real;

/** Parâmetros separados por vírgula, convertidos pelo tipo do padrão; vazio ou inválido = o padrão. */
export function numeros(param: string, padroes: readonly Padrao[]): (number | string)[] {
  const partes = param.split(',').map((p) => p.trim());
  return padroes.map((padrao, k) => {
    const bruto = k < partes.length ? partes[k] : '';
    const valor = padrao instanceof Real ? padrao.valor : padrao;
    if (bruto === '') return valor;
    if (typeof padrao === 'string') return bruto;
    if (padrao instanceof Real) return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(bruto) ? Number(bruto) : valor;
    return /^[+-]?\d+$/.test(bruto) ? parseInt(bruto, 10) : valor;
  });
}

const codificador = new TextEncoder();
/** Texto do campo: a Zebra ignora quebras de linha; com ^FH, "_C3_A9" são bytes em hexadecimal (UTF-8). */
export function textoDoCampo(dados: string, hexAtivo: boolean, indicador = '_') {
  dados = dados.replace(/[\r\n]/g, '');
  if (!hexAtivo) return dados;
  const bytes: number[] = [];
  let i = 0;
  while (i < dados.length) {
    const par = dados.slice(i + 1, i + 3);
    if (dados[i] === indicador && /^[0-9A-Fa-f]{2}$/.test(par)) {
      bytes.push(parseInt(par, 16));
      i += 3;
    } else {
      const ch = String.fromCodePoint(dados.codePointAt(i)!);
      for (const b of codificador.encode(ch)) bytes.push(b);
      i += ch.length;
    }
  }
  return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
}

// ---------------------------------------------------------------- gráfico reduzido (LANCZOS do Pillow, ponto a ponto)

const PRECISAO = 22; // PRECISION_BITS do Pillow (32 - 8 - 2)
function lanczos(x: number) {
  const sinc = (v: number) => (v === 0 ? 1 : Math.sin(v * Math.PI) / (v * Math.PI));
  return x >= -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0;
}
/** Coeficientes de uma passada, em ponto fixo, como precompute_coeffs + normalize_coeffs_8bpc do Pillow. */
function coeficientes(entrada: number, saida: number) {
  const escala = entrada / saida;
  const filtro = Math.max(escala, 1);
  const suporte = 3 * filtro;
  return Array.from({ length: saida }, (_, xx) => {
    const centro = (xx + 0.5) * escala;
    const xmin = Math.max(0, Math.trunc(centro - suporte + 0.5));
    const xmax = Math.min(entrada, Math.trunc(centro + suporte + 0.5)) - xmin;
    const k: number[] = [];
    let soma = 0;
    for (let x = 0; x < xmax; x++) {
      k.push(lanczos((x + xmin - centro + 0.5) / filtro));
      soma += k[x];
    }
    return { xmin, k: k.map((v) => (soma !== 0 ? v / soma : v)).map((v) => Math.trunc(v * (1 << PRECISAO) + (v < 0 ? -0.5 : 0.5))) };
  });
}
const clip8 = (s: number) => Math.min(255, Math.max(0, Math.floor(s / (1 << PRECISAO))));

/** Image.resize(LANCZOS) do Pillow para imagens 'L', com a mesma conta em ponto fixo e o arredondamento para 8 bits
 * entre a passada horizontal e a vertical: o gráfico (^GFA) reduzido sai ponto a ponto igual ao do desktop. */
export function reduzirComoPillow(im: Gray, w: number, h: number): Gray {
  let atual = im;
  if (w !== im.w) {
    const cs = coeficientes(im.w, w);
    const out = new Gray(w, im.h);
    for (let y = 0; y < im.h; y++)
      for (let x = 0; x < w; x++) {
        const { xmin, k } = cs[x];
        let s = 1 << (PRECISAO - 1);
        for (let i = 0; i < k.length; i++) s += im.d[y * im.w + xmin + i] * k[i];
        out.d[y * w + x] = clip8(s);
      }
    atual = out;
  }
  if (h !== atual.h) {
    const cs = coeficientes(atual.h, h);
    const out = new Gray(atual.w, h);
    for (let y = 0; y < h; y++) {
      const { xmin, k } = cs[y];
      for (let x = 0; x < atual.w; x++) {
        let s = 1 << (PRECISAO - 1);
        for (let i = 0; i < k.length; i++) s += atual.d[(xmin + i) * atual.w + x] * k[i];
        out.d[y * atual.w + x] = clip8(s);
      }
    }
    atual = out;
  }
  return atual;
}

// ---------------------------------------------------------------- texto

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
let medidor: Ctx | null = null;
function prepararFonte(ctx: Ctx, tamanho: number) {
  ctx.font = fonte(tamanho, true);
  if ('fontKerning' in ctx) ctx.fontKerning = 'none'; // o Pillow do desktop não aplica kerning
}
// O Pillow avança cada letra um número inteiro de pontos (avanço com hinting); o navegador avança frações. Em textos
// longos (os 44 dígitos da chave) a diferença se acumula: cada letra é posta com o avanço arredondado, como no desktop.
const avancos = new Map<string, number>();
function avanco(letra: string, tamanho: number) {
  const k = `${tamanho}|${letra}`;
  let v = avancos.get(k);
  if (v === undefined) {
    if (!medidor) medidor = novoCanvas(8, 8).getContext('2d') as Ctx;
    prepararFonte(medidor, tamanho);
    v = Math.round(medidor.measureText(letra).width);
    avancos.set(k, v);
  }
  return v;
}
/** Largura do texto na fonte da etiqueta (textlength do Pillow: soma dos avanços inteiros). */
export function larguraTexto(texto: string, tamanho: number) {
  let w = 0;
  for (const letra of texto) w += avanco(letra, tamanho);
  return w;
}

/** Tamanho da fonte do campo (a fonte condensada do desktop: nunca abaixo de 4). */
const tamanhoFonte = (tamanho: number) => Math.max(4, tamanho);

interface LinhaTexto {
  texto: string;
  x: number;
  y: number;
}

/** Cobertura do texto (0 = nada, 255 = ponto inteiro), como a camada do Pillow (texto branco sobre preto). O canto
 * (x, y) de cada linha é o do Pillow: a linha de base fica no ascendente da Arial (1854/2048 do tamanho, arredondado
 * para cima). Devolve só a região com texto e a posição dela na etiqueta. */
function cobertura(linhas: LinhaTexto[], tamanho: number): { im: Gray; x: number; y: number } | null {
  const visiveis = linhas.filter((l) => l.texto);
  if (!visiveis.length) return null;
  const ascendente = Math.ceil((tamanho * 1854) / 2048);
  const larguras = visiveis.map((l) => larguraTexto(l.texto, tamanho));
  const x0 = Math.floor(Math.min(...visiveis.map((l) => l.x))) - 4;
  const y0 = Math.floor(Math.min(...visiveis.map((l) => l.y))) - Math.ceil(tamanho * 0.4) - 2; // acentos acima
  const x1 = Math.ceil(Math.max(...visiveis.map((l, k) => l.x + larguras[k]))) + Math.ceil(tamanho * 0.25) + 4;
  const y1 = Math.ceil(Math.max(...visiveis.map((l) => l.y))) + Math.ceil(tamanho * 1.3) + 4;
  const w = x1 - x0, h = y1 - y0;
  const ctx = novoCanvas(w, h).getContext('2d') as Ctx;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  prepararFonte(ctx, tamanho);
  ctx.textBaseline = 'alphabetic';
  for (const l of visiveis) {
    let x = l.x - x0;
    for (const letra of l.texto) {
      ctx.fillText(letra, x, l.y - y0 + ascendente);
      x += avanco(letra, tamanho);
    }
  }
  const px = ctx.getImageData(0, 0, w, h).data;
  const im = new Gray(w, h);
  for (let i = 0; i < w * h; i++) im.d[i] = px[i * 4];
  return { im, x: x0, y: y0 };
}

// A fonte 0 da Zebra (CG Triumvirate Bold Condensed) é mais estreita que a Arial Bold que a imita: sem estreitar, o
// texto invadia o campo vizinho (lote real de 26/11: a rota "XGR2_1A" em cima do horário "01:00"). Igual ao desktop.
export const CONDENSADA = 0.82;

/** Uma linha estreitada na horizontal por `fator`, como _linha_estreita do desktop: desenhada inteira e reduzida só na
 * largura com o LANCZOS do Pillow (reduzirComoPillow). */
function linhaEstreita(texto: string, tamanho: number, px: number, py: number, fator: number) {
  const m = tamanho;
  const fx = px - Math.floor(px), fy = py - Math.floor(py);
  const largura = Math.floor(larguraTexto(texto, tamanho)) + 2 * m, altura = 2 * m + Math.floor(tamanho * 1.3);
  const ctx = novoCanvas(largura, altura).getContext('2d') as Ctx;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, largura, altura);
  ctx.fillStyle = '#fff';
  prepararFonte(ctx, tamanho);
  ctx.textBaseline = 'alphabetic';
  let x = m + fx;
  for (const letra of texto) {
    ctx.fillText(letra, x, m + fy + Math.ceil((tamanho * 1854) / 2048));
    x += avanco(letra, tamanho);
  }
  const px2 = ctx.getImageData(0, 0, largura, altura).data;
  const im = new Gray(largura, altura);
  for (let i = 0; i < largura * altura; i++) im.d[i] = px2[i * 4];
  return { im: reduzirComoPillow(im, Math.max(1, pyRound(largura * fator)), altura), x: pyRound(px - (m + fx) * fator), y: Math.floor(py) - m };
}

/** Cobertura de várias linhas estreitadas, juntas numa camada só (o mais claro prevalece, como ImageChops.lighter). */
function coberturaEstreita(linhas: LinhaTexto[], tamanho: number, fator: number): { im: Gray; x: number; y: number } | null {
  const partes = linhas.filter((l) => l.texto).map((l) => linhaEstreita(l.texto, tamanho, l.x, l.y, fator));
  if (!partes.length) return null;
  const x0 = Math.min(...partes.map((p) => p.x)), y0 = Math.min(...partes.map((p) => p.y));
  const x1 = Math.max(...partes.map((p) => p.x + p.im.w)), y1 = Math.max(...partes.map((p) => p.y + p.im.h));
  const im = new Gray(x1 - x0, y1 - y0, undefined, 0);
  for (const p of partes)
    for (let j = 0; j < p.im.h; j++)
      for (let i = 0; i < p.im.w; i++) {
        const k = (p.y - y0 + j) * im.w + (p.x - x0 + i);
        im.d[k] = Math.max(im.d[k], p.im.d[j * p.im.w + i]);
      }
  return { im, x: x0, y: y0 };
}

/** Texto preto onde a cobertura passa da metade (paste(0, mask=...) do desktop). */
function pintar(imagem: Gray, camada: { im: Gray; x: number; y: number }) {
  const { im, x, y } = camada;
  for (let j = 0; j < im.h; j++)
    for (let i = 0; i < im.w; i++) if (im.d[j * im.w + i] >= 128) imagem.set(x + i, y + j, 0);
}

/** Texto em Arial Bold com o canto (x, y) onde o Pillow do desktop o põe (desenho.text(..., font=fonte(tamanho, True))):
 * usado na faixa da etiqueta do Mercado Livre, para sair na mesma altura do desktop. */
export function escrever(imagem: Gray, texto: string, x: number, y: number, tamanho: number) {
  const camada = cobertura([{ texto, x, y }], tamanho);
  if (camada) pintar(imagem, camada);
}

/** Texto invertido (^FR): diferença entre a etiqueta e a camada (ImageChops.difference do desktop). */
function inverter(imagem: Gray, camada: { im: Gray; x: number; y: number }) {
  const { im, x, y } = camada;
  for (let j = 0; j < im.h; j++)
    for (let i = 0; i < im.w; i++) {
      const dx = x + i, dy = y + j;
      if (dx < 0 || dy < 0 || dx >= imagem.w || dy >= imagem.h) continue;
      const k = dy * imagem.w + dx;
      imagem.d[k] = Math.abs(imagem.d[k] - im.d[j * im.w + i]);
    }
}

/** Quebra de linha do ^FB (palavra por palavra; uma palavra maior que o bloco fica sozinha na linha). */
export function quebrar(texto: string, tamanho: number, largura: number, fator = 1) {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(' ')) {
    const tentativa = (atual + ' ' + palavra).trim();
    if (larguraTexto(tentativa, tamanho) * fator <= largura || !atual) atual = tentativa;
    else {
      linhas.push(atual);
      atual = palavra;
    }
  }
  linhas.push(atual);
  return linhas;
}

// ---------------------------------------------------------------- desenho

export interface CodigoDesenhado {
  tipo: 'Code128' | 'QRCode';
  texto: string;
  caixa: [number, number, number, number];
}

interface Campo {
  origem?: [number, number];
  fonte?: [number, number];
  tipo?: 'texto' | 'code128' | 'qr';
  bloco?: [number, number, number, string];
  inverso?: boolean;
  hex?: boolean;
  dados?: string;
  barra?: [number, number, number];
  altura?: number;
  legenda?: boolean;
  ampliacao?: number;
}

/** Desenha uma etiqueta (lista de comandos) em tons de cinza (preto = 0), na escala pedida.
 * Barras: módulo = arredondamento de (módulo original × escala), nunca abaixo de `moduloMinimo`.
 * Devolve a imagem e os códigos desenhados (tipo, texto, caixa na imagem), para conferência e redesenho. */
export async function desenhar(etiqueta: Comando[], escala = 1, opcoes: { largura?: number; altura?: number; moduloMinimo?: number } = {}): Promise<{ imagem: Gray; codigos: CodigoDesenhado[] }> {
  const s = escala;
  const moduloMinimo = opcoes.moduloMinimo ?? 1;
  const imagem = new Gray(pyRound((opcoes.largura || LARGURA) * s), pyRound((opcoes.altura || ALTURA) * s));
  let casa: [number, number] = [0, 0];
  let campo: Campo = {};
  let padraoBarra: [number, number, number] = [2, 3.0, 10];
  const codigos: CodigoDesenhado[] = [];

  const fimDeCampo = async () => {
    if (campo.dados === undefined) {
      campo = {};
      return;
    }
    const [x0, y0] = campo.origem ?? [0, 0];
    const x = pyRound((x0 + casa[0]) * s), y = pyRound((y0 + casa[1]) * s);
    const texto = textoDoCampo(campo.dados, campo.hex ?? false);
    const tipo = campo.tipo ?? 'texto';
    if (tipo === 'texto') {
      const [alto, larg] = campo.fonte ?? [30, 30];
      const fator = CONDENSADA * (alto ? larg / alto : 1); // ^A0N,altura,largura: a largura também estreita
      const tamanho = tamanhoFonte(pyRound(alto * s * 0.95));
      const bloco = campo.bloco;
      let linhas = [texto];
      if (bloco) {
        const [larguraBloco, maxLinhas] = bloco;
        linhas = quebrar(texto, tamanho, larguraBloco * s, fator).slice(0, Math.max(1, maxLinhas));
      }
      const posicoes = linhas.map((linha, k) => {
        let px = x;
        if (bloco) {
          const w = larguraTexto(linha, tamanho) * fator;
          if (bloco[3] === 'C') px = x + (bloco[0] * s - w) / 2;
          else if (bloco[3] === 'R') px = x + bloco[0] * s - w;
        }
        return { texto: linha, x: px, y: y + k * (alto + (bloco ? bloco[2] : 0)) * s };
      });
      const camada = fator === 1 ? cobertura(posicoes, tamanho) : coberturaEstreita(posicoes, tamanho, fator);
      if (camada) (campo.inverso ? inverter : pintar)(imagem, camada);
    } else if (tipo === 'code128') {
      const [modulo, , alturaPadrao] = campo.barra ?? padraoBarra;
      const alturaBarra = campo.altura || alturaPadrao;
      const conteudo = texto.replace(/>[0-9:;<=>]/g, ''); // códigos de invocação (>: >; ...) não fazem parte do dado
      const m = Math.max(moduloMinimo, pyRound(modulo * s));
      const codigo = await codigoBarras(conteudo, 'Code128', m, Math.max(1, pyRound(alturaBarra * s)));
      paste(imagem, codigo, x, y);
      if (campo.legenda) {
        const tamanho = tamanhoFonte(pyRound(26 * s));
        const w = larguraTexto(conteudo, tamanho);
        const camada = cobertura([{ texto: conteudo, x: x + (codigo.w - w) / 2, y: y + codigo.h + pyRound(4 * s) }], tamanho);
        if (camada) pintar(imagem, camada);
      }
      codigos.push({ tipo: 'Code128', texto: conteudo, caixa: [x, y, x + codigo.w, y + codigo.h] });
    } else {
      let nivel = 'M', conteudo = texto;
      const achou = texto.match(/^([HQML])([AM]),([\s\S]*)$/);
      if (achou) [nivel, conteudo] = [achou[1], achou[3]];
      const m = Math.max(moduloMinimo, pyRound((campo.ampliacao ?? 2) * s));
      const codigo = await codigoBarras(conteudo, 'QRCode', m, undefined, nivel);
      // A Zebra desloca o QR alguns pontos para baixo em relação a ^FO; o deslocamento exato não importa aqui.
      paste(imagem, codigo, x, y);
      codigos.push({ tipo: 'QRCode', texto: conteudo, caixa: [x, y, x + codigo.w, y + codigo.h] });
    }
    campo = {};
  };

  for (const [nome, param] of etiqueta) {
    if (IGNORADOS.has(nome)) continue;
    if (nome === 'LH') casa = numeros(param, [0, 0]) as [number, number];
    else if (nome === 'PW' || nome === 'LL') continue;
    else if (nome === 'FO') campo.origem = numeros(param, [0, 0]) as [number, number];
    else if (nome === 'A') {
      const resto = param.slice(1).replace(/^[NRIB]+/, '').replace(/^,+/, '');
      const [alto, larg] = numeros(resto, [30, 0]) as [number, number];
      campo.fonte = [alto, larg || alto];
      campo.tipo ??= 'texto';
    } else if (nome === 'FB') {
      const [w, linhas, espaco, alinhamento] = numeros(param, [0, 1, 0, 'L']) as [number, number, number, string];
      campo.bloco = [w, linhas, espaco, alinhamento.toUpperCase().slice(0, 1) || 'L'];
    } else if (nome === 'FR') campo.inverso = true;
    else if (nome === 'FH') campo.hex = true;
    else if (nome === 'FD') campo.dados = param;
    else if (nome === 'FS') await fimDeCampo();
    else if (nome === 'GB') {
      const [larg, alt, t] = numeros(param, [1, 1, 1]) as [number, number, number];
      const w = Math.max(larg, t), h = Math.max(alt, t);
      const [x0, y0] = campo.origem ?? [0, 0];
      const x = (x0 + casa[0]) * s, y = (y0 + casa[1]) * s;
      const caixa = [pyRound(x), pyRound(y), pyRound(x + w * s) - 1, pyRound(y + h * s) - 1];
      if (campo.inverso) paste(imagem, invert(crop(imagem, caixa[0], caixa[1], caixa[2] + 1, caixa[3] + 1)), caixa[0], caixa[1]);
      else if (t * 2 >= Math.min(w, h)) rectangle(imagem, caixa[0], caixa[1], caixa[2], caixa[3], { fill: 0 });
      else rectangle(imagem, caixa[0], caixa[1], caixa[2], caixa[3], { outline: 0, width: Math.max(1, pyRound(t * s)) });
      campo = {};
    } else if (nome === 'GF') {
      const achou = param.match(/^A,(\d+),(\d+),(\d+),([\s\S]*)$/);
      if (!achou) throw new Error('Gráfico ZPL (^GF) em formato não suportado.');
      let grafico = decodificarGfa(achou[4], parseInt(achou[2], 10), parseInt(achou[3], 10));
      if (s !== 1) grafico = reduzirComoPillow(grafico, Math.max(1, pyRound(grafico.w * s)), Math.max(1, pyRound(grafico.h * s)));
      const [x0, y0] = campo.origem ?? [0, 0];
      const gx = pyRound((x0 + casa[0]) * s), gy = pyRound((y0 + casa[1]) * s);
      for (let j = 0; j < grafico.h; j++)
        for (let i = 0; i < grafico.w; i++) if (grafico.d[j * grafico.w + i] < 128) imagem.set(gx + i, gy + j, 0);
      campo = {};
    } else if (nome === 'BY') {
      const [modulo, razao, alturaBarra] = numeros(param, [2, new Real(3.0), 10]) as [number, number, number];
      padraoBarra = [modulo, razao, alturaBarra];
      campo.barra = padraoBarra;
    } else if (nome === 'BC') {
      const [, alturaBarra, legenda] = numeros(param, ['N', 0, 'Y']) as [string, number, string];
      Object.assign(campo, { tipo: 'code128', altura: alturaBarra, legenda: String(legenda).toUpperCase() === 'Y' });
      campo.barra ??= padraoBarra;
    } else if (nome === 'BQ') {
      const [, , ampliacao] = numeros(param, ['N', 2, 2]) as [string, number, number];
      Object.assign(campo, { tipo: 'qr', ampliacao });
    } else throw new Error(`Comando ZPL não suportado nesta versão: ^${nome}. A conversão foi interrompida para evitar perda de dados.`);
  }
  return { imagem: threshold(imagem), codigos };
}
