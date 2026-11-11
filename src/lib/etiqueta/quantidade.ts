// Resumo de quantidades sem presumir valores ausentes.
import { Gray, crop, drawText, inkBBox, paste, resizeLanczos } from './imagem';

const QTD = /^[1-9][0-9]{0,5}$/;

/** Adiciona a legenda "QNT:" ao recorte original da quantidade (entrada do OCR). */
export function prepararQnt(cell: Gray): Gray {
  const bounds = inkBBox(cell, 128);
  if (!bounds) return cell;
  let digito = crop(cell, ...bounds);
  digito = resizeLanczos(digito, Math.max(1, Math.round((digito.w * 18) / digito.h)), 18);
  const ctx = new Gray(Math.max(160, 95 + digito.w), 50);
  drawText(ctx, 'QNT:', 10, 10, 22);
  paste(ctx, digito, 75, 10);
  return ctx;
}

export function extrairQnt(texto: string) {
  texto = texto.trim();
  if (/^[1-9][0-9]*$/.test(texto)) return texto;
  const m = texto.match(/^QNT\W*([1-9][0-9]*)$/i);
  return m ? m[1] : 'NÃO LIDA';
}

export function destaqueQuantidade(resumo: string | null | undefined) {
  if (resumo == null) return '';
  const linhas = resumo.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const qtds: number[] = [];
  for (const linha of linhas) {
    const c = linha.split('|');
    if (c.length !== 4 || !QTD.test(c[1].trim())) return 'CONFERIR QUANTIDADE';
    qtds.push(parseInt(c[1].trim(), 10));
  }
  if (!qtds.length) return 'CONFERIR QUANTIDADE';
  const total = qtds.reduce((a, b) => a + b, 0);
  if (total === 1) return '';
  return `ATENCAO: ${total} UNIDADES` + (linhas.length > 1 ? ` / ${linhas.length} ITENS` : '');
}
