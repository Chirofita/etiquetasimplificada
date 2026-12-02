// Pesquisa nas etiquetas já exportadas (Visualizador): sem acento, sem diferença de maiúsculas, todos os termos.
import type { RegistroEtiqueta } from './historico';

/** Texto pesquisável de um registro: pedido, destinatário, rastreio, SKU, resumo dos produtos, arquivo e loja. */
export function textoDoRegistro(r: RegistroEtiqueta) {
  return [r.controle?.pedido, r.controle?.destinatario, r.rastreio, r.sku, r.controle?.resumo, r.arquivo, r.controle?.loja]
    .filter(Boolean).join(' ').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Todos os termos digitados (separados por espaço) precisam aparecer; sem acento e sem diferença de maiúsculas. */
export function buscar(regs: RegistroEtiqueta[], busca: string) {
  const termos = busca.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!termos.length) return regs;
  return regs.filter((r) => { const t = textoDoRegistro(r); return termos.every((x) => t.includes(x)); });
}
