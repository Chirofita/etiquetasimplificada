// Processamento do lote: para cada pedido, identidade (repetidas), SKU, dados de controle e montagem.
// Shopee (Z64) e TikTok Shop (^GFA) — a loja é reconhecida pelo tamanho das imagens.
import { Gray, rotate270 } from './imagem';
import { aplicarSku, lerControle, lerSku, type Controle } from './controle';
import { identificar, type Identidade } from './identidade';
import { juntar, type Orientacao } from './montagem';
import type { Situacao } from './historico';
import { celulas, travados, travarTiktok } from './trava';
import * as layout from './layout';
import * as letras from './letras';
import * as tiktok from './tiktok';

export type Loja = 'shopee' | 'tiktok';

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
  /** Ausente = Shopee. */
  loja?: Loja;
  /** TikTok: rastreio e chave fiscal lidos dos códigos do envio (para redesenhar no girado e conferir o par). */
  codigos?: tiktok.CodigosEnvio | null;
  /** Nome do arquivo de onde veio (lote com vários arquivos). */
  arquivo?: string;
}

export interface Configuracao {
  orientacao: Orientacao;
  altura: number;
}

export const lojaDe = (p: Pick<Pedido, 'loja'>): Loja => p.loja ?? 'shopee';

export function criarPedidos(imagens: Gray[]): Pedido[] {
  const r: Pedido[] = [];
  for (let i = 0; i < imagens.length; i += 2)
    r.push({
      numero: i / 2 + 1, envio: imagens[i], lista: imagens[i + 1], selecionado: true, sku: '', top: 225,
      resultado: null, erro: 'Aguardando OCR', controle: null, identidade: null, situacao: 'Verificando…',
      loja: tiktok.eTiktok(imagens[i], imagens[i + 1]) ? 'tiktok' : 'shopee', codigos: null,
    });
  return r;
}

/** Só a montagem (sem OCR): usada ao corrigir SKU, recorte ou resumo e ao reprocessar. */
export function montar(p: Pedido, cfg: Configuracao): Pick<Pedido, 'resultado' | 'erro' | 'controle'> {
  const controle = p.controle ? { ...p.controle, resumo: aplicarSku(p.controle.resumo, p.sku) } : null;
  try {
    if (!p.sku.trim()) throw new Error('Informe o SKU antes de gerar a etiqueta.');
    const loja = lojaDe(p);
    let resultado: Gray;
    if (loja === 'tiktok') {
      // TikTok: girado (padrão, como a Shopee), vertical (envio inteiro + faixa) ou horizontal (folha maior).
      const c = tiktok.compor(p.envio, p.lista, controle?.resumo ?? '', p.sku, cfg.orientacao, p.codigos ?? null,
        (resumo, sku) => travarTiktok(p.lista, resumo, sku));
      resultado = c.imagem;
      if (controle) controle.listaExtra = c.listaExtra;
    } else {
      resultado = juntar(p.envio, p.lista, {
        top: p.top, sku: p.sku, orientacao: cfg.orientacao, altura: cfg.altura, resumo: controle?.resumo ?? '',
      });
    }
    if (controle) {
      // Campos que a trava tirou do reforço: viram a pendência "reforço travado" (como no desktop).
      controle.travados = travados(p.lista, controle.resumo, p.sku, loja);
      controle.loja = loja;
      controle.girada = cfg.orientacao === 'horizontal-rolo';
    }
    return { resultado, erro: '', controle };
  } catch (e) {
    return { resultado: null, erro: (e as Error).message, controle };
  }
}

/** Atualizar prévia / Conferido (F2) = conferência humana: o SKU, as variações e as quantidades conferidos ensinam as
 * letras com peso de confirmação, e a trava passa a aceitar esses valores. Aprender é um extra: nunca atrapalha. */
export function aprenderConferencia(p: Pedido) {
  try {
    const resumo = p.controle ? aplicarSku(p.controle.resumo, p.sku) : '';
    if (lojaDe(p) === 'tiktok') {
      letras.padrao().aprenderCorrecoes(
        tiktok.celulas(p.lista, tiktok.COLUNA_SKU), tiktok.celulas(p.lista, tiktok.COLUNA_VARIACAO), p.sku, resumo,
        tiktok.celulas(p.lista, tiktok.COLUNA_QNT),
      );
      return;
    }
    const tabela = rotate270(p.lista);
    letras.padrao().aprenderCorrecoes(
      celulas(tabela, layout.COLUNA_SKU), celulas(tabela, layout.COLUNA_VARIACAO), p.sku, resumo, celulas(tabela, layout.COLUNA_QNT),
    );
  } catch {
    /* sem tabela ou armazenamento: segue sem aprender */
  }
}

async function processarTiktok(p: Pedido, cfg: Configuracao, mudancas: Partial<Pedido>): Promise<Partial<Pedido>> {
  let codigos = p.codigos ?? null;
  if (!codigos) {
    try {
      codigos = await tiktok.codigosDoEnvio(p.envio);
    } catch {
      codigos = { rastreio: '', chave: '' };
    }
  }
  // SKU, variação, quantidade e ID vêm juntos da Packing List; o par é conferido pelo rastreio do envio.
  let sku = p.sku, controle = p.controle;
  if (!controle || !sku) {
    try {
      const lido = await tiktok.lerDados(p.envio, p.lista, codigos.rastreio);
      controle = controle ?? lido.dados;
      sku = sku || lido.sku;
    } catch (e) {
      controle = controle ?? { pedido: '', destinatario: '', resumo: '', aviso: (e as Error).message };
    }
  }
  if (!sku)
    return {
      ...mudancas, codigos, sku: '', resultado: null, controle,
      erro: 'O OCR não leu o Seller SKU com segurança. Confira na aba Lista original, digite o SKU no campo SKU e clique em Atualizar prévia.',
    };
  return { ...mudancas, codigos, sku, ...montar({ ...p, sku, controle, codigos }, cfg) };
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
  if (lojaDe(p) === 'tiktok') return processarTiktok(p, cfg, mudancas);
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

/** Páginas impressas do pedido: a etiqueta e, na TikTok com produtos que não couberam, a(s) lista(s) extra(s) — com a
 * mesma trava da etiqueta quando há a Packing List (do lote); do histórico, só os dados de controle. */
export function paginasExtras(controle: Controle | null, sku: string, lista: Gray | null): Gray[] {
  if (!controle || controle.loja !== 'tiktok') return [];
  const extra = controle.listaExtra ?? (controle.resumo || '').split(/\r?\n/).filter((l) => l.trim()).length > 1;
  if (!extra) return [];
  const t = lista ? travarTiktok(lista, controle.resumo, sku) : { resumo: controle.resumo, sku };
  return tiktok.paginasExtras(t.resumo, t.sku, controle.pedido);
}
