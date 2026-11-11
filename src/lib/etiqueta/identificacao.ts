// Localiza o ID do pedido Shopee pelas legendas "Pedido", "ID pedido" ou "ID do pedido".
// O código pode estar na mesma linha, à direita ou logo abaixo da legenda. Com mais de um candidato, não escolhe.
import type { LinhaOcr } from './ocr';

const LEGENDA = /\b(?:id\s*(?:do\s*)?)?pedido\b\s*[:#.\-]?/i;

/** Normaliza uma leitura e devolve o ID se tiver o formato Shopee (AAMMDD + 8 letras/números). */
export function normalizarId(texto: string) {
  const limpo = (texto || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (limpo.length !== 14) return '';
  // Os 6 primeiros são a data: corrige trocas comuns do OCR.
  const data = limpo.slice(0, 6).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
  const id = data + limpo.slice(6);
  return /^\d{6}[0-9A-Z]{8}$/.test(id) && !id.startsWith('BR') ? id : '';
}

function candidatosNoTexto(texto: string) {
  const achados = new Set<string>();
  for (const token of texto.split(/[\s:|,;]+/)) {
    const id = normalizarId(token);
    if (id) achados.add(id);
  }
  // O OCR às vezes separa o código com espaços: tenta o trecho inteiro.
  if (!achados.size) {
    const inteiro = normalizarId(texto.trim());
    if (inteiro) achados.add(inteiro);
  }
  return achados;
}

export function extrairId(linhas: LinhaOcr[]): string {
  const achados = new Set<string>();
  for (const l of linhas) {
    const m = l.text.match(LEGENDA);
    if (!m) continue;
    const depois = l.text.slice((m.index ?? 0) + m[0].length);
    let locais = candidatosNoTexto(depois);
    if (!locais.size) {
      // À direita, na mesma altura.
      for (const o of linhas)
        if (o !== l && o.x > l.x + l.w * 0.5 && Math.abs(o.y - l.y) < Math.max(l.h, o.h) * 0.8)
          candidatosNoTexto(o.text).forEach((v) => locais.add(v));
    }
    if (!locais.size) {
      // Logo abaixo.
      for (const o of linhas)
        if (o !== l && o.y > l.y && o.y - l.y < Math.max(l.h, 20) * 3 && Math.abs(o.x - l.x) < 150)
          candidatosNoTexto(o.text).forEach((v) => locais.add(v));
    }
    locais.forEach((v) => achados.add(v));
    locais = new Set();
  }
  return achados.size === 1 ? [...achados][0] : '';
}
