// TikTok Shop: gabarito do desktop (tools/gerar_gabarito_site.py) + regras da montagem e do lote.
import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Gray } from '@/lib/etiqueta/imagem';
import * as letras from '@/lib/etiqueta/letras';
import * as tiktok from '@/lib/etiqueta/tiktok';
import { travarTiktok } from '@/lib/etiqueta/trava';
import { lerZpl } from '@/lib/etiqueta/zpl';
import { criarPedidos, paginasExtras } from '@/lib/etiqueta/lote';
import { modulos } from '@/lib/etiqueta/code128';

interface Img { w: number; h: number; z: string }
const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'letras-trava.json'), 'utf8')).tiktok;
const imagem = (i: Img) => new Gray(i.w, i.h, new Uint8ClampedArray(inflateSync(Buffer.from(i.z, 'base64'))));
const listas: Record<string, Gray> = Object.fromEntries(Object.entries(g.listas as Record<string, Img>).map(([k, v]) => [k, imagem(v)]));
const iguais = (a: Gray, b: Gray) => a.w === b.w && a.h === b.h && a.d.every((v, i) => v === b.d[i]);

describe('TikTok: mesmo resultado do desktop', () => {
  it('decodifica o ^GFA comprimido pixel a pixel', async () => {
    const lidas = await lerZpl(g.arquivo, true);
    expect(lidas.length).toBe(2);
    lidas.forEach((im, i) => expect(iguais(im, imagem(g.decodificadas[i]))).toBe(true));
  });
  it('acha as linhas de produto', () => {
    for (const [k, esperado] of Object.entries(g.produtos)) expect(tiktok.linhasDeProduto(listas[k])).toEqual(esperado);
  });
  it('recorta a tabela igual', () => {
    for (const [k, esperado] of Object.entries(g.tabela as Record<string, Img>)) expect(iguais(tiktok.tabela(listas[k]), imagem(esperado))).toBe(true);
  });
  it('confere o par pelo rastreio', () => {
    for (const c of g.par) expect(tiktok.conferirPar(c.rastreio, c.texto)).toEqual(c.esperado);
  });
  for (const c of g.trava)
    it(`trava: ${c.nome}`, () => {
      letras.usar(new letras.Dicionario([c.dicionario]));
      expect(travarTiktok(listas['separada'], c.resumo, c.sku)).toEqual(c.esperado);
    });
});

describe('par no site: dígitos do Tracking number aprendidos pelo desenho', () => {
  const r = g.rastreio;
  const lista = imagem(r.lista), outra = imagem(r.outra);
  it('só OCR (Tesseract) nunca acusa lista de outro pedido', () => {
    expect(tiktok.conferirParSite(r.rastreio, null, ['Tracking number:898882873078951'])[0]).toBe('nao_confirmado');
    expect(tiktok.conferirParSite(r.rastreio, null, ['Tracking number:898882873078951', `Tracking number:${r.rastreio}`])[0]).toBe('confirmado');
    expect(tiktok.conferirParSite(r.rastreio, null, ['Tracking number:999882873078952'])[0]).toBe('provavel');
    expect(tiktok.conferirParSite('', null, ['x'])[0]).toBe('nao_confirmado');
  });
  it('depois de 3 leituras exatas, lê pelo desenho e pega a lista trocada', () => {
    letras.usar(new letras.Dicionario());
    expect(tiktok.rastreioPorDesenhos(lista, 15)).toBeNull();
    tiktok.aprenderRastreio(lista, r.rastreio);
    tiktok.aprenderRastreio(lista, r.rastreio);
    expect(tiktok.rastreioPorDesenhos(lista, 15)).toBeNull(); // 2 vezes: ainda não confirmado
    tiktok.aprenderRastreio(lista, r.rastreio);
    expect(tiktok.rastreioPorDesenhos(lista, 15)).toBe(r.rastreio);
    // A lista de outro pedido (dígitos finais trocados, todos já conhecidos): lida pelo desenho, acusa "diferente".
    const porDesenhos = tiktok.rastreioPorDesenhos(outra, 15);
    expect(porDesenhos).toBe('999882873078915');
    expect(tiktok.conferirParSite(r.rastreio, porDesenhos, [`Tracking number:${r.rastreio}`])[0]).toBe('diferente');
  });
});

describe('TikTok no lote', () => {
  it('o pedido é reconhecido como TikTok', async () => {
    const pedidos = criarPedidos(await lerZpl(g.arquivo, true));
    expect(pedidos.map((p) => p.loja)).toEqual(['tiktok']);
  });
  it('arquivo com comandos estranhos é recusado', async () => {
    await expect(lerZpl(g.arquivo + '^XA^FO10,10^FDteste^FS^XZ', true)).rejects.toThrow('comandos diferentes');
  });
  it('lista extra só com mais de um produto e só na TikTok', () => {
    const controle = { pedido: '1', destinatario: 'M', resumo: 'A | 1 | P | V\nB | 2 | Q | W', aviso: '', loja: 'tiktok' as const };
    expect(paginasExtras({ ...controle, listaExtra: false }, 'A | B', null)).toEqual([]);
    expect(paginasExtras({ ...controle, loja: undefined }, 'A | B', null)).toEqual([]);
  });
  it('Code128: início C, dígito ímpar em B, verificação e fim', () => {
    const m = modulos('999882873078951');
    expect(m.length).toBe(11 * (1 + 7 + 2 + 1) + 13); // início + 7 pares + (CODE B + dígito) + verificação + fim
    expect(m.slice(0, 3)).toEqual([true, true, false]);
  });
});
