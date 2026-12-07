import { Gray, crop, drawText, inkBBox, rotate90, rotate270, textLength, threshold } from '@/lib/etiqueta/imagem';
import { gerarZpl } from '@/lib/etiqueta/zpl';
import type { Pedido } from '@/lib/etiqueta/lote';
import { destaqueQuantidade } from '@/lib/etiqueta/quantidade';

export type FiltroLote = '' | 'pendente' | 'repetida' | 'quantidade';
export const FILTROS: { id: Exclude<FiltroLote, ''>; nome: string }[] = [
  { id: 'pendente', nome: 'Erro ou pendente' },
  { id: 'repetida', nome: 'Já exportada / repetida' },
  { id: 'quantidade', nome: 'Mais de 1 unidade' },
];
/** O que conferir neste pedido antes de salvar (vazio = tudo certo) — as mesmas regras do programa de desktop.
 * Erros que impedem salvar ficam em p.erro. */
export function pendencias(p: Pick<Pedido, 'resultado' | 'controle'>): string[] {
  if (!p.resultado || !p.controle) return [];
  const dados = p.controle;
  const resumo = dados.resumo || '';
  const lista: string[] = [];
  // O par envio/lista só vira pendência quando foi conferido (dados.par); sem a conferência, nada a acusar.
  if (!dados.parConferido) {
    if (dados.par === 'diferente') lista.push('ID do envio diferente da lista');
    else if (dados.par === 'nao_confirmado' || dados.par === 'provavel') lista.push('par envio/lista não confirmado (confira o ID impresso)');
  }
  if (!(dados.destinatario || '').trim()) lista.push('sem destinatário');
  if (!resumo.trim() || resumo.includes('NÃO LIDO')) lista.push('SKU não lido no resumo');
  if (resumo.includes('NÃO LIDA') || destaqueQuantidade(resumo).includes('CONFERIR QUANTIDADE')) lista.push('quantidade a conferir');
  if (resumo.includes('[CONFERIR]')) lista.push('variação a conferir');
  const travas = dados.travados || [];
  if (travas.length) lista.push(`reforço travado (${travas.join('; ')}): confira na declaração e clique em Conferido (F2)`);
  return lista;
}

/** Índice do próximo pedido com erro ou pendência depois de `atual` (dá a volta); null se não houver. */
export function proximaPendencia(pedidos: Pick<Pedido, 'resultado' | 'controle' | 'erro'>[], atual: number): number | null {
  for (let passo = 1; passo < pedidos.length; passo++) {
    const i = (atual + passo) % pedidos.length;
    if (pedidos[i].erro || pendencias(pedidos[i]).length) return i;
  }
  return null;
}

export function correspondeFiltro(p: Pedido, filtro: FiltroLote) {
  if (filtro === 'pendente') return !p.resultado || !!p.erro || pendencias(p).length > 0;
  if (filtro === 'repetida') return p.situacao === 'Já exportada' || p.situacao === 'Repetida no lote';
  if (filtro === 'quantidade') return destaqueQuantidade(p.controle?.resumo).startsWith('ATENCAO:');
  return true;
}
export function alternarFiltro(atual: FiltroLote, clicado: FiltroLote): FiltroLote {
  return atual === clicado ? '' : clicado;
}
export function naoSalvos(pedidos: Pedido[], salvos: ReadonlySet<number>) {
  return pedidos.filter((p) => !salvos.has(p.numero) && p.situacao !== 'Já exportada').length;
}
// ------------------------------------------------------------------ ordem agrupada por produto (desktop: ordem.py)
// 1. pedidos de um produto só, por SKU e, dentro do SKU, por variação (cor) e TAMANHO EM ORDEM LÓGICA — PP, P, M, G,
//    GG, XG... e 34, 36, 38... (não alfabética); dentro do mesmo produto, quantidade 1 antes das maiores;
// 2. pedidos com mais de um produto (atenção redobrada), pelo primeiro SKU;
// 3. pedidos sem resumo legível, na ordem do arquivo. Ordenação estável.
const MARCA = '[CONFERIR]';
export const TAMANHOS: Record<string, number> = {
  RN: 0, PPP: 1, XPP: 1, XXS: 1, PP: 2, XS: 2, P: 3, S: 3, M: 4, G: 5, L: 5,
  GG: 6, XL: 6, XG: 7, XXL: 7, XGG: 8, EG: 8, XXXL: 8, EGG: 9, EXG: 9, EGGG: 10,
  G1: 11, G2: 12, G3: 13, G4: 14, G5: 15, U: 30, UN: 30, UNICO: 30, TU: 30,
};
type Chave = (number | string | Chave)[];
const semAcento = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** 'SKU9' antes de 'SKU10': números comparados como números. */
function natural(texto: string): Chave {
  return texto.toLowerCase().split(/(\d+)/).filter(Boolean).map((p) => (/^\d+$/.test(p) ? [0, parseInt(p, 10), ''] : [1, 0, p]));
}

/** [posição do tamanho na prateleira, o tamanho, a variação sem ele]. Letra tem preferência; senão, o primeiro número
 * (34, 36/38 -> 36). Sem tamanho reconhecido: posição 99. */
export function tamanho(variacao: string): [number, string, string] {
  const partes = (variacao || '').split(/[\s,;()|]+/).filter(Boolean);
  for (let i = 0; i < partes.length; i++) {
    const chave = semAcento(partes[i]).toUpperCase().replace(/\.+$/, '');
    if (chave in TAMANHOS) return [TAMANHOS[chave], chave, [...partes.slice(0, i), ...partes.slice(i + 1)].join(' ')];
  }
  for (let i = 0; i < partes.length; i++) {
    const primeiro = partes[i].split('/')[0];
    if (/^\d{1,3}$/.test(primeiro)) return [100 + parseInt(primeiro, 10), primeiro, [...partes.slice(0, i), ...partes.slice(i + 1)].join(' ')];
  }
  return [99, '', partes.join(' ')];
}

/** [(sku, variação, quantidade)] do resumo; [] se não houver linhas no formato. */
export function produtosDoResumo(resumo: string): [string, string, number][] {
  const r: [string, string, number][] = [];
  for (const linha of (resumo || '').split(/\r?\n/)) {
    const p = linha.split('|').map((v) => v.trim());
    if (p.length !== 4) continue;
    const limpa = (t: string) => t.split(MARCA).join('').split(/\s+/).filter(Boolean).join(' ');
    r.push([limpa(p[0]), limpa(p[3]), /^\d+$/.test(p[1]) ? parseInt(p[1], 10) : 0]);
  }
  return r;
}

/** Muitos vendedores põem o tamanho no próprio SKU (41132P, 41132M, 41132GG; 29164-40): se o SKU termina no tamanho
 * da variação, o produto é a parte comum (41132, 29164). Letra só conta depois de número ou separador (não "CAM" com
 * M); número, só depois de separador (não "2936" com 36). */
export function baseDoSku(sku: string, tamanhoLido: string) {
  const s = semAcento(sku).toUpperCase().split(' ').join('');
  const t = semAcento(tamanhoLido).toUpperCase();
  if (!t || s.length <= t.length || !s.endsWith(t)) return s;
  const antes = s[s.length - t.length - 1];
  const separador = '-_/.'.includes(antes);
  if (separador || (!/^\d+$/.test(t) && /\d/.test(antes))) return s.slice(0, -t.length).replace(/[-_/.]+$/, '');
  return s;
}

function chaveDeOrdem(resumo: string): Chave {
  const lista = produtosDoResumo(resumo);
  if (!lista.length) return [2];
  const [sku, variacao, quantidade] = lista[0];
  if (lista.length === 1) {
    const [posicao, nome, resto] = tamanho(variacao);
    return [0, natural(baseDoSku(sku, nome)), natural(resto), posicao, natural(nome), natural(sku), quantidade !== 1 ? 1 : 0, quantidade];
  }
  return [1, natural(sku), natural(variacao)];
}

/** Comparação como as tuplas do Python: elemento a elemento; a mais curta vem antes. */
function comparar(a: Chave, b: Chave): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    const c = Array.isArray(x) && Array.isArray(y) ? comparar(x, y) : x < y ? -1 : x > y ? 1 : 0;
    if (c) return c;
  }
  return a.length - b.length;
}

// Lojas na ordem do lote e da saída: Shopee, TikTok Shop, Mercado Livre. Loja ausente = Shopee (como em lojaDe).
export const ORDEM_DAS_LOJAS = ['shopee', 'tiktok', 'mercadolivre'] as const;
export function posicaoDaLoja(loja?: string): number {
  const i = ORDEM_DAS_LOJAS.indexOf((loja ?? 'shopee') as (typeof ORDEM_DAS_LOJAS)[number]);
  return i < 0 ? 0 : i;
}

/** Abre-se um lote com arquivos de lojas diferentes: Shopee primeiro, depois TikTok Shop, depois Mercado Livre. A
 * ordenação é estável (dentro de cada loja fica a ordem dos arquivos) e os pedidos são renumerados em sequência. */
export function organizarPorLoja<T extends { loja?: string; numero: number }>(pedidos: T[]): T[] {
  return pedidos
    .map((p, i) => ({ p, i }))
    .sort((a, b) => posicaoDaLoja(a.p.loja) - posicaoDaLoja(b.p.loja) || a.i - b.i)
    .map((x, i) => ({ ...x.p, numero: i + 1 }));
}

/** Ordem da saída: primeiro por loja (Shopee, TikTok Shop, Mercado Livre); dentro de cada loja, agrupada por produto
 * (SKU e tamanho) ou, sem agrupar, na ordem do lote. Estável. */
export function ordemDeSaida<T extends { controle?: { resumo: string; loja?: string } | null }>(items: T[], agrupada: boolean): T[] {
  const chaves = items.map((item, i) => ({
    item, i, loja: posicaoDaLoja(item.controle?.loja), k: agrupada ? chaveDeOrdem(item.controle?.resumo ?? '') : ([] as Chave),
  }));
  return chaves.sort((a, b) => a.loja - b.loja || comparar(a.k, b.k) || a.i - b.i).map((x) => x.item);
}

// Número da etiqueta no lote ("1/100") — como no programa de desktop (numeracao.py): no canto superior direito na
// posição de leitura (nas giradas, o canto de quem lê com o rolo virado), sem moldura, só em área toda branca; sem
// espaço livre, a etiqueta sai sem número. O número é desenhado na própria imagem (TXT, PDF e PrintNode iguais).
export interface NumeroEtiqueta {
  texto: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tamanho: number;
  girada: boolean;
}
const MARGEM_NUMERO = 3;

/** Desenho do texto (só a tinta, sem sobras), em negrito. Usa canvas; os testes passam uma medida própria. */
function desenhoDoNumero(texto: string, tamanho: number): Gray {
  const p = new Gray(Math.ceil(textLength(texto, tamanho, true)) + 8, Math.ceil(tamanho * 1.4) + 8);
  drawText(p, texto, 2, 2, tamanho, true);
  const caixa = inkBBox(p, 128);
  return caixa ? threshold(crop(p, ...caixa)) : new Gray(1, 1);
}
export type Medida = (texto: string, tamanho: number) => { w: number; h: number };
const medirComCanvas: Medida = (texto, tamanho) => {
  const d = desenhoDoNumero(texto, tamanho);
  return { w: d.w, h: d.h };
};

function livre(im: Gray, x0: number, y0: number, x1: number, y1: number) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (x >= im.w || y >= im.h || im.d[y * im.w + x] < 250) return false;
  return true;
}

// O espaço é validado na orientação de leitura, nunca sobre códigos, texto ou linhas.
export function planejarNumero(imagem: Gray, posicao: number, total: number, girada = false, medir: Medida = medirComCanvas): NumeroEtiqueta | null {
  const vista = girada ? rotate90(imagem) : imagem;
  const texto = `${posicao}/${total}`;
  const tamanho = Math.max(20, Math.round(vista.w * 0.018)); // ~3 mm impresso no rolo 10×15
  const { w, h } = medir(texto, tamanho);
  // Primeiro canto branco perto do topo-direito (de cima para baixo, da direita para a esquerda), longe da borda.
  const inicioX = vista.w - w - Math.max(12, Math.round(vista.w * 0.02));
  const limiteX = Math.max(0, Math.floor((vista.w * 2) / 3) - w);
  const limiteY = Math.max(1, Math.floor(vista.h / 6));
  for (let y = Math.max(4, Math.round(vista.h * 0.008)); y < limiteY; y += 2)
    for (let x = inicioX; x > limiteX; x -= 6) {
      const [x0, y0] = [x - MARGEM_NUMERO, y - MARGEM_NUMERO];
      if (x0 >= 0 && y0 >= 0 && livre(vista, x0, y0, x + w + MARGEM_NUMERO, y + h + MARGEM_NUMERO)) return { texto, x, y, w, h, tamanho, girada };
    }
  return null;
}
export function imagemNumerada(imagem: Gray, numero: NumeroEtiqueta | null): Gray {
  if (!numero) return imagem;
  const vista = numero.girada ? rotate90(imagem) : imagem.clone();
  const d = desenhoDoNumero(numero.texto, numero.tamanho);
  for (let j = 0; j < d.h; j++) for (let i = 0; i < d.w; i++) if (d.d[j * d.w + i] < 128) vista.set(numero.x + i, numero.y + j, 0);
  return numero.girada ? rotate270(vista) : vista;
}
export function zplNumerado(imagem: Gray, numero: NumeroEtiqueta | null): string {
  return gerarZpl(imagemNumerada(imagem, numero));
}