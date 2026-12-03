import { describe, expect, it } from 'vitest';
import { eMercadoLivrePdf, etiquetasDasPaginas, parear, resumoDasPaginas } from '@/lib/etiqueta/mercadolivre-pdf';
import type { PaginaPdf } from '@/lib/etiqueta/mercadolivre';

const etiqueta = (envio: string, nf: string, unidades: number): PaginaPdf => ({
  largura: 283, altura: 538,
  itens: [
    [14, 522, 6.5, 'Envio:', 18], [34, 522, 6.5, envio.slice(0, 6), 20], [54, 522, 8.8, envio.slice(6), 25],
    [131, 525, 6.5, 'Recorte essa parte da etiqueta pra que', 112], [30, 477, 28, String(unidades), 17],
    [156, 137, 9, `NF: ${nf}`, 45],
  ],
});
// linha de resumo: código, Envio, nome e produtos (título em fonte maior, atributos menores)
const resumo = (linhas: { y: number; codigo: string; envio: string; nome: string; produtos: { titulo: string; attrs: string[] }[] }[]): PaginaPdf => {
  const itens: PaginaPdf['itens'] = [[34, 744, 9, 'Identifiicação'], [249, 744, 9, 'Produtos']];
  for (const l of linhas) {
    itens.push([31, l.y, 8.5, l.codigo], [31, l.y - 10, 7, `Envio: ${l.envio}`], [31, l.y - 21, 7, l.nome]);
    let y = l.y;
    for (const p of l.produtos) {
      itens.push([260, y, 7.9, p.titulo]);
      y -= 10.5;
      for (const a of p.attrs) {
        itens.push([260, y, 7.1, a]);
        y -= 10.8;
      }
      y -= 2;
    }
  }
  return { largura: 595, altura: 842, itens };
};

describe('Mercado Livre em PDF (etiqueta 10x15 + folha de resumo)', () => {
  const paginas = [
    etiqueta('48715128776', '196190', 1), etiqueta('48714862140', '196185', 2), etiqueta('48708626503', '196093', 3),
    resumo([
      { y: 723, codigo: 'QVVPCXCZXFOGDE4WN62H2GBRCE', envio: '48715128776', nome: 'Yara Teresinha Pereira', produtos: [{ titulo: 'Short Jeans', attrs: ['Quantidade: 1', 'Cor: Jeans', 'Tamanho: 36'] }] },
      { y: 650, codigo: '4QTBLXWHXFMM5EIIAA2LYSC6YE', envio: '48714862140', nome: 'Maria Dos Anjos', produtos: [
        { titulo: 'Short Levanta', attrs: ['SKU: SL302-42', 'Quantidade: 1', 'Cor: Amaciado', 'Desenho do tecido: Jeans', 'Tamanho: 42'] },
        { titulo: 'Short Sky', attrs: ['SKU: SL301-42', 'Quantidade: 1', 'Tamanho: 42', 'Cor: Sky Direto'] }] },
      { y: 500, codigo: 'JP5YEO24NFIKTJTL73OH6JDA4U', envio: '48708626503', nome: 'Nayara Rodrigues', produtos: [
        { titulo: 'A', attrs: ['SKU: 321102-46', 'Quantidade: 1'] }, { titulo: 'B', attrs: ['SKU: 2911-6', 'Quantidade: 1'] }] },
    ]),
  ];

  it('reconhece o PDF e lê as etiquetas', () => {
    expect(eMercadoLivrePdf(paginas)).toBe(true);
    const r = etiquetasDasPaginas(paginas);
    expect(r.ignoradas).toBe(0);
    expect(r.etiquetas.map((e) => [e.envio, e.nf, e.unidades, e.pagina])).toEqual([
      ['48715128776', '196190', 1, 1], ['48714862140', '196185', 2, 2], ['48708626503', '196093', 3, 3]]);
  });

  it('lê os produtos de cada envio (sem SKU, vários produtos, ordem Cor/Desenho/Tamanho)', () => {
    const linhas = resumoDasPaginas(paginas);
    expect(linhas.map((l) => [l.envio, l.destinatario, l.produtos.length])).toEqual([
      ['48715128776', 'Yara Teresinha Pereira', 1], ['48714862140', 'Maria Dos Anjos', 2], ['48708626503', 'Nayara Rodrigues', 2]]);
    expect(linhas[0].produtos[0]).toEqual({ sku: '', quantidade: '1', variacao: 'Jeans | Tam 36' });
    expect(linhas[1].produtos.map((p) => [p.sku, p.variacao])).toEqual([['SL302-42', 'Amaciado | Jeans | Tam 42'], ['SL301-42', 'Sky Direto | Tam 42']]);
  });

  it('pareia pelo Envio, marca SEM SKU e avisa quando as unidades não batem', () => {
    const r = parear(etiquetasDasPaginas(paginas).etiquetas, resumoDasPaginas(paginas));
    expect(r.pares).toHaveLength(3);
    expect(r.pares[0].dados.itens[0].sku).toBe('SEM SKU');
    expect(r.pares[0].dados.rastreio).toBe('48715128776');
    expect(r.quantidadeDiferente).toEqual(['48708626503']); // etiqueta diz 3 unidades, o resumo tem 2
    expect(r.semResumo).toEqual([]);
    const sem = parear(etiquetasDasPaginas(paginas).etiquetas, resumoDasPaginas(paginas).slice(0, 1));
    expect(sem.semResumo).toEqual(['48714862140', '48708626503']);
  });
});
