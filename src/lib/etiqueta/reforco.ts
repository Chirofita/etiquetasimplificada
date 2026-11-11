// Reforço para conferência no espaço abaixo da tabela, sem reescrever a declaração original.
import { Gray, crop, drawText, line, minMax, paste, rectangle, textLength, threshold } from './imagem';

type Linha = [codigo: string, quantidade: string, variacao: string];

export function linhasReforco(resumo: string, sku = ''): Linha[] {
  const rows: Linha[] = [];
  for (const l of (resumo || '').split(/\r?\n/)) {
    if (!l.trim()) continue;
    const parts = l.split('|').map((v) => v.trim());
    if (parts.length !== 4) {
      // Fora do formato SKU | QTD | PRODUTO | VARIAÇÃO: a linha nunca é descartada em silêncio.
      rows.push([parts[0] || 'CONFERIR SKU', '?', 'CONFERIR LINHA']);
      continue;
    }
    const [code, qty, , variation] = parts;
    rows.push([code || 'CONFERIR SKU', /^[1-9][0-9]{0,5}$/.test(qty) ? qty : '?', variation || 'CONFERIR VARIAÇÃO']);
  }
  if (!rows.length)
    sku.split('|').map((v) => v.trim()).filter(Boolean).forEach((v) => rows.push([v, '?', 'CONFERIR VARIAÇÃO']));
  return rows.length ? rows : [['CONFERIR SKU', '?', 'CONFERIR VARIAÇÃO']];
}

/** Quebra mantendo todos os caracteres, inclusive SKUs longos sem espaços. */
export function quebrar(texto: string, tamanho: number, negrito: boolean, largura: number) {
  const linhas: string[] = [];
  let atual = '';
  for (const palavra of texto.split(/\s+/).filter(Boolean)) {
    const cand = (atual + ' ' + palavra).trim();
    if (textLength(cand, tamanho, negrito) <= largura) {
      atual = cand;
      continue;
    }
    if (atual) {
      linhas.push(atual);
      atual = '';
    }
    for (const ch of palavra) {
      if (atual && textLength(atual + ch, tamanho, negrito) > largura) {
        linhas.push(atual);
        atual = '';
      }
      atual += ch;
    }
  }
  if (atual) linhas.push(atual);
  return linhas;
}

export function criarReforco(resumo: string, sku: string, largura: number): Gray {
  const rows = linhasReforco(resumo, sku);
  const larguraTexto = largura - 260;
  const layouts = rows.map(([code, qty, variation]) => {
    let size = 44;
    while (size > 26 && textLength('SKU ' + code, size, true) > larguraTexto) size -= 2;
    const codes = quebrar('SKU ' + code, size, true, larguraTexto);
    const variants = quebrar('VARIAÇÃO: ' + variation, 28, true, larguraTexto);
    const altura = Math.max(165, codes.length * (size + 6) + variants.length * 36 + 30);
    return { codes, variants, qty, size, altura };
  });
  const altura = 76 + layouts.reduce((a, r) => a + r.altura, 0) + 92;
  const p = new Gray(largura, altura);
  drawText(p, 'REFORÇO PARA CONFERÊNCIA', 12, 8, 32, true);
  line(p, 12, 58, largura - 12, 58, 0, 2);
  let y = 76;
  for (const r of layouts) {
    rectangle(p, 16, y + 24, 51, y + 59, { outline: 0, width: 3 });
    let ty = y + 14;
    for (const l of r.codes) {
      drawText(p, l, 77, ty, r.size, true);
      ty += r.size + 6;
    }
    ty += 12;
    for (const l of r.variants) {
      drawText(p, l, 77, ty, 28, true);
      ty += 36;
    }
    const x = largura - 156;
    rectangle(p, x, y + 6, largura - 12, y + 150, { outline: 0, width: 3 });
    drawText(p, 'QNT', x + 30, y + 18, 30, true);
    let qs = 72;
    while (qs > 20 && textLength(r.qty, qs, true) > 120) qs -= 2;
    const qw = textLength(r.qty, qs, true);
    drawText(p, r.qty, x + (144 - qw) / 2, y + 64, qs, true);
    y += r.altura;
    line(p, 12, y - 4, largura - 12, y - 4, 0, 1);
  }
  const total = rows.some((r) => r[1] === '?') ? null : rows.reduce((a, r) => a + parseInt(r[1], 10), 0);
  const titulo = total === null ? 'TOTAL A CONFERIR' : `TOTAL: ${total} ` + (total === 1 ? 'UNIDADE' : 'UNIDADES');
  drawText(p, titulo, 12, y + 16, 32, true);
  drawText(p, 'Marque após conferir o produto.', 12, y + 60, 20);
  return threshold(p);
}

export function acrescentarReforco(im: Gray, resumo: string, sku: string, x: number, y: number, largura: number) {
  const painel = criarReforco(resumo, sku, largura);
  if (y + painel.h > im.h - 24) {
    const necessaria = y + painel.h + 24;
    throw new Error(`O reforço não cabe abaixo da tabela. Aumente a altura para pelo menos ${necessaria} pontos ou use o formato vertical. A tabela original foi preservada.`);
  }
  const area = minMax(crop(im, x, y, x + largura, y + painel.h));
  if (area[0] !== 255 || area[1] !== 255) throw new Error('A área do reforço contém informações originais; nada foi sobrescrito.');
  paste(im, painel, x, y);
}
