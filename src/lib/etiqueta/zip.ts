// ZIP aberto no navegador, sem extrair e sem biblioteca: o arquivo baixado da Shopee ou do Mercado Livre (o do
// Mercado Livre já traz o TXT e o Controle.pdf juntos) e ZIP dentro de ZIP (os ZIPs do dia juntos num só).
// Formatos vistos nos arquivos reais (26/11): Mercado Livre e Shopee com "deflate" e descritor de dados (os tamanhos
// certos ficam no diretório central); o ZIP feito pelo Windows guarda sem compressão e grava os nomes na página de
// código do DOS (CP850: "Padrão" com o "ã" num byte só). Só "stored" e "deflate", sem senha, sem ZIP64.
// O conteúdo é conferido pelo CRC-32 e o tamanho descompactado é limitado (proteção contra ZIP-bomba).
// RAR (rar.ts) abre igual: o arquivo escolhido, ou dentro de um ZIP, e ZIP dentro de RAR. O formato vem da assinatura do
// arquivo (não do nome): um RAR chamado .zip, ou o contrário, abre do mesmo jeito.

import { eRar, eZip, lerRar } from './rar';

export const LIMITE_ENTRADA = 25 * 1024 * 1024; // o mesmo limite de cada arquivo aberto
export const LIMITE_TOTAL = 200 * 1024 * 1024;
const MAX_ENTRADAS = 1000;
const PROFUNDIDADE = 3; // ZIP dentro de ZIP dentro de ZIP
/** Arquivos que interessam dentro do ZIP; o resto (imagens, planilhas...) é ignorado. */
const UTEIS = /\.(txt|zpl|pdf|xlsx)$/i;

export interface Extraido {
  /** Caminho para mostrar nos avisos: "Pedidos.zip › Etiqueta MercadoEnvios.zip › Controle.pdf". */
  nome: string;
  dados: Uint8Array;
}

// ---------------------------------------------------------------- nomes

// Bytes 128-255 da página de código 850 (DOS, Europa Ocidental): o que o "Enviar para > Pasta compactada" do Windows
// em português grava quando o nome tem acento (gerada com o codec cp850 do Python).
const CP850 =
  '\xc7\xfc\xe9\xe2\xe4\xe0\xe5\xe7\xea\xeb\xe8\xef\xee\xec\xc4\xc5\xc9\xe6\xc6\xf4\xf6\xf2\xfb\xf9\xff\xd6\xdc\xf8\xa3\xd8\xd7ƒ' +
  '\xe1\xed\xf3\xfa\xf1\xd1\xaa\xba\xbf\xae\xac\xbd\xbc\xa1\xab\xbb░▒▓│┤\xc1\xc2\xc0\xa9╣║╗╝\xa2\xa5┐' +
  '└┴┬├─┼\xe3\xc3╚╔╩╦╠═╬\xa4\xf0\xd0\xca\xcb\xc8ı\xcd\xce\xcf┘┌█▄\xa6\xcc▀' +
  '\xd3\xdf\xd4\xd2\xf5\xd5\xb5\xfe\xde\xda\xdb\xd9\xfd\xdd\xaf\xb4\xad\xb1‗\xbe\xb6\xa7\xf7\xb8\xb0\xa8\xb7\xb9\xb3\xb2■\xa0';

/** Nome da entrada: UTF-8 quando o ZIP marca (bit 11); senão UTF-8 se for válido, ou CP850. */
export function nomeDaEntrada(bytes: Uint8Array, utf8: boolean) {
  if (utf8) return new TextDecoder('utf-8').decode(bytes);
  if (bytes.every((b) => b < 0x80)) return String.fromCharCode(...bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return [...bytes].map((b) => (b < 0x80 ? String.fromCharCode(b) : CP850[b - 0x80])).join('');
  }
}

// ---------------------------------------------------------------- leitura

const TABELA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
export function crc32(dados: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < dados.length; i++) c = TABELA_CRC[(c ^ dados[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function inflar(dados: Uint8Array, limite: number): Promise<Uint8Array> {
  let fluxo: DecompressionStream;
  try {
    fluxo = new DecompressionStream('deflate-raw');
  } catch {
    throw new Error('este navegador não abre ZIP; extraia os arquivos e abra o TXT/PDF.');
  }
  const leitor = new Blob([dados as BlobPart]).stream().pipeThrough(fluxo).getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await leitor.read();
    if (done) break;
    total += value.length;
    if (total > limite) {
      await leitor.cancel();
      throw new Error('arquivo descompactado maior que o tamanho declarado ou que o limite.');
    }
    partes.push(value);
  }
  const saida = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) {
    saida.set(p, pos);
    pos += p.length;
  }
  return saida;
}

/** Entradas de um ZIP (sem as pastas), descompactadas e conferidas pelo CRC-32. Erro (Error) se não for um ZIP que
 * dá para ler com segurança. `restante` = bytes que ainda podem ser descompactados (limite do total). */
export async function lerZip(zip: Uint8Array, restante = LIMITE_TOTAL): Promise<{ nome: string; dados: Uint8Array }[]> {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const u16 = (p: number) => v.getUint16(p, true);
  const u32 = (p: number) => v.getUint32(p, true);
  // Fim do diretório central: nos últimos 22 bytes + comentário (até 64 KB).
  let fim = -1;
  for (let p = zip.length - 22; p >= Math.max(0, zip.length - 22 - 0xffff); p--)
    if (u32(p) === 0x06054b50) {
      fim = p;
      break;
    }
  if (fim < 0) throw new Error('não é um ZIP válido (ou está incompleto).');
  const entradas = u16(fim + 10), tamanhoDir = u32(fim + 12), inicioDir = u32(fim + 16);
  if (entradas === 0xffff || inicioDir === 0xffffffff || tamanhoDir === 0xffffffff) throw new Error('ZIP grande demais (ZIP64) não é aceito.');
  if (u16(fim + 4) !== 0 || u16(fim + 6) !== 0) throw new Error('ZIP dividido em partes não é aceito.');
  if (entradas > MAX_ENTRADAS) throw new Error(`ZIP com mais de ${MAX_ENTRADAS} arquivos.`);
  if (inicioDir + tamanhoDir > fim) throw new Error('ZIP corrompido (diretório central).');
  const saida: { nome: string; dados: Uint8Array }[] = [];
  let p = inicioDir;
  for (let n = 0; n < entradas; n++) {
    if (p + 46 > zip.length || u32(p) !== 0x02014b50) throw new Error('ZIP corrompido (diretório central).');
    const flags = u16(p + 8), metodo = u16(p + 10), crc = u32(p + 16), tamComp = u32(p + 20), tamOrig = u32(p + 24);
    const tamNome = u16(p + 28), tamExtra = u16(p + 30), tamComent = u16(p + 32), local = u32(p + 42);
    const nome = nomeDaEntrada(zip.subarray(p + 46, p + 46 + tamNome), (flags & 0x800) !== 0).replace(/\\/g, '/');
    p += 46 + tamNome + tamExtra + tamComent;
    if (nome.endsWith('/')) continue; // pasta
    if (flags & 1) throw new Error(`${nome}: arquivo com senha não é aceito.`);
    if (metodo !== 0 && metodo !== 8) throw new Error(`${nome}: compressão não suportada (método ${metodo}).`);
    if (tamComp === 0xffffffff || tamOrig === 0xffffffff) throw new Error('ZIP grande demais (ZIP64) não é aceito.');
    if (tamOrig > LIMITE_ENTRADA) throw new Error(`${nome}: maior que o limite de 25 MB.`);
    if (tamOrig > restante) throw new Error('o conteúdo do ZIP passa do limite total de 200 MB.');
    if (local + 30 > zip.length || u32(local) !== 0x04034b50) throw new Error(`${nome}: ZIP corrompido (cabeçalho local).`);
    const inicio = local + 30 + u16(local + 26) + u16(local + 28);
    if (inicio + tamComp > zip.length) throw new Error(`${nome}: ZIP incompleto.`);
    const comprimido = zip.subarray(inicio, inicio + tamComp);
    const dados = metodo === 0 ? comprimido.slice() : await inflar(comprimido, tamOrig);
    if (dados.length !== tamOrig || crc32(dados) !== crc) throw new Error(`${nome}: ZIP corrompido (conferência CRC-32 falhou).`);
    restante -= dados.length;
    saida.push({ nome, dados });
  }
  return saida;
}

const ehZip = (nome: string) => /\.zip$/i.test(nome);
const ehRar = (nome: string) => /\.rar$/i.test(nome);
const ehPacote = (nome: string) => ehZip(nome) || ehRar(nome);
/** ZIP ou RAR, pela assinatura do arquivo; sem assinatura conhecida, pelo nome. */
const formatoDe = (bytes: Uint8Array, nome: string): 'zip' | 'rar' => (eRar(bytes) ? 'rar' : eZip(bytes) ? 'zip' : ehRar(nome) ? 'rar' : 'zip');

/** Os arquivos úteis (TXT, ZPL e PDF) de um ZIP ou RAR, inclusive dos ZIPs e RARs dentro dele. Ignora o que não é útil e a pasta
 * de sistema do Mac (__MACOSX). Devolve também quantos arquivos foram ignorados. */
export async function extrairZip(zip: Uint8Array, nomeZip: string): Promise<{ arquivos: Extraido[]; ignorados: number }> {
  const arquivos: Extraido[] = [];
  let ignorados = 0;
  let restante = LIMITE_TOTAL;
  const abrir = async (bytes: Uint8Array, caminho: string, nivel: number) => {
    let itens: { nome: string; dados: Uint8Array }[];
    if (formatoDe(bytes, caminho) === 'rar') {
      const r = await lerRar(bytes, restante, LIMITE_ENTRADA);
      itens = r.entradas;
      ignorados += r.ignorados;
    } else itens = await lerZip(bytes, restante);
    for (const e of itens) {
      restante -= e.dados.length;
      const base = e.nome.split('/').pop() ?? e.nome;
      if (e.nome.startsWith('__MACOSX/') || base.startsWith('._')) continue;
      const nome = `${caminho} › ${base}`;
      if (ehPacote(base)) {
        if (nivel >= PROFUNDIDADE) throw new Error(`ZIP dentro de ZIP demais (${nome}).`);
        await abrir(e.dados, nome, nivel + 1);
      } else if (UTEIS.test(base)) arquivos.push({ nome, dados: e.dados });
      else ignorados++;
    }
  };
  await abrir(zip, nomeZip, 1);
  return { arquivos, ignorados };
}

/** Troca os ZIPs e RARs escolhidos pelos arquivos de dentro (com o nome do pacote de origem). O que não abre vira recusa. */
export async function abrirZips(escolhidos: File[]): Promise<{ arquivos: { arquivo: File; origem: string }[]; recusados: string[]; ignorados: number }> {
  const arquivos: { arquivo: File; origem: string }[] = [];
  const recusados: string[] = [];
  let ignorados = 0;
  for (const f of escolhidos) {
    if (!ehPacote(f.name)) {
      arquivos.push({ arquivo: f, origem: f.name });
      continue;
    }
    try {
      if (f.size > LIMITE_TOTAL) throw new Error(`${ehRar(f.name) ? 'RAR' : 'ZIP'} maior que 200 MB.`);
      const bytes = new Uint8Array(await f.arrayBuffer());
      const tipo = formatoDe(bytes, f.name) === 'rar' ? 'RAR' : 'ZIP';
      const r = await extrairZip(bytes, f.name);
      if (!r.arquivos.length) throw new Error(`nenhum TXT, ZPL ou PDF dentro do ${tipo}.`);
      for (const e of r.arquivos) arquivos.push({ arquivo: new File([e.dados as BlobPart], e.nome), origem: f.name });
      ignorados += r.ignorados;
    } catch (e) {
      recusados.push(`${f.name}: ${(e as Error).message}`);
    }
  }
  return { arquivos, recusados, ignorados };
}
