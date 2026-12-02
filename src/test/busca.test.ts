import { describe, expect, it } from 'vitest';
import { buscar, textoDoPedido } from '@/lib/etiqueta/busca';

const ped = (numero: number, pedido: string, destinatario: string, sku: string, rastreio = '') => ({
  numero, sku, arquivo: 'lote.zip', loja: 'shopee', controle: { pedido, destinatario, resumo: `${sku} | 1 | Produto | Azul` }, identidade: rastreio ? { rastreio } : null,
});
const regs = [ped(1, '261201R1DSVWP9', 'Geciele De Lima Pinheiro', '41149-M', 'BR265410460262R'), ped(2, '261202RN10Y826', 'Fernanda Paiva', '41149-G'), ped(3, '261202TXF02HU7', 'João Álvares', '29162-05')];
const achar = (b: string) => buscar(regs, b, textoDoPedido).map((r) => r.numero);

describe('busca do visualizador', () => {
  it('sem texto devolve tudo', () => expect(achar('  ').length).toBe(3));
  it('acha por ID do pedido, sem diferença de maiúsculas', () => expect(achar('261201r1dsvwp9')).toEqual([1]));
  it('acha por nome, ignorando acento', () => expect(achar('joao alvares')).toEqual([3]));
  it('acha por SKU e por rastreio', () => {
    expect(achar('41149')).toEqual([1, 2]);
    expect(achar('BR265410460262R')).toEqual([1]);
  });
  it('vários termos: todos precisam aparecer', () => {
    expect(achar('41149 paiva')).toEqual([2]);
    expect(achar('41149 joao')).toEqual([]);
  });
});
