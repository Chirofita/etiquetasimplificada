import { describe, expect, it } from 'vitest';
import { acharPedido, checklistsDasPaginas, eChecklist, resumoDoChecklist } from '@/lib/etiqueta/checklist';
import { finalDoOcr } from '@/lib/etiqueta/identificacao';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

type Item = PaginaPdf['itens'][number];
const t = (x: number, y: number, texto: string, largura = 20): Item => [x, y, 7.5, texto, largura];

/** Um bloco do checklist como o pdf.js entrega na página girada (posições medidas no PDF real de 02/12): o x anda ao longo
 * das linhas da tabela, o y ao longo das colunas; `y0` é onde começa o bloco (a coluna do "✔"). */
function bloco(y0: number, id: string, linhas: [produto: string[], variacao: string, qnt: string, sku: string][]): Item[] {
  const itens: Item[] = [
    t(93.6, y0, '✔'), t(93.6, y0 + 15, 'Produto'), t(93.6, y0 + 193, 'Variação'), t(93.6, y0 + 335, 'Qnt'), t(93.6, y0 + 356, 'SKU'),
    t(40.5, y0 + 185, 'Checklist de carregamento'), t(70.4, y0 + 19, 'ID Pedido'), t(70, y0 + 64, `${id} package 1`),
    t(7.5, y0 + 200, 'Corte aqui'),
  ];
  let x = 106;
  linhas.forEach(([produto, variacao, qnt, sku], n) => {
    itens.push(t(x, y0, String(n + 1)), t(x, y0 + 15, produto[0]));
    produto.slice(1).forEach((continuacao, k) => itens.push(t(x + 11.2 * (k + 1), y0 + 15, continuacao)));
    itens.push(t(x, y0 + 193, variacao), t(x, y0 + 335, qnt), t(x, y0 + 356, sku));
    x += 11.2 * produto.length + 8;
  });
  return itens;
}

const pagina = (...blocos: Item[][]): PaginaPdf => ({ largura: 595, itens: blocos.flat() });
const vestido = ['Vestido Jeans Feminino Lycra de Alça Vestidos', 'Curto Verão'];

describe('Shopee: checklist de carregamento (PDF)', () => {
  const paginas = [
    pagina(
      bloco(421, '261202RN10Y826', [[vestido, 'Azul,G', '1', '41149-G']]),
      bloco(0.6, '261201R1DSVWP9', [[vestido, 'Azul,M', '1', '41149-M'], [['Cinto'], '', '2', '70001-UN']]),
    ),
  ];

  it('reconhece o PDF e lê o ID e os itens de cada pedido', () => {
    expect(eChecklist(paginas)).toBe(true);
    const { pedidos, ignoradas } = checklistsDasPaginas(paginas);
    expect(ignoradas).toBe(0);
    expect(pedidos.map((p) => p.id).sort()).toEqual(['261201R1DSVWP9', '261202RN10Y826']);
    const por = (id: string) => pedidos.find((p) => p.id === id)!;
    expect(por('261202RN10Y826').itens).toEqual([{ sku: '41149-G', descricao: 'Vestido Jeans Feminino Lycra de Alça Vestidos Curto Verão', variacao: 'Azul,G', quantidade: '1' }]);
    expect(por('261201R1DSVWP9').itens.map((i) => [i.sku, i.quantidade])).toEqual([['41149-M', '1'], ['70001-UN', '2']]);
  });

  it('monta o resumo SKU | QTD | PRODUTO | VARIAÇÃO', () => {
    const [resumo, sku] = resumoDoChecklist(checklistsDasPaginas(paginas).pedidos.find((p) => p.id === '261201R1DSVWP9')!);
    expect(resumo.split('\n')[1]).toBe('70001-UN | 2 | Cinto | ');
    expect(sku).toBe('41149-M | 70001-UN');
  });

  it('não confunde com a declaração de conteúdo nem com o Controle.pdf', () => {
    expect(eChecklist([{ largura: 595, itens: [t(10, 10, 'DECLARAÇÃO DE CONTEÚDO')] }])).toBe(false);
  });

  it('ignora bloco sem o rótulo "ID Pedido"', () => {
    const sem = bloco(0.6, '261201R1DSVWP9', [[['Cinto'], '', '1', 'X']]).filter((i) => i[3] !== 'ID Pedido');
    expect(checklistsDasPaginas([pagina(sem)])).toEqual({ pedidos: [], ignoradas: 1 });
  });
});

describe('Shopee: ligar a etiqueta ao pedido do checklist pelo ID', () => {
  const pedidos = [{ id: '261202RN10Y826' }, { id: '261201R1DSVWP9' }];
  const leitura = (id: string) => [{ final: finalDoOcr(id)!, porDesenhos: false }];

  it('ID inteiro igual: confirmado, qualquer que seja a ordem', () => {
    expect(acharPedido('261201R1DSVWP9', leitura('261201R1DSVWP9'), pedidos)).toEqual({ indice: 1, situacao: 'confirmado' });
    expect(acharPedido('261202RN10Y826', leitura('261202RN10Y826'), pedidos)).toEqual({ indice: 0, situacao: 'confirmado' });
  });

  it('sem o ID inteiro, vale o final de 5 caracteres', () => {
    expect(acharPedido('', leitura('XXXXXXXXXDSVWP9'), pedidos)?.indice).toBe(1);
  });

  it('troca típica do OCR (S/5) liga como provável, para conferir', () => {
    expect(acharPedido('', leitura('261201R1D5VWP9'), pedidos)).toEqual({ indice: 1, situacao: 'provavel' });
  });

  it('pedido que não está no checklist não liga', () => {
    expect(acharPedido('261203ZZZZZZZZ', leitura('261203ZZZZZZZZ'), pedidos)).toBeNull();
  });

  it('dois pedidos com o mesmo final: não escolhe', () => {
    expect(acharPedido('', leitura('ZZZZZZZZZXY123'), [{ id: '261201AAAXY123' }, { id: '261202BBBXY123' }])).toBeNull();
  });
});
