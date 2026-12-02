import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { etiquetasDasPaginas, itensDoProductInfo, lerPlanilhaShopee, parear } from '@/lib/etiqueta/shopee-planilha';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

describe('itensDoProductInfo', () => {
  it('lê SKU, variação e quantidade de vários produtos', () => {
    const i = itensDoProductInfo('[1] Product Name:Vestido; Jeans; Variation Name:Azul,M; Price: R$ 64.90; Quantity: 2; SKU Reference No.: 41149-M; Parent SKU Reference No.: 41149; [2] Product Name:Cinto; Variation Name:; Price: R$ 9.90; Quantity: 1; SKU Reference No.: 70001-UN; Parent SKU Reference No.: 70001; ');
    expect(i.map((x) => [x.sku, x.variacao, x.quantidade])).toEqual([['41149-M', 'Azul,M', '2'], ['70001-UN', '', '1']]);
  });
});

describe('etiquetasDasPaginas', () => {
  const metade = (dy: number, id: string, rastreio: string): PaginaPdf['itens'] => [
    [8.7, 830.5 - dy, 9, 'DESTINATÁRIO', 66], [14.3, 753.5 - dy, 9, 'Pedido:', 33], [51.1, 753.5 - dy, 9, id, 79],
    [14.3, 543.3 - dy, 7.5, 'REMETENTE', 46], [68.7, 552.2 - dy, 8.2, rastreio, 72],
  ];
  it('separa as duas etiquetas da página', () => {
    const pagina: PaginaPdf = { largura: 595, altura: 842, itens: [...metade(0, '261201R1DSVWP9', 'BR265410460262R'), ...metade(421, '261202RN10Y826', 'BR268455907271P')] };
    const r = etiquetasDasPaginas([pagina]);
    expect(r.etiquetas.map((e) => [e.id, e.rastreio])).toEqual([['261201R1DSVWP9', 'BR265410460262R'], ['261202RN10Y826', 'BR268455907271P']]);
    expect(r.etiquetas[0].topo).toBeGreaterThan(r.etiquetas[0].base);
  });
  it('parear liga pelo ID e recusa rastreio diferente', () => {
    const et = [{ id: '261201R1DSVWP9', rastreio: 'BR1', pagina: 1, topo: 842, base: 421 }, { id: '261202RN10Y826', rastreio: 'BR2', pagina: 1, topo: 421, base: 0 }];
    const pl = [{ id: '261201R1DSVWP9', pacote: '', itens: [], pagina: 0, rastreio: 'BR1' }, { id: '261202RN10Y826', pacote: '', itens: [], pagina: 0, rastreio: 'BRX' }];
    const r = parear(et, pl);
    expect(r.pares.length).toBe(1);
    expect(r.rastreioDiferente).toEqual(['261202RN10Y826']);
  });
});

describe('lerPlanilhaShopee', () => {
  it('lê a planilha real', async () => {
    const r = await lerPlanilhaShopee(new Uint8Array(readFileSync('/home/claude/fx/planilha.xlsx')));
    expect(r!.map((c) => [c.id, c.rastreio, c.itens[0].sku])).toEqual([['261201R1DSVWP9', 'BR265410460262R', '41149-M'], ['261202RN10Y826', 'BR268455907271P', '41149-G']]);
  });
  it('recusa XLSX que não é a planilha', async () => {
    expect(await lerPlanilhaShopee(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});

describe('PDF com etiqueta + checklist lado a lado', () => {
  const coluna = (dx: number, id: string, rastreio: string, sku: string): PaginaPdf['itens'] => [
    [8.7 + dx, 830.5, 9, 'DESTINATÁRIO', 66], [14.3 + dx, 753.5, 9, 'Pedido:', 33], [51.1 + dx, 753.5, 9, id, 79],
    [14.3 + dx, 543.3, 7.5, 'REMETENTE', 46], [68.7 + dx, 552.2, 8.2, rastreio, 72], [140 + dx, 413.2, 3.7, 'Corte aqui', 17],
    [59.5 + dx, 364.1, 6, `${id} package 1`, 80], [18 + dx, 363.4, 7.5, 'ID Pedido', 35],
    [14.5 + dx, 342, 5.2, '#', 3], [68.9 + dx, 342, 5.2, 'Produto', 20], [122.8 + dx, 342, 5.2, 'SKU', 11], [176.8 + dx, 342, 5.2, 'Variação', 21], [230.7 + dx, 342, 5.2, 'Quantidade', 29],
    [14.5 + dx, 336, 5.2, '1', 3], [68.9 + dx, 336, 5.2, 'Vestido Jeans', 33], [68.9 + dx, 325.6, 5.2, 'Alça Vestidos Curto', 46],
    [122.8 + dx, 336, 5.2, sku, 20], [176.8 + dx, 336, 5.2, 'Azul,M', 16], [230.7 + dx, 336, 5.2, '2', 3],
  ];
  it('separa as duas colunas e lê o checklist de cada uma', () => {
    const pagina: PaginaPdf = { largura: 595, altura: 842, itens: [...coluna(0, '261201R1DSVWP9', 'BR265410460262R', '41149-M'), ...coluna(297.5, '261202RN10Y826', 'BR268455907271P', '41149-G'), [200, 800, 6, 'DANFE SIMPLIFICADO', 10]] };
    const r = etiquetasDasPaginas([pagina]);
    expect(r.ignoradas).toBe(0);
    expect(r.etiquetas.map((e) => [e.id, e.coluna, e.colunas, e.itens?.[0].sku, e.itens?.[0].quantidade, e.itens?.[0].descricao])).toEqual([
      ['261201R1DSVWP9', 0, 2, '41149-M', '2', 'Vestido Jeans Alça Vestidos Curto'],
      ['261202RN10Y826', 1, 2, '41149-G', '2', 'Vestido Jeans Alça Vestidos Curto'],
    ]);
    expect(r.etiquetas[0].base).toBeGreaterThan(400);
  });
});
