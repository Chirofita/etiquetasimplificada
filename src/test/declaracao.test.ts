// @vitest-environment node
// Shopee, modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo": leitura da declaração em PDF. Posições iguais às do
// PDF real de 26/11 (o pdf.js junta "Nº CÓDIGO (SKU)" e "QTD VALOR"); valores inventados.
import { beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { jsPDF } from 'jspdf';
import * as ml from '@/lib/etiqueta/mercadolivre';
import { declaracoesDasPaginas, eDeclaracao, resumoDaDeclaracao } from '@/lib/etiqueta/declaracao';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

const raiz = path.resolve(__dirname, '..', '..');
beforeAll(() => {
  const pasta = path.join(raiz, 'public/vendor/pdfjs-6.5.438');
  ml.usarPdfjs(async () => {
    const m = await import(/* @vite-ignore */ pathToFileURL(path.join(pasta, 'pdf.min.js')).href);
    m.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(pasta, 'pdf.worker.min.js')).href;
    return m;
  });
});

type Item = PaginaPdf['itens'][number];
const t = (x: number, y: number, texto: string, largura: number, tam = 10.5): Item => [x, y, tam, texto, largura];
function pagina(rastreio: string, bens: Item[][], extras: Item[] = []): PaginaPdf {
  return {
    largura: 595, itens: [
      t(189.5, 808.8, 'DECLARAÇÃO DE CONTEÚDO', 221.2, 15), t(189.5, 762.4, 'Código de Rastreamento:', 119.4), t(312.6, 762.4, rastreio, 90.9),
      t(118.8, 722, 'REMETENTE', 64.6), t(398.9, 722, 'DESTINATÁRIO', 76.7), t(22.6, 706.2, 'NOME:', 34.3), t(58, 706.2, 'Loja Teste', 65.8),
      t(301.3, 706.2, 'NOME:', 34.3), t(336.6, 706.2, 'Maria Teste', 60), t(223.5, 583.5, 'IDENTIFICAÇÃO DOS BENS', 129.7, 9.7),
      t(19.4, 567, 'Nº CÓDIGO (SKU)', 91), t(118.2, 567, 'DESCRIÇÃO DO PRODUTO', 136.6), t(413.9, 567, 'VARIAÇÃO', 55.1), t(510.4, 567, 'QTD VALOR', 61.3),
      ...bens.flat(), t(475.2, 537.1 - 13.5 * (bens.length - 1), 'Totais', 27.4), t(512, 538.6 - 13.5 * (bens.length - 1), '3', 5.8),
      t(434.2, 514.6 - 13.5 * (bens.length - 1), 'Peso Total (kg)', 69.9), ...extras,
    ],
  };
}
const bem = (y: number, n: string, sku: string, desc: string, variacao: string, qtd: string): Item[] =>
  [t(19.4, y, n, 5.8), t(35.9, y, sku, 35), t(118.2, y, desc, 246.2), t(413.9, y, variacao, 11.7), t(510.4, y, qtd, 5.8), t(535.9, y, '10.0', 20.4)];

describe('declaração de conteúdo da Shopee em PDF', () => {
  it('reconhece a declaração (e não confunde com o Controle.pdf do Mercado Livre)', () => {
    expect(eDeclaracao([pagina('BR2612345678901A', [bem(553.5, '1', '123456', 'Calca Jeans', '38', '1')])])).toBe(true);
    expect(eDeclaracao([{ largura: 595, itens: [t(30, 700, 'Envio: 46123456789', 60), t(260, 700, 'SKU:', 15)] }])).toBe(false);
  });
  it('lê rastreio, destinatário e os bens pelas colunas (cabeçalho junto pelo pdf.js)', () => {
    const { declaracoes, ignoradas } = declaracoesDasPaginas([pagina('BR2612345678901A', [bem(553.5, '1', '123456', 'Calca Jeans Feminina', '38', '1')])]);
    expect(ignoradas).toBe(0);
    expect(declaracoes).toHaveLength(1);
    const d = declaracoes[0];
    expect([d.rastreio, d.destinatario, d.pagina]).toEqual(['BR2612345678901A', 'Maria Teste', 1]);
    expect(d.itens).toEqual([{ sku: '123456', descricao: 'Calca Jeans Feminina', variacao: '38', quantidade: '1' }]);
    expect(d.topo).toBeGreaterThan(808.8);
    expect(d.base).toBeLessThan(514.6);
  });
  it('vários bens e descrição que quebra de linha', () => {
    const bens = [bem(553.5, '1', 'A-1', 'Short Jeans', 'M', '2'), [t(118.2, 543, 'Cintura Alta', 60)], bem(529.5, '2', 'B-2', 'Blusa', 'G', '1')];
    const [d] = declaracoesDasPaginas([pagina('BR2612345678902A', bens)]).declaracoes;
    expect(d.itens).toEqual([
      { sku: 'A-1', descricao: 'Short Jeans Cintura Alta', variacao: 'M', quantidade: '2' },
      { sku: 'B-2', descricao: 'Blusa', variacao: 'G', quantidade: '1' },
    ]);
    expect(resumoDaDeclaracao(d)).toEqual(['A-1 | 2 | Short Jeans Cintura Alta | M\nB-2 | 1 | Blusa | G', 'A-1 | B-2']);
  });
  it('página sem rastreio é ignorada (e contada)', () => {
    const sem = pagina('', [bem(553.5, '1', 'A-1', 'X', 'M', '1')]);
    expect(declaracoesDasPaginas([sem]).ignoradas).toBe(1);
  });
  it('quantidade ilegível e SKU vazio viram pendência no resumo', () => {
    expect(resumoDaDeclaracao({ itens: [{ sku: '', descricao: 'A|B', variacao: 'x', quantidade: '' }] })).toEqual(['NÃO LIDO | NÃO LIDA | A/B | x', '']);
  });
  it('PDF de verdade (jsPDF) lido pelo pdf.js: mesmo resultado', async () => {
    const doc = new jsPDF({ unit: 'pt', format: [595, 841] });
    const escrever = (texto: string, x: number, y: number, tam = 10.5) => {
      doc.setFontSize(tam);
      doc.text(texto, x, 841 - y);
    };
    escrever('DECLARAÇÃO DE CONTEÚDO', 189.5, 808.8, 15);
    escrever('Código de Rastreamento:', 189.5, 762.4);
    escrever('BR2612345678903A', 312.6, 762.4);
    escrever('REMETENTE', 118.8, 722);
    escrever('DESTINATÁRIO', 398.9, 722);
    escrever('NOME:', 22.6, 706.2);
    escrever('Loja Teste', 58, 706.2);
    escrever('NOME:', 301.3, 706.2);
    escrever('Maria Teste', 336.6, 706.2);
    escrever('IDENTIFICAÇÃO DOS BENS', 223.5, 583.5, 9.7);
    escrever('Nº CÓDIGO (SKU)', 19.4, 567);
    escrever('DESCRIÇÃO DO PRODUTO', 118.2, 567);
    escrever('VARIAÇÃO', 413.9, 567);
    escrever('QTD VALOR', 510.4, 567);
    for (const [x, v] of [[19.4, '1'], [35.9, '998877'], [118.2, 'Vestido Midi'], [413.9, 'P'], [510.4, '3'], [535.9, '50.0']] as const) escrever(v, x, 553.5);
    escrever('Totais', 475.2, 537.1);
    escrever('Peso Total (kg)', 434.2, 514.6);
    const paginas = await ml.paginasDoPdf(new Uint8Array(doc.output('arraybuffer')));
    expect(eDeclaracao(paginas)).toBe(true);
    const [d] = declaracoesDasPaginas(paginas).declaracoes;
    expect([d.rastreio, d.destinatario]).toEqual(['BR2612345678903A', 'Maria Teste']);
    expect(d.itens).toEqual([{ sku: '998877', descricao: 'Vestido Midi', variacao: 'P', quantidade: '3' }]);
  });
});
