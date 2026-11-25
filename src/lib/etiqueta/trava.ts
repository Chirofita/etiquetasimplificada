// Trava do reforço (Shopee e TikTok Shop) — tradução fiel de src/trava.py do programa de desktop.
//
// O reforço (SKU, quantidade e variação em letra grande) é escrito com fonte nova; se estiver errado, a pessoa confere
// pelo reforço e embala errado. Por isso, antes de imprimir, cada campo do resumo é comparado com a leitura exata da
// célula correspondente da declaração (só letras confirmadas no dicionário, sem OCR):
// - leitura exata existe: o reforço imprime ESSA leitura (são os pixels da declaração) — sem marca;
// - não há leitura exata (letra ainda não confirmada): imprime o valor encontrado seguido de [CONFERIR], e o pedido
//   fica pendente até a pessoa conferir e clicar em Conferido (F2) / Atualizar prévia.
import { Gray, crop, rotate270 } from './imagem';
import * as layout from './layout';
import * as letras from './letras';
import * as tiktok from './tiktok';

export const MARCA = '[CONFERIR]';
export const CONFERIR = 'CONFERIR NA DECLARAÇÃO'; // só quando nada foi encontrado

const norm = (t: string | null | undefined) => (t || '').split(/\s+/).filter(Boolean).join(' ');

function marcar(valor: string) {
  const v = norm(valor);
  if (!v || v === 'NÃO LIDO' || v === 'NÃO LIDA') return CONFERIR;
  return v.includes(MARCA) ? v : `${v} ${MARCA}`;
}

/** Cada linha horizontal da tabela como [primeiro y, último y] (uma linha grossa ocupa vários y seguidos). */
export function faixasDaGrade(tabela: Gray): [number, number][] {
  const faixas: [number, number][] = [];
  for (const y of layout.separadores(tabela)) {
    const ultima = faixas[faixas.length - 1];
    if (ultima && y <= ultima[1] + 2) ultima[1] = y;
    else faixas.push([y, y]);
  }
  return faixas;
}

/** Recorte da coluna em cada linha da tabela, entre o fim de uma linha da grade e o começo da próxima. */
export function celulas(tabela: Gray, coluna: readonly [number, number]): Gray[] {
  const faixas = faixasDaGrade(tabela);
  const r: Gray[] = [];
  for (let i = 0; i + 1 < faixas.length; i++) r.push(crop(tabela, coluna[0], faixas[i][1] + 2, coluna[1], faixas[i + 1][0] - 1));
  return r;
}

/** [(SKU, quantidade, variação)] por linha da tabela (lista girada). */
export function celulasShopee(listaGirada: Gray): [Gray, Gray, Gray][] {
  const s = celulas(listaGirada, layout.COLUNA_SKU), q = celulas(listaGirada, layout.COLUNA_QNT), v = celulas(listaGirada, layout.COLUNA_VARIACAO);
  return s.map((c, i) => [c, q[i], v[i]]);
}

/** Quais letras da célula ainda não são confirmadas, para a pessoa entender a trava. */
export function letrasPendentes(celula: Gray, valor: string) {
  const d = letras.padrao();
  const desenhos: string[] = [];
  for (const faixa of letras.linhasDeTexto(celula)) {
    const glifos = letras.segmentar(faixa);
    if (glifos.length) desenhos.push(...letras.chaves(glifos));
  }
  const caracteres = [...norm(valor).replace(MARCA, '').split(/\s+/).join('')];
  const pendentes = desenhos.flatMap((k, i) => (d.letra(k, letras.CONFIRMADA) === null ? [i] : []));
  if (!pendentes.length) return '';
  const lidas = desenhos.map((k) => d.letra(k));
  let nomes: string[];
  if (!lidas.includes(null) && lidas.join('') === caracteres.join('')) nomes = [...new Set(pendentes.map((i) => lidas[i]!))];
  else if (caracteres.length === desenhos.length) nomes = [...new Set(pendentes.map((i) => caracteres[i]))];
  else return 'letra ainda não vista pelo programa';
  if (nomes.length === 1) return `letra "${nomes[0]}" ainda não confirmada`;
  return 'letras ' + nomes.slice(0, 4).map((c) => `"${c}"`).join(', ') + ' ainda não confirmadas';
}

const linhasResumo = (resumo: string) =>
  (resumo || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('|').map((p) => p.trim()));

/** [texto para o reforço, travado?] — a leitura exata vence; sem ela, o valor encontrado com a marca. */
function campo(valor: string, exato: string | null): [string, boolean] {
  if (exato !== null) return [exato, norm(valor) !== norm(exato)];
  return [marcar(valor), true];
}

export interface ResultadoTrava {
  resumo: string;
  sku: string;
  travados: string[];
}

/** Núcleo da trava: `cels` = [(SKU, quantidade, variação)] por produto, recortes da lista original. */
export function travarCelulas(cels: [Gray, Gray, Gray][], resumo: string, sku: string): ResultadoTrava {
  const d = letras.padrao();
  const lidas = cels.map((linha) => linha.map((c) => d.lerConfirmado(c)) as [string | null, string | null, string | null]);
  const travados: string[] = [];
  if (!lidas.length) return { resumo, sku, travados: ['tabela da declaração não localizada'] };
  // Cabeçalho: um SKU por produto com SKU, na ordem da tabela.
  const cabecalho = (sku || '').split('|').map((v) => v.trim()).filter(Boolean);
  const esperados = lidas.map(([s]) => s).filter((s) => s !== '');
  let skuSaida = sku;
  if (cabecalho.length) {
    if (cabecalho.length === esperados.length && esperados.every((e) => e !== null)) {
      skuSaida = esperados.join(' | ');
      if (cabecalho.some((c, i) => norm(c) !== norm(esperados[i]))) travados.push('SKU do cabeçalho difere da declaração');
    } else if (cabecalho.length === esperados.length) {
      skuSaida = cabecalho.map((c, i) => esperados[i] ?? norm(c)).join(' | ') + ' ' + MARCA;
      travados.push('SKU do cabeçalho');
    } else {
      skuSaida = norm(sku) + ' ' + MARCA;
      travados.push('SKU do cabeçalho');
    }
  }
  const linhas = linhasResumo(resumo);
  if (linhas.length !== lidas.length) {
    // Número de produtos diferente da tabela: nada do resumo é confiável linha a linha.
    travados.push(`resumo com ${linhas.length} produto(s), declaração com ${lidas.length}`);
    return {
      resumo: lidas.map(([s, q, v]) => `${s ?? CONFERIR} | ${q ?? '?'} | | ${v ?? CONFERIR}`).join('\n'),
      sku: skuSaida,
      travados,
    };
  }
  const motivo = (nome: string, celula: Gray, valor: string, exato: string | null) => {
    if (exato !== null) return `${nome} difere da declaração`;
    const qual = letrasPendentes(celula, valor);
    return qual ? `${nome}: ${qual}` : nome;
  };
  const saida = linhas.map((partesOriginais, i) => {
    const numero = i + 1;
    const partes = partesOriginais.length === 4 ? partesOriginais : [partesOriginais[0], '', '', ''];
    let [code, qty, produto, variacao] = partes;
    const [s, q, v] = lidas[i];
    const [cs, , cv] = cels[i];
    const codeOriginal = code, varOriginal = variacao;
    let t: boolean;
    [code, t] = campo(code, s);
    if (t) travados.push(motivo(`SKU do produto ${numero}`, cs, codeOriginal, s));
    [variacao, t] = campo(variacao, v);
    if (t) travados.push(motivo(`variação do produto ${numero}`, cv, varOriginal, v));
    if (q !== null) {
      if (norm(qty) !== norm(q)) travados.push(`quantidade do produto ${numero}`);
      qty = q;
    } else {
      qty = '?';
      travados.push(`quantidade do produto ${numero}`);
    }
    return [code, qty, produto, variacao].join(' | ');
  });
  return { resumo: saida.join('\n'), sku: skuSaida, travados };
}

/** Trava da Shopee (lista já girada, 1218 × 816). Fora desse tamanho, devolve tudo como veio. */
export function travar(listaGirada: Gray | null, resumo: string, sku: string): ResultadoTrava {
  if (!listaGirada || listaGirada.w !== layout.TAMANHO_LISTA_GIRADA[0] || listaGirada.h !== layout.TAMANHO_LISTA_GIRADA[1])
    return { resumo, sku, travados: [] };
  return travarCelulas(celulasShopee(listaGirada), resumo, sku);
}

/** A mesma trava para a Packing List da TikTok Shop (808 × 1127, em pé). Fora desse tamanho, devolve tudo como veio. */
export function travarTiktok(lista: Gray | null, resumo: string, sku: string): ResultadoTrava {
  if (!lista || lista.w !== tiktok.TAMANHO[0] || lista.h !== tiktok.TAMANHO[1]) return { resumo, sku, travados: [] };
  let cels: [Gray, Gray, Gray][] = [];
  try {
    const s = tiktok.celulas(lista, tiktok.COLUNA_SKU), q = tiktok.celulas(lista, tiktok.COLUNA_QNT), v = tiktok.celulas(lista, tiktok.COLUNA_VARIACAO);
    cels = s.map((c, i) => [c, q[i], v[i]]);
  } catch {
    cels = []; // tabela não localizada
  }
  return travarCelulas(cels, resumo, sku);
}

/** Campos travados do pedido (lista como vem no arquivo, em pé); falha = 'declaração não conferida'. */
export function travados(lista: Gray, resumo: string, sku: string, loja = 'shopee'): string[] {
  try {
    if (loja === 'tiktok') return travarTiktok(lista, resumo, sku).travados;
    return travar(rotate270(lista), resumo, sku).travados;
  } catch {
    return ['declaração não conferida'];
  }
}
