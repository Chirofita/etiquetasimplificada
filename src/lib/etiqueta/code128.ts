// Code 128 (só o necessário para redesenhar o rastreio e a chave fiscal da TikTok com barras grossas).
// O desktop usa o gerador do zxing; aqui o código é montado direto, para a montagem continuar síncrona.
// Números: conjunto C (2 dígitos por símbolo); quantidade ímpar termina em B. Outros textos: conjunto B.
import { Gray } from './imagem';

const PADROES = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
const START_B = 104, START_C = 105, CODE_B = 100, STOP = 106;

/** Valores dos símbolos (início, dados, verificação, fim). */
export function simbolos(texto: string): number[] {
  if (!texto) throw new Error('Código de barras vazio.');
  const valores: number[] = [];
  if (/^\d+$/.test(texto) && texto.length >= 2) {
    valores.push(START_C);
    const pares = texto.length - (texto.length % 2);
    for (let i = 0; i < pares; i += 2) valores.push(parseInt(texto.slice(i, i + 2), 10));
    if (pares < texto.length) valores.push(CODE_B, texto.charCodeAt(pares) - 32);
  } else {
    valores.push(START_B);
    for (const c of texto) {
      const v = c.charCodeAt(0) - 32;
      if (v < 0 || v > 95) throw new Error('Caractere não suportado no código de barras.');
      valores.push(v);
    }
  }
  let soma = valores[0];
  for (let i = 1; i < valores.length; i++) soma += i * valores[i];
  valores.push(soma % 103, STOP);
  return valores;
}

/** Módulos (true = barra) do código, sem zona de silêncio. */
export function modulos(texto: string): boolean[] {
  const r: boolean[] = [];
  for (const v of simbolos(texto)) {
    const p = PADROES[v];
    for (let i = 0; i < p.length; i++) for (let k = 0; k < Number(p[i]); k++) r.push(i % 2 === 0);
  }
  return r;
}

/** Código de barras com barras de `modulo` pontos (largura inteira: nítido na térmica) e a altura dada. */
export function desenhar(texto: string, modulo: number, altura: number): Gray {
  const m = modulos(texto);
  const im = new Gray(m.length * modulo, altura);
  for (let x = 0; x < im.w; x++) if (m[Math.floor(x / modulo)]) for (let y = 0; y < altura; y++) im.d[y * im.w + x] = 0;
  return im;
}
