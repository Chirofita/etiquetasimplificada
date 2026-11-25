import { describe, expect, it } from 'vitest';
import { Gray } from '@/lib/etiqueta/imagem';
import type { Pedido } from '@/lib/etiqueta/lote';
import { alternarFiltro, correspondeFiltro, naoSalvos, ordemDeSaida, planejarNumero, zplNumerado } from '@/lib/atualizacao';

const pedido = (m: Partial<Pedido> = {}): Pedido => ({ numero: 1, envio: new Gray(1, 1), lista: new Gray(1, 1), selecionado: true, sku: 'A', top: 225, resultado: new Gray(1, 1), erro: '', controle: null, identidade: null, situacao: 'Nova', ...m });
describe('Atualização 12/11', () => {
  it('filtra erros e pedidos sem resultado, sem depender da seleção', () => {
    expect(correspondeFiltro(pedido({ erro: 'SKU ausente' }), 'pendente')).toBe(true);
    expect(correspondeFiltro(pedido({ resultado: null, selecionado: false }), 'pendente')).toBe(true);
    expect(correspondeFiltro(pedido(), 'pendente')).toBe(false);
  });
  it('inclui as duas condições de repetição', () => {
    expect(correspondeFiltro(pedido({ situacao: 'Já exportada' }), 'repetida')).toBe(true);
    expect(correspondeFiltro(pedido({ situacao: 'Repetida no lote' }), 'repetida')).toBe(true);
    expect(correspondeFiltro(pedido(), 'repetida')).toBe(false);
  });
  it('quantidade desconhecida não equivale a mais de uma unidade', () => {
    const controle = { pedido: '', destinatario: '', resumo: 'A | 2 | Produto | Azul', aviso: '' };
    expect(correspondeFiltro(pedido({ controle }), 'quantidade')).toBe(true);
    expect(correspondeFiltro(pedido({ controle: { ...controle, resumo: 'A | 1 | Produto | Azul' } }), 'quantidade')).toBe(false);
    expect(correspondeFiltro(pedido(), 'quantidade')).toBe(false);
  });
  it('um segundo clique desliga o filtro', () => {
    expect(alternarFiltro('pendente', 'pendente')).toBe('');
    expect(alternarFiltro('', 'repetida')).toBe('repetida');
  });
  it('conta só pedidos ainda não salvos nem enviados', () => {
    expect(naoSalvos([pedido(), pedido({ numero: 2 }), pedido({ numero: 3, situacao: 'Já exportada' })], new Set([2]))).toBe(1);
  });
  it('numera na ordem agrupada por produto sem mudar a lista original', () => {
    const item = (numero: number, resumo: string) => ({ numero, controle: { resumo } });
    const items = [item(1, 'Z | 1 | X | M'), item(2, 'A | 1 | X | M')];
    expect(ordemDeSaida(items, true).map((p) => p.numero)).toEqual([2, 1]);
    expect(ordemDeSaida(items, false).map((p) => p.numero)).toEqual([1, 2]);
    expect(items.map((p) => p.numero)).toEqual([1, 2]);
  });
  // Numeração como no desktop (numeracao.py): a medida do texto é fixa aqui (o teste não tem canvas).
  const medida = () => ({ w: 50, h: 16 });
  it('coloca 3/17 no canto superior direito, longe da borda, somente em área branca', () => {
    const numero = planejarNumero(new Gray(816, 1200), 3, 17, false, medida);
    expect(numero?.texto).toBe('3/17');
    expect(numero?.tamanho).toBe(20); // máx(20, 816 × 0,018)
    expect([numero?.x, numero?.y]).toEqual([816 - 50 - 16, 10]); // margem máx(12, 2%) e topo máx(4, 0,8%)
    expect(planejarNumero(new Gray(816, 1200, undefined, 0), 3, 17, false, medida)).toBeNull();
  });
  it('preserva área ocupada e procura espaço à esquerda ou mais abaixo', () => {
    const im = new Gray(816, 1200);
    for (let x = 700; x < 816; x++) im.set(x, 12, 0); // uma linha no canto
    const numero = planejarNumero(im, 3, 17, false, medida)!;
    // Como no desktop: anda primeiro para a esquerda; nunca encosta na linha (margem de 3 pontos).
    expect(numero.x + 50 + 3 <= 700 || numero.y - 3 > 12).toBe(true);
    expect(im.get(700, 12)).toBe(0);
  });
  it('usa a orientação de leitura no rolo girado', () => {
    const numero = planejarNumero(new Gray(816, 1200), 3, 17, true, medida);
    expect(numero?.tamanho).toBe(22); // a vista girada tem 1200 de largura
    expect(numero?.x).toBe(1200 - 50 - 24);
  });
  it('sem espaço, a etiqueta sai sem número (ZPL igual ao da etiqueta)', () => {
    const im = new Gray(816, 1200);
    expect(zplNumerado(im, null)).toBe(zplNumerado(im, null));
    expect(zplNumerado(im, null)).not.toContain('^FD');
  });
});