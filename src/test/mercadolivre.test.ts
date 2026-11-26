// @vitest-environment node
// Mercado Livre: gabarito do desktop (tools/gerar_gabarito_ml.py, ZPL e PDF SINTÉTICOS). Para os mesmos arquivos, o site
// precisa dar os mesmos comandos, campos, dados, vendas e códigos, e desenhar idêntico o que não é texto (caixas,
// gráfico, código de barras e QR). O texto (fonte imitada) depende do canvas do navegador: conferido lá.
import { beforeAll, describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Gray } from '@/lib/etiqueta/imagem';
import { codigoBarras, prepararGerador, type FormatoCodigo } from '@/lib/etiqueta/gerador';
import { Real, comandos, desenhar, numeros, pyRound, rotulos, textoDoCampo, type Padrao } from '@/lib/etiqueta/zpl-render';
import * as ml from '@/lib/etiqueta/mercadolivre';
import { criarPedidosMl, ligarControle, paginasExtras } from '@/lib/etiqueta/lote';

interface Img { w: number; h: number; z: string }
const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'mercadolivre.json'), 'utf8'));
const imagem = (i: Img) => new Gray(i.w, i.h, new Uint8ClampedArray(inflateSync(Buffer.from(i.z, 'base64'))));
const diferentes = (a: Gray, b: Gray) => a.d.reduce((n, v, i) => n + (v !== b.d[i] ? 1 : 0), 0);
const raiz = path.resolve(__dirname, '..', '..');

beforeAll(() => {
  // No Node, o gerador e o leitor de PDF são os mesmos arquivos do site, lidos do disco (no navegador: jsDelivr e public/).
  prepararGerador({ overrides: { wasmBinary: readFileSync(path.join(raiz, 'node_modules/zxing-wasm/dist/writer/zxing_writer.wasm')) } });
  const pasta = path.join(raiz, 'public/vendor/pdfjs-6.5.438');
  ml.usarPdfjs(async () => {
    const m = await import(/* @vite-ignore */ pathToFileURL(path.join(pasta, 'pdf.min.js')).href);
    m.GlobalWorkerOptions.workerSrc = pathToFileURL(path.join(pasta, 'pdf.worker.min.js')).href;
    return m;
  });
});

describe('ZPL: mesma leitura do desktop', () => {
  it('comandos de cada etiqueta', () => {
    for (const [k, t] of Object.entries(g.textos as Record<string, string>)) expect(comandos(t), k).toEqual(g.comandos[k]);
  });
  it('etiquetas, campos e códigos de barras de cada arquivo', () => {
    for (const [k, t] of Object.entries(g.arquivos as Record<string, string>)) {
      const r = rotulos(t);
      expect(r, k).toEqual(g.rotulos[k]);
      expect(r.map(ml.campos), k).toEqual(g.campos[k]);
      expect(r.map(ml.barras), k).toEqual(g.barras[k]);
    }
  });
  it('envio ligado à DANFE pela NF (Pack ID, Venda e o modelo novo "Envio")', () => {
    for (const [k, t] of Object.entries(g.arquivos as Record<string, string>))
      expect(ml.lerArquivo(t).map((p) => ({ dados: p.dados, danfe: p.danfe !== null, envio: p.envio })), k).toEqual(g.ler_arquivo[k]);
  });
  it('reconhece o arquivo do Mercado Livre', () => {
    for (const [t, esperado] of g.e_arquivo_ml) expect(ml.eArquivoMl(t)).toBe(esperado);
  });
  it('mesmos erros', async () => {
    for (const c of g.erros) {
      if (c.nome.startsWith('comando') || c.nome.startsWith('grafico')) await expect(desenhar(rotulos(c.texto)[0]), c.nome).rejects.toThrow(c.erro);
      else expect(() => ml.lerArquivo(c.texto), c.nome).toThrow(c.erro);
    }
  });
  it('texto do campo com ^FH (bytes UTF-8 em hexadecimal)', () => {
    for (const [dados, hex, esperado] of g.texto_do_campo) expect(textoDoCampo(dados, hex)).toBe(esperado);
  });
  it('parâmetros convertidos pelo tipo do padrão', () => {
    const padrao = ([tipo, v]: [string, number | string]): Padrao => (tipo === 'float' ? new Real(v as number) : v);
    for (const [param, padroes, esperado] of g.numeros) expect(numeros(param, padroes.map(padrao)), param).toEqual(esperado);
  });
  it('round() do Python (meio para o par)', () => {
    expect([0.5, 1.5, 2.5, 46.5, 77.5, -0.5, -1.5, 2.4999, 2.5001].map(pyRound)).toEqual([0, 2, 2, 46, 78, 0, -2, 2, 3]);
  });
});

describe('códigos gerados: idênticos aos do desktop', () => {
  it('Code128 e QR, módulo por módulo', async () => {
    for (const c of g.codigos) {
      const im = await codigoBarras(c.texto, c.tipo as FormatoCodigo, c.modulo, c.altura ?? undefined, c.nivel ?? undefined);
      const esperado = imagem(c.imagem);
      expect([im.w, im.h], c.texto).toEqual([esperado.w, esperado.h]);
      expect(diferentes(im, esperado), c.texto).toBe(0);
    }
  });
  it('etiqueta só com formas, gráfico e códigos: desenho idêntico (tamanho real e 62%)', async () => {
    for (const c of g.desenhos) {
      const { imagem: im, codigos } = await desenhar(rotulos(g.textos[c.nome])[0], c.escala);
      const esperado = imagem(c.imagem);
      expect([im.w, im.h]).toEqual([esperado.w, esperado.h]);
      expect(codigos.map((x) => [x.tipo, x.texto, x.caixa])).toEqual(c.codigos);
      // A 62%, o gráfico (^GFA) é reduzido com a mesma conta em ponto fixo do Pillow: também idêntico.
      expect(diferentes(im, esperado), `escala ${c.escala}`).toBe(0);
    }
  });
});

describe('Controle.pdf: mesmas vendas do desktop', () => {
  it('vendas a partir dos textos do pypdf (a mesma regra)', () => {
    for (const [k, p] of Object.entries(g.pdfs as Record<string, { paginas: ml.PaginaPdf[]; vendas: ml.VendaMl[] }>))
      expect(ml.vendasDasPaginas(p.paginas), k).toEqual(p.vendas);
  });
  it('pdf.js lê os mesmos textos, nas mesmas posições, e dá as mesmas vendas', async () => {
    for (const [k, p] of Object.entries(g.pdfs as Record<string, { pdf: string; paginas: ml.PaginaPdf[]; vendas: ml.VendaMl[] }>)) {
      const bytes = () => new Uint8Array(Buffer.from(p.pdf, 'base64'));
      const paginas = await ml.paginasDoPdf(bytes());
      expect(paginas.length, k).toBe(p.paginas.length);
      paginas.forEach((pg, n) => {
        const desktop = p.paginas[n].itens;
        expect(pg.largura).toBeCloseTo(p.paginas[n].largura, 3);
        // O pdf.js às vezes junta pedaços colados na mesma linha ("SKU:" + "CM-40" = "SKU:CM-40"): o texto todo é o
        // mesmo, e cada pedaço começa onde começa um pedaço do pypdf (a regra das vendas junta a linha de qualquer jeito).
        const juntar = (itens: ml.PaginaPdf['itens']) => itens.map((i) => i[3]).join('');
        expect(juntar(pg.itens), k).toBe(juntar(desktop));
        for (const i of pg.itens)
          expect(desktop.some((q) => Math.abs(q[0] - i[0]) < 0.01 && Math.abs(q[1] - i[1]) < 0.01 && i[3].startsWith(q[3])), `${k}: ${i[3]}`).toBe(true);
      });
      expect(await ml.lerControlePdf(bytes()), k).toEqual(p.vendas);
    }
  });
  it('PDF que não é o Controle do Mercado Livre é recusado', async () => {
    await expect(ml.lerControlePdf(new Uint8Array([1, 2, 3]))).rejects.toThrow('Não foi possível ler o PDF');
    expect(() => ml.vendasDasPaginas([{ largura: 595, itens: [[30, 700, 9, 'Outro documento']] }])).toThrow('Nenhuma venda');
  });
  it('etiqueta ligada à venda pelo Pack ID, pela Venda ou pelo Envio; vendas do mesmo envio juntas', () => {
    for (const c of g.casar) expect(ml.casar(c.dados, g.pdfs[c.pdf].vendas), JSON.stringify(c.dados)).toEqual(c.venda);
  });
  it('resumo no formato da Shopee', () => {
    for (const c of g.resumo) expect(ml.resumoDaVenda(c.venda)).toEqual(c.resumo);
  });
});

describe('Mercado Livre no lote', () => {
  const vendas = g.pdfs.envio.vendas as ml.VendaMl[];
  it('pedidos ligados às vendas ao abrir o TXT com o PDF', () => {
    const pedidos = criarPedidosMl(g.arquivos.envio, vendas, 'Controle.pdf');
    expect(pedidos.map((p) => [p.loja, p.ml?.venda?.envio, p.ml?.pdf])).toEqual([['mercadolivre', '46123456789', 'Controle.pdf']]);
  });
  it('PDF aberto depois liga só os pedidos que estavam sem venda', () => {
    const sem = criarPedidosMl(g.arquivos.envio, null);
    expect(sem[0].ml?.venda).toBeNull();
    const { pedidos, ligados } = ligarControle(sem, vendas, 'Controle.pdf');
    expect(ligados).toBe(1);
    expect(pedidos[0].ml?.venda?.produtos[0].sku).toBe('2926-46');
    expect(ligarControle(pedidos, vendas, 'Controle.pdf').ligados).toBe(0); // já ligado: não mexe
    expect(ligarControle(sem, g.pdfs.antigo.vendas, 'Outro.pdf').ligados).toBe(0); // PDF de outro lote
  });
  it('lista extra só com mais de um produto, sem trava', () => {
    const controle = { pedido: '1', destinatario: 'M', resumo: 'A | 1 | P | V\nB | 2 | Q | W', aviso: '', loja: 'mercadolivre' as const };
    expect(paginasExtras({ ...controle, listaExtra: false }, 'A | B', null)).toEqual([]);
    expect(paginasExtras({ ...controle, resumo: 'A | 1 | P | V', listaExtra: undefined }, 'A', null)).toEqual([]);
  });
});
