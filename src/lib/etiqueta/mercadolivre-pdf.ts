// Mercado Livre, arquivo PDF "etiqueta 10x15 + folha de resumo" (o PDF que o Mercado Livre gera para impressão):
//  - uma página de 100 × 190 mm por pedido: a faixa de recorte (unidades e produto) em cima e a etiqueta de envio 10 × 15
//    embaixo, com o número do Envio e a "NF: <número>" impressos (texto de verdade);
//  - no fim, páginas A4 "Identificação / Produtos": uma linha por envio (código, número do Envio, nome) e, ao lado,
//    cada produto com SKU, quantidade, cor, tamanho. Pedidos com várias unidades ("Prepare o pacote conforme a folha de
//    resumo") só têm os produtos aí.
// O par é exato pelo número do Envio, nos dois lados. Não há OCR, código de barras nem DANFE: tudo vem do texto do PDF.
import { Gray, crop, paste } from './imagem';
import type { Checklist } from './checklist';
import type { ItemDeclaracao } from './declaracao';
import { desenharFaixaDaPagina, type PaginaPdf } from './mercadolivre';

type Item = PaginaPdf['itens'][number];
const normal = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** Altura da etiqueta de envio 10 × 15 dentro da página (150 mm em pontos): o resto de cima é a faixa de recorte. */
const ALTURA_ETIQUETA = (150 / 25.4) * 72;
const LARGURA = 816, ALTURA = 1218, MARGEM_TOPO = 36;
/** Largura da página das etiquetas (100 mm em pontos). */
const PAGINA_LARGURA = (100 / 25.4) * 72;

const ehEtiqueta = (p: PaginaPdf) => p.itens.some((i) => normal(i[3]).startsWith('RECORTE ESSA PARTE')) && p.itens.some((i) => i[3] === 'Envio:');
const ehResumo = (p: PaginaPdf) => p.itens.some((i) => /^IDENTIFI+CACAO$/.test(normal(i[3]))) && p.itens.some((i) => normal(i[3]) === 'PRODUTOS');

/** O PDF é o do Mercado Livre (etiquetas 10 × 15 + folha de resumo com os produtos). */
export function eMercadoLivrePdf(paginas: PaginaPdf[]) {
  return paginas.some(ehEtiqueta) && paginas.some(ehResumo);
}

export interface EtiquetaMlPdf {
  envio: string;
  nf: string;
  unidades: number;
  pagina: number; // 1 = primeira
}
export interface ProdutoMlPdf {
  sku: string;
  quantidade: string;
  /** Cor, desenho do tecido e tamanho, só os valores ("Jeans | Tam 36"). */
  variacao: string;
}
export interface LinhaResumoMl {
  envio: string;
  destinatario: string;
  produtos: ProdutoMlPdf[];
}

const linhaDe = (itens: Item[], y: number, tolerancia = 1.5) => itens.filter((i) => Math.abs(i[1] - y) <= tolerancia).sort((a, b) => a[0] - b[0]);

/** Etiquetas do PDF, na ordem das páginas. Página sem número de Envio legível é contada em `ignoradas`. */
export function etiquetasDasPaginas(paginas: PaginaPdf[]): { etiquetas: EtiquetaMlPdf[]; ignoradas: number } {
  const etiquetas: EtiquetaMlPdf[] = [];
  let ignoradas = 0;
  paginas.forEach((pagina, n) => {
    if (!ehEtiqueta(pagina)) return;
    const rotulo = pagina.itens.find((i) => i[3] === 'Envio:')!;
    // O número vem partido em pedaços de fontes diferentes (negrito nos últimos dígitos): juntam-se os da mesma linha.
    const envio = linhaDe(pagina.itens, rotulo[1]).filter((i) => i !== rotulo && i[0] < pagina.largura / 2).map((i) => i[3]).join('').replace(/\D/g, '');
    const nf = pagina.itens.map((i) => /^NF:\s*(\d+)$/.exec(i[3].trim())?.[1]).find(Boolean) ?? '';
    const grande = pagina.itens.filter((i) => i[2] > 20 && /^\d+$/.test(i[3]) && i[1] > (pagina.altura ?? 0) * 0.75).sort((a, b) => b[2] - a[2])[0];
    if (!/^\d{8,}$/.test(envio)) {
      ignoradas++;
      return;
    }
    etiquetas.push({ envio, nf, unidades: grande ? Number(grande[3]) : 0, pagina: n + 1 });
  });
  return { etiquetas, ignoradas };
}

const ORDEM_ATRIBUTOS = ['COR', 'DESENHO DO TECIDO', 'TAMANHO'];

/** Uma linha por envio nas folhas de resumo: o código (26 letras e números) abre a linha; o Envio e o nome ficam embaixo
 * dele, na coluna da esquerda; os produtos, na da direita. Cada produto começa no título (fonte maior). */
export function resumoDasPaginas(paginas: PaginaPdf[]): LinhaResumoMl[] {
  const linhas: LinhaResumoMl[] = [];
  for (const pagina of paginas) {
    if (!ehResumo(pagina)) continue;
    const xDireita = (pagina.itens.find((i) => normal(i[3]) === 'PRODUTOS')?.[0] ?? pagina.largura / 2) - 6;
    const ancoras = pagina.itens.filter((i) => i[0] < xDireita && /^[A-Z0-9]{26}$/.test(i[3].trim())).sort((a, b) => b[1] - a[1]);
    ancoras.forEach((ancora, k) => {
      const abaixo = ancoras[k + 1]?.[1] ?? -Infinity;
      const dela = pagina.itens.filter((i) => i[1] <= ancora[1] + 3 && i[1] > abaixo + 3);
      const esquerda = dela.filter((i) => i[0] < xDireita).sort((a, b) => b[1] - a[1]);
      const envio = esquerda.map((i) => /^Envio:\s*(\d+)$/.exec(i[3].trim())?.[1]).find(Boolean) ?? '';
      const destinatario = esquerda.filter((i) => i[1] < ancora[1] - 15 && !/^Envio:/.test(i[3])).map((i) => i[3]).join(' ').trim();
      const direita = dela.filter((i) => i[0] >= xDireita).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      // Agrupa por linha impressa (mesmo y) e separa os produtos a cada título (fonte maior que a dos atributos).
      const impressas: Item[][] = [];
      for (const i of direita) {
        const ultima = impressas[impressas.length - 1];
        if (ultima && Math.abs(ultima[0][1] - i[1]) <= 1.5) ultima.push(i);
        else impressas.push([i]);
      }
      const tamanhoAtributo = Math.min(...impressas.map((l) => l[0][2]));
      const produtos: ProdutoMlPdf[] = [];
      let atual: { sku: string; quantidade: string; atributos: Map<string, string> } | null = null;
      let naLinhaDoTitulo = false;
      for (const l of impressas) {
        const texto = l.map((i) => i[3]).join(' ').replace(/\s+/g, ' ').trim();
        const titulo = l[0][2] > tamanhoAtributo + 0.4;
        if (titulo) {
          if (!atual || !naLinhaDoTitulo) {
            if (atual) produtos.push(finalizar(atual));
            atual = { sku: '', quantidade: '', atributos: new Map() };
          }
          naLinhaDoTitulo = true;
          continue;
        }
        naLinhaDoTitulo = false;
        atual ??= { sku: '', quantidade: '', atributos: new Map() };
        const m = /^([^:]+):\s*(.*)$/.exec(texto);
        if (!m) continue;
        const chave = normal(m[1]).trim(), valor = m[2].trim();
        if (chave === 'SKU') atual.sku = valor;
        else if (chave === 'QUANTIDADE') atual.quantidade = valor;
        else atual.atributos.set(chave, valor);
      }
      if (atual) produtos.push(finalizar(atual));
      linhas.push({ envio, destinatario, produtos });
    });
  }
  return linhas;

  function finalizar(p: { sku: string; quantidade: string; atributos: Map<string, string> }): ProdutoMlPdf {
    const chaves = [...p.atributos.keys()].sort((a, b) => {
      const ia = ORDEM_ATRIBUTOS.indexOf(a), ib = ORDEM_ATRIBUTOS.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const partes = chaves.map((c) => (c === 'TAMANHO' ? `Tam ${p.atributos.get(c)}` : p.atributos.get(c)!));
    return { sku: p.sku, quantidade: p.quantidade, variacao: partes.join(' | ') };
  }
}

export interface ParMlPdf {
  etiqueta: EtiquetaMlPdf;
  dados: Checklist;
}

/** Liga cada etiqueta à linha do resumo com o mesmo Envio. Produto sem SKU (há anúncios sem) sai como "SEM SKU": o
 * título não cabe na tabela da etiqueta e o tamanho e a cor continuam na coluna Variação. */
export function parear(etiquetas: EtiquetaMlPdf[], resumo: LinhaResumoMl[]) {
  const porEnvio = new Map(resumo.map((l) => [l.envio, l]));
  const pares: ParMlPdf[] = [];
  const semResumo: string[] = [];
  const semProduto: string[] = [];
  const quantidadeDiferente: string[] = [];
  for (const etiqueta of etiquetas) {
    const linha = porEnvio.get(etiqueta.envio);
    if (!linha) {
      semResumo.push(etiqueta.envio);
      continue;
    }
    if (!linha.produtos.length) {
      semProduto.push(etiqueta.envio);
      continue;
    }
    const itens: ItemDeclaracao[] = linha.produtos.map((p) => ({ sku: p.sku || 'SEM SKU', descricao: '', variacao: p.variacao, quantidade: p.quantidade }));
    const total = linha.produtos.reduce((s, p) => s + (/^\d+$/.test(p.quantidade) ? Number(p.quantidade) : 0), 0);
    if (etiqueta.unidades && total !== etiqueta.unidades) quantidadeDiferente.push(etiqueta.envio);
    pares.push({ etiqueta, dados: { id: etiqueta.envio, pacote: '', itens, pagina: etiqueta.pagina, rastreio: etiqueta.envio, destinatario: linha.destinatario } });
  }
  const usados = new Set(etiquetas.map((e) => e.envio));
  const resumoSemEtiqueta = resumo.filter((l) => l.envio && !usados.has(l.envio)).map((l) => l.envio);
  return { pares, semResumo, semProduto, quantidadeDiferente, resumoSemEtiqueta };
}

/** Desenha a etiqueta 10 × 15 da página na tela das etiquetas da Shopee (816 × 1218, com a margem de cima onde o layout
 * vertical coloca o SKU): a página inteira é desenhada com 816 pontos de largura e a faixa de recorte fica de fora. */
export async function desenharEtiquetaMl(pdf: Uint8Array, e: EtiquetaMlPdf): Promise<Gray> {
  // A etiqueta inteira (com o "R" de baixo) tem de caber abaixo da margem de cima: sai uns 3% menor que a largura da tela.
  const largura = Math.floor(((ALTURA - MARGEM_TOPO) * PAGINA_LARGURA) / ALTURA_ETIQUETA);
  const faixa = await desenharFaixaDaPagina(pdf, e.pagina, ALTURA_ETIQUETA, 0, largura);
  const util = crop(faixa, 0, 0, Math.min(faixa.w, LARGURA), Math.min(faixa.h, ALTURA - MARGEM_TOPO));
  const tela = new Gray(LARGURA, ALTURA);
  tela.d.fill(255);
  paste(tela, util, Math.floor((LARGURA - util.w) / 2), MARGEM_TOPO);
  return tela;
}
