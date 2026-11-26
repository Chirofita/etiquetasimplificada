// Par envio/lista da Shopee pelo final do ID — gabarito do desktop (tools/gerar_gabarito_site.py, imagens sintéticas).
// Única diferença proposital: no site, "diferente" só pelo OCR (Tesseract) vira "não confirmado"; pelos desenhos
// aprendidos dos dois lados, acusa como no desktop.
import { describe, expect, it } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Gray } from '@/lib/etiqueta/imagem';
import * as letras from '@/lib/etiqueta/letras';
import { aprenderId, conferirParFinais, leiturasDoLado, lerPorLetras, linhasDoId, textoDoFinal } from '@/lib/etiqueta/identificacao';

interface Img { w: number; h: number; z: string }
const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'letras-trava.json'), 'utf8')).par_shopee;
const imagem = (i: Img) => new Gray(i.w, i.h, new Uint8ClampedArray(inflateSync(Buffer.from(i.z, 'base64'))));
const docs: Record<string, Gray> = Object.fromEntries(Object.entries(g.docs as Record<string, Img>).map(([k, v]) => [k, imagem(v)]));
const iguais = (a: Gray, b: Gray) => a.w === b.w && a.h === b.h && a.d.every((v, i) => v === b.d[i]);
const SITE: Record<string, string> = { 'diferentes-ocr': 'nao_confirmado' };

describe('par da Shopee: mesmo resultado do desktop', () => {
  it('recorta a linha do ID igual (envio e lista)', () => {
    const linhas = linhasDoId(docs['envioA'], docs['listaA']);
    linhas.forEach((l, i) => expect(iguais(l!, imagem(g.linhas[i]))).toBe(true));
  });
  for (const c of g.casos)
    it(c.nome, () => {
      letras.usar(new letras.Dicionario([c.dicionario]));
      const [le, ll] = linhasDoId(docs[c.envio], docs[c.lista]);
      const envio = leiturasDoLado(c.ids[0], le), lista = leiturasDoLado(c.ids[1], ll);
      expect([envio, lista].map((lado) => [...new Set(lado.map((x) => textoDoFinal(x.final)))].sort())).toEqual(c.finais);
      expect(conferirParFinais(envio, lista)).toBe(SITE[c.nome] ?? c.estado);
    });
});

describe('alarme falso de "lista de outro pedido"', () => {
  const final = (t: string) => [...t].map((c) => new Set([c]));
  it('leitura pelos desenhos incompleta (letras encostadas) não acusa diferente', () => {
    // Lote real: 13 desenhos num ID de 14 — o final lido pelos desenhos fica deslocado e parece outro pedido.
    const envio = [{ final: final('8?P?4'), porDesenhos: true, completa: false }];
    const lista = [{ final: final('PPVVC'), porDesenhos: true, completa: true }];
    expect(conferirParFinais(envio, lista)).toBe('nao_confirmado');
  });
  it('ID inteiro lido pelos desenhos dos dois lados, diferente: acusa', () => {
    const envio = [{ final: final('2CD34'), porDesenhos: true, completa: true }];
    const lista = [{ final: final('2DC43'), porDesenhos: true, completa: true }];
    expect(conferirParFinais(envio, lista)).toBe('diferente');
  });
});

describe('letras do ID', () => {
  it('ID lido igual nos dois lados ensina as letras; depois, o ID sai pelos desenhos', () => {
    letras.usar(new letras.Dicionario());
    const linhas = linhasDoId(docs['envioA'], docs['listaA']);
    expect(lerPorLetras(linhas[1])).toBe('');
    aprenderId(linhas, ['251109AB12CD34', '251109AB12CD34']);
    expect(lerPorLetras(linhas[0])).toBe('251109AB12CD34');
    expect(lerPorLetras(linhas[1])).toBe('251109AB12CD34');
  });
  it('IDs diferentes não ensinam nada', () => {
    const d = new letras.Dicionario();
    letras.usar(d);
    aprenderId(linhasDoId(docs['envioA'], docs['listaB']), ['251109AB12CD34', '251109AB12DC43']);
    expect(d.tamanho).toBe(0);
  });
});
