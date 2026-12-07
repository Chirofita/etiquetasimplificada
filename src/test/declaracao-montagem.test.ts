// @vitest-environment node
// Shopee, modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo": a etiqueta sai no mesmo layout das outras (SKU, tabela
// Variação | Qnt | SKU e reforço, nas três orientações), com os bens lidos da declaração. O texto usa um canvas falso
// (sem fontes): aqui se confere o tamanho, a orientação, o texto pedido e os erros; o desenho real foi conferido no Chrome.
import { beforeEach, describe, expect, it } from 'vitest';
import { Gray, rectangle, setCanvasFactory } from '@/lib/etiqueta/imagem';
import { criarPedidosEnvios, montar, type DeclaracaoPdf, type Pedido } from '@/lib/etiqueta/lote';
import { declaracoesDasPaginas, resumoDaDeclaracao, variacaoLimpa } from '@/lib/etiqueta/declaracao';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

const escritos: string[] = [];
function canvasFalso(w: number, h: number) {
  const px = new Uint8ClampedArray(w * h * 4).fill(255);
  const tamanho = (fonte: string) => Number(/(\d+)px/.exec(fonte)?.[1] ?? 10);
  const ctx = {
    fillStyle: '#000', font: '', textBaseline: 'top',
    measureText(t: string) { return { width: t.length * tamanho(this.font) * (this.font.startsWith('bold') ? 0.6 : 0.55) }; },
    fillRect(x: number, y: number, ww: number, hh: number) {
      const v = this.fillStyle === '#fff' ? 255 : 0;
      for (let j = Math.max(0, y); j < Math.min(h, y + hh); j++) for (let i = Math.max(0, x); i < Math.min(w, x + ww); i++) px.fill(v, (j * w + i) * 4, (j * w + i) * 4 + 3);
    },
    fillText(t: string, x: number, y: number) {
      escritos.push(t);
      const s = tamanho(this.font);
      this.fillRect(Math.round(x), Math.round(y + s * 0.15), Math.round(this.measureText(t).width), Math.round(s * 0.7));
    },
    getImageData: () => ({ data: px, width: w, height: h }),
  };
  return { width: w, height: h, getContext: () => ctx };
}
beforeEach(() => {
  escritos.length = 0;
  setCanvasFactory(canvasFalso);
});

const ITEM = { sku: '29199', descricao: 'Short Jeans Feminino', variacao: '44', quantidade: '1' };
function pedido(itens = [ITEM], rastreio = 'BR261135865890Z'): Pedido {
  const envio = new Gray(816, 1218);
  rectangle(envio, 40, 100, 400, 260, { fill: 0 }); // algo para o recorte e o giro terem o que mover (topo livre para o SKU)
  const dados = { rastreio, destinatario: 'Maria Teste', itens, pagina: 1, topo: 0, base: 0, pdf: new Uint8Array(), arquivo: 'declaracao.pdf' } as DeclaracaoPdf;
  const [p] = criarPedidosEnvios([envio], [dados]);
  const [resumo, sku] = resumoDaDeclaracao(dados);
  p.declaracao!.dados = dados;
  p.sku = sku;
  p.controle = { pedido: rastreio, destinatario: 'Maria Teste', resumo, aviso: '', loja: 'shopee' };
  return p;
}
const cfg = (orientacao: 'horizontal-rolo' | 'horizontal' | 'vertical', altura = 1248) => ({ orientacao, altura });

describe('declaração de conteúdo no layout de sempre', () => {
  it('Girado 10×15: 816 × 1200, marcada como girada', () => {
    const r = montar(pedido(), cfg('horizontal-rolo'));
    expect(r.erro).toBe('');
    expect([r.resultado!.w, r.resultado!.h]).toEqual([816, 1200]);
    expect(r.controle!.girada).toBe(true);
    expect(r.controle!.listaExtra).toBe(false);
  });

  it('Horizontal: 1728 × 1248, não girada', () => {
    const r = montar(pedido(), cfg('horizontal'));
    expect(r.erro).toBe('');
    expect([r.resultado!.w, r.resultado!.h]).toEqual([1728, 1248]);
    expect(r.controle!.girada).toBe(false);
  });

  it('Vertical: usa a altura pedida', () => {
    const r = montar(pedido(), cfg('vertical', 1400));
    expect(r.erro).toBe('');
    expect([r.resultado!.w, r.resultado!.h]).toEqual([816, 1400]);
    expect(r.controle!.girada).toBe(false);
  });

  it('imprime o rastreio no lugar do "ID Pedido" e os bens da declaração', () => {
    montar(pedido([{ sku: 'ABC-1', descricao: 'Camisa', variacao: 'G', quantidade: '2' }]), cfg('horizontal'));
    expect(escritos).toContain('Rastreio BR261135865890Z');
    expect(escritos.some((t) => t.startsWith('ID Pedido'))).toBe(false);
    expect(escritos).toEqual(expect.arrayContaining(['G', '2', 'ABC-1', 'SKU ABC-1', 'VARIAÇÃO: G', 'TOTAL: 2 UNIDADES']));
  });

  it('3 itens cabem no girado; 4 não cabem e o erro orienta', () => {
    const itens = (n: number) => Array.from({ length: n }, (_, i) => ({ sku: `S-${i + 1}`, descricao: 'Produto', variacao: 'M', quantidade: String(i + 1) }));
    const tres = montar(pedido(itens(3)), cfg('horizontal-rolo'));
    expect(tres.erro).toBe('');
    expect(tres.resultado!.h).toBe(1200);
    const quatro = montar(pedido(itens(4)), cfg('horizontal-rolo'));
    expect(quatro.resultado).toBeNull();
    expect(quatro.erro).toMatch(/reforço não cabe abaixo da tabela/);
  });

  it('sem a declaração ligada ao pedido: erro claro, sem etiqueta pela metade', () => {
    const p = pedido();
    p.declaracao!.dados = null;
    const r = montar(p, cfg('horizontal-rolo'));
    expect(r.resultado).toBeNull();
    expect(r.erro).toMatch(/não foi ligada/);
  });

  it('sem SKU: pede o SKU', () => {
    const p = pedido();
    p.sku = '';
    expect(montar(p, cfg('horizontal-rolo')).erro).toMatch(/Informe o SKU/);
  });
});

describe('variação numérica da declaração', () => {
  it('"44.0" vira "44"; o que não é "<número>.0" fica como está', () => {
    expect(variacaoLimpa('44.0')).toBe('44');
    expect(variacaoLimpa(' 38.00 ')).toBe('38');
    expect(variacaoLimpa('Azul, 44.0')).toBe('Azul, 44.0');
    expect(variacaoLimpa('2.5')).toBe('2.5');
    expect(variacaoLimpa('P')).toBe('P');
  });

  it('a leitura do PDF já entrega "44"', () => {
    type Item = PaginaPdf['itens'][number];
    const t = (x: number, y: number, texto: string, largura: number, tam = 10.5): Item => [x, y, tam, texto, largura];
    const pagina: PaginaPdf = {
      largura: 595, itens: [
        t(189.5, 808.8, 'DECLARAÇÃO DE CONTEÚDO', 221.2, 15), t(189.5, 762.4, 'Código de Rastreamento:', 119.4), t(312.6, 762.4, 'BR261135865890Z', 90.9),
        t(22.6, 706.2, 'NOME:', 34.3), t(301.3, 706.2, 'NOME:', 34.3), t(336.6, 706.2, 'Maria Teste', 60), t(223.5, 583.5, 'IDENTIFICAÇÃO DOS BENS', 129.7, 9.7),
        t(19.4, 567, 'Nº CÓDIGO (SKU)', 91), t(118.2, 567, 'DESCRIÇÃO DO PRODUTO', 136.6), t(413.9, 567, 'VARIAÇÃO', 55.1), t(510.4, 567, 'QTD VALOR', 61.3),
        t(19.4, 553.5, '1', 5.8), t(35.9, 553.5, '29199', 35), t(118.2, 553.5, 'Short Jeans Feminino', 246.2), t(413.9, 553.5, '44.0', 11.7),
        t(510.4, 553.5, '1', 5.8), t(535.9, 553.5, '42.9', 20.4), t(475.2, 537.1, 'Totais', 27.4), t(434.2, 514.6, 'Peso Total (kg)', 69.9),
      ],
    };
    const [d] = declaracoesDasPaginas([pagina]).declaracoes;
    expect(d.itens).toEqual([{ sku: '29199', descricao: 'Short Jeans Feminino', variacao: '44', quantidade: '1' }]);
  });
});
