import { describe, expect, it } from 'vitest';
import { eEtiquetasPdf, etiquetasDasPaginas, itensDoProductInfo, lerPlanilhaShopee, parear } from '@/lib/etiqueta/shopee-planilha';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';
import { crc32 } from '@/lib/etiqueta/zip';

/** ZIP sem compressão (método 0) com os arquivos dados: o bastante para montar um XLSX de teste. */
function zipar(arquivos: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const partes: Uint8Array[] = [], central: Uint8Array[] = [];
  let pos = 0;
  for (const [nome, texto] of Object.entries(arquivos)) {
    const n = enc.encode(nome), d = enc.encode(texto), crc = crc32(d);
    const loc = new DataView(new ArrayBuffer(30));
    loc.setUint32(0, 0x04034b50, true); loc.setUint16(4, 20, true); loc.setUint32(14, crc, true); loc.setUint32(18, d.length, true); loc.setUint32(22, d.length, true); loc.setUint16(26, n.length, true);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint32(16, crc, true); cen.setUint32(20, d.length, true); cen.setUint32(24, d.length, true); cen.setUint16(28, n.length, true); cen.setUint32(42, pos, true);
    partes.push(new Uint8Array(loc.buffer), n, d);
    central.push(new Uint8Array(cen.buffer), n);
    pos += 30 + n.length + d.length;
  }
  const dir = central.reduce((a, b) => a + b.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true); fim.setUint16(8, Object.keys(arquivos).length, true); fim.setUint16(10, Object.keys(arquivos).length, true); fim.setUint32(12, dir, true); fim.setUint32(16, pos, true);
  return new Uint8Array([...partes, ...central, new Uint8Array(fim.buffer)].flatMap((u) => [...u]));
}

const XLSX = zipar({
  'xl/sharedStrings.xml': '<sst><si><t>tracking_number</t></si><si><t>order_sn</t></si><si><t>product_info</t></si><si><t>BR265410460262R</t></si><si><t>261201R1DSVWP9</t></si><si><t xml:space="preserve">[1] Product Name:Vestido; Variation Name:Azul,M; Price: R$ 64.90; Quantity: 1; SKU Reference No.: 41149-M; Parent SKU Reference No.: 41149; </t></si></sst>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row></sheetData></worksheet>',
});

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
    const et = [{ id: '261201R1DSVWP9', rastreio: 'BR1', pagina: 1, topo: 842, base: 421, coluna: 0, colunas: 1 }, { id: '261202RN10Y826', rastreio: 'BR2', pagina: 1, topo: 421, base: 0, coluna: 0, colunas: 1 }];
    const pl = [{ id: '261201R1DSVWP9', pacote: '', itens: [], pagina: 0, rastreio: 'BR1' }, { id: '261202RN10Y826', pacote: '', itens: [], pagina: 0, rastreio: 'BRX' }];
    const r = parear(et, pl);
    expect(r.pares.length).toBe(1);
    expect(r.rastreioDiferente).toEqual(['261202RN10Y826']);
  });
});

describe('lerPlanilhaShopee', () => {
  it('lê ID, rastreio e produtos', async () => {
    const r = await lerPlanilhaShopee(XLSX);
    expect(r!.map((c) => [c.id, c.rastreio, c.itens[0].sku, c.itens[0].variacao])).toEqual([['261201R1DSVWP9', 'BR265410460262R', '41149-M', 'Azul,M']]);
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

  it('página mista: etiqueta de sempre à esquerda e a dos Correios (PAC) à direita, com DESTINATÁRIO mais abaixo', () => {
    const dx = 297.5;
    const pac: PaginaPdf['itens'] = [
      [437.6, 818.6, 6.7, 'ID pedido:', 30], [473, 818.6, 6.7, '261204AAAA1111', 50], [375.4, 775.9, 9, 'PAC_Industrial', 60],
      [420.9, 760.2, 8.2, 'AA123456789BR', 60], [308.1, 678.7, 7.5, 'DESTINATÁRIO', 50], [304.8, 668.2, 6.7, 'Fulana de Tal', 50],
      [308.5, 602.4, 7.5, 'REMETENTE', 40], [374.3, 491.7, 9.7, 'BR260000000001T', 70], [437.6, 413.2, 3.7, 'Corte aqui', 17],
      [357, 364.1, 6, '261204AAAA1111 package 1', 80], [315.6, 363.4, 7.5, 'ID Pedido', 35],
      [14.5 + dx, 342, 5.2, '#', 3], [68.9 + dx, 342, 5.2, 'Produto', 20], [122.8 + dx, 342, 5.2, 'SKU', 11], [176.8 + dx, 342, 5.2, 'Variação', 21], [230.7 + dx, 342, 5.2, 'Quantidade', 29],
      [14.5 + dx, 336, 5.2, '1', 3], [68.9 + dx, 336, 5.2, 'Kit Short', 33], [122.8 + dx, 336, 5.2, '2911-1', 20], [176.8 + dx, 336, 5.2, '36,Azul', 16], [230.7 + dx, 336, 5.2, '1', 3],
    ];
    const pagina: PaginaPdf = { largura: 595, altura: 842, itens: [...coluna(0, '261204BBBB2222', 'BR260000000002R', '29220-46'), ...pac, [85.9, 478.2, 7.5, 'DANFE SIMPLIFICADO - ETIQUETA', 100]] };
    const r = etiquetasDasPaginas([pagina]);
    expect(r.ignoradas).toBe(0);
    expect(r.etiquetas.map((e) => [e.id, e.rastreio, e.coluna, e.itens?.[0].sku])).toEqual([
      ['261204BBBB2222', 'BR260000000002R', 0, '29220-46'],
      ['261204AAAA1111', 'BR260000000001T', 1, '2911-1'],
    ]);
    expect(r.etiquetas[1].destinatario).toBe('Fulana de Tal');
    expect(r.etiquetas[1].topo).toBe(842);
  });
});

describe('eEtiquetasPdf', () => {
  const pagina = (documento: string): PaginaPdf => ({ largura: 595, altura: 842, itens: [
    [8.7, 830.5, 9, 'DESTINATÁRIO', 66], [14.3, 543.3, 7.5, 'REMETENTE', 46], [85.9, 478.2, 7.5, documento, 100],
    [140, 413.2, 3.7, 'Corte aqui', 17], [167.8, 395.2, 11.2, 'Checklist de', 40], [167.8, 384, 11.2, 'carregamento', 40], [18, 363.4, 7.5, 'ID Pedido', 35],
  ] });
  it('etiqueta com nota (DANFE SIMPLIFICADO) continua aceita', () => expect(eEtiquetasPdf([pagina('DANFE SIMPLIFICADO - ETIQUETA')])).toBe(true));
  it('etiqueta sem nota (DACE RESUMIDA, 08/12/2026) também é aceita', () =>
    expect(eEtiquetasPdf([pagina('DACE RESUMIDA - Declaração Auxiliar de Conteúdo Eletrônica')])).toBe(true));
  it('só o checklist, sem etiqueta, não é etiqueta', () => expect(eEtiquetasPdf([{ ...pagina('x'), itens: pagina('x').itens.slice(3) }])).toBe(false));
});
