// OCR no navegador com Tesseract.js (equivale ao leitor reserva do programa: Node + Tesseract).
// Dois "workers" em paralelo; cada pedido de leitura define seus próprios parâmetros.
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { Gray, expand, resizeLanczos, toPngBlob } from './imagem';

export interface LinhaOcr {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export type ModoOcr = 'bloco' | 'id' | 'pagina';

const IDIOMA = 'por';
const QUANTIDADE_WORKERS = 2;

interface Vaga {
  worker: Promise<Worker>;
  fila: Promise<unknown>;
}
let vagas: Vaga[] | null = null;
let proxima = 0;

function iniciar() {
  if (!vagas)
    vagas = Array.from({ length: QUANTIDADE_WORKERS }, () => ({ worker: createWorker(IDIOMA, 1), fila: Promise.resolve() }));
  return vagas;
}

/** Pré-carrega o OCR (baixa o idioma na primeira vez). */
export async function prepararOcr() {
  await Promise.all(iniciar().map((v) => v.worker));
}

export async function encerrarOcr() {
  if (!vagas) return;
  const lista = vagas;
  vagas = null;
  await Promise.all(lista.map(async (v) => (await v.worker).terminate()));
}

/** Amplia a entrada do OCR (só a leitura; a etiqueta não muda). */
export function ampliar(im: Gray, escala: number, borda = 40) {
  const r = escala === 1 ? im : resizeLanczos(im, im.w * escala, im.h * escala);
  return expand(r, borda);
}

export async function ocr(im: Gray, modo: ModoOcr): Promise<{ texto: string; linhas: LinhaOcr[]; confianca: number }> {
  const lista = iniciar();
  const vaga = lista[proxima++ % lista.length];
  const png = await toPngBlob(im);
  const tarefa = vaga.fila.then(async () => {
    const w = await vaga.worker;
    await w.setParameters({
      tessedit_pageseg_mode: modo === 'pagina' ? PSM.AUTO : modo === 'id' ? PSM.SINGLE_LINE : PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: modo === 'id' ? '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ' : '',
      preserve_interword_spaces: '1',
    });
    const { data } = await w.recognize(png, {}, { text: true, blocks: modo === 'pagina' });
    const linhas: LinhaOcr[] = [];
    for (const b of data.blocks || [])
      for (const p of b.paragraphs || [])
        for (const l of p.lines || []) {
          const text = String(l.text || '').trim();
          if (!text || !l.bbox) continue;
          linhas.push({ text, x: l.bbox.x0, y: l.bbox.y0, w: l.bbox.x1 - l.bbox.x0, h: l.bbox.y1 - l.bbox.y0 });
        }
    linhas.sort((a, b) => a.y - b.y || a.x - b.x);
    return { texto: (data.text || '').trim(), linhas, confianca: data.confidence ?? 0 };
  });
  vaga.fila = tarefa.catch(() => undefined);
  return tarefa;
}
