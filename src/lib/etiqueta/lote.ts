// Processamento do lote: para cada pedido, identidade (repetidas), SKU, dados de controle e montagem.
// Shopee (Z64) e TikTok Shop (^GFA) — a loja é reconhecida pelo tamanho das imagens. Mercado Livre (ZPL de texto +
// Controle.pdf): sem OCR, os dados vêm exatos do arquivo e do PDF.
import { Gray, crop, rotate270 } from './imagem';
import { aplicarSku, lerControle, lerSku, type Controle } from './controle';
import { ampliar, ocr } from './ocr';
import { extrairId, leiturasDoLado, linhasDoId, lerPorLetras, normalizarId, type Leitura } from './identificacao';
import { acharPedido, desenharLista, juntarChecklist, resumoDoChecklist, type Checklist } from './checklist';
import { identificar, identificarMl, type Identidade } from './identidade';
import { juntar, type Orientacao } from './montagem';
import type { Situacao } from './historico';
import { celulas, travados, travarTiktok } from './trava';
import * as layout from './layout';
import * as letras from './letras';
import * as mercadolivre from './mercadolivre';
import { recorteDaDeclaracao, resumoDaDeclaracao, type Declaracao } from './declaracao';
import * as tiktok from './tiktok';
import * as tiktokPdf from './tiktok-pdf';

export type Loja = 'shopee' | 'tiktok' | 'mercadolivre';

/** Mercado Livre: o pedido como está no ZPL, as peças já desenhadas e a venda do Controle.pdf ligada a ele. */
export interface PedidoMlSite {
  pedido: mercadolivre.PedidoMl;
  /** Envio e DANFE desenhados (feito no processamento, uma vez por pedido). */
  pecas: mercadolivre.PecasMl | null;
  venda: mercadolivre.VendaMl | null;
  /** Nome do Controle.pdf ligado ('' = nenhum PDF aberto). */
  pdf: string;
}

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
  /** Mercado Livre: envio é o envio desenhado e lista é a DANFE desenhada (para as abas de conferência). */
  ml?: PedidoMlSite | null;
  /** Shopee com a declaração em PDF: lista é o recorte da declaração desenhado do PDF. */
  declaracao?: PedidoDeclaracao | null;
}

/** Declaração de conteúdo lida de um PDF, com o PDF de onde veio (para desenhar o recorte). */
export type DeclaracaoPdf = Declaracao & { pdf: Uint8Array; arquivo: string };
/** Shopee, modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo": a declaração é achada pelo rastreio do envio. */
export interface PedidoDeclaracao {
  candidatas: DeclaracaoPdf[];
  dados: DeclaracaoPdf | null;
  recorte: Gray | null;
  /** Shopee, modelo "ZPL + Apenas a Lista de Empacotamento": o pedido do checklist (PDF) é achado pelo ID do pedido lido
   * na etiqueta; `recorte` é a lista desenhada. Sem isto, é o modelo com a declaração de conteúdo. */
  checklist?: { candidatos: Checklist[]; dados: Checklist | null; rastreio?: string };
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

/** Shopee com a declaração em PDF: um pedido por etiqueta de envio do TXT. A declaração de cada um é achada no
 * processamento, pelo rastreio lido no código de barras do envio (exato, sem OCR). */
export function criarPedidosEnvios(envios: Gray[], candidatas: DeclaracaoPdf[]): Pedido[] {
  return envios.map((envio, i) => ({
    numero: i + 1, envio, lista: new Gray(1, 1), selecionado: true, sku: '', top: 225, resultado: null, erro: 'Aguardando leitura',
    controle: null, identidade: null, situacao: 'Verificando…', loja: 'shopee', codigos: null,
    declaracao: { candidatas, dados: null, recorte: null },
  }));
}

/** Shopee, modelo "Etiqueta de Envio ZPL + Apenas a Lista de Empacotamento": um pedido por etiqueta de envio do TXT. O
 * pedido do checklist de cada um é achado no processamento, pelo ID do pedido impresso na etiqueta. */
export function criarPedidosChecklist(envios: Gray[], candidatos: Checklist[]): Pedido[] {
  return envios.map((envio, i) => ({
    numero: i + 1, envio, lista: new Gray(1, 1), selecionado: true, sku: '', top: 225, resultado: null, erro: 'Aguardando leitura',
    controle: null, identidade: null, situacao: 'Verificando…', loja: 'shopee', codigos: null,
    declaracao: { candidatas: [], dados: null, recorte: null, checklist: { candidatos, dados: null } },
  }));
}

/** Shopee, modelo "planilha XLSX + etiquetas em PDF": cada etiqueta (já desenhada) chega com o pedido da planilha achado
 * pelo ID e pelo rastreio impressos nela, então não há leitura de ID por OCR. */
export function criarPedidosPlanilha(pares: { envio: Gray; dados: Checklist; rastreio: string }[], loja: Loja = 'shopee'): Pedido[] {
  return pares.map(({ envio, dados, rastreio }, i) => ({
    numero: i + 1, envio, lista: new Gray(1, 1), selecionado: true, sku: '', top: 225, resultado: null, erro: 'Aguardando leitura',
    controle: null, identidade: null, situacao: 'Verificando…', loja, codigos: null,
    declaracao: { candidatas: [], dados: null, recorte: null, checklist: { candidatos: [dados], dados, rastreio } },
  }));
}

/** TikTok Shop em PDF: etiqueta e Packing List já desenhadas (808 × 1127) e dados exatos do texto do PDF. */
export function criarPedidosTiktokPdf(pares: { envio: Gray; lista: Gray; dados: tiktokPdf.PedidoTiktokPdf }[]): Pedido[] {
  return pares.map(({ envio, lista, dados }, i) => {
    const { resumo, sku } = tiktokPdf.resumoTiktok(dados.produtos);
    return {
      numero: i + 1, envio, lista, selecionado: true, sku, top: 225, resultado: null, erro: 'Aguardando desenho',
      controle: { pedido: dados.pedido, destinatario: dados.destinatario, resumo, aviso: '', par: 'confirmado', loja: 'tiktok', exato: true },
      identidade: null, situacao: 'Verificando…', loja: 'tiktok', codigos: { rastreio: dados.rastreio, chave: dados.chave },
    };
  });
}

/** Pedidos do TXT do Mercado Livre, já ligados às vendas do Controle.pdf (se aberto junto). Desenhar o envio e a DANFE
 * fica para o processamento (é a parte lenta), como o OCR das outras lojas. */
export function criarPedidosMl(texto: string, vendas: mercadolivre.VendaMl[] | null, pdf = ''): Pedido[] {
  return mercadolivre.lerArquivo(texto).map((pedido, i) => ({
    numero: i + 1, envio: new Gray(1, 1), lista: new Gray(1, 1), selecionado: true, sku: '', top: 225, resultado: null,
    erro: 'Aguardando desenho', controle: null, identidade: null, situacao: 'Verificando…', loja: 'mercadolivre', codigos: null,
    ml: { pedido, pecas: null, venda: vendas ? mercadolivre.casar(pedido.dados, vendas) : null, pdf: vendas ? pdf : '' },
  }));
}

/** Controle.pdf aberto depois do TXT: liga as vendas aos pedidos do Mercado Livre que ainda estavam sem venda (esses
 * voltam a ser processados, agora com o SKU do PDF). Devolve a lista nova e quantos pedidos foram ligados. */
export function ligarControle(pedidos: Pedido[], vendas: mercadolivre.VendaMl[], pdf: string): { pedidos: Pedido[]; ligados: number } {
  let ligados = 0;
  const novos = pedidos.map((p) => {
    if (lojaDe(p) !== 'mercadolivre' || !p.ml || p.ml.venda) return p;
    const venda = mercadolivre.casar(p.ml.pedido.dados, vendas);
    if (!venda) return { ...p, ml: { ...p.ml, pdf } };
    ligados++;
    return { ...p, ml: { ...p.ml, venda, pdf }, controle: null, sku: '', resultado: null, erro: 'Aguardando desenho' };
  });
  return { pedidos: novos, ligados };
}

/** Só a montagem (sem OCR): usada ao corrigir SKU, recorte ou resumo e ao reprocessar. */
export function montar(p: Pedido, cfg: Configuracao): Pick<Pedido, 'resultado' | 'erro' | 'controle'> {
  const controle = p.controle ? { ...p.controle, resumo: aplicarSku(p.controle.resumo, p.sku) } : null;
  try {
    if (!p.sku.trim()) throw new Error('Informe o SKU antes de gerar a etiqueta.');
    const loja = lojaDe(p);
    let resultado: Gray;
    if (p.declaracao?.checklist) {
      // Shopee com a lista de empacotamento (checklist em PDF): o mesmo layout e as mesmas orientações do modelo de sempre.
      const dados = p.declaracao.checklist.dados;
      if (!dados) throw new Error('O pedido ainda não foi ligado ao checklist de carregamento. Clique em Reprocessar.');
      resultado = juntarChecklist(p.envio, dados, { orientacao: cfg.orientacao, altura: cfg.altura, sku: p.sku, resumo: controle?.resumo ?? '' });
      if (controle) controle.listaExtra = false; // todos os produtos estão na tabela da própria etiqueta
    } else if (p.declaracao) {
      // Shopee com a declaração em PDF: o mesmo layout e as mesmas orientações do modelo de sempre (SKU, tabela
      // Variação | Qnt | SKU e reforço), com os bens lidos do texto da declaração e o rastreio no lugar do "ID Pedido".
      const dados = p.declaracao.dados;
      if (!dados) throw new Error('A declaração de conteúdo ainda não foi ligada a este pedido. Clique em Reprocessar.');
      resultado = juntarChecklist(p.envio, { id: dados.rastreio, itens: dados.itens }, {
        orientacao: cfg.orientacao, altura: cfg.altura, sku: p.sku, resumo: controle?.resumo ?? '', rotuloId: 'Rastreio',
      });
      if (controle) controle.listaExtra = false; // todos os bens estão na tabela da própria etiqueta
    } else if (loja === 'mercadolivre') {
      // Mercado Livre: layout único no rolo 10x15 (a orientação escolhida não muda nada), como no desktop.
      if (!p.ml?.pecas) throw new Error('A etiqueta do Mercado Livre ainda não foi desenhada. Clique em Reprocessar.');
      const c = mercadolivre.compor(p.ml.pecas, controle?.resumo ?? '', p.sku);
      resultado = c.imagem;
      if (controle) controle.listaExtra = c.listaExtra;
    } else if (loja === 'tiktok') {
      // TikTok: girado (padrão, como a Shopee), vertical (envio inteiro + faixa) ou horizontal (folha maior).
      const c = tiktok.compor(p.envio, p.lista, controle?.resumo ?? '', p.sku, cfg.orientacao, p.codigos ?? null,
        (resumo, sku) => (controle?.exato ? { resumo, sku, travados: [] } : travarTiktok(p.lista, resumo, sku)));
      resultado = c.imagem;
      if (controle) controle.listaExtra = c.listaExtra;
    } else {
      resultado = juntar(p.envio, p.lista, {
        top: p.top, sku: p.sku, orientacao: cfg.orientacao, altura: cfg.altura, resumo: controle?.resumo ?? '',
      });
    }
    if (controle) {
      // Campos que a trava tirou do reforço: viram a pendência "reforço travado" (como no desktop). Mercado Livre: ZPL e
      // PDF são texto exato, não há leitura de imagem a travar.
      // A declaração em PDF também é texto exato.
      if (loja !== 'mercadolivre' && !p.declaracao && !controle.exato) controle.travados = travados(p.lista, controle.resumo, p.sku, loja);
      controle.loja = loja;
      controle.girada = (loja === 'mercadolivre' && !p.declaracao) || cfg.orientacao === 'horizontal-rolo';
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
    if (lojaDe(p) === 'mercadolivre' || p.declaracao || p.controle?.exato) return; // ZPL e PDF são texto exato: não há letras a aprender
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

/** Mercado Livre: desenha o envio e a DANFE (uma vez) e monta com os dados exatos do ZPL e do Controle.pdf — sem OCR. */
async function processarMl(p: Pedido, cfg: Configuracao): Promise<Partial<Pedido>> {
  let ml = p.ml!;
  let { envio, lista } = p;
  if (!ml.pecas) {
    const pecas = await mercadolivre.prepararPecas(ml.pedido);
    ml = { ...ml, pecas };
    envio = pecas.envio;
    lista = pecas.danfe ?? new Gray(pecas.envio.w, pecas.envio.h);
  }
  const mudancas: Partial<Pedido> = { ml, envio, lista };
  // O número do envio vem do próprio ZPL (sem ler o código de barras), como no desktop.
  if (!p.identidade) mudancas.identidade = await identificarMl(envio, ml.pedido.dados.rastreio);
  let { controle, sku } = p;
  if (!controle) {
    const dados = ml.pedido.dados;
    const [resumo, skuPdf] = ml.venda ? mercadolivre.resumoDaVenda(ml.venda) : ['', ''];
    const aviso = ml.venda ? '' : `Venda não encontrada no PDF de controle ${ml.pdf}`.trim() + '. Digite o SKU e o resumo do pedido.';
    controle = { pedido: dados.pack || dados.venda || dados.envio, destinatario: dados.destinatario, resumo, aviso, loja: 'mercadolivre' };
    sku = sku || skuPdf;
  }
  if (!sku)
    return { ...mudancas, sku: '', resultado: null, controle, erro: 'SKU não encontrado no PDF de controle. Digite o SKU no campo SKU e clique em Atualizar prévia.' };
  return { ...mudancas, sku, ...montar({ ...p, ...mudancas, sku, controle }, cfg) };
}

/** Leitura completa de um pedido (OCR + códigos) e montagem. */
/** Shopee com a declaração em PDF: rastreio do envio (código de barras) → declaração com o mesmo rastreio → dados exatos. */
async function processarDeclaracao(p: Pedido, cfg: Configuracao): Promise<Partial<Pedido>> {
  const identidade = p.identidade ?? (await identificar(p.envio));
  const decl = p.declaracao!;
  const dados = decl.dados ?? decl.candidatas.find((d) => d.rastreio === identidade.rastreio) ?? null;
  if (!dados)
    return {
      identidade, resultado: null,
      erro: identidade.rastreio
        ? 'Declaração de conteúdo não encontrada para o rastreio deste envio. Abra o PDF da declaração do mesmo lote (ou o ZIP inteiro).'
        : 'O rastreio não foi lido no código de barras do envio: não dá para achar a declaração deste pedido.',
    };
  const recorte = decl.recorte ?? (await recorteDaDeclaracao(dados.pdf, dados));
  const declaracao = { ...decl, dados, recorte };
  let { controle, sku } = p;
  if (!controle) {
    const [resumo, skuDecl] = resumoDaDeclaracao(dados);
    controle = { pedido: dados.rastreio, destinatario: dados.destinatario, resumo, aviso: '', loja: 'shopee' };
    sku = sku || skuDecl;
  }
  const mudancas: Partial<Pedido> = { identidade, declaracao, lista: recorte };
  if (!sku)
    return { ...mudancas, sku: '', resultado: null, controle, erro: 'SKU não encontrado na declaração. Digite o SKU no campo SKU e clique em Atualizar prévia.' };
  return { ...mudancas, sku, ...montar({ ...p, ...mudancas, sku, controle }, cfg) };
}

/** ID do pedido impresso na etiqueta de envio (OCR do recorte fixo; depois, as letras aprendidas; por fim, a página toda). */
async function lerIdDoEnvio(envio: Gray): Promise<{ id: string; leituras: Leitura[] }> {
  if (envio.w !== layout.TAMANHO[0] || envio.h !== layout.TAMANHO[1]) throw new Error('Layout da etiqueta de envio não reconhecido.');
  const linha = linhasDoId(envio, envio)[0];
  let id = normalizarId((await ocr(ampliar(crop(envio, ...layout.RECORTE_ID_ENVIO), 2), 'id')).texto);
  if (!id) id = lerPorLetras(linha);
  if (!id) id = extrairId((await ocr(ampliar(envio, 1, 10), 'pagina')).linhas);
  return { id, leituras: leiturasDoLado(id, linha) };
}

/** Shopee com a lista de empacotamento em PDF: ID do pedido da etiqueta → pedido do checklist com o mesmo ID → dados exatos. */
async function processarChecklist(p: Pedido, cfg: Configuracao): Promise<Partial<Pedido>> {
  const decl = p.declaracao!, lista = decl.checklist!;
  const identidade = p.identidade ?? (lista.rastreio ? await identificarMl(p.envio, lista.rastreio) : await identificar(p.envio));
  let dados = lista.dados, situacao = p.controle?.par ?? 'confirmado';
  if (!dados) {
    let lido: Awaited<ReturnType<typeof lerIdDoEnvio>>;
    try {
      lido = await lerIdDoEnvio(p.envio);
    } catch (e) {
      return { identidade, resultado: null, erro: (e as Error).message };
    }
    const achado = acharPedido(lido.id, lido.leituras, lista.candidatos);
    if (!achado)
      return {
        identidade, resultado: null,
        erro: lido.id
          ? `Pedido ${lido.id} não encontrado no checklist de carregamento (PDF). Abra o PDF do mesmo lote (ou o ZIP inteiro).`
          : 'Não consegui ler o ID do pedido nesta etiqueta para achar a lista de empacotamento. Digite o SKU e clique em Atualizar prévia.',
      };
    dados = lista.candidatos[achado.indice];
    situacao = achado.situacao;
  }
  const recorte = decl.recorte ?? desenharLista(dados);
  const declaracao = { ...decl, recorte, checklist: { ...lista, dados } };
  let { controle, sku } = p;
  if (!controle) {
    const [resumo, skuLista] = resumoDoChecklist(dados);
    controle = {
      pedido: dados.id, destinatario: dados.destinatario ?? '', resumo, loja: lojaDe(p), par: situacao,
      ...(lojaDe(p) === 'mercadolivre' ? { exato: true } : {}),
      aviso: situacao === 'confirmado' ? '' : 'O ID do pedido da etiqueta foi lido com pequenas diferenças do checklist: confira o ID impresso e clique em Conferido (F2).',
    };
    sku = sku || skuLista;
  }
  const mudancas: Partial<Pedido> = { identidade, declaracao, lista: recorte };
  if (!sku)
    return { ...mudancas, sku: '', resultado: null, controle, erro: 'SKU não encontrado no checklist. Digite o SKU no campo SKU e clique em Atualizar prévia.' };
  return { ...mudancas, sku, ...montar({ ...p, ...mudancas, sku, controle }, cfg) };
}

export async function processar(p: Pedido, cfg: Configuracao): Promise<Partial<Pedido>> {
  if (p.declaracao?.checklist) return processarChecklist(p, cfg); // inclui o PDF do Mercado Livre (etiqueta + folha de resumo)
  if (lojaDe(p) === 'mercadolivre') return processarMl(p, cfg);
  if (p.declaracao) return processarDeclaracao(p, cfg);
  const mudancas: Partial<Pedido> = {};
  if (!p.identidade) {
    try {
      mudancas.identidade = p.controle?.exato && p.codigos?.rastreio ? await identificarMl(p.envio, p.codigos.rastreio) : await identificar(p.envio);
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

/** Páginas impressas do pedido: a etiqueta e, na TikTok e no Mercado Livre com produtos que não couberam, a(s) lista(s)
 * extra(s) — na TikTok, com a mesma trava da etiqueta quando há a Packing List (do lote); do histórico, só os dados de
 * controle. Mercado Livre: dados exatos, sem trava. */
export function paginasExtras(controle: Controle | null, sku: string, lista: Gray | null): Gray[] {
  if (!controle || (controle.loja !== 'tiktok' && controle.loja !== 'mercadolivre')) return [];
  const extra = controle.listaExtra ?? (controle.resumo || '').split(/\r?\n/).filter((l) => l.trim()).length > 1;
  if (!extra) return [];
  const t = lista && controle.loja === 'tiktok' && !controle.exato ? travarTiktok(lista, controle.resumo, sku) : { resumo: controle.resumo, sku };
  return tiktok.paginasExtras(t.resumo, t.sku, controle.pedido);
}
