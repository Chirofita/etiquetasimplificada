// Leitura dos dados de controle (ID, destinatário, produtos) e o resumo exportado com as etiquetas.
import { Gray, crop, inkBBox, rotate270 } from './imagem';
import * as layout from './layout';
import { ampliar, ocr } from './ocr';
import { aprenderId, conferirParFinais, extrairId, leiturasDoLado, lerPorLetras, linhasDoId, normalizarId, textoDoFinal } from './identificacao';
import { destaqueQuantidade, extrairQnt, prepararQnt } from './quantidade';
import { sha256Hex } from './identidade';
import * as letras from './letras';

export interface Controle {
  pedido: string;
  destinatario: string;
  resumo: string; // SKU | QTD | PRODUTO | VARIAÇÃO, uma linha por produto
  aviso: string;
  /** Campos que a trava tirou do reforço (pendência "reforço travado"); ver trava.ts. */
  travados?: string[];
  /** Estado do par envio/lista (confirmado, provavel, diferente, nao_confirmado); ausente = não conferido. */
  par?: string;
  /** A pessoa comparou o ID impresso e clicou em Conferido (F2). */
  parConferido?: boolean;
  /** Loja do pedido (ausente = Shopee). Vai junto para o histórico, para reexportar igual. */
  loja?: 'shopee' | 'tiktok' | 'mercadolivre';
  /** TikTok e Mercado Livre: os produtos não couberam no painel/faixa e sai uma etiqueta a mais com a lista. */
  listaExtra?: boolean;
  /** TikTok (PDF): os dados vêm do texto do PDF, sem leitura de imagem; não há o que travar nem aprender. */
  exato?: boolean;
  /** A etiqueta foi montada girada para o rolo 10×15 (a numeração vai no canto de quem lê). */
  girada?: boolean;
}

export const limpar = (t: string) => (t || '').split(/\s+/).filter(Boolean).join(' ');

/** Lê o SKU na coluna SKU da tabela (lista já girada). Devolve "SKU1 | SKU2". */
export async function lerSku(horizontal: Gray): Promise<string> {
  const seps = layout.separadores(horizontal);
  if (!seps.length) throw new Error('Não foi possível localizar a coluna SKU neste layout.');
  const [esq, dir] = layout.COLUNA_SKU;
  const col = crop(horizontal, esq, seps[0] + 1, dir, seps[seps.length - 1]);
  // Apaga as linhas internas da tabela para o OCR ler só o texto.
  for (const y of seps.slice(1, -1)) {
    const yy = y - seps[0] - 1;
    for (let x = 0; x < col.w; x++) col.set(x, yy, 255);
  }
  if (!inkBBox(col, 128)) throw new Error('A coluna SKU está vazia neste pedido (sem SKU cadastrado?). Digite o SKU no campo e clique em Atualizar prévia.');
  const { texto } = await ocr(ampliar(col, 3), 'bloco');
  const valores = texto.split(/\r?\n/).map((v) => v.trim()).filter(Boolean);
  if (!valores.length) throw new Error('O OCR não encontrou o SKU. Digite o valor no campo SKU.');
  return valores.join(' | ');
}

async function idDoDocumento(recorte: Gray, documento: Gray, linha: Gray | null = null) {
  const direto = normalizarId((await ocr(ampliar(recorte, 2), 'id')).texto);
  if (direto) return direto;
  // As letras do ID, aprendidas de IDs já lidos, leem de forma exata — e na hora, sem outro OCR (como no desktop).
  const porLetras = lerPorLetras(linha);
  if (porLetras) return porLetras;
  // Reserva: página inteira, procurando a legenda "Pedido" / "ID do pedido".
  const { linhas } = await ocr(ampliar(documento, 1, 10), 'pagina');
  return extrairId(linhas);
}

export async function lerControle(envio: Gray, lista: Gray, sku = ''): Promise<Controle> {
  const tabela = rotate270(lista);
  if (envio.w !== layout.TAMANHO[0] || envio.h !== layout.TAMANHO[1] || tabela.w !== layout.TAMANHO_LISTA_GIRADA[0])
    throw new Error('Layout não reconhecido para relatório.');
  const linhas = layout.agrupar(layout.separadores(tabela));
  if (linhas.length < 2) throw new Error('Tabela não localizada para relatório.');

  const destinatarioP = ocr(ampliar(crop(envio, ...layout.RECORTE_DESTINATARIO), 3), 'bloco');
  const linhasId = linhasDoId(envio, tabela);
  const idEnvioP = idDoDocumento(crop(envio, ...layout.RECORTE_ID_ENVIO), envio, linhasId[0]);
  const idListaP = idDoDocumento(crop(tabela, ...layout.RECORTE_ID_LISTA), tabela, linhasId[1]);
  const celulasP: Promise<string>[] = [];
  const recortes: Gray[] = []; // as células originais (sem ampliar): o dicionário de letras lê estas
  for (let i = 0; i + 1 < linhas.length; i++) {
    const top = linhas[i], bottom = linhas[i + 1];
    for (const coluna of layout.COLUNAS) {
      const original = crop(tabela, coluna[0], top + 2, coluna[1], bottom - 1);
      recortes.push(original);
      const cel = coluna === layout.COLUNA_QNT ? prepararQnt(original) : original;
      celulasP.push(inkBBox(cel, 160) ? ocr(ampliar(cel, 3), 'bloco').then((r) => r.texto) : Promise.resolve(''));
    }
  }
  const [destinatario, idEnvio, idLista, celulas] = await Promise.all([
    destinatarioP.then((r) => r.texto),
    idEnvioP.catch(() => ''),
    idListaP.catch(() => ''),
    Promise.all(celulasP),
  ]);

  const rows: { produto: string; variacao: string; quantidade: string; sku: string }[] = [];
  const incompletos: string[] = [];
  const dicionario = letras.padrao();
  // Texto exato da célula (letras aprendidas + OCR), ou null se alguma linha ficou sem leitura (como no desktop).
  const celula = (k: number) => dicionario.lerCelula(recortes[k], (celulas[k] || '').split(/\r?\n/));
  for (let i = 0; i < celulas.length; i += 4) {
    const [produtoOcr, variacaoOcr, qtd, skuOcr] = celulas.slice(i, i + 4).map(limpar);
    if (!produtoOcr && !variacaoOcr && !qtd && !skuOcr) continue; // linha vazia entre separadores
    const numero = rows.length + 1;
    const produto = celula(i) ?? produtoOcr; // nome longo: o OCR basta para o resumo
    let variacao = celula(i + 1);
    if (variacao === null) {
      // O OCR descarta textos curtos ("GG") e o dicionário ainda não conhece alguma letra: avisa.
      variacao = `${variacaoOcr} [CONFERIR]`.trim();
      incompletos.push(`variação do produto ${numero}`);
    }
    // Os números da coluna Qnt também aprendem: OCR e desenho concordando somam +1 (a trava da quantidade libera).
    const qtdLida = extrairQnt(qtd);
    if (/^\d+$/.test(qtdLida)) dicionario.lerCelula(recortes[i + 2], [qtdLida]);
    let rowSku = celula(i + 3);
    if (rowSku === null) {
      rowSku = '';
      incompletos.push(`SKU do produto ${numero}`);
    }
    rows.push({
      produto: produto.replace(/\|/g, '/'),
      variacao: variacao.replace(/\|/g, '/'),
      quantidade: extrairQnt(qtd),
      sku: (rowSku || 'NÃO LIDO').replace(/\|/g, '/'),
    });
  }
  dicionario.salvar();
  const impressos = sku.split('|').map((v) => v.trim()).filter(Boolean);
  if (impressos.length === rows.length) rows.forEach((r, i) => (r.sku = impressos[i]));

  const avisos: string[] = [];
  if (incompletos.length) avisos.push(`O OCR leu só parte de: ${incompletos.join(', ')}. Confira na aba Lista original.`);
  // O ID só confirma que envio e lista são do mesmo pedido, pelos últimos caracteres (como no desktop). Envio e lista
  // com o mesmo ID lido ensinam as letras do ID.
  aprenderId(linhasId, [idEnvio, idLista]);
  const ladoEnvio = leiturasDoLado(idEnvio, linhasId[0]), ladoLista = leiturasDoLado(idLista, linhasId[1]);
  const par = conferirParFinais(ladoEnvio, ladoLista);
  const finais = [ladoEnvio, ladoLista].map((lado) => [...new Set(lado.map((l) => textoDoFinal(l.final)))].sort().join(' / ') || 'não lido');
  let pedido = idEnvio;
  if (!pedido && idLista) {
    pedido = idLista;
    avisos.push('ID lido na lista; não foi possível confirmar a leitura no envio.');
  }
  if (par === 'nao_confirmado')
    avisos.push(`Par envio/lista não confirmado: final do ID no envio ${finais[0]}, na lista ${finais[1]}. Confira o ID impresso na declaração e clique em Conferido (F2).`);
  else if (par === 'provavel')
    avisos.push(`Par envio/lista não confirmado: o final do ID difere só por letras parecidas (envio ${finais[0]}, lista ${finais[1]}). Confira o ID impresso na declaração e clique em Conferido (F2).`);
  if (!pedido || !limpar(destinatario) || rows.some((r) => r.quantidade === 'NÃO LIDA' || r.sku === 'NÃO LIDO'))
    avisos.push('Há campos não reconhecidos; você pode corrigir os dados de controle.');
  if (par === 'diferente')
    avisos.push(`ID lido no envio (${idEnvio || 'NÃO LIDO'}) difere da lista (${idLista || 'NÃO LIDO'}). Confira se a lista é deste envio.`);
  return {
    pedido,
    destinatario: limpar(destinatario),
    resumo: rows.map((r) => `${r.sku} | ${r.quantidade} | ${r.produto} | ${r.variacao}`).join('\n'),
    aviso: avisos.join(' '),
    par,
  };
}

/** Preenche com o SKU do cabeçalho as linhas "NÃO LIDO" do resumo, se a quantidade de SKUs bater. */
export function aplicarSku(resumo: string, sku: string) {
  const impressos = (sku || '').split('|').map((v) => v.trim()).filter(Boolean);
  const rows = (resumo || '').split(/\r?\n/).filter((l) => l.trim());
  if (!impressos.length || impressos.length !== rows.length) return resumo;
  return rows
    .map((linha, i) => {
      const p = linha.split('|').map((v) => v.trim());
      if (p.length !== 4) return linha;
      if (p[0] === 'NÃO LIDO') p[0] = impressos[i].replace(/\|/g, '/');
      return p.join(' | ');
    })
    .join('\n');
}

export interface ItemResumo {
  numero: number;
  sku: string;
  controle?: Controle | null;
}

/** Texto do resumo.txt: pedido, destinatário, produtos e observações de cada etiqueta exportada. */
export async function montarResumo(items: ItemResumo[], arquivoExportado: string, conteudo: BufferSource | string, origem: string) {
  const agora = new Date();
  const p2 = (n: number) => String(n).padStart(2, '0');
  const registro = `${agora.getFullYear()}${p2(agora.getMonth() + 1)}${p2(agora.getDate())}-${p2(agora.getHours())}${p2(agora.getMinutes())}${p2(agora.getSeconds())}-${crypto.randomUUID().slice(0, 8)}`;
  const digest = await sha256Hex(conteudo);
  const partes = [
    `RESUMO DAS ETIQUETAS EXPORTADAS\nRegistro: ${registro}\nData: ${agora.toLocaleString('pt-BR')}\n` +
      `Origem: ${origem}\nArquivo exportado: ${arquivoExportado}\nSHA-256: ${digest}\n` +
      `Etiquetas: ${items.length}\nStatus: EXPORTADO PARA IMPRESSÃO (impressão física não confirmada)\n` +
      'Dados lidos por OCR, com eventuais correções do usuário.\n\n',
  ];
  let semId = 0;
  items.forEach((item, i) => {
    const d = item.controle || ({} as Partial<Controle>);
    const pedido = limpar(d.pedido || '') || 'NÃO LIDO';
    if (pedido === 'NÃO LIDO') semId++;
    const nome = limpar(d.destinatario || '') || 'NÃO LIDO';
    partes.push(
      `ETIQUETA ${String(i + 1).padStart(3, '0')} | Pedido: ${pedido} | Destinatário: ${nome}\nPosição no original: ${item.numero}\n` +
        `SKU no cabeçalho da etiqueta: ${limpar(item.sku)}\nSKU | QTD | PRODUTO | VARIAÇÃO\n${d.resumo || 'NÃO LIDO'}\n`,
    );
    const alerta = destaqueQuantidade(d.resumo || '');
    if (alerta) partes.push(`Destaque de quantidade: ${alerta}\n`);
    if (d.aviso) partes.push(`Observação: ${d.aviso}\n`);
    partes.push('\n');
  });
  if (semId) partes.push(`ATENÇÃO: ${semId} etiqueta(s) sem ID do pedido. Confira em Dados de controle.\n`);
  return partes.join('');
}
