// @vitest-environment node
// Ajudante do desenho de PDF (desenho-worker.ts): o que ele devolve tem de ser igual, ponto a ponto, ao que era feito na
// tela (fromImageData e depois threshold(crop(...))), e ele não pode recortar uma página que não é a que recebeu.
import { beforeAll, describe, expect, it } from "vitest";
import { crop, fromImageData, threshold } from "@/lib/etiqueta/imagem";
import type { PedidoDesenho, RespostaDesenho } from "@/lib/etiqueta/desenho-worker";

const respostas: RespostaDesenho[] = [];
let tratar: (m: PedidoDesenho) => void;

beforeAll(async () => {
  const escopo = {
    onmessage: null as null | ((e: { data: PedidoDesenho }) => void),
    postMessage: (m: RespostaDesenho) => respostas.push(m),
  };
  (globalThis as unknown as { self: unknown }).self = escopo;
  await import("@/lib/etiqueta/desenho-worker");
  tratar = (m) => escopo.onmessage!({ data: m });
});

/** Página RGBA inventada, com cinzas variados (inclusive perto do limite 160 do preto e branco). */
function paginaRgba(w: number, h: number) {
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = (i * 37) % 256;
    rgba[i * 4 + 1] = (i * 91 + 13) % 256;
    rgba[i * 4 + 2] = (i * 53 + 7) % 256;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

describe("ajudante do desenho de PDF", () => {
  it("recorte em preto e branco igual ao feito na tela", () => {
    const w = 120,
      h = 90;
    const rgba = paginaRgba(w, h);
    const esperado = threshold(
      crop(fromImageData({ data: rgba.slice(), width: w, height: h }), 0, 10, w, 70),
      160,
    );
    tratar({ id: 1, tipo: "pagina", chave: 7, w, h, rgba });
    tratar({ id: 2, tipo: "faixa", chave: 7, topo: 10, base: 70 });
    const r = respostas.find((x) => x.id === 2)!;
    expect(r.erro).toBeUndefined();
    expect([r.w, r.h]).toEqual([esperado.w, esperado.h]);
    expect(Array.from(r.d!)).toEqual(Array.from(esperado.d));
  });

  it("recusa recortar outra página (ou depois de liberar)", () => {
    tratar({ id: 3, tipo: "faixa", chave: 8, topo: 0, base: 10 });
    expect(respostas.find((x) => x.id === 3)!.erro).toMatch(/não está desenhada/);
    tratar({ id: 4, tipo: "liberar" });
    tratar({ id: 5, tipo: "faixa", chave: 7, topo: 0, base: 10 });
    expect(respostas.find((x) => x.id === 5)!.erro).toMatch(/não está desenhada/);
  });
});
