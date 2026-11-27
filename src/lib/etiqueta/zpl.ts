// Leitura do TXT/ZPL original da Shopee (imagens ~DG ... :Z64:) e geração do ZPL simplificado (^GFA).
import { Gray } from './imagem';
import { eArquivoTiktok, lerArquivo as lerArquivoTiktok } from './tiktok';

const PADRAO = /~DG([^,]+),(\d+),(\d+),:Z64:([^:]+):([0-9a-fA-F]{4})/g;
const BLOCO = /\^XA\^MMT,Y\^PON\^MNY\^FO0,0\^XG[^,]+,1,1\^FS\^PQ1,0,0,N\^XZ\^XA\^ID[^^]+\^FS\^XZ/g;

/** CRC-16/XMODEM, o mesmo de binascii.crc_hqx(dados, 0). */
export function crc16(texto: string) {
  let crc = 0;
  for (let i = 0; i < texto.length; i++) {
    crc ^= texto.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function base64ParaBytes(b64: string) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64) || b64.length % 4) throw new Error('A imagem Z64 está corrompida (base64 inválido).');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function inflarZlib(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Devolve as imagens na ordem do arquivo: envio 1, lista 1, envio 2, lista 2... Com `exigirPares` falso, aceita também
 * o TXT só com etiquetas de envio (modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo", a declaração vem em PDF). */
export async function lerZpl(textoBruto: string, lote = true, exigirPares = true): Promise<Gray[]> {
  const texto = textoBruto.replace(/^﻿/, '');
  // TikTok Shop: "Shipping label+Packing slip" (^GFA). Mesmo contrato: envio 1, lista 1, envio 2...
  if (eArquivoTiktok(texto)) return lerArquivoTiktok(texto);
  const matches = [...texto.matchAll(PADRAO)];
  if (!matches.length || (exigirPares && (matches.length % 2 || (!lote && matches.length !== 2))))
    throw new Error('O arquivo precisa conter pares completos de envio e lista (modelo Shopee Z64).');
  if (matches.length > 200) throw new Error('Limite de 100 pedidos por arquivo.');
  const resto = texto.replace(PADRAO, '');
  if (resto.replace(BLOCO, '').trim())
    throw new Error('Este arquivo usa comandos diferentes do modelo suportado. A conversão foi interrompida para evitar perda de dados.');
  if (texto.slice(0, matches[0].index).trim()) throw new Error('Comandos antes das imagens não suportados.');
  matches.forEach((m, i) => {
    const fim = i + 1 < matches.length ? matches[i + 1].index! : texto.length;
    const esperado = `^XA^MMT,Y^PON^MNY^FO0,0^XG${m[1]},1,1^FS^PQ1,0,0,N^XZ^XA^ID${m[1]}^FS^XZ`;
    if (texto.slice(m.index! + m[0].length, fim).trim() !== esperado)
      throw new Error('Referência ou ordem dos comandos de imagem não suportada.');
  });
  const imagens: Gray[] = [];
  for (const m of matches) {
    const [, , totalS, strideS, codificado, crc] = m;
    if (crc16(codificado) !== parseInt(crc, 16)) throw new Error('A imagem Z64 está corrompida (CRC inválido).');
    const total = parseInt(totalS, 10), stride = parseInt(strideS, 10);
    if (!(stride > 0 && stride <= 512) || !(total > 0 && total <= 8_000_000) || total % stride)
      throw new Error('Dimensões da imagem inválidas.');
    let raw: Uint8Array;
    try {
      raw = await inflarZlib(base64ParaBytes(codificado));
    } catch {
      throw new Error('Tamanho da imagem Z64 inválido.');
    }
    if (raw.length !== total) throw new Error('Tamanho da imagem Z64 inválido.');
    const w = stride * 8, h = total / stride;
    const im = new Gray(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const bit = (raw[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
        im.d[y * w + x] = bit ? 0 : 255; // bit 1 = ponto preto
      }
    imagens.push(im);
  }
  return imagens;
}

/** ZPL de uma etiqueta: ^GFA sem compressão, como o programa original. */
export function gerarZpl(im: Gray) {
  const stride = (im.w + 7) >> 3;
  const total = stride * im.h;
  const hex = new Array<string>(total);
  const HEX = '0123456789ABCDEF';
  for (let y = 0; y < im.h; y++)
    for (let b = 0; b < stride; b++) {
      let byte = 0;
      for (let k = 0; k < 8; k++) {
        const x = b * 8 + k;
        if (x < im.w && im.d[y * im.w + x] < 128) byte |= 0x80 >> k;
      }
      hex[y * stride + b] = HEX[byte >> 4] + HEX[byte & 15];
    }
  return `^XA^PW${im.w}^LL${im.h}^LH0,0^LT0^LS0^PON^PMN^FO0,0^GFA,${total},${total},${stride},${hex.join('')}^FS^PQ1^XZ\n`;
}
