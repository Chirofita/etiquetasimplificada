// Ordem agrupada por produto (SKU e tamanho em ordem lógica) — gabarito do desktop (ordem.py).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { baseDoSku, ordemDeSaida, tamanho } from '@/lib/atualizacao';

const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'letras-trava.json'), 'utf8')).ordem;

describe('ordem agrupada: mesma do desktop', () => {
  it('ordena igual (SKU, cor, tamanho lógico, quantidade; vários produtos e sem resumo no fim)', () => {
    const itens = (g.resumos as string[]).map((resumo, numero) => ({ numero, controle: { resumo } }));
    expect(ordemDeSaida(itens, true).map((i) => i.numero)).toEqual(g.esperado);
  });
  it('reconhece o tamanho igual', () => {
    for (const [variacao, esperado] of Object.entries(g.tamanhos)) expect(tamanho(variacao)).toEqual(esperado);
  });
  it('tamanho dentro do SKU (41132P, 41132M, 41132GG): mesma parte comum do desktop', () => {
    for (const [sku, t, esperado] of g.bases) expect(baseDoSku(sku, t)).toBe(esperado);
  });
  it('PP, P, M, G, GG, XG — e não G, GG, M, P (alfabética)', () => {
    const v = ['GG', 'P', 'M', 'G', 'PP', 'XG'];
    const itens = v.map((t, numero) => ({ numero, controle: { resumo: `CAM | 1 | Camiseta | Preto, ${t}` } }));
    expect(ordemDeSaida(itens, true).map((i) => v[i.numero])).toEqual(['PP', 'P', 'M', 'G', 'GG', 'XG']);
  });
});
