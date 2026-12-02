import { describe, expect, it } from 'vitest';
import { eTiktokPdf, pedidosTiktokDasPaginas, resumoTiktok } from '@/lib/etiqueta/tiktok-pdf';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

const etiqueta = (rastreio: string, nome: string): PaginaPdf => ({
  largura: 298, altura: 420,
  itens: [[72, 344, 19, 'GRU 381-05 588'], [26, 325, 8, 'Pedido:'], [58, 325, 8, rastreio], [34, 308, 9, 'DESTINATÁRIO'], [25, 290, 8, nome], [26, 217, 9, 'REMETENTE:'], [51, 20, 7, '23261209368131000109550030001958511192747777']],
});
const lista = (rastreio: string, pedido: string, linhas: [string, string, string, string, string][]): PaginaPdf => {
  const itens: PaginaPdf['itens'] = [[11, 400, 12, 'Packing List'], [11, 388, 6, `Order ID: ${pedido}`], [11, 355, 6, 'Tracking number:'], [66, 355, 6, rastreio],
    [11, 339, 6, 'Product Name'], [130, 339, 6, 'SKU'], [177, 339, 6, 'Seller SKU'], [270, 339, 6, 'Qty']];
  let y = 328;
  for (const [prod, prod2, variacao, sku, qtd] of linhas) {
    itens.push([11, y, 6, prod], [11, y - 7.3, 6, prod2], [130, y, 6, variacao], [177, y, 6, sku], [273, y, 6, qtd]);
    y -= 25;
  }
  itens.push([251, y, 6, 'Qty Total:'], [283, y, 6, '1'], [194, y - 14, 6, `Order ID: ${pedido}`]);
  return { largura: 298, altura: 420, itens };
};

describe('TikTok Shop em PDF', () => {
  const paginas = [
    etiqueta('999883240186797', 'Ingrid Mendonça'), lista('999883240186797', '587510963815417589', [['Conjunto Jeans', 'Feminino Cropped', 'Jeans, 42', '3211-4', '1']]),
    etiqueta('999883240186798', 'Ana Souza'), lista('999883240186798', '587510963815417590', [['Short', 'Jeans', 'Azul, 36', '2912-1', '1'], ['Cinto', 'Couro', 'Preto', '70001-UN', '2']]),
  ];
  it('reconhece o PDF e liga etiqueta e lista pelo rastreio', () => {
    expect(eTiktokPdf(paginas.map((p) => ({ ...p, itens: [...p.itens, [1, 1, 6, 'Seller SKU']] })))).toBe(true);
    const r = pedidosTiktokDasPaginas(paginas);
    expect(r.semPar).toBe(0);
    expect(r.pedidos.map((p) => [p.rastreio, p.pedido, p.destinatario, p.produtos.length])).toEqual([['999883240186797', '587510963815417589', 'Ingrid Mendonça', 1], ['999883240186798', '587510963815417590', 'Ana Souza', 2]]);
    expect(r.pedidos[0].chave).toBe('23261209368131000109550030001958511192747777');
    expect(r.pedidos[1].produtos.map((p) => [p.sku, p.variacao, p.quantidade, p.produto])).toEqual([['2912-1', 'Azul, 36', '1', 'Short Jeans'], ['70001-UN', 'Preto', '2', 'Cinto Couro']]);
  });
  it('liga mesmo com as páginas fora de ordem e conta o que ficou sem par', () => {
    const r = pedidosTiktokDasPaginas([paginas[1], paginas[3], paginas[0], etiqueta('111111111111111', 'Sem Lista')]);
    expect(r.pedidos.map((p) => p.rastreio).sort()).toEqual(['999883240186797']);
    expect(r.semPar).toBe(2); // a etiqueta sem lista e a lista 999883240186798 sem etiqueta
  });
  it('resumo no formato SKU | QTD | PRODUTO | VARIAÇÃO', () => {
    const r = resumoTiktok(pedidosTiktokDasPaginas(paginas).pedidos[1].produtos);
    expect(r.sku).toBe('2912-1 | 70001-UN');
    expect(r.resumo).toBe('2912-1 | 1 | Short Jeans | Azul, 36\n70001-UN | 2 | Cinto Couro | Preto');
  });
});
