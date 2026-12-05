// Web Worker do desenho das páginas de PDF: a parte pesada (tons de cinza, recorte e preto e branco) roda fora da tela,
// para a página não travar ao abrir PDFs grandes. São as MESMAS funções de imagem.ts, na mesma ordem que antes
// (fromImageData, depois threshold(crop(...))): o resultado é igual ponto a ponto. O pdf.js continua desenhando na tela
// (canvas); só os pixels vêm para cá, transferidos sem cópia.
import { Gray, crop, fromImageData, threshold } from './imagem';

export type PedidoDesenho =
  | { id: number; tipo: 'pagina'; chave: number; w: number; h: number; rgba: Uint8ClampedArray }
  | { id: number; tipo: 'faixa'; chave: number; topo: number; base: number }
  | { id: number; tipo: 'liberar' };
export type RespostaDesenho = { id: number; w?: number; h?: number; d?: Uint8ClampedArray; erro?: string };

let atual: { chave: number; inteira: Gray } | null = null;

const escopo = self as unknown as {
  onmessage: ((e: MessageEvent<PedidoDesenho>) => void) | null;
  postMessage(m: RespostaDesenho, transferir?: Transferable[]): void;
};

escopo.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.tipo === 'pagina') {
      atual = { chave: m.chave, inteira: fromImageData({ data: m.rgba, width: m.w, height: m.h }) };
      escopo.postMessage({ id: m.id });
    } else if (m.tipo === 'faixa') {
      if (!atual || atual.chave !== m.chave) throw new Error('página do PDF não está desenhada');
      const faixa = threshold(crop(atual.inteira, 0, m.topo, atual.inteira.w, m.base), 160);
      escopo.postMessage({ id: m.id, w: faixa.w, h: faixa.h, d: faixa.d }, [faixa.d.buffer]);
    } else {
      atual = null;
      escopo.postMessage({ id: m.id });
    }
  } catch (erro) {
    escopo.postMessage({ id: m.id, erro: (erro as Error).message });
  }
};
