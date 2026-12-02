// Pesquisa nas etiquetas (Visualizador): sem acento, sem diferença de maiúsculas, todos os termos precisam aparecer.
const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Itens cujo texto (dado por `textoDe`) contém todos os termos digitados (separados por espaço). Sem termos: todos. */
export function buscar<T>(itens: T[], busca: string, textoDe: (item: T) => string): T[] {
  const termos = semAcento(busca).split(/\s+/).filter(Boolean);
  if (!termos.length) return itens;
  return itens.filter((i) => {
    const t = semAcento(textoDe(i));
    return termos.every((x) => t.includes(x));
  });
}

/** Texto pesquisável de um pedido do lote: ID do pedido, destinatário, SKU, produtos, rastreio, loja e arquivo. */
export function textoDoPedido(p: { numero: number; sku: string; arquivo?: string; loja?: string; controle: { pedido?: string; destinatario?: string; resumo?: string } | null; codigos?: { rastreio: string } | null; identidade?: { rastreio: string } | null }) {
  return [p.controle?.pedido, p.controle?.destinatario, p.sku, p.controle?.resumo, p.codigos?.rastreio, p.identidade?.rastreio, p.loja, p.arquivo, `#${p.numero}`]
    .filter(Boolean).join(' ');
}
