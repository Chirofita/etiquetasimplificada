// Mercado Livre: etiqueta de envio + DANFE simplificado (ZPL de texto) e Controle.pdf (produtos de cada venda) —
// tradução de mercadolivre.py do desktop.
//
// Nada aqui depende de OCR: o ZPL traz os dados como texto (Envio/Pack ID/Venda, rastreio, destinatário, NF, chave) e
// o Controle.pdf também (SKU, quantidade, cor/tamanho). A etiqueta é desenhada por zpl-render a partir dos comandos,
// então os códigos de barras saem com barras inteiras em qualquer escala.
//
// Etiqueta 10x15 (816 × 1200): envio e DANFE reduzidos a 62% e girados, um sobre o outro; embaixo, uma faixa em pé com
// SKU, variação e quantidade e a chave de acesso redesenhada com barras de 2 pontos (a 62% ela teria barras de 1 ponto).
import { Gray, crop, fromImageData, line, novoCanvas, paste, rectangle, rotate270, threshold } from './imagem';
import { linhasReforco } from './reforco';
import { unidadesDe } from './tiktok';
import { escalar, simbolo } from './gerador';
import { desenhar, escrever, larguraTexto, pyRound, rotulos, textoDoCampo, type Comando } from './zpl-render';
import type { PedidoDesenho, RespostaDesenho } from './desenho-worker';

export const ESCALA = 0.62;
export const ROLO = [816, 1200] as const;

export function eArquivoMl(texto: string) {
  return texto.includes('^XA') && (texto.includes('"t":"lm"') || texto.includes('Logo_Meli') || texto.includes('Shipment_Number_Bar_Code'));
}

// ---------------------------------------------------------------- etiquetas do arquivo

export interface DadosMl {
  pack: string;
  venda: string;
  /** Modelo de 26/11/2026: número do envio (o mesmo dado do código de barras), no lugar do Pack ID / Venda. */
  envio: string;
  rastreio: string;
  destinatario: string;
  nf: string;
  /** Chave de acesso da NF-e (44 dígitos), da DANFE ligada pela NF. */
  chave?: string;
}

export interface PedidoMl {
  envio: Comando[];
  danfe: Comando[] | null;
  dados: DadosMl;
}

/** Textos dos campos (^FD), na ordem, já sem os escapes ^FH. */
export function campos(etiqueta: Comando[]): string[] {
  const textos: string[] = [];
  let hexa = false;
  for (const [nome, param] of etiqueta) {
    if (nome === 'FH') hexa = true;
    else if (nome === 'FD') textos.push(textoDoCampo(param, hexa));
    else if (nome === 'FS') hexa = false;
  }
  return textos;
}

/** Dados dos códigos de barras Code128 (^BC ... ^FD ... ^FS), sem os códigos de invocação (>: >;). */
export function barras(etiqueta: Comando[]): string[] {
  const dados: string[] = [];
  let emCodigo = false;
  for (const [nome, param] of etiqueta) {
    if (nome === 'BC') emCodigo = true;
    else if (nome === 'FD' && emCodigo) dados.push(param.replace(/>[0-9:;<=>]/g, ''));
    else if (nome === 'FS') emCodigo = false;
  }
  return dados;
}

const digitos = (t: string) => t.replace(/\D/g, '');

export function lerEnvio(etiqueta: Comando[]): DadosMl {
  const cs = campos(etiqueta);
  const texto = cs.join('\n');
  const dados: DadosMl = { pack: '', venda: '', envio: '', rastreio: '', destinatario: '', nf: '' };
  const rotulosId: [keyof DadosMl, string][] = [['pack', 'Pack ID:'], ['venda', 'Venda:'], ['envio', 'Envio:']];
  cs.forEach((campo, k) => {
    for (const [chave, rotulo] of rotulosId)
      if (campo.trim().startsWith(rotulo)) dados[chave] = digitos(campo) + (k + 1 < cs.length ? digitos(cs[k + 1]) : ''); // "Envio: 461234" + "56789"
  });
  dados.rastreio = barras(etiqueta)[0] ?? '';
  const nf = texto.match(/NF:\s*(\d+)/);
  dados.nf = nf ? nf[1] : '';
  // Destinatário: campo da zona do recebedor no formato "Nome (APELIDO)".
  const destino = cs.find((c) => /\([\p{L}\p{N}_]{6,}\)\s*$/u.test(c)) ?? '';
  dados.destinatario = destino.replace(/\s*\([^)]*\)\s*$/, '').trim();
  return dados;
}

export function lerDanfe(etiqueta: Comando[]) {
  const texto = campos(etiqueta).join('\n');
  const numero = texto.match(/N\S*mero\s+([\d.,]+)\/S/);
  const chave = barras(etiqueta).find((b) => /^\d{44}$/.test(b)) ?? '';
  return { nf: numero ? digitos(numero[1]) : '', chave };
}

export const eDanfe = (etiqueta: Comando[]) => campos(etiqueta).some((c) => c.includes('DANFE') || c.includes('Chave de acesso'));

/** Pedidos do arquivo, na ordem do arquivo. Cada envio é ligado à sua DANFE pelo número da NF (não pela ordem). */
/** Primeiro nome sem acento e em minúsculas ("Ana Paula França" e "Ana Paula Franca" dão "ana"). */
const primeiroNome = (nome: string) =>
  (nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().match(/[a-z0-9]+/) ?? [''])[0];

/** Destinatário da DANFE ("DESTINATARIO: Nome"); vazio se o campo não existir. */
function destinatarioDanfe(etiqueta: Comando[]) {
  const campo = campos(etiqueta).find((c) => /^DESTINAT[AÁ]RIO:\s*\S/i.test(c.trim()));
  return campo ? campo.replace(/^[^:]*:\s*/, '').trim() : '';
}

export function lerArquivo(texto: string): PedidoMl[] {
  const etiquetas = rotulos(texto);
  if (!etiquetas.length) throw new Error('Nenhuma etiqueta encontrada no arquivo do Mercado Livre.');
  const envios = etiquetas.filter((e) => !eDanfe(e));
  const danfes = new Map<string, Comando[]>();
  for (const e of etiquetas) if (eDanfe(e)) danfes.set(lerDanfe(e).nf, e);
  if (envios.length > 100) throw new Error('Limite de 100 pedidos por arquivo.');
  const pedidos = envios.map((envio) => {
    const dados = lerEnvio(envio);
    const danfe = dados.nf ? danfes.get(dados.nf) ?? null : null;
    if (dados.nf) danfes.delete(dados.nf);
    if (danfe) dados.chave = lerDanfe(danfe).chave;
    return { envio, danfe, dados };
  });
  // Alguns envios (ex.: transportadoras Jet/Imile) vêm sem o campo "NF:". Nesses, a DANFE ligada é a que vem logo
  // depois do envio no arquivo, desde que ainda não tenha par e o primeiro nome do destinatário confira.
  for (const pedido of pedidos) {
    if (pedido.dados.nf) continue;
    const proxima = etiquetas[etiquetas.indexOf(pedido.envio) + 1];
    if (!proxima || !eDanfe(proxima)) continue;
    const { nf, chave } = lerDanfe(proxima);
    if (!nf || danfes.get(nf) !== proxima) continue;
    const nomeEnvio = primeiroNome(pedido.dados.destinatario), nomeDanfe = primeiroNome(destinatarioDanfe(proxima));
    if (nomeEnvio && nomeDanfe && nomeEnvio !== nomeDanfe) continue;
    danfes.delete(nf);
    pedido.danfe = proxima;
    pedido.dados.nf = nf;
    pedido.dados.chave = chave;
  }
  if (danfes.size)
    throw new Error(`${danfes.size} DANFE(s) sem etiqueta de envio correspondente (NF ${[...danfes.keys()].join(', ')}). Confira o arquivo.`);
  return pedidos;
}

// ---------------------------------------------------------------- Controle.pdf

export interface ProdutoMl {
  titulo: string;
  sku: string;
  quantidade: string;
  variacao: string;
}
export interface VendaMl {
  pack: string;
  venda: string;
  envio: string;
  comprador: string;
  produtos: ProdutoMl[];
}
/** Uma página do PDF: largura e os textos com posição [x, y, tamanho, texto] (como o pypdf os entrega no desktop). */
export interface PaginaPdf {
  largura: number;
  altura?: number;
  itens: [x: number, y: number, tamanho: number, texto: string, largura?: number][];
}

/** Vendas do PDF de controle, a partir dos textos de cada página: cada venda começa num código de identificação
 * (coluna da esquerda); os produtos ficam na coluna da direita ("Rótulo: valor"; linha sem rótulo = nome do produto). */
export function vendasDasPaginas(paginas: PaginaPdf[]): VendaMl[] {
  const vendas: VendaMl[] = [];
  for (const pagina of paginas) {
    const meio = pagina.largura * 0.4; // coluna da esquerda x coluna dos produtos
    const esquerda = pagina.itens.filter((p) => p[0] < meio).sort((a, b) => b[1] - a[1]);
    const direita = pagina.itens.filter((p) => p[0] >= meio).sort((a, b) => pyRound(b[1]) - pyRound(a[1]) || a[0] - b[0]);
    const inicios = esquerda.filter((p) => /^[A-Z0-9]{16,40}$/.test(p[3]));
    inicios.forEach((inicio, k) => {
      const topo = inicio[1] + 12;
      const base = k + 1 < inicios.length ? inicios[k + 1][1] + 12 : -1;
      const venda: VendaMl = { pack: '', venda: '', envio: '', comprador: '', produtos: [] };
      for (const [, y, , texto] of esquerda) {
        if (!(base < y && y <= topo)) continue;
        if (texto.startsWith('Pack ID:')) venda.pack = digitos(texto);
        else if (texto.startsWith('Venda:')) venda.venda = digitos(texto);
        else if (texto.startsWith('Envio:')) venda.envio = digitos(texto);
        else if (texto !== inicio[3] && !venda.comprador) venda.comprador = texto;
      }
      const linhas: [number, number, string][] = []; // junta pedaços na mesma linha (SKU: + valor)
      for (const [, y, tamanho, texto] of direita) {
        if (!(base < y && y <= topo)) continue;
        if (linhas.length && Math.abs(linhas[linhas.length - 1][0] - y) < 2) linhas[linhas.length - 1][2] += ' ' + texto;
        else linhas.push([y, tamanho, texto]);
      }
      type Produto = Omit<ProdutoMl, 'variacao'> & { variacao: string[] };
      const produtos: Produto[] = [];
      const novo = () => {
        const p: Produto = { titulo: '', sku: '', quantidade: '', variacao: [] };
        produtos.push(p);
        return p;
      };
      let produto: Produto | null = null;
      for (const [, , texto] of linhas) {
        const rotulo = texto.match(/^([^:]{2,30}):\s*(.*)/);
        if (!rotulo) {
          produto = novo(); // linha sem "Rótulo:" = nome de um novo produto
          produto.titulo = texto;
          continue;
        }
        produto ??= novo();
        const nome = rotulo[1].trim(), valor = rotulo[2].trim();
        if (nome.toUpperCase() === 'SKU') {
          if (produto.sku) produto = novo(); // outro SKU sem o nome antes: é outro produto
          produto.sku = valor;
        } else if (nome.toLowerCase() === 'quantidade') produto.quantidade = digitos(valor);
        else produto.variacao.push(valor);
      }
      venda.produtos = produtos.map((p) => ({ ...p, variacao: p.variacao.join(', ') }));
      vendas.push(venda);
    });
  }
  if (!vendas.length) throw new Error('Nenhuma venda encontrada no PDF de controle do Mercado Livre.');
  return vendas;
}

// Leitor de PDF: pdf.js (Mozilla), copiado em public/vendor (LEIA-ME.txt) e carregado só quando um PDF é aberto.
interface ItemPdf {
  str?: string;
  transform?: number[];
  width?: number;
}
interface Viewport {
  width: number;
  height: number;
  convertToViewportPoint(x: number, y: number): number[];
}
interface Pdfjs {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(opcoes: Record<string, unknown>): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<{
        view: number[];
        getTextContent(): Promise<{ items: ItemPdf[] }>;
        getViewport(o: { scale: number }): Viewport;
        render(o: { canvasContext: unknown; viewport: Viewport; background?: string; intent?: string }): { promise: Promise<void> };
      }>;
    }>;
    destroy(): Promise<void>;
  };
}
const PDFJS = '/vendor/pdfjs-6.5.438';
let carregarPdfjs = async (): Promise<Pdfjs> => {
  const m = (await import(/* @vite-ignore */ `${PDFJS}/pdf.min.js`)) as Pdfjs;
  m.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.js`;
  return m;
};
/** Troca a forma de carregar o pdf.js (testes no Node: os mesmos arquivos, lidos do disco). */
export function usarPdfjs(carregar: () => Promise<Pdfjs>) {
  let pronto: Promise<Pdfjs> | null = null;
  carregarPdfjs = () => (pronto ??= carregar());
}

/** Textos com posição de cada página (a posição é a do início do texto, na página, como no desktop). */
export async function paginasDoPdf(dados: Uint8Array): Promise<PaginaPdf[]> {
  const pdfjs = await carregarPdfjs();
  const tarefa = pdfjs.getDocument({ data: dados.slice(), isEvalSupported: false, verbosity: 0 });
  try {
    const doc = await tarefa.promise;
    const paginas: PaginaPdf[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n);
      const itens: PaginaPdf['itens'] = [];
      for (const item of (await pagina.getTextContent()).items) {
        const texto = (item.str ?? '').trim();
        if (!texto || !item.transform) continue;
        const [, , c, d, x, y] = item.transform;
        itens.push([x, y, Math.hypot(c, d), texto, item.width ?? 0]);
      }
      paginas.push({ largura: pagina.view[2] - pagina.view[0], altura: pagina.view[3] - pagina.view[1], itens });
    }
    return paginas;
  } finally {
    await tarefa.destroy();
  }
}

/** Uma faixa da página `numero` desenhada com `largura` pontos de largura (pdf.js no canvas do navegador): da altura
 * `yTopo` até `yBase`, em coordenadas da página (origem embaixo, como as posições de paginasDoPdf). Preto e branco. */
// `inteira` fica aqui (sem ajudante) ou no ajudante, guardada pela `chave` (com ajudante).
type PaginaDesenhada = { numero: number; largura: number; w: number; h: number; inteira: Gray | null; chave: number; ponto: (y: number) => number };
let abertoPdf: { dados: Uint8Array; doc: { getPage(n: number): Promise<any>; destroy?(): Promise<void> }; tarefa: { destroy(): Promise<void> }; ultima?: PaginaDesenhada } | null = null;

// Ajudante (Web Worker, desenho-worker.ts): os tons de cinza, o recorte e o preto e branco de cada página (a parte
// pesada: ~3/4 do tempo de abrir um PDF de 100 etiquetas) rodam fora da tela, que não trava. Mesmas funções, mesmo
// resultado. Sem Worker (testes no Node) ou se ele falhar, tudo é feito aqui mesmo, como antes.
type Ajudante = { worker: Worker; proximo: number; esperando: Map<number, { ok: (r: RespostaDesenho) => void; erro: (e: Error) => void }> };
let ajudante: Ajudante | null | undefined;
let proximaChave = 1;

function pegarAjudante(): Ajudante | null {
  if (ajudante !== undefined) return ajudante;
  ajudante = null;
  if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
  try {
    const worker = new Worker(new URL('./desenho-worker.ts', import.meta.url), { type: 'module' });
    const a: Ajudante = { worker, proximo: 1, esperando: new Map() };
    worker.onmessage = (e: MessageEvent<RespostaDesenho>) => {
      const espera = a.esperando.get(e.data.id);
      if (!espera) return;
      a.esperando.delete(e.data.id);
      if (e.data.erro) espera.erro(new Error(e.data.erro));
      else espera.ok(e.data);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      abandonarAjudante(new Error(e.message || 'falha no desenho em segundo plano'));
    };
    ajudante = a;
  } catch {
    ajudante = null;
  }
  return ajudante;
}

/** Desliga o ajudante (até recarregar a página): o desenho volta a ser feito aqui. */
function abandonarAjudante(erro: Error) {
  const a = ajudante;
  ajudante = null;
  if (!a) return;
  a.worker.terminate();
  for (const espera of a.esperando.values()) espera.erro(erro);
  a.esperando.clear();
}

type SemId<T> = T extends unknown ? Omit<T, 'id'> : never;
function pedir(a: Ajudante, m: SemId<PedidoDesenho>, transferir: Transferable[] = []) {
  return new Promise<RespostaDesenho>((ok, erro) => {
    const id = a.proximo++;
    a.esperando.set(id, { ok, erro });
    a.worker.postMessage({ ...m, id }, transferir);
  });
}

/** Fecha o PDF que desenharFaixaDaPagina deixou aberto entre uma chamada e outra (chamar ao terminar o lote). */
export async function liberarDesenhos() {
  const a = abertoPdf;
  abertoPdf = null;
  if (ajudante) pedir(ajudante, { tipo: 'liberar' }).catch(() => {});
  if (a) await a.tarefa.destroy();
}

/** Uma faixa da página `numero` desenhada com `largura` pontos de largura (pdf.js no canvas do navegador): da altura
 * `yTopo` até `yBase`, em coordenadas da página (origem embaixo, como as posições de paginasDoPdf). Preto e branco.
 * O PDF fica aberto e a última página desenhada fica guardada: etiquetas seguidas da mesma página (duas lado a lado,
 * ou várias linhas) não reabrem o PDF nem redesenham a página. */
export async function desenharFaixaDaPagina(dados: Uint8Array, numero: number, yTopo: number, yBase: number, largura: number): Promise<Gray> {
  if (abertoPdf && abertoPdf.dados !== dados) await liberarDesenhos();
  if (!abertoPdf) {
    const pdfjs = await carregarPdfjs();
    const tarefa = pdfjs.getDocument({ data: dados.slice(), isEvalSupported: false, verbosity: 0 });
    abertoPdf = { dados, tarefa, doc: await tarefa.promise };
  }
  const aberto = abertoPdf;
  try {
    let d = aberto.ultima;
    if (!d || d.numero !== numero || d.largura !== largura) {
      aberto.ultima = undefined;
      const pagina = await aberto.doc.getPage(numero);
      const vista = pagina.getViewport({ scale: largura / (pagina.view[2] - pagina.view[0]) });
      const w = Math.ceil(vista.width), h = Math.ceil(vista.height);
      const canvas = novoCanvas(w, h);
      const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      // intent 'print': o pdf.js desenha a página de uma vez, sem esperar o navegador entre um pedaço e outro (no modo
      // de tela ele pausa a cada ~15 ms). Medido no PDF real da Central do Vendedor: 3 s -> 0,06-0,16 s por página,
      // com o mesmo desenho ponto a ponto.
      await pagina.render({ canvasContext: ctx, viewport: vista, background: '#fff', intent: 'print' }).promise;
      const ponto = (y: number) => vista.convertToViewportPoint(0, y)[1];
      const a = pegarAjudante();
      let chave = 0;
      if (a) {
        // Os pixels vão para o ajudante sem cópia; ele guarda a página em tons de cinza.
        const rgba = ctx.getImageData(0, 0, w, h).data;
        chave = proximaChave++;
        try {
          await pedir(a, { tipo: 'pagina', chave, w, h, rgba }, [rgba.buffer]);
        } catch (e) {
          abandonarAjudante(e as Error);
          chave = 0;
        }
      }
      d = { numero, largura, w, h, inteira: chave ? null : fromImageData(ctx.getImageData(0, 0, w, h)), chave, ponto };
      aberto.ultima = d;
    }
    const topo = Math.max(0, Math.floor(d.ponto(yTopo)));
    const base = Math.min(d.h, Math.ceil(d.ponto(yBase)));
    if (d.inteira) return threshold(crop(d.inteira, 0, topo, d.w, base), 160);
    try {
      if (!ajudante) throw new Error('ajudante desligado');
      const r = await pedir(ajudante, { tipo: 'faixa', chave: d.chave, topo, base });
      return new Gray(r.w!, r.h!, r.d!);
    } catch (e) {
      // O ajudante falhou depois de receber a página: desliga e redesenha a página aqui, como antes.
      abandonarAjudante(e as Error);
      aberto.ultima = undefined;
      return desenharFaixaDaPagina(dados, numero, yTopo, yBase, largura);
    }
  } catch (e) {
    await liberarDesenhos();
    throw e;
  }
}

export async function lerControlePdf(dados: Uint8Array): Promise<VendaMl[]> {
  let paginas: PaginaPdf[];
  try {
    paginas = await paginasDoPdf(dados);
  } catch (e) {
    throw new Error(`Não foi possível ler o PDF (${(e as Error).message}).`);
  }
  return vendasDasPaginas(paginas);
}

function corresponde(dados: Partial<DadosMl>, venda: VendaMl) {
  if (dados.pack && [venda.pack, venda.venda].includes(dados.pack)) return true;
  if (dados.venda && [venda.venda, venda.pack].includes(dados.venda)) return true;
  // Modelo de 26/11/2026: etiqueta e PDF trazem o número do envio (o mesmo dado do código de barras).
  return !!venda.envio && (venda.envio === dados.envio || venda.envio === dados.rastreio);
}

/** A venda do PDF que corresponde à etiqueta (pelo Pack ID, pelo número da venda ou pelo número do envio). Várias
 * vendas no mesmo envio (mesmo pacote, uma etiqueta só) saem juntas: todos os produtos vão para a etiqueta. */
export function casar(dados: Partial<DadosMl>, vendas: VendaMl[]): VendaMl | null {
  const achadas = vendas.filter((v) => corresponde(dados, v));
  if (achadas.length <= 1) return achadas[0] ?? null;
  return { ...achadas[0], produtos: achadas.flatMap((v) => v.produtos) };
}

/** Mesmo formato do resumo da Shopee: 'SKU | QTD | PRODUTO | VARIAÇÃO' por produto, e o SKU do cabeçalho. */
export function resumoDaVenda(venda: Pick<VendaMl, 'produtos'>): [string, string] {
  const linhas: string[] = [], skus: string[] = [];
  for (const p of venda.produtos) {
    const quantidade = /^[1-9]\d*$/.test(p.quantidade || '') ? p.quantidade : 'NÃO LIDA';
    linhas.push([p.sku || 'NÃO LIDO', quantidade, p.titulo, p.variacao].map((v) => v.split('|').join('/')).join(' | '));
    skus.push(p.sku);
  }
  return [linhas.join('\n'), skus.length && skus.every(Boolean) ? skus.join(' | ') : ''];
}

// ---------------------------------------------------------------- etiqueta 10x15

/** O que não muda com o SKU nem com o resumo: envio e DANFE desenhados (tamanho real, para a prévia, e a 62%, para a
 * etiqueta) e o símbolo da chave de acesso. Desenhar é a parte lenta (texto e códigos): feito uma vez por pedido. */
export interface PecasMl {
  envio: Gray;
  danfe: Gray | null;
  envio62: Gray;
  danfe62: Gray | null;
  chave: Gray | null;
}

export async function prepararPecas(pedido: PedidoMl): Promise<PecasMl> {
  const envio = (await desenhar(pedido.envio)).imagem;
  const envio62 = (await desenhar(pedido.envio, ESCALA)).imagem;
  const danfe = pedido.danfe ? (await desenhar(pedido.danfe)).imagem : null;
  const danfe62 = pedido.danfe ? (await desenhar(pedido.danfe, ESCALA)).imagem : null;
  const chave = pedido.dados.chave ? await simbolo(pedido.dados.chave, 'Code128') : null;
  return { envio, danfe, envio62, danfe62, chave };
}

/** Diminui a fonte até caber; se ainda não couber, corta com '…' (_texto_que_cabe do desktop, em negrito). */
function caber(texto: string, largura: number, tamanho: number, minimo = 14): [string, number] {
  while (tamanho > minimo && larguraTexto(texto, tamanho) > largura) tamanho--;
  while (larguraTexto(texto, tamanho) > largura && texto.length > 4) texto = texto.slice(0, -2) + '…';
  return [texto, tamanho];
}

/** Faixa de 74 pontos de altura a partir de `y0`: SKU e variação (um produto) ou "N ITENS • N UNIDADES" + `verLista`
 * (vários), e a caixa com a quantidade ou o número de itens. Devolve se o pedido tem vários produtos. */
export function desenharFaixa(rolo: Gray, y0: number, resumo: string, sku: string, verLista = 'VER LISTA NA ETIQUETA SEGUINTE'): boolean {
  const linhas = linhasReforco(resumo || (sku ? `${sku} | ? | | ` : ''));
  const caixa = [ROLO[0] - 128, y0, ROLO[0] - 8, y0 + 74] as const;
  let rotulo: string, valor: string;
  if (linhas.length === 1) {
    const [codigo, quantidade, variacao] = linhas[0];
    let [t, tam] = caber(`SKU ${codigo}`, caixa[0] - 24, 32);
    escrever(rolo, t, 12, y0, tam);
    [t, tam] = caber(variacao, caixa[0] - 24, 22);
    escrever(rolo, t, 12, y0 + 40, tam);
    [rotulo, valor] = ['QNT', quantidade];
  } else {
    const [t, tam] = caber(`${linhas.length} ITENS • ${unidadesDe(linhas)}`, caixa[0] - 24, 30);
    escrever(rolo, t, 12, y0, tam);
    escrever(rolo, verLista, 12, y0 + 40, 18);
    [rotulo, valor] = ['ITENS', String(linhas.length)];
  }
  rectangle(rolo, caixa[0], caixa[1], caixa[2], caixa[3], { outline: 0, width: 3 });
  escrever(rolo, rotulo, caixa[0] + 10, caixa[1] + 6, 14);
  const [t, tam] = caber(valor, caixa[2] - caixa[0] - 60, 46);
  escrever(rolo, t, caixa[0] + 54, caixa[1] + 8, tam);
  return linhas.length > 1;
}

/** Etiqueta 10x15: envio em cima, DANFE embaixo (girados), e a faixa com SKU, variação e quantidade (ou "N ITENS •
 * VER LISTA" + etiqueta extra com a lista) e a chave de acesso redesenhada. O texto da faixa sai na mesma altura e
 * com a mesma medida do desktop (escrever / larguraTexto). */
export function compor(pecas: PecasMl, resumo: string, sku = ''): { imagem: Gray; listaExtra: boolean } {
  const blocos = [pecas.envio62, ...(pecas.danfe62 ? [pecas.danfe62] : [])];
  const deitado = new Gray(blocos.reduce((a, b) => a + b.w, 0) + 14 * (blocos.length - 1), Math.max(...blocos.map((b) => b.h)));
  let x = 0;
  blocos.forEach((bloco, k) => {
    paste(deitado, bloco, x, 0);
    x += bloco.w;
    if (k + 1 < blocos.length) {
      for (let y = 0; y < deitado.h; y += 18) line(deitado, x + 7, y, x + 7, y + 8, 0);
      x += 14;
    }
  });
  const emPe = rotate270(deitado); // envio em cima, DANFE embaixo
  if (emPe.w > ROLO[0] || emPe.h > ROLO[1] - 120) throw new Error('Etiqueta do Mercado Livre maior que o esperado; não coube no rolo 10x15.');
  const rolo = new Gray(ROLO[0], ROLO[1]);
  paste(rolo, emPe, Math.floor((ROLO[0] - emPe.w) / 2), 0);
  let y0 = emPe.h + 6;
  line(rolo, 8, y0, ROLO[0] - 8, y0, 0, 2);
  y0 += 8;
  // Faixa: SKU, variação e quantidade (ou resumo de vários itens) + chave de acesso redesenhada.
  const extra = desenharFaixa(rolo, y0, resumo, sku);
  if (pecas.chave) {
    const y = y0 + 84;
    const codigo = escalar(pecas.chave, 2, Math.max(20, ROLO[1] - y - 26));
    escrever(rolo, 'CHAVE DE ACESSO', 12, y, 12);
    paste(rolo, codigo, Math.floor((ROLO[0] - codigo.w) / 2), y + 14);
  }
  return { imagem: threshold(rolo), listaExtra: extra };
}
