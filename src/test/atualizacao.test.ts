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
    const items = [{ sku: 'Z', numero: 1 }, { sku: 'A', numero: 2 }];
    expect(ordemDeSaida(items, true).map((p) => p.numero)).toEqual([2, 1]);
    expect(ordemDeSaida(items, false).map((p) => p.numero)).toEqual([1, 2]);
  });
  it('coloca 3/17 afastado da borda somente em área branca', () => {
    const numero = planejarNumero(new Gray(816, 1200), 3, 17);
    expect(numero?.texto).toBe('3/17');
    expect(numero?.y).toBe(16);
    expect(numero && 816 - numero.x - numero.w).toBe(16);
    expect(planejarNumero(new Gray(816, 1200, undefined, 0), 3, 17)).toBeNull();
  });
  it('preserva área ocupada e procura espaço mais abaixo', () => {
    const im = new Gray(816, 1200);
    im.set(700, 16, 0);
    const numero = planejarNumero(im, 3, 17);
    expect(numero?.y).toBe(18);
    expect(im.get(700, 16)).toBe(0);
  });
  it('usa a orientação de leitura no rolo girado', () => {
    const im = new Gray(816, 1200);
    const numero = planejarNumero(im, 3, 17, true);
    expect(numero?.x).toBe(1076);
    expect(zplNumerado(im, numero)).toContain('^A0R,24,24^FD3/17^FS^XZ');
  });
  it('acrescenta fundo branco e texto antes do fim do ZPL; sem espaço não acrescenta', () => {
    const im = new Gray(816, 1200);
    const zpl = zplNumerado(im, planejarNumero(im, 3, 17));
    expect(zpl).toContain('^GB108,42,108,W^FS');
    expect(zpl).toContain('^A0N,24,24^FD3/17^FS^XZ');
    expect(zplNumerado(im, null)).not.toContain('^FD');
  });
});