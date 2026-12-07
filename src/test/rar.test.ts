// @vitest-environment node
// RAR aberto direto no site. A biblioteca de verdade (node-unrar-js, WebAssembly) é trocada aqui por um extrator de
// mentira com o mesmo contrato: o que se testa é a nossa parte (assinatura, limites, senha, nomes, RAR dentro de ZIP
// e o contrário, mensagens de erro). O RAR real do usuário não entra no repositório (tem dados de clientes).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITE_ENTRADA, LIMITE_TOTAL, abrirZips, crc32, extrairZip } from '@/lib/etiqueta/zip';
import { eRar, eZip, lerRar, usarUnrar, type ArquivoRar, type CabecalhoRar, type ExtratorRar } from '@/lib/etiqueta/rar';

const bytes = (t: string) => new TextEncoder().encode(t);
const texto = (b: Uint8Array) => new TextDecoder().decode(b);
const ASSINATURA_RAR5 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00];
const ASSINATURA_RAR4 = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00, 0x00];

interface Item {
  nome: string;
  dados?: Uint8Array | string;
  pasta?: boolean;
  senha?: boolean;
  /** tamanho declarado no cabeçalho (padrão: o dos dados) */
  tamanho?: number;
  /** a biblioteca não devolve os dados */
  semDados?: boolean;
}
interface Conteudo {
  itens: Item[];
  cabecalhoCifrado?: boolean;
}
/** "RAR" de mentira: assinatura real de RAR5 e, depois, o conteúdo em JSON (o extrator de mentira lê isso). */
function rarDeMentira(c: Conteudo, assinatura = ASSINATURA_RAR5): Uint8Array {
  const itens = c.itens.map((i) => ({ ...i, dados: typeof i.dados === 'string' ? [...bytes(i.dados)] : i.dados ? [...i.dados] : [] }));
  const corpo = bytes(JSON.stringify({ ...c, itens }));
  const saida = new Uint8Array(assinatura.length + corpo.length);
  saida.set(assinatura);
  saida.set(corpo, assinatura.length);
  return saida;
}
const cabecalho = (i: Item): CabecalhoRar => ({
  name: i.nome,
  flags: { directory: !!i.pasta, encrypted: !!i.senha },
  unpSize: i.tamanho ?? (typeof i.dados === 'string' ? bytes(i.dados).length : (i.dados?.length ?? 0)),
});

let extraidos: string[] = [];
let recebido: ArrayBuffer | null = null;
function instalarExtrator() {
  usarUnrar(async (dados) => {
    recebido = dados;
    const conteudo = JSON.parse(texto(new Uint8Array(dados).subarray(8))) as { itens: (Omit<Item, 'dados'> & { dados: number[] })[]; cabecalhoCifrado?: boolean };
    const todos = conteudo.itens.map((i) => ({ i, h: cabecalho({ ...i, dados: new Uint8Array(i.dados) }) }));
    const extrator: ExtratorRar = {
      getFileList: () => ({ arcHeader: { flags: { headerEncrypted: conteudo.cabecalhoCifrado } }, fileHeaders: todos.map((t) => t.h) }),
      extract: ({ files }) => ({
        files: todos
          .filter((t) => files(t.h))
          .map((t): ArquivoRar => {
            extraidos.push(t.h.name);
            return { fileHeader: t.h, extraction: t.i.semDados || t.i.pasta ? undefined : { data: new Uint8Array(t.i.dados) } };
          }),
      }),
    };
    return extrator;
  });
}
beforeEach(() => {
  extraidos = [];
  recebido = null;
  instalarExtrator();
});
afterEach(() => usarUnrar());

/** ZIP mínimo (sem compressão), só para o RAR dentro de ZIP e o ZIP dentro de RAR. */
function zipSimples(entradas: { nome: string; dados: Uint8Array }[]): Uint8Array {
  const partes: Uint8Array[] = [], central: Uint8Array[] = [];
  let pos = 0;
  for (const e of entradas) {
    const nome = bytes(e.nome);
    const local = new Uint8Array(30 + nome.length + e.dados.length);
    const v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint32(14, crc32(e.dados), true);
    v.setUint32(18, e.dados.length, true);
    v.setUint32(22, e.dados.length, true);
    v.setUint16(26, nome.length, true);
    local.set(nome, 30);
    local.set(e.dados, 30 + nome.length);
    const reg = new Uint8Array(46 + nome.length);
    const c = new DataView(reg.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint32(16, crc32(e.dados), true);
    c.setUint32(20, e.dados.length, true);
    c.setUint32(24, e.dados.length, true);
    c.setUint16(28, nome.length, true);
    c.setUint32(42, pos, true);
    reg.set(nome, 46);
    partes.push(local);
    central.push(reg);
    pos += local.length;
  }
  const tamDir = central.reduce((n, r) => n + r.length, 0);
  const fim = new Uint8Array(22);
  const f = new DataView(fim.buffer);
  f.setUint32(0, 0x06054b50, true);
  f.setUint16(8, entradas.length, true);
  f.setUint16(10, entradas.length, true);
  f.setUint32(12, tamDir, true);
  f.setUint32(16, pos, true);
  const todas = [...partes, ...central, fim];
  const saida = new Uint8Array(todas.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of todas) {
    saida.set(p, o);
    o += p.length;
  }
  return saida;
}

describe('assinatura do arquivo', () => {
  it('RAR 4 e RAR 5 são reconhecidos; ZIP e o resto não são RAR', () => {
    expect(eRar(new Uint8Array([...ASSINATURA_RAR5, 1, 2, 3]))).toBe(true);
    expect(eRar(new Uint8Array([...ASSINATURA_RAR4, 1, 2, 3]))).toBe(true);
    expect(eRar(zipSimples([{ nome: 'a.txt', dados: bytes('oi') }]))).toBe(false);
    expect(eRar(bytes('Rar! mas não é'))).toBe(false);
    expect(eRar(new Uint8Array(0))).toBe(false);
  });
  it('ZIP é reconhecido por "PK"; RAR e texto não', () => {
    expect(eZip(zipSimples([{ nome: 'a.txt', dados: bytes('oi') }]))).toBe(true);
    expect(eZip(new Uint8Array([...ASSINATURA_RAR5, 1]))).toBe(false);
    expect(eZip(bytes('texto qualquer'))).toBe(false);
  });
});

describe('leitura de RAR', () => {
  it('devolve os arquivos úteis, sem pastas, e conta o que ignorou; só os úteis são descompactados', async () => {
    const rar = rarDeMentira({
      itens: [
        { nome: 'pasta', pasta: true },
        { nome: 'pasta/Shipping label.txt', dados: 'ZPL 1' },
        { nome: 'pasta\\Packing slip.PDF', dados: '%PDF-1.4' },
        { nome: 'foto.png', dados: 'png' },
        { nome: '__MACOSX/._lixo.txt', dados: 'x' },
      ],
    });
    const r = await lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA);
    expect(r.entradas.map((e) => e.nome)).toEqual(['pasta/Shipping label.txt', 'pasta/Packing slip.PDF']);
    expect(texto(r.entradas[0].dados)).toBe('ZPL 1');
    expect(r.ignorados).toBe(2);
    expect(extraidos).toEqual(['pasta/Shipping label.txt', 'pasta\\Packing slip.PDF']);
  });
  it('o arquivo original não é consumido (a biblioteca recebe uma cópia)', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'oi' }] });
    const antes = rar.slice();
    await lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA);
    expect(recebido).not.toBe(rar.buffer);
    expect(rar).toEqual(antes);
  });
  it('recusa o que não é RAR', async () => {
    await expect(lerRar(bytes('isto não é um RAR de jeito nenhum'), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('não é um RAR válido');
  });
  it('recusa RAR com senha (nos nomes ou num arquivo), sem descompactar nada', async () => {
    await expect(lerRar(rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x' }], cabecalhoCifrado: true }), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('com senha');
    await expect(lerRar(rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x', senha: true }] }), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('a.txt: arquivo com senha');
    expect(extraidos).toEqual([]);
  });
  it('limites antes de descompactar: arquivo maior que 25 MB, total acima do restante, arquivos demais', async () => {
    await expect(lerRar(rarDeMentira({ itens: [{ nome: 'grande.pdf', dados: 'x', tamanho: LIMITE_ENTRADA + 1 }] }), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('grande.pdf: maior que o limite de 25 MB');
    const dois = rarDeMentira({ itens: [{ nome: 'a.pdf', dados: 'x', tamanho: 60 }, { nome: 'b.pdf', dados: 'x', tamanho: 60 }] });
    await expect(lerRar(dois, 100, LIMITE_ENTRADA)).rejects.toThrow('limite total de 200 MB');
    const muitos = rarDeMentira({ itens: Array.from({ length: 1001 }, (_, n) => ({ nome: `${n}.txt`, dados: 'x' })) });
    await expect(lerRar(muitos, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('mais de 1000 arquivos');
    expect(extraidos).toEqual([]);
  });
  it('a biblioteca mentindo no tamanho: o que veio maior que o limite também é recusado', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'a.txt', dados: new Uint8Array(LIMITE_ENTRADA + 1), tamanho: 10 }] });
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('a.txt: maior que o limite de 25 MB');
  });
  it('arquivo que a biblioteca não devolveu vira erro com o nome', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x', semDados: true }] });
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('a.txt: não foi possível descompactar');
  });
  it('erros da biblioteca (com "reason") viram mensagens em português', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x' }] });
    const falhar = (reason: string) => usarUnrar(async () => Promise.reject(Object.assign(new Error('x'), { reason })));
    falhar('ERAR_MISSING_PASSWORD');
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('RAR com senha não é aceito');
    falhar('ERAR_BAD_ARCHIVE');
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('RAR danificado');
    falhar('ERAR_NO_MEMORY');
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('grande demais');
    falhar('ERAR_OUTRA_COISA');
    await expect(lerRar(rar, LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('ERAR_OUTRA_COISA');
  });
  it('erro no meio da descompactação também é traduzido', async () => {
    usarUnrar(async () => ({
      getFileList: () => ({ arcHeader: { flags: {} }, fileHeaders: [{ name: 'a.txt', flags: { directory: false, encrypted: false }, unpSize: 1 }] }),
      extract: () => ({
        files: (function* () {
          throw Object.assign(new Error('crc'), { reason: 'ERAR_BAD_DATA' });
        })(),
      }),
    }));
    await expect(lerRar(rarDeMentira({ itens: [] }), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('RAR danificado');
  });
  it('sem conseguir carregar o leitor (sem internet): mensagem diz o que fazer', async () => {
    usarUnrar(async () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(lerRar(rarDeMentira({ itens: [] }), LIMITE_TOTAL, LIMITE_ENTRADA)).rejects.toThrow('precisa de internet na primeira vez');
  });
});

describe('RAR na hora de abrir', () => {
  const arquivo = (nome: string, dados: Uint8Array) => new File([dados as BlobPart], nome);

  it('troca o RAR pelos arquivos de dentro, com o RAR como origem; o resto passa direto', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'Shipping label+Packing slip.txt', dados: 'TIKTOK' }, { nome: 'leia.docx', dados: 'x' }] });
    const solto = arquivo('Pedidos.txt', bytes('SHOPEE'));
    const r = await abrirZips([arquivo('12-07 Shipping.rar', rar), solto]);
    expect(r.recusados).toEqual([]);
    expect(r.ignorados).toBe(1);
    expect(r.arquivos.map((a) => [a.arquivo.name, a.origem])).toEqual([
      ['12-07 Shipping.rar › Shipping label+Packing slip.txt', '12-07 Shipping.rar'],
      ['Pedidos.txt', 'Pedidos.txt'],
    ]);
    expect(await r.arquivos[0].arquivo.text()).toBe('TIKTOK');
  });
  it('RAR com nome .zip (e o contrário) abre pela assinatura do arquivo', async () => {
    const rar = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'dentro do rar' }] });
    const zip = zipSimples([{ nome: 'b.txt', dados: bytes('dentro do zip') }]);
    const r = await abrirZips([arquivo('baixado.zip', rar), arquivo('outro.rar', zip)]);
    expect(r.recusados).toEqual([]);
    expect(r.arquivos.map((a) => a.arquivo.name)).toEqual(['baixado.zip › a.txt', 'outro.rar › b.txt']);
    expect(await r.arquivos[1].arquivo.text()).toBe('dentro do zip');
  });
  it('ZIP dentro de RAR e RAR dentro de ZIP', async () => {
    const zipDentro = zipSimples([{ nome: 'pedidos.txt', dados: bytes('ZIP DENTRO') }]);
    const rarDentro = rarDeMentira({ itens: [{ nome: 'etiquetas.zpl', dados: 'RAR DENTRO' }] });
    const rar = rarDeMentira({ itens: [{ nome: 'loja.zip', dados: zipDentro }, { nome: 'leia.txt', dados: 'LEIA' }] });
    const zip = zipSimples([{ nome: 'dia.rar', dados: rarDentro }]);
    const a = await extrairZip(rar, 'tudo.rar');
    expect(a.arquivos.map((e) => e.nome)).toEqual(['tudo.rar › loja.zip › pedidos.txt', 'tudo.rar › leia.txt']);
    expect(texto(a.arquivos[0].dados)).toBe('ZIP DENTRO');
    const b = await extrairZip(zip, 'tudo.zip');
    expect(b.arquivos.map((e) => e.nome)).toEqual(['tudo.zip › dia.rar › etiquetas.zpl']);
    expect(texto(b.arquivos[0].dados)).toBe('RAR DENTRO');
  });
  it('RAR sem nada útil ou com senha vira recusa, sem impedir os outros arquivos', async () => {
    const vazio = rarDeMentira({ itens: [{ nome: 'foto.png', dados: 'x' }] });
    const senha = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x', senha: true }] });
    const r = await abrirZips([arquivo('vazio.rar', vazio), arquivo('senha.rar', senha), arquivo('bom.txt', bytes('ok'))]);
    expect(r.arquivos.map((a) => a.arquivo.name)).toEqual(['bom.txt']);
    expect(r.recusados).toEqual(['vazio.rar: nenhum TXT, ZPL ou PDF dentro do RAR.', 'senha.rar: a.txt: arquivo com senha não é aceito.']);
  });
  it('RAR danificado ou sem o leitor (sem internet) também vira recusa, cada um com a sua mensagem', async () => {
    const quebrado = new Uint8Array([...ASSINATURA_RAR5, 0, 0, 0, 0, 0, 0, 0, 0]);
    const bom = rarDeMentira({ itens: [{ nome: 'a.txt', dados: 'x' }] });
    usarUnrar(async (d) => {
      if (d.byteLength === quebrado.length) throw Object.assign(new Error('x'), { reason: 'ERAR_BAD_ARCHIVE' });
      throw new TypeError('Failed to fetch');
    });
    const r = await abrirZips([arquivo('quebrado.rar', quebrado), arquivo('bom.rar', bom), arquivo('solto.txt', bytes('ok'))]);
    expect(r.arquivos.map((a) => a.arquivo.name)).toEqual(['solto.txt']);
    expect(r.recusados).toEqual([
      'quebrado.rar: RAR danificado, incompleto ou de um formato que não dá para ler.',
      'bom.rar: não foi possível carregar o leitor de RAR (precisa de internet na primeira vez). Extraia o RAR e abra o arquivo de dentro.',
    ]);
  });
  it('a mensagem do ZIP vazio continua igual', async () => {
    const zip = zipSimples([{ nome: 'foto.png', dados: bytes('x') }]);
    const r = await abrirZips([arquivo('vazio.zip', zip)]);
    expect(r.recusados).toEqual(['vazio.zip: nenhum TXT, ZPL ou PDF dentro do ZIP.']);
  });
});
