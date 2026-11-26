// @vitest-environment node
// ZIP aberto direto no site. Os ZIPs do teste são montados aqui, com as mesmas características dos reais (26/11):
// Mercado Livre e Shopee com "deflate" e descritor de dados; o do Windows sem compressão e com nomes em CP850.
import { describe, expect, it } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { LIMITE_ENTRADA, abrirZips, crc32, extrairZip, lerZip, nomeDaEntrada } from '@/lib/etiqueta/zip';

interface Entrada {
  nome: string | Uint8Array;
  dados: string | Uint8Array;
  metodo?: number;
  /** bit 11: nome em UTF-8 (padrão: só se o nome tiver acento e for texto). */
  utf8?: boolean;
  /** bit 3: tamanhos e CRC só no descritor, depois dos dados (como no ZIP do Mercado Livre e da Shopee). */
  descritor?: boolean;
  senha?: boolean;
  crcErrado?: boolean;
  tamanhoDeclarado?: number;
}
const bytes = (v: string | Uint8Array) => (typeof v === 'string' ? new TextEncoder().encode(v) : v);

function zipar(entradas: Entrada[]): Uint8Array {
  const partes: Uint8Array[] = [], central: Uint8Array[] = [];
  let pos = 0;
  const bloco = (n: number) => {
    const b = new Uint8Array(n);
    return { b, v: new DataView(b.buffer) };
  };
  for (const e of entradas) {
    const nome = bytes(e.nome), dados = bytes(e.dados), metodo = e.metodo ?? 8;
    const comp = metodo === 8 ? new Uint8Array(deflateRawSync(dados)) : dados;
    const crc = crc32(dados) ^ (e.crcErrado ? 1 : 0);
    const tam = e.tamanhoDeclarado ?? dados.length;
    const utf8 = e.utf8 ?? (typeof e.nome === 'string' && /[^\x00-\x7f]/.test(e.nome));
    const flags = (e.senha ? 1 : 0) | (e.descritor ? 8 : 0) | (utf8 ? 0x800 : 0);
    const local = bloco(30);
    local.v.setUint32(0, 0x04034b50, true);
    local.v.setUint16(4, 20, true);
    local.v.setUint16(6, flags, true);
    local.v.setUint16(8, metodo, true);
    local.v.setUint32(14, e.descritor ? 0 : crc, true);
    local.v.setUint32(18, e.descritor ? 0 : comp.length, true);
    local.v.setUint32(22, e.descritor ? 0 : tam, true);
    local.v.setUint16(26, nome.length, true);
    const inicio = pos;
    partes.push(local.b, nome, comp);
    pos += 30 + nome.length + comp.length;
    if (e.descritor) {
      const d = bloco(16);
      d.v.setUint32(0, 0x08074b50, true);
      d.v.setUint32(4, crc, true);
      d.v.setUint32(8, comp.length, true);
      d.v.setUint32(12, tam, true);
      partes.push(d.b);
      pos += 16;
    }
    const c = bloco(46);
    c.v.setUint32(0, 0x02014b50, true);
    c.v.setUint16(4, 20, true);
    c.v.setUint16(6, 20, true);
    c.v.setUint16(8, flags, true);
    c.v.setUint16(10, metodo, true);
    c.v.setUint32(16, crc, true);
    c.v.setUint32(20, comp.length, true);
    c.v.setUint32(24, tam, true);
    c.v.setUint16(28, nome.length, true);
    c.v.setUint32(42, inicio, true);
    central.push(c.b, nome);
  }
  const tamDir = central.reduce((a, b) => a + b.length, 0);
  const fim = bloco(22);
  fim.v.setUint32(0, 0x06054b50, true);
  fim.v.setUint16(8, entradas.length, true);
  fim.v.setUint16(10, entradas.length, true);
  fim.v.setUint32(12, tamDir, true);
  fim.v.setUint32(16, pos, true);
  const tudo = [...partes, ...central, fim.b];
  const saida = new Uint8Array(tudo.reduce((a, b) => a + b.length, 0));
  let p = 0;
  for (const t of tudo) {
    saida.set(t, p);
    p += t.length;
  }
  return saida;
}

const TXT_ML = '^XA^FX Logo_Meli ^FS^FO10,10^FDteste^FS^XZ';
const PDF = '%PDF-1.4 sintetico';
const zipMl = () => zipar([
  { nome: 'Etiqueta de envio.txt', dados: TXT_ML, descritor: true, utf8: true },
  { nome: 'Controle.pdf', dados: PDF, descritor: true, utf8: true },
]);
// "Entrega Padrão" como o Windows grava: "ã" = 0xC6 (CP850), sem o bit de UTF-8.
const padraoCp850 = new Uint8Array([...new TextEncoder().encode('Entrega Padr'), 0xc6, ...new TextEncoder().encode('o_1 (21).zip')]);

describe('leitura de ZIP', () => {
  it('CRC-32 padrão', () => expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926));
  it('nomes: UTF-8 marcado, UTF-8 sem marca e CP850 do Windows', () => {
    expect(nomeDaEntrada(new TextEncoder().encode('Você.zip'), true)).toBe('Você.zip');
    expect(nomeDaEntrada(new TextEncoder().encode('Rápida.zip'), false)).toBe('Rápida.zip');
    expect(nomeDaEntrada(padraoCp850, false)).toBe('Entrega Padrão_1 (21).zip');
    expect(nomeDaEntrada(new Uint8Array([0x52, 0xa0, 0x70, 0x69, 0x64, 0x61]), false)).toBe('Rápida'); // á = 0xA0
  });
  it('ZIP do Mercado Livre (deflate + descritor de dados): TXT e PDF iguais aos originais', async () => {
    const r = await lerZip(zipMl());
    expect(r.map((e) => [e.nome, new TextDecoder().decode(e.dados)])).toEqual([['Etiqueta de envio.txt', TXT_ML], ['Controle.pdf', PDF]]);
  });
  it('ZIP do Windows (sem compressão, nomes CP850) com ZIPs dentro', async () => {
    const shopee = zipar([{ nome: 'thermal_zpl_shipping_label_and_packing_list.txt', dados: '~DG shopee', descritor: true }]);
    const dia = zipar([
      { nome: 'Etiqueta MercadoEnvios-202611261553.zip', dados: zipMl(), metodo: 0, utf8: false },
      { nome: padraoCp850, dados: shopee, metodo: 0, utf8: false },
      { nome: 'foto.jpg', dados: 'x', metodo: 0 },
      { nome: '__MACOSX/._Controle.pdf', dados: 'x', metodo: 0 },
      { nome: 'pasta/', dados: '', metodo: 0 },
    ]);
    const r = await extrairZip(dia, 'Pedidos do dia.zip');
    expect(r.arquivos.map((a) => a.nome)).toEqual([
      'Pedidos do dia.zip › Etiqueta MercadoEnvios-202611261553.zip › Etiqueta de envio.txt',
      'Pedidos do dia.zip › Etiqueta MercadoEnvios-202611261553.zip › Controle.pdf',
      'Pedidos do dia.zip › Entrega Padrão_1 (21).zip › thermal_zpl_shipping_label_and_packing_list.txt',
    ]);
    expect(new TextDecoder().decode(r.arquivos[2].dados)).toBe('~DG shopee');
    expect(r.ignorados).toBe(1); // foto.jpg (a pasta do Mac e a pasta vazia nem contam)
  });
  it('recusa o que não dá para ler com segurança', async () => {
    const ok = zipMl();
    await expect(lerZip(ok.subarray(0, ok.length - 10))).rejects.toThrow('não é um ZIP válido');
    await expect(lerZip(new Uint8Array([1, 2, 3]))).rejects.toThrow('não é um ZIP válido');
    await expect(lerZip(zipar([{ nome: 'a.txt', dados: 'x', senha: true }]))).rejects.toThrow('senha');
    await expect(lerZip(zipar([{ nome: 'a.txt', dados: 'x', metodo: 12 }]))).rejects.toThrow('método 12');
    await expect(lerZip(zipar([{ nome: 'a.txt', dados: 'abc', crcErrado: true }]))).rejects.toThrow('CRC-32');
    // ZIP-bomba: declara pouco e descompacta muito; ou declara mais que o limite.
    await expect(lerZip(zipar([{ nome: 'a.txt', dados: 'a'.repeat(5000), tamanhoDeclarado: 10 }]))).rejects.toThrow('maior que o tamanho declarado');
    await expect(lerZip(zipar([{ nome: 'a.txt', dados: 'a', tamanhoDeclarado: LIMITE_ENTRADA + 1 }]))).rejects.toThrow('25 MB');
    let fundo = zipar([{ nome: 'a.txt', dados: 'x' }]);
    for (let n = 0; n < 3; n++) fundo = zipar([{ nome: `n${n}.zip`, dados: fundo, metodo: 0 }]);
    await expect(extrairZip(fundo, 'x.zip')).rejects.toThrow('ZIP dentro de ZIP demais');
  });
});

describe('ZIP na hora de abrir', () => {
  it('troca o ZIP pelos arquivos de dentro, com o ZIP como origem; o resto passa direto', async () => {
    const txt = new File(['^XA'], 'outro.txt');
    const r = await abrirZips([new File([zipMl() as BlobPart], 'Etiqueta MercadoEnvios.zip'), txt]);
    expect(r.arquivos.map((a) => [a.arquivo.name, a.origem])).toEqual([
      ['Etiqueta MercadoEnvios.zip › Etiqueta de envio.txt', 'Etiqueta MercadoEnvios.zip'],
      ['Etiqueta MercadoEnvios.zip › Controle.pdf', 'Etiqueta MercadoEnvios.zip'],
      ['outro.txt', 'outro.txt'],
    ]);
    expect(await r.arquivos[0].arquivo.text()).toBe(TXT_ML);
    expect(r.recusados).toEqual([]);
  });
  it('ZIP quebrado ou sem nada útil vira recusa, sem impedir os outros arquivos', async () => {
    const r = await abrirZips([new File(['nada'], 'quebrado.zip'), new File([zipar([{ nome: 'foto.jpg', dados: 'x' }]) as BlobPart], 'fotos.zip'), new File(['^XA'], 'a.txt')]);
    expect(r.recusados).toEqual(['quebrado.zip: não é um ZIP válido (ou está incompleto).', 'fotos.zip: nenhum TXT, ZPL ou PDF dentro do ZIP.']);
    expect(r.arquivos.map((a) => a.arquivo.name)).toEqual(['a.txt']);
  });
});
