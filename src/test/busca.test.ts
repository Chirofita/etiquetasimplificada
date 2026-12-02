import { describe, expect, it } from 'vitest';
import { buscar } from '@/lib/etiqueta/busca';
import type { RegistroEtiqueta } from '@/lib/etiqueta/historico';

const reg = (id: number, pedido: string, nome: string, sku: string, rastreio = ''): RegistroEtiqueta => ({
  id, exportId: 'x', data: '2026-12-02T10:00:00Z', arquivo: 'lote.zip', origem: '', posicao: id, original: id, hash: 'h' + id, rastreio, sku,
  controle: { pedido, destinatario: nome, resumo: `${sku} | 1 | Produto | Azul`, aviso: '', loja: 'shopee' }, imagem: new Blob([]), tipo: 'EXPORTADO', impressoEm: null,
});
const regs = [reg(1, '261201R1DSVWP9', 'Geciele De Lima Pinheiro', '41149-M', 'BR265410460262R'), reg(2, '261202RN10Y826', 'Fernanda Paiva', '41149-G'), reg(3, '261202TXF02HU7', 'João Álvares', '29162-05')];

describe('busca do visualizador', () => {
  it('sem texto devolve tudo', () => expect(buscar(regs, '  ').length).toBe(3));
  it('acha por ID do pedido, sem diferença de maiúsculas', () => expect(buscar(regs, '261201r1dsvwp9').map((r) => r.id)).toEqual([1]));
  it('acha por nome, ignorando acento', () => expect(buscar(regs, 'joao alvares').map((r) => r.id)).toEqual([3]));
  it('acha por SKU e por rastreio', () => {
    expect(buscar(regs, '41149').map((r) => r.id)).toEqual([1, 2]);
    expect(buscar(regs, 'BR265410460262R').map((r) => r.id)).toEqual([1]);
  });
  it('vários termos: todos precisam aparecer', () => {
    expect(buscar(regs, '41149 paiva').map((r) => r.id)).toEqual([2]);
    expect(buscar(regs, '41149 joao')).toEqual([]);
  });
});
