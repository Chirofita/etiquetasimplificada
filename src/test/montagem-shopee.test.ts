// Painel da Shopee igual ao do desktop: recorte "ID Pedido" e declaração ampliada (Variação | Qnt | SKU).
// Gabarito gerado por tools/gerar_gabarito_site.py (desktop), com listas sintéticas.
import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Gray, crop, inkBBox, threshold } from '@/lib/etiqueta/imagem';
import { declaracaoAmpliada, fimDoTexto, recorteIdLista } from '@/lib/etiqueta/montagem';
import * as layout from '@/lib/etiqueta/layout';

interface Img { w: number; h: number; z: string }
const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'letras-trava.json'), 'utf8')).shopee;
const imagem = (i: Img) => new Gray(i.w, i.h, new Uint8ClampedArray(inflateSync(Buffer.from(i.z, 'base64'))));
const diferentes = (a: Gray, b: Gray) => a.d.reduce((n, v, i) => n + (v !== b.d[i] ? 1 : 0), 0);

describe('painel da Shopee: mesmo resultado do desktop', () => {
  for (const c of g)
    it(c.nome, () => {
      const lista = imagem(c.lista);
      const tabela = crop(lista, 0, 225, lista.w, lista.h);
      const bbox = inkBBox(tabela)!;
      expect(fimDoTexto(crop(lista, layout.COLUNA_VARIACAO[0], 225 + bbox[1], layout.COLUNA_VARIACAO[1], 225 + bbox[3]))).toBe(c.fim);
      // Recorte do ID: pixels originais, idênticos.
      const rec = recorteIdLista(lista)!;
      expect([rec.w, rec.h]).toEqual([c.recorte_id.w, c.recorte_id.h]);
      expect(diferentes(rec, imagem(c.recorte_id))).toBe(0);
      // Declaração ampliada: mesmo tamanho; depois do limiar (como é colada), no máximo 0,5% dos pontos diferentes
      // (arredondamento da interpolação LANCZOS).
      const [amp] = declaracaoAmpliada(lista, 225, 792, 700)!;
      const esperado = imagem(c.ampliada);
      expect([amp.w, amp.h]).toEqual([esperado.w, esperado.h]);
      expect(diferentes(threshold(amp, 160), threshold(esperado, 160))).toBeLessThanOrEqual(amp.w * amp.h * 0.005);
    });
  it('tabela que não cabe ampliada volta para a tabela inteira', () => {
    expect(declaracaoAmpliada(imagem(g[0].lista), 225, 792, 50)).toBeNull();
  });
});
