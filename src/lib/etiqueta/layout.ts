// Coordenadas do modelo Shopee Z64 suportado, em pontos. Se a Shopee mudar o layout, ajuste somente aqui.
// A lista chega em pé (816 × 1218) e é girada 270° para ficar deitada (1218 × 816).
import { Gray } from './imagem';

export const TAMANHO = [816, 1218] as const;
export const TAMANHO_LISTA_GIRADA = [1218, 816] as const;

export const COLUNA_PRODUTO = [76, 559] as const;
export const COLUNA_VARIACAO = [562, 947] as const;
export const COLUNA_QNT = [951, 1006] as const;
export const COLUNA_SKU = [1009, 1181] as const;
export const COLUNAS = [COLUNA_PRODUTO, COLUNA_VARIACAO, COLUNA_QNT, COLUNA_SKU] as const;

export const FAIXA_SEPARADOR = [1011, 1181] as const;
export const SEPARADOR_Y_INICIO = 250;
export const SEPARADOR_Y_PRIMEIRO_MAX = 280;

export const RECORTE_DESTINATARIO = [35, 78, 590, 130] as const; // no envio
export const RECORTE_ID_ENVIO = [138, 253, 490, 281] as const; // no envio
export const RECORTE_ID_LISTA = [210, 174, 365, 197] as const; // na lista girada

/** Linhas (y) que formam separadores horizontais da tabela na lista girada; [] se não achar a tabela. */
export function separadores(tabela: Gray): number[] {
  const [esq, dir] = FAIXA_SEPARADOR;
  const largura = dir - esq;
  const linhas: number[] = [];
  for (let y = SEPARADOR_Y_INICIO; y < tabela.h; y++) {
    let pretos = 0;
    for (let x = esq; x < dir; x++) if (tabela.d[y * tabela.w + x] < 128) pretos++;
    if (pretos > largura * 0.95) linhas.push(y);
  }
  if (linhas.length < 2 || linhas[0] > SEPARADOR_Y_PRIMEIRO_MAX) return [];
  return linhas;
}

/** Um y por separador: junta os y seguidos de uma mesma linha grossa. */
export function agrupar(linhas: number[]) {
  const r: number[] = [];
  for (const y of linhas) if (!r.length || y > r[r.length - 1] + 2) r.push(y);
  return r;
}
