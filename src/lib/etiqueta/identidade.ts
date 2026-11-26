// Identidade da etiqueta para detectar repetidas: hash da imagem do envio + código de rastreio decodificado.
// Nunca depende só do ID lido por OCR.
import { readBarcodes } from 'zxing-wasm/reader';
import { Gray, toImageData } from './imagem';

export interface Identidade {
  hash: string;
  rastreio: string;
}

export async function sha256Hex(dados: BufferSource | string) {
  const bytes = typeof dados === 'string' ? new TextEncoder().encode(dados) : dados;
  const d = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Mercado Livre: o hash do envio desenhado e o número do envio que vem do próprio ZPL (sem ler o código de barras),
 * como no desktop (historico.identificar). */
export async function identificarMl(envio: Gray, rastreio: string): Promise<Identidade> {
  const prefixo = new TextEncoder().encode(`(${envio.w}, ${envio.h})`);
  const tudo = new Uint8Array(prefixo.length + envio.d.length);
  tudo.set(prefixo);
  tudo.set(envio.d, prefixo.length);
  return { hash: await sha256Hex(tudo), rastreio };
}

export async function identificar(envio: Gray): Promise<Identidade> {
  const prefixo = new TextEncoder().encode(`(${envio.w}, ${envio.h})`);
  const tudo = new Uint8Array(prefixo.length + envio.d.length);
  tudo.set(prefixo);
  tudo.set(envio.d, prefixo.length);
  const hash = await sha256Hex(tudo);
  let rastreio = '';
  try {
    const codigos = await readBarcodes(toImageData(envio), { tryHarder: true, maxNumberOfSymbols: 12 });
    const lidos = codigos.map((c) => c.text);
    let br = new Set(lidos.filter((t) => /^BR[A-Z0-9]{10,20}$/.test(t))); // Shopee
    // TikTok Shop (J&T): o rastreio está no código de barras e no QR; a chave fiscal (44 dígitos) aparece uma vez só.
    if (!br.size) br = new Set(lidos.filter((t) => lidos.filter((u) => u === t).length >= 2 && /^[A-Z0-9]{10,20}$/.test(t)));
    if (br.size === 1) rastreio = [...br][0];
  } catch {
    rastreio = '';
  }
  return { hash, rastreio };
}
