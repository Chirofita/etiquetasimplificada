// Gabarito do programa de desktop: para as mesmas imagens (sintéticas) e o mesmo dicionário, o site precisa dar
// exatamente as mesmas chaves, leituras, aprendizados e travas. Gerado por tools/gerar_gabarito_site.py (desktop).
import { describe, expect, it, vi } from 'vitest';
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Gray } from '@/lib/etiqueta/imagem';
import * as letras from '@/lib/etiqueta/letras';
import { celulas, travar } from '@/lib/etiqueta/trava';
import { pendencias, proximaPendencia } from '@/lib/atualizacao';
import { LETRAS_BASE, VERSAO_BASE } from '@/lib/etiqueta/letras-base';

interface Img { w: number; h: number; z: string }
const g = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'letras-trava.json'), 'utf8'));
const imagem = (i: Img) => new Gray(i.w, i.h, new Uint8ClampedArray(inflateSync(Buffer.from(i.z, 'base64'))));
const listas: Record<string, Gray> = Object.fromEntries(Object.entries(g.listas as Record<string, Img>).map(([k, v]) => [k, imagem(v)]));
const novo = (dados?: letras.DadosLetras) => {
  const d = new letras.Dicionario(dados ? [dados] : []);
  letras.usar(d);
  return d;
};

describe('letras: mesmas chaves do desktop', () => {
  for (const c of g.chaves)
    it(`${c.lista} coluna ${c.coluna}`, () => {
      const [cel] = celulas(listas[c.lista], c.coluna);
      const ks = letras.linhasDeTexto(cel).map((f) => letras.segmentar(f)).filter((gl) => gl.length).map((gl) => letras.chaves(gl));
      expect(ks).toEqual(c.chaves);
    });
});

describe('trava: mesmo resultado do desktop', () => {
  for (const c of g.trava)
    it(c.nome, () => {
      novo(c.dicionario);
      expect(travar(listas[c.lista], c.resumo, c.sku)).toEqual(c.esperado);
    });
});

describe('leitura com OCR + dicionário (e o que aprende)', () => {
  for (const c of g.celula)
    it(c.nome, () => {
      const d = novo();
      const [cel] = celulas(listas[c.lista], c.coluna);
      for (const passo of c.passos) {
        expect(d.lerCelula(cel, passo.ocr)).toEqual(passo.lido);
        expect(d.lerConfirmado(cel)).toEqual(passo.confirmado);
        expect(d.paraJson()).toEqual(passo.dicionario);
      }
    });
});

describe('correção digitada vale como conferência (peso 3)', () => {
  for (const c of g.correcao)
    it(c.nome, () => {
      const d = novo();
      const t = listas[c.lista];
      const aprendeu = d.aprenderCorrecoes(celulas(t, [1009, 1181]), celulas(t, [562, 947]), c.sku, c.resumo, celulas(t, [951, 1006]));
      expect(aprendeu).toBe(c.aprendeu);
      expect(d.paraJson()).toEqual(c.dicionario);
      expect(travar(t, c.resumo, c.sku).travados).toEqual(c.travados);
    });
});

describe('pendências (mesmas regras do desktop)', () => {
  const ok = { pedido: '251109AB12CD34', destinatario: 'Maria', resumo: 'SKU-A | 1 | Calca | Azul 40', aviso: '' };
  const pedido = (c: Partial<typeof ok> & { travados?: string[]; par?: string; parConferido?: boolean } = {}) => ({ resultado: new Gray(1, 1), controle: { ...ok, ...c }, erro: '' });
  it('pedido completo não tem pendência', () => expect(pendencias(pedido())).toEqual([]));
  it('cada tipo', () => {
    expect(pendencias(pedido({ destinatario: ' ' }))).toContain('sem destinatário');
    expect(pendencias(pedido({ resumo: 'NÃO LIDO | 1 | Calca | Azul' }))).toContain('SKU não lido no resumo');
    expect(pendencias(pedido({ resumo: 'SKU-A | NÃO LIDA | Calca | Azul' }))).toContain('quantidade a conferir');
    expect(pendencias(pedido({ resumo: 'SKU-A | 1 | Calca | Azul [CONFERIR]' }))).toContain('variação a conferir');
    expect(pendencias(pedido({ travados: ['quantidade do produto 1'] }))[0]).toMatch(/^reforço travado \(quantidade do produto 1\)/);
    expect(pendencias(pedido({ par: 'diferente' }))).toContain('ID do envio diferente da lista');
    expect(pendencias(pedido({ par: 'diferente', parConferido: true }))).toEqual([]);
  });
  it('aviso de OCR sozinho não é pendência (o par só conta quando conferido)', () => {
    expect(pendencias(pedido({ aviso: 'ID lido no envio (X) difere da lista (NÃO LIDO).' }))).toEqual([]);
  });
  it('próxima pendência dá a volta no lote', () => {
    const lista = [pedido({ travados: ['x'] }), pedido(), pedido({ travados: ['y'] }), pedido()];
    expect(proximaPendencia(lista, 0)).toBe(2);
    expect(proximaPendencia(lista, 2)).toBe(0);
    expect(proximaPendencia([pedido({ travados: ['x'] }), pedido()], 0)).toBeNull();
  });
});

describe('dicionário de fábrica', () => {
  const armazenamento = (inicial: Record<string, string> = {}) => {
    const memoria = new Map(Object.entries(inicial));
    vi.stubGlobal('localStorage', { getItem: (k: string) => memoria.get(k) ?? null, setItem: (k: string, v: string) => void memoria.set(k, v) });
    return memoria;
  };
  const novoPadrao = () => {
    letras.usar(null as unknown as letras.Dicionario); // força recarregar do armazenamento
    return letras.padrao();
  };
  it('navegador novo começa com a base (o que o desktop aprendeu)', () => {
    armazenamento();
    expect(novoPadrao().tamanho).toBe(Object.keys(LETRAS_BASE.letras).length);
  });
  it('navegador que já usava o site soma a base nova uma vez, sem perder o que aprendeu', () => {
    const memoria = armazenamento({ 'etiqueta-letras': JSON.stringify({ versao: 1, letras: { 'proprio|1x1|00': { z: 5 } } }), 'etiqueta-letras-base': '1' });
    const d = novoPadrao();
    expect(d.letra('proprio|1x1|00')).toBe('z');
    expect(d.tamanho).toBe(Object.keys(LETRAS_BASE.letras).length + 1);
    expect(memoria.get('etiqueta-letras-base')).toBe(String(VERSAO_BASE));
    const k = Object.keys(LETRAS_BASE.letras)[0];
    const vezes = (dd: letras.Dicionario) => [...(dd.letras.get(k)?.values() ?? [])].reduce((a, b) => a + b, 0);
    const depois = vezes(d);
    expect(vezes(novoPadrao())).toBe(depois); // abrir de novo não soma outra vez
  });
});

describe('dicionário do navegador', () => {
  it('importar soma ao dicionário e conta os desenhos novos', () => {
    const memoria = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => memoria.get(k) ?? null, setItem: (k: string, v: string) => void memoria.set(k, v) });
    letras.usar(new letras.Dicionario([], 'etiqueta-letras'));
    const r = letras.importar(JSON.stringify({ versao: 1, letras: { '-1|1x1|00': { a: 3 }, '-1|1x1|80': { b: 3 } } }));
    expect(r).toEqual({ novos: 2, total: 2 });
    expect(JSON.parse(localStorage.getItem('etiqueta-letras')!).letras['-1|1x1|00']).toEqual({ a: 3 });
    expect(() => letras.importar('{"x":1}')).toThrow('inválido');
  });
});
