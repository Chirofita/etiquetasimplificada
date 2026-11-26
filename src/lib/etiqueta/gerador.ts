// Códigos de barras e QR GERADOS a partir do dado (Mercado Livre): o mesmo gerador do desktop (zxing-cpp, com o zint
// por dentro), então os módulos saem idênticos aos do programa — conferido no gabarito (src/test/mercadolivre.test.ts).
// O módulo WebAssembly do gerador vem do jsDelivr na primeira vez (como o do leitor, em identidade.ts); os dados das
// etiquetas nunca saem do navegador.
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer';
import { Gray, crop, resizeNearest } from './imagem';

export type FormatoCodigo = 'Code128' | 'QRCode';

/** Troca a forma de carregar o módulo (testes no Node: o .wasm lido do disco). */
export function prepararGerador(opcoes: Parameters<typeof prepareZXingModule>[0]) {
  prepareZXingModule(opcoes);
}

/** O símbolo com 1 ponto por módulo, sem zona de silêncio (to_image(scale=1, add_quiet_zones=False) do desktop). */
export async function simbolo(texto: string, formato: FormatoCodigo, nivel?: string): Promise<Gray> {
  const r = await writeBarcode(texto, { format: formato, ...(nivel ? { options: `ecLevel=${nivel}` } : {}), scale: 1, addQuietZones: false });
  if (r.error || !r.symbol) throw new Error(`Não foi possível gerar o código ${formato}: ${r.error || 'sem símbolo'}.`);
  return new Gray(r.symbol.width, r.symbol.height, new Uint8ClampedArray(r.symbol.data));
}

/** Código com barras de `modulo` pontos (largura inteira: nítido na térmica). 1D: a primeira linha do símbolo, esticada
 * até `altura`; 2D (QR, sem `altura`): o módulo nos dois sentidos. */
export function escalar(s: Gray, modulo: number, altura?: number): Gray {
  if (altura === undefined) return resizeNearest(s, s.w * modulo, s.h * modulo);
  const linha = crop(s, 0, 0, s.w, 1);
  return resizeNearest(linha, linha.w * modulo, altura);
}

export async function codigoBarras(texto: string, formato: FormatoCodigo, modulo: number, altura?: number, nivel?: string) {
  return escalar(await simbolo(texto, formato, nivel), modulo, altura);
}
