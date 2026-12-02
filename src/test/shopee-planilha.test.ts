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
