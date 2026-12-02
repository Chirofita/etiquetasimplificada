// Shopee, modelo "Etiqueta de Envio ZPL + Apenas a Lista de Empacotamento": o TXT traz só as etiquetas de envio (imagem
// Z64, 816 × 1218) e o PDF é o "Checklist de carregamento", com TEXTO de verdade: um bloco por pedido ("ID Pedido
// 261201R1DSVWP9 package 1" e a tabela Produto / Variação / Qnt / SKU), dois blocos por página.
// O PDF não traz o rastreio: o par é feito pelo ID do pedido, que está impresso na etiqueta de envio ("Pedido: ...") e
// é lido da imagem (OCR e letras aprendidas, como no par envio/lista do modelo de sempre).
//
// Este módulo só lê o PDF, desenha a lista de itens e casa os IDs; a montagem da etiqueta 10x15 é a do modelo com a
// declaração (comporDeclaracao): envio girado em cima, a lista no meio e a faixa com SKU, variação e quantidade.
import { Gray, line, threshold } from './imagem';
import { resumoDaDeclaracao, type ItemDeclaracao } from './declaracao';
import type { PaginaPdf } from './mercadolivre';
import { escrever, larguraTexto } from './zpl-render';
import { conferirParFinais, FINAL, type Leitura } from './identificacao';

export interface Checklist {
  /** ID do pedido (AAMMDD + 8 letras/números), como impresso no PDF. */
  id: string;
  pacote: string;
  itens: ItemDeclaracao[];
  pagina: number;
}

const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
const textoDe = (paginas: PaginaPdf[]) => normal(paginas.flatMap((p) => p.itens.map((i) => i[3])).join(' '));

export function eChecklist(paginas: PaginaPdf[]) {
  const texto = textoDe(paginas);
  return texto.includes('CHECKLIST DE CARREGAMENTO') && texto.includes('ID PEDIDO');
}

type Item = PaginaPdf['itens'][number];
const ID_PEDIDO = /\b(\d{6}[0-9A-Z]{8})\b(?:\s+package\s+(\d+))?/i;

/** Pedidos do PDF, na ordem das páginas. Cada bloco começa no cabeçalho "Produto" da tabela. Na página girada do PDF, o
 * x do pdf.js anda ao longo das linhas da tabela e o y ao longo das colunas; os blocos lado a lado se separam pelo y.
 * Bloco sem ID de pedido legível é ignorado (contado em `ignoradas`). */
export function checklistsDasPaginas(paginas: PaginaPdf[]): { pedidos: Checklist[]; ignoradas: number } {
  const pedidos: Checklist[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    const cabecalhos = pagina.itens.filter((i) => normal(i[3]) === 'PRODUTO').sort((a, b) => a[1] - b[1]);
    cabecalhos.forEach((produto, k) => {
      // O bloco vai do início da sua primeira coluna (o "✔", 15 pontos antes de "Produto") até o do bloco seguinte.
      const de = produto[1] - 20, ate = k + 1 < cabecalhos.length ? cabecalhos[k + 1][1] - 20 : Infinity;
      const bloco = pagina.itens.filter((i) => i[1] >= de && i[1] < ate);
      const achado = bloco.some((i) => normal(i[3]) === 'ID PEDIDO') ? bloco.map((i) => i[3].match(ID_PEDIDO)).find(Boolean) : null;
      if (!achado) {
        ignoradas++;
        return;
      }
      // Colunas da tabela: onde começa cada rótulo do cabeçalho (mesmo x do "Produto").
      const cab = bloco.filter((i) => Math.abs(i[0] - produto[0]) < 2);
      const colunaDe = (nome: string) => cab.find((i) => normal(i[3]) === nome)?.[1];
      const inicios: [keyof ItemDeclaracao, number][] = [];
      for (const [campo, nome] of [['descricao', 'PRODUTO'], ['variacao', 'VARIACAO'], ['quantidade', 'QNT'], ['sku', 'SKU']] as const) {
        const y = colunaDe(nome);
        if (y !== undefined) inicios.push([campo, y]);
      }
      const campoDe = (y: number) => inicios.reduce((a, b) => (Math.abs(b[1] - y) < Math.abs(a[1] - y) ? b : a))[0];
      // Linhas da tabela: abaixo do cabeçalho (x maior); cada uma começa num número na primeira coluna (antes de "Produto").
      const corpo = bloco.filter((i) => i[0] > produto[0] + 5);
      const inicioLinha = corpo.filter((i) => /^\d+$/.test(i[3]) && i[1] < produto[1] - 5).sort((a, b) => a[0] - b[0]);
      const itens: ItemDeclaracao[] = inicioLinha.map((ini, j) => {
        const fim = j + 1 < inicioLinha.length ? inicioLinha[j + 1][0] - 1.5 : Infinity;
        const campos: ItemDeclaracao = { sku: '', descricao: '', variacao: '', quantidade: '' };
        const partes = corpo.filter((i) => i[0] >= ini[0] - 1.5 && i[0] < fim && i[1] >= produto[1] - 5).sort((a: Item, b: Item) => a[0] - b[0] || a[1] - b[1]);
        for (const i of partes) {
          const c = campoDe(i[1]);
          campos[c] = campos[c] ? `${campos[c]} ${i[3]}` : i[3];
        }
        return { sku: campos.sku, descricao: campos.descricao, variacao: campos.variacao, quantidade: campos.quantidade.replace(/\D/g, '') };
      });
      pedidos.push({ id: achado[1].toUpperCase(), pacote: achado[2] ?? '', itens, pagina: n + 1 });
    });
  });
  return { pedidos, ignoradas };
}

/** Mesmo resumo da declaração: 'SKU | QTD | PRODUTO | VARIAÇÃO' por item e o SKU do cabeçalho. */
export const resumoDoChecklist = (c: Pick<Checklist, 'itens'>) => resumoDaDeclaracao(c);

// ------------------------------------------------------------------ a lista desenhada (vai no meio da etiqueta)

export const LARGURA_LISTA = 800;
const MARGEM = 12;

function caber(texto: string, largura: number, tamanho: number, minimo = 14): [string, number] {
  while (tamanho > minimo && larguraTexto(texto, tamanho) > largura) tamanho--;
  while (larguraTexto(texto, tamanho) > largura && texto.length > 4) texto = texto.slice(0, -2) + '…';
  return [texto, tamanho];
}

/** Quebra o texto em até `maximo` linhas que cabem em `largura` (a última termina em '…' se faltar espaço). */
function quebrar(texto: string, largura: number, tamanho: number, maximo: number): string[] {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(/\s+/).filter(Boolean)) {
    const tentativa = atual ? `${atual} ${palavra}` : palavra;
    if (!atual || larguraTexto(tentativa, tamanho) <= largura) atual = tentativa;
    else {
      linhas.push(atual);
      atual = palavra;
    }
  }
  if (atual) linhas.push(atual);
  if (linhas.length > maximo) {
    const corte = linhas.slice(0, maximo);
    corte[maximo - 1] = caber(corte[maximo - 1] + '…', largura, tamanho, tamanho)[0];
    return corte;
  }
  return linhas;
}

/** A lista do pedido (título, produtos, variação, quantidade e SKU), desenhada em preto e branco. */
export function desenharLista(c: Pick<Checklist, 'id' | 'itens'>): Gray {
  const largura = LARGURA_LISTA - 2 * MARGEM;
  // Poucos itens: fonte maior (a lista ocupa o miolo da etiqueta, ~550 pontos); com muitos, a montagem reduz o conjunto.
  const [fonteNome, fonteDados] = c.itens.length <= 2 ? [30, 40] : c.itens.length <= 4 ? [26, 32] : [24, 30];
  const blocos: { linhas: [string, number][] }[] = c.itens.map((i) => ({
    linhas: [
      ...quebrar(i.descricao || 'PRODUTO NÃO LIDO', largura, fonteNome, 2).map((t): [string, number] => [t, fonteNome]),
      [`${i.variacao ? `${i.variacao}   ` : ''}QNT ${/^[1-9]\d*$/.test(i.quantidade) ? i.quantidade : '?'}   SKU ${i.sku || 'NÃO LIDO'}`, fonteDados],
    ],
  }));
  if (!blocos.length) blocos.push({ linhas: [['NENHUM ITEM LIDO NA LISTA — CONFIRA O PDF', 24]] });
  const alturaBloco = (b: { linhas: [string, number][] }) => b.linhas.reduce((a, [, t]) => a + t + 8, 0) + 14;
  const topo = 40;
  const h = topo + blocos.reduce((a, b) => a + alturaBloco(b), 0) + 6;
  const im = new Gray(LARGURA_LISTA, h);
  escrever(im, `LISTA DE EMPACOTAMENTO • PEDIDO ${c.id}`, MARGEM, 4, 24);
  line(im, MARGEM, topo - 6, LARGURA_LISTA - MARGEM, topo - 6, 0, 2);
  let y = topo;
  for (const b of blocos) {
    for (const [texto, tamanho] of b.linhas) {
      const [t, tam] = caber(texto, largura, tamanho);
      escrever(im, t, MARGEM, y, tam);
      y += tamanho + 8;
    }
    y += 6;
    line(im, MARGEM, y, LARGURA_LISTA - MARGEM, y, 0, 1);
    y += 8;
  }
  return threshold(im);
}

// ------------------------------------------------------------------ par pelo ID do pedido

/** Leitura exata do final do ID de um pedido do checklist, no formato das leituras da etiqueta. */
const leituraExata = (id: string): Leitura => ({ final: [...id.slice(-FINAL)].map((c) => new Set([c])), porDesenhos: false });

export interface Candidato {
  indice: number;
  situacao: string;
}

/** Procura o pedido do checklist da etiqueta de envio. `idLido` é o ID inteiro lido (OCR ou letras), se houver; `leituras`
 * são as leituras do final do ID da imagem. Igualdade do ID inteiro vale 'confirmado'; senão, vale a regra dos FINAL
 * últimos caracteres do par envio/lista, e só se EXATAMENTE UM pedido do checklist for compatível (empate = não liga). */
export function acharPedido(idLido: string, leituras: Leitura[], pedidos: Pick<Checklist, 'id'>[], usados: Set<number> = new Set()): Candidato | null {
  const livres = pedidos.map((p, indice) => ({ p, indice })).filter(({ indice }) => !usados.has(indice));
  const exatos = idLido ? livres.filter(({ p }) => p.id === idLido) : [];
  if (exatos.length === 1) return { indice: exatos[0].indice, situacao: 'confirmado' };
  if (exatos.length > 1) return null;
  const compativeis = livres
    .map(({ p, indice }) => ({ indice, situacao: conferirParFinais(leituras, [leituraExata(p.id)]) }))
    .filter((c) => c.situacao === 'confirmado' || c.situacao === 'provavel');
  const confirmados = compativeis.filter((c) => c.situacao === 'confirmado');
  if (confirmados.length === 1) return confirmados[0];
  if (!confirmados.length && compativeis.length === 1) return compativeis[0];
  return null;
}
