// Processamento do lote: para cada pedido, identidade (repetidas), SKU, dados de controle e montagem.
import { Gray, rotate270 } from './imagem';
import { aplicarSku, lerControle, lerSku, type Controle } from './controle';
import { identificar, type Identidade } from './identidade';
import { juntar, type Orientacao } from './montagem';
import type { Situacao } from './historico';
import { celulas, travados } from './trava';
import * as layout from './layout';
import * as letras from './letras';

export interface Pedido {
  numero: number;
  envio: Gray;
  lista: Gray;
  selecionado: boolean;
  sku: string;
  top: number;
  resultado: Gray | null;
  erro: string;
  controle: Controle | null;
  identidade: Identidade | null;
  situacao: Situacao;
}

export interface Configuracao {
  orientacao: Orientacao;
  altura: number;
}

export function criarPedidos(imagens: Gray[]): Pedido[] {
  const r: Pedido[] = [];
  for (let i = 0; i < imagens.length; i += 2)
    r.push({
      numero: i / 2 + 1, envio: imagens[i], lista: imagens[i + 1], selecionado: true, sku: '', top: 225,
      resultado: null, erro: 'Aguardando OCR', controle: null, identidade: null, situacao: 'Verificando…',
    });
  return r;
}

/** Só a montagem (sem OCR): usada ao corrigir SKU, recorte ou resumo e ao reprocessar. */
export function montar(p: Pedido, cfg: Configuracao): Pick<Pedido, 'resultado' | 'erro' | 'controle'> {
  const controle = p.controle ? { ...p.controle, resumo: aplicarSku(p.controle.resumo, p.sku) } : null;
  try {
    if (!p.sku.trim()) throw new Error('Informe o SKU antes de gerar a etiqueta.');
    const resultado = juntar(p.envio, p.lista, {
      top: p.top, sku: p.sku, orientacao: cfg.orientacao, altura: cfg.altura, resumo: controle?.resumo ?? '',
    });
    // Campos que a trava tirou do reforço: viram a pendência "reforço travado" (como no desktop).
    if (controle) controle.travados = travados(p.lista, controle.resumo, p.sku);
    return { resultado, erro: '', controle };
  } catch (e) {
    return { resultado: null, erro: (e as Error).message, controle };
  }
}

/** Atualizar prévia / Conferido (F2) = conferência humana: o SKU, as variações e as quantidades conferidos ensinam as
 * letras com peso de confirmação, e a trava passa a aceitar esses valores. Aprender é um extra: nunca atrapalha. */
export function aprenderConferencia(p: Pedido) {
  try {
    const tabela = rotate270(p.lista);
    const resumo = p.controle ? aplicarSku(p.controle.resumo, p.sku) : '';
    letras.padrao().aprenderCorrecoes(
      celulas(tabela, layout.COLUNA_SKU), celulas(tabela, layout.COLUNA_VARIACAO), p.sku, resumo, celulas(tabela, layout.COLUNA_QNT),
    );
  } catch {
    /* sem tabela ou armazenamento: segue sem aprender */
  }
}

/** Leitura completa de um pedido (OCR + códigos) e montagem. */
export async function processar(p: Pedido, cfg: Configuracao): Promise<Partial<Pedido>> {
  const mudancas: Partial<Pedido> = {};
  if (!p.identidade) {
    try {
      mudancas.identidade = await identificar(p.envio);
    } catch {
      /* sem identidade: a situação mostra indisponível */
    }
  }
  let sku = p.sku, erroSku = '';
  if (!sku) {
    try {
      sku = await lerSku(rotate270(p.lista));
    } catch (e) {
      erroSku = (e as Error).message;
    }
  }
  // ID, destinatário e quantidades não dependem do SKU do cabeçalho: são lidos mesmo se o SKU falhar.
  let controle = p.controle;
  if (!controle) {
    try {
      controle = await lerControle(p.envio, p.lista, sku);
    } catch (e) {
      controle = { pedido: '', destinatario: '', resumo: '', aviso: (e as Error).message };
    }
  }
  if (erroSku) return { ...mudancas, sku: '', resultado: null, erro: erroSku, controle };
  return { ...mudancas, sku, ...montar({ ...p, sku, controle }, cfg) };
}
