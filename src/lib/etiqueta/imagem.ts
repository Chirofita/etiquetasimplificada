// Imagem em tons de cinza (0 = preto, 255 = branco), equivalente ao modo 'L' do Pillow usado no programa original.
// Todas as operações são feitas em pixels, sem depender do navegador, exceto o desenho de texto (canvas).

export class Gray {
  w: number;
  h: number;
  d: Uint8ClampedArray;
  constructor(w: number, h: number, d?: Uint8ClampedArray, fill = 255) {
    this.w = w;
    this.h = h;
    this.d = d ?? new Uint8ClampedArray(w * h).fill(fill);
  }
  get(x: number, y: number) {
    return this.d[y * this.w + x];
  }
  set(x: number, y: number, v: number) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.d[y * this.w + x] = v;
  }
  clone() {
    return new Gray(this.w, this.h, new Uint8ClampedArray(this.d));
  }
}

/** Recorte (esquerda, topo, direita, base) como no Pillow; fora da imagem fica branco. */
export function crop(im: Gray, x0: number, y0: number, x1: number, y1: number): Gray {
  const w = Math.max(0, x1 - x0), h = Math.max(0, y1 - y0);
  const out = new Gray(w, h);
  for (let y = 0; y < h; y++) {
    const sy = y + y0;
    if (sy < 0 || sy >= im.h) continue;
    for (let x = 0; x < w; x++) {
      const sx = x + x0;
      if (sx < 0 || sx >= im.w) continue;
      out.d[y * w + x] = im.d[sy * im.w + sx];
    }
  }
  return out;
}

/** Cola `src` em `dst` na posição (x, y). */
export function paste(dst: Gray, src: Gray, x: number, y: number) {
  for (let j = 0; j < src.h; j++) {
    const dy = y + j;
    if (dy < 0 || dy >= dst.h) continue;
    for (let i = 0; i < src.w; i++) {
      const dx = x + i;
      if (dx < 0 || dx >= dst.w) continue;
      dst.d[dy * dst.w + dx] = src.d[j * src.w + i];
    }
  }
}

/** Preenche um retângulo (esquerda, topo, direita, base exclusivos) com um valor. */
export function fillBox(dst: Gray, x0: number, y0: number, x1: number, y1: number, v: number) {
  for (let y = Math.max(0, y0); y < Math.min(dst.h, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(dst.w, x1); x++) dst.d[y * dst.w + x] = v;
}

/** Image.Transpose.ROTATE_270 do Pillow: 90° no sentido horário. */
export function rotate270(im: Gray): Gray {
  const out = new Gray(im.h, im.w);
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) out.d[y * out.w + x] = im.d[(im.h - 1 - x) * im.w + y];
  return out;
}

/** Image.Transpose.ROTATE_90 do Pillow: 90° no sentido anti-horário. */
export function rotate90(im: Gray): Gray {
  const out = new Gray(im.h, im.w);
  for (let y = 0; y < out.h; y++)
    for (let x = 0; x < out.w; x++) out.d[y * out.w + x] = im.d[x * im.w + (im.w - 1 - y)];
  return out;
}

export function threshold(im: Gray, limite = 128): Gray {
  const out = new Gray(im.w, im.h);
  for (let i = 0; i < im.d.length; i++) out.d[i] = im.d[i] < limite ? 0 : 255;
  return out;
}

export function invert(im: Gray): Gray {
  const out = new Gray(im.w, im.h);
  for (let i = 0; i < im.d.length; i++) out.d[i] = 255 - im.d[i];
  return out;
}

/** Caixa dos pixels não brancos (ImageOps.invert(im).getbbox()), ou null. */
export function inkBBox(im: Gray, limiteBranco = 255): [number, number, number, number] | null {
  let x0 = im.w, y0 = im.h, x1 = -1, y1 = -1;
  for (let y = 0; y < im.h; y++)
    for (let x = 0; x < im.w; x++)
      if (im.d[y * im.w + x] < limiteBranco) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : [x0, y0, x1 + 1, y1 + 1];
}

export function rowMin(im: Gray, y: number, x0 = 0, x1 = im.w) {
  let m = 255;
  for (let x = x0; x < x1; x++) if (im.d[y * im.w + x] < m) m = im.d[y * im.w + x];
  return m;
}

export function minMax(im: Gray): [number, number] {
  let a = 255, b = 0;
  for (const v of im.d) {
    if (v < a) a = v;
    if (v > b) b = v;
  }
  return [a, b];
}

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

/** Expande com borda (ImageOps.expand). */
export function expand(im: Gray, borda: number, fill = 255): Gray {
  const out = new Gray(im.w + borda * 2, im.h + borda * 2, undefined, fill);
  paste(out, im, borda, borda);
  return out;
}

// ------------------------------------------------------------------ redimensionamento (como o Pillow)

function sinc(x: number) {
  if (x === 0) return 1;
  x *= Math.PI;
  return Math.sin(x) / x;
}
function lanczos3(x: number) {
  return x > -3 && x < 3 ? sinc(x) * sinc(x / 3) : 0;
}

function pesos(entrada: number, saida: number) {
  const escala = entrada / saida;
  const fator = Math.max(escala, 1);
  const suporte = 3 * fator;
  const lista: { inicio: number; w: Float64Array }[] = [];
  for (let i = 0; i < saida; i++) {
    const centro = (i + 0.5) * escala;
    const inicio = Math.max(0, Math.floor(centro - suporte));
    const fim = Math.min(entrada, Math.ceil(centro + suporte));
    const w = new Float64Array(fim - inicio);
    let soma = 0;
    for (let j = inicio; j < fim; j++) {
      const v = lanczos3((j - centro + 0.5) / fator);
      w[j - inicio] = v;
      soma += v;
    }
    if (soma !== 0) for (let k = 0; k < w.length; k++) w[k] /= soma;
    lista.push({ inicio, w });
  }
  return lista;
}

/** Image.Resampling.LANCZOS (separável, horizontal e depois vertical). */
export function resizeLanczos(im: Gray, w: number, h: number): Gray {
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  const px = pesos(im.w, w);
  const tmp = new Float64Array(w * im.h);
  for (let y = 0; y < im.h; y++) {
    const linha = y * im.w;
    for (let x = 0; x < w; x++) {
      const { inicio, w: pw } = px[x];
      let s = 0;
      for (let k = 0; k < pw.length; k++) s += im.d[linha + inicio + k] * pw[k];
      tmp[y * w + x] = s;
    }
  }
  const py = pesos(im.h, h);
  const out = new Gray(w, h);
  for (let y = 0; y < h; y++) {
    const { inicio, w: pw } = py[y];
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = 0; k < pw.length; k++) s += tmp[(inicio + k) * w + x] * pw[k];
      out.d[y * w + x] = Math.round(s);
    }
  }
  return out;
}

/** Image.Resampling.NEAREST. */
export function resizeNearest(im: Gray, w: number, h: number): Gray {
  const out = new Gray(w, h);
  const ex = im.w / w, ey = im.h / h;
  for (let y = 0; y < h; y++) {
    const sy = Math.min(im.h - 1, Math.floor((y + 0.5) * ey));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(im.w - 1, Math.floor((x + 0.5) * ex));
      out.d[y * w + x] = im.d[sy * im.w + sx];
    }
  }
  return out;
}

// ------------------------------------------------------------------ desenho de formas

/** Linha horizontal ou vertical (como as usadas no programa), com espessura. */
export function line(im: Gray, x0: number, y0: number, x1: number, y1: number, v = 0, largura = 1) {
  const a = Math.floor((largura - 1) / 2);
  if (y0 === y1) {
    for (let y = y0 - a; y < y0 - a + largura; y++)
      for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) im.set(x, y, v);
  } else if (x0 === x1) {
    for (let x = x0 - a; x < x0 - a + largura; x++)
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) im.set(x, y, v);
  } else {
    throw new Error('Somente linhas horizontais ou verticais.');
  }
}

/** Retângulo com coordenadas inclusivas, como ImageDraw.rectangle. */
export function rectangle(im: Gray, x0: number, y0: number, x1: number, y1: number, opts: { fill?: number; outline?: number; width?: number }) {
  if (opts.fill !== undefined) fillBox(im, x0, y0, x1 + 1, y1 + 1, opts.fill);
  if (opts.outline !== undefined) {
    const w = opts.width ?? 1;
    fillBox(im, x0, y0, x1 + 1, y0 + w, opts.outline);
    fillBox(im, x0, y1 - w + 1, x1 + 1, y1 + 1, opts.outline);
    fillBox(im, x0, y0, x0 + w, y1 + 1, opts.outline);
    fillBox(im, x1 - w + 1, y0, x1 + 1, y1 + 1, opts.outline);
  }
}

// ------------------------------------------------------------------ texto (canvas)

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type CanvasLike = { width: number; height: number; getContext(t: '2d'): unknown };
let fabrica: (w: number, h: number) => CanvasLike = (w, h) => {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
};
/** Permite trocar o canvas (ex.: testes no Node com @napi-rs/canvas). */
export function setCanvasFactory(f: (w: number, h: number) => CanvasLike) {
  fabrica = f;
}
export function novoCanvas(w: number, h: number) {
  return fabrica(w, h);
}

export const FAMILIA_FONTE = 'Arial, "Liberation Sans", Helvetica, sans-serif';
export function fonte(tamanho: number, negrito = false) {
  return `${negrito ? 'bold ' : ''}${tamanho}px ${FAMILIA_FONTE}`;
}

let medidor: Ctx | null = null;
export function textLength(texto: string, tamanho: number, negrito = false) {
  if (!medidor) medidor = fabrica(8, 8).getContext('2d') as Ctx;
  medidor.font = fonte(tamanho, negrito);
  return medidor.measureText(texto).width;
}

/** Escreve texto preto com o canto superior esquerdo em (x, y), mesclando (o mais escuro prevalece). */
export function drawText(im: Gray, texto: string, x: number, y: number, tamanho: number, negrito = false) {
  if (!texto) return;
  // Folga em cima: acentos de maiúsculas ("Ê", "Ã") passam do topo do quadro do texto e eram cortados ("CONFERENCIA").
  // O texto continua no mesmo lugar: desenha `folga` pontos abaixo e cola `folga` pontos acima.
  const folga = Math.ceil(tamanho * 0.35);
  const largura = Math.ceil(textLength(texto, tamanho, negrito)) + 4;
  const altura = Math.ceil(tamanho * 1.4) + 4 + folga;
  const c = fabrica(largura, altura);
  const ctx = c.getContext('2d') as Ctx;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, largura, altura);
  ctx.fillStyle = '#000';
  ctx.font = fonte(tamanho, negrito);
  ctx.textBaseline = 'top';
  ctx.fillText(texto, 0, folga);
  const px = ctx.getImageData(0, 0, largura, altura).data;
  const ox = Math.round(x), oy = Math.round(y) - folga;
  for (let j = 0; j < altura; j++)
    for (let i = 0; i < largura; i++) {
      const v = px[(j * largura + i) * 4];
      const dx = ox + i, dy = oy + j;
      if (dx < 0 || dy < 0 || dx >= im.w || dy >= im.h) continue;
      const k = dy * im.w + dx;
      if (v < im.d[k]) im.d[k] = v;
    }
}

/** Altura aproximada (base) do texto desenhado com drawText, para conferências de espaço. */
export function textHeight(tamanho: number) {
  return Math.ceil(tamanho * 1.15);
}

// ------------------------------------------------------------------ conversões

export function toImageData(im: Gray): ImageData {
  const rgba = new Uint8ClampedArray(im.w * im.h * 4);
  for (let i = 0; i < im.d.length; i++) {
    const v = im.d[i];
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = v;
    rgba[i * 4 + 3] = 255;
  }
  if (typeof ImageData !== 'undefined') return new ImageData(rgba, im.w, im.h);
  return { data: rgba, width: im.w, height: im.h, colorSpace: 'srgb' } as ImageData;
}

export function toCanvas(im: Gray) {
  const c = fabrica(im.w, im.h);
  const ctx = c.getContext('2d') as Ctx;
  const data = ctx.createImageData(im.w, im.h);
  data.data.set(toImageData(im).data);
  ctx.putImageData(data, 0, 0);
  return c;
}

export function fromImageData(data: { data: Uint8ClampedArray; width: number; height: number }): Gray {
  const out = new Gray(data.width, data.height);
  for (let i = 0; i < out.d.length; i++) {
    const r = data.data[i * 4], g = data.data[i * 4 + 1], b = data.data[i * 4 + 2];
    out.d[i] = Math.round((r * 299 + g * 587 + b * 114) / 1000);
  }
  return out;
}

export async function toPngBlob(im: Gray): Promise<Blob> {
  const c = toCanvas(im) as unknown as OffscreenCanvas & HTMLCanvasElement;
  if (typeof c.convertToBlob === 'function') return c.convertToBlob({ type: 'image/png' });
  return new Promise((ok, erro) => c.toBlob((b) => (b ? ok(b) : erro(new Error('Falha ao gerar PNG.'))), 'image/png'));
}

export async function fromPngBlob(blob: Blob): Promise<Gray> {
  const bmp = await createImageBitmap(blob);
  const c = fabrica(bmp.width, bmp.height);
  const ctx = c.getContext('2d') as Ctx;
  ctx.drawImage(bmp, 0, 0);
  return fromImageData(ctx.getImageData(0, 0, bmp.width, bmp.height));
}
