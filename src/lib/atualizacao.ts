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
export function ordemDeSaida<T extends { sku: string }>(items: T[], agrupada: boolean): T[] {
  return agrupada ? [...items].sort((a, b) => a.sku.localeCompare(b.sku, 'pt-BR', { numeric: true })) : [...items];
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