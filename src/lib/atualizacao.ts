import { Gray, drawText, paste, rectangle, rotate90, rotate270 } from '@/lib/etiqueta/imagem';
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

export interface NumeroEtiqueta {
  texto: string;
  x: number;
  y: number;
  w: number;
  h: number;
  tamanho: number;
  girada: boolean;
}
// O espaço é validado na orientação de leitura, nunca sobre códigos, texto ou linhas.
export function planejarNumero(imagem: Gray, posicao: number, total: number, girada = false): NumeroEtiqueta | null {
  const im = girada ? rotate90(imagem) : imagem;
  const texto = `${posicao}/${total}`;
  const tamanho = 24, margem = 16, padding = 6;
  const w = texto.length * tamanho + padding * 2, h = 42;
  const x = im.w - margem - w;
  if (x < margem) return null;
  for (let y = margem; y <= Math.min(140, im.h - margem - h); y += 2) {
    let branca = true;
    for (let j = y; branca && j < y + h; j++)
      for (let i = x; i < x + w; i++)
        if (im.get(i, j) !== 255) { branca = false; break; }
    if (branca) return { texto, x, y, w, h, tamanho, girada };
  }
  return null;
}
export function imagemNumerada(imagem: Gray, numero: NumeroEtiqueta | null): Gray {
  if (!numero) return imagem;
  const painel = new Gray(numero.w, numero.h);
  drawText(painel, numero.texto, 6, 6, numero.tamanho, true);
  rectangle(painel, 0, 0, numero.w - 1, numero.h - 1, { outline: 0, width: 2 });
  const out = imagem.clone();
  if (numero.girada) paste(out, rotate270(painel), imagem.w - numero.y - numero.h, numero.x);
  else paste(out, painel, numero.x, numero.y);
  return out;
}
export function zplNumerado(imagem: Gray, numero: NumeroEtiqueta | null): string {
  const zpl = gerarZpl(imagem);
  if (!numero) return zpl;
  const x = numero.girada ? imagem.w - numero.y - numero.h : numero.x;
  const y = numero.girada ? numero.x : numero.y;
  const w = numero.girada ? numero.h : numero.w;
  const h = numero.girada ? numero.w : numero.h;
  const comandos = `^FO${x},${y}^GB${w},${h},${Math.max(w, h)},W^FS^FO${x},${y}^GB${w},${h},2,B^FS^FO${x + 6},${y + 6}^A0${numero.girada ? 'R' : 'N'},${numero.tamanho},${numero.tamanho}^FD${numero.texto}^FS`;
  return zpl.replace('^XZ', `${comandos}^XZ`);
}