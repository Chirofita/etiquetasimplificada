// Lote com Shopee, TikTok Shop e Mercado Livre juntos: a ordem é sempre Shopee, TikTok Shop, Mercado Livre (no lote
// e na saída), e nenhum pedido se perde, se repete ou troca de dados ao reordenar.
import { describe, expect, it } from 'vitest';
import { ordemDeSaida, organizarPorLoja, posicaoDaLoja } from '@/lib/atualizacao';

type Loja = 'shopee' | 'tiktok' | 'mercadolivre';
const pedido = (numero: number, loja: Loja | undefined, id: string) => ({ numero, loja, id });
const resumo = (sku: string, tam: string) => `${sku} | 1 | Produto | Preto, ${tam}`;
const item = (id: string, loja: Loja | undefined, sku: string, tam: string) => ({ id, controle: { resumo: resumo(sku, tam), ...(loja ? { loja } : {}) } });

describe('lote misto: Shopee, TikTok Shop, Mercado Livre', () => {
  it('posição de cada loja (loja ausente = Shopee)', () => {
    expect(['shopee', 'tiktok', 'mercadolivre', undefined].map((l) => posicaoDaLoja(l))).toEqual([0, 1, 2, 0]);
  });

  it('ao abrir: Shopee, TikTok Shop e Mercado Livre, renumerados em sequência', () => {
    // Ordem em que os arquivos foram lidos: ML, TikTok, Shopee, TikTok, ML, Shopee.
    const lote = [pedido(1, 'mercadolivre', 'ml1'), pedido(2, 'tiktok', 'tk1'), pedido(3, 'shopee', 'sp1'), pedido(4, 'tiktok', 'tk2'), pedido(5, 'mercadolivre', 'ml2'), pedido(6, 'shopee', 'sp2')];
    const r = organizarPorLoja(lote);
    expect(r.map((p) => p.id)).toEqual(['sp1', 'sp2', 'tk1', 'tk2', 'ml1', 'ml2']); // estável dentro de cada loja
    expect(r.map((p) => p.numero)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('não perde, não repete e não troca os dados do pedido', () => {
    const lote = Array.from({ length: 300 }, (_, i) => pedido(i + 1, (['mercadolivre', 'shopee', 'tiktok'] as const)[i % 3], `p${i + 1}`));
    const r = organizarPorLoja(lote);
    expect(r).toHaveLength(300);
    expect(new Set(r.map((p) => p.id)).size).toBe(300);
    for (const p of r) expect(lote.find((q) => q.id === p.id)!.loja).toBe(p.loja); // cada pedido continua na sua loja
    // Os blocos são contínuos: 100 Shopee, 100 TikTok Shop, 100 Mercado Livre.
    expect([r.slice(0, 100), r.slice(100, 200), r.slice(200)].map((b) => new Set(b.map((p) => p.loja)).size)).toEqual([1, 1, 1]);
    expect(r[0].loja).toBe('shopee');
    expect(r[100].loja).toBe('tiktok');
    expect(r[200].loja).toBe('mercadolivre');
  });

  it('o lote de uma loja só continua como estava', () => {
    const lote = [pedido(1, 'tiktok', 'a'), pedido(2, 'tiktok', 'b'), pedido(3, 'tiktok', 'c')];
    expect(organizarPorLoja(lote)).toEqual(lote);
  });

  it('saída "Do arquivo": loja primeiro, depois a ordem do lote', () => {
    const itens = [item('ml', 'mercadolivre', 'A', 'P'), item('sp', 'shopee', 'B', 'G'), item('tk', 'tiktok', 'C', 'M'), item('sp2', 'shopee', 'A', 'P')];
    expect(ordemDeSaida(itens, false).map((i) => i.id)).toEqual(['sp', 'sp2', 'tk', 'ml']);
  });

  it('saída agrupada: loja primeiro e, dentro de cada loja, SKU e tamanho em ordem lógica', () => {
    const itens = [
      item('ml-G', 'mercadolivre', 'CAM', 'G'), item('sp-G', 'shopee', 'CAM', 'G'), item('tk-P', 'tiktok', 'CAM', 'P'),
      item('ml-P', 'mercadolivre', 'CAM', 'P'), item('sp-P', 'shopee', 'CAM', 'P'), item('tk-G', 'tiktok', 'CAM', 'G'),
    ];
    expect(ordemDeSaida(itens, true).map((i) => i.id)).toEqual(['sp-P', 'sp-G', 'tk-P', 'tk-G', 'ml-P', 'ml-G']);
  });

  it('pedido sem loja registrada (histórico antigo) conta como Shopee', () => {
    const itens = [item('ml', 'mercadolivre', 'A', 'P'), item('antigo', undefined, 'A', 'P'), item('tk', 'tiktok', 'A', 'P')];
    expect(ordemDeSaida(itens, false).map((i) => i.id)).toEqual(['antigo', 'tk', 'ml']);
  });
});
