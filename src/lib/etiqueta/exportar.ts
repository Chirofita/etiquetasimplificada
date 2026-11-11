// Exportação: TXT/ZPL do lote, PDF (uma página por etiqueta, tamanho físico pelo DPI), PNG e download.
import { jsPDF } from 'jspdf';
import { Gray, toImageData } from './imagem';
import { gerarZpl } from './zpl';

export function zplDoLote(imagens: Gray[]) {
  return imagens.map(gerarZpl).join('');
}

export function pdfDoLote(imagens: Gray[], dpi: 203 | 300 | 600 = 203): Blob {
  if (![203, 300, 600].includes(dpi)) throw new Error('Escolha 203, 300 ou 600 DPI.');
  if (!imagens.length) throw new Error('Todas as etiquetas precisam estar prontas.');
  let pdf: jsPDF | null = null;
  for (const im of imagens) {
    const w = (im.w * 72) / dpi, h = (im.h * 72) / dpi;
    const orient = w > h ? 'landscape' : 'portrait';
    if (!pdf) pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: orient, compress: true });
    else pdf.addPage([w, h], orient);
    // PNG sem perda (compressão deflate): os pixels da etiqueta são preservados, sem JPEG.
    const canvas = document.createElement('canvas');
    canvas.width = im.w;
    canvas.height = im.h;
    canvas.getContext('2d')!.putImageData(toImageData(im), 0, 0);
    pdf.addImage(canvas, 'PNG', 0, 0, w, h, undefined, 'FAST');
  }
  pdf!.setProperties({ title: 'Etiquetas simplificadas' });
  return pdf!.output('blob');
}

export function baixar(conteudo: Blob | string, nome: string, tipo = 'text/plain;charset=utf-8') {
  const blob = typeof conteudo === 'string' ? new Blob([conteudo], { type: tipo }) : conteudo;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function semExtensao(nome: string) {
  return nome.replace(/\.[^.]+$/, '');
}
