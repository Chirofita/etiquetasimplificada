// Leitura exata da lista por letras aprendidas — tradução fiel de src/letras.py do programa de desktop.
//
// A lista sai sempre com a mesma fonte e o mesmo tamanho: cada letra é o mesmo desenho, pixel a pixel, em todas as
// etiquetas. Depois de ver uma letra, o programa a reconhece com certeza, sem depender do OCR (que descarta textos
// curtos e troca letras). Uma letra é identificada pelo desenho recortado e pela altura em relação à linha de base.
// A chave é a MESMA do desktop (bits empacotados como o modo '1' do Pillow), então o letras.json aprendido lá serve
// aqui. Dicionário salvo no navegador (localStorage); começa pela base que vem com o programa.
import { Gray, crop } from './imagem';
import { LETRAS_BASE, VERSAO_BASE } from './letras-base';

export const CERTEZA = 0.9; // fração mínima das vezes em que o desenho foi aquela letra
// Para a TRAVA do reforço, a letra precisa ter sido vista ao menos 3 vezes como a mesma letra. Correção digitada
// (conferência humana) já vale 3.
export const CONFIRMADA = 3;
export const PESO_CORRECAO = 3;
// Vão entre letras, em pontos: dentro da palavra é de 1 a 4; entre palavras, de 6 a 9.
export const ESPACO_MIN = 5;
const CHAVE_ARMAZENAMENTO = 'etiqueta-letras';

const preto = (v: number) => v < 128;
const semEspacos = (t: string) => (t || '').split(/\s+/).join('');

/** Une o texto de uma célula quebrado em várias linhas: '41-153 (41153-' + 'GG)' -> '41-153 (41153-GG)'. */
export function juntarQuebras(linhas: string[]) {
  let texto = '';
  for (const bruta of linhas) {
    const linha = (bruta || '').trim();
    if (!linha) continue;
    texto += (!texto || /[-/(_.]$/.test(texto) ? '' : ' ') + linha;
  }
  return texto;
}

/** Faixas horizontais com tinta (uma por linha de texto), de cima para baixo, na largura toda da célula. */
export function linhasDeTexto(celula: Gray): Gray[] {
  const faixas: Gray[] = [];
  let inicio: number | null = null;
  for (let y = 0; y <= celula.h; y++) {
    let pretos = 0;
    if (y < celula.h) for (let x = 0; x < celula.w; x++) if (preto(celula.d[y * celula.w + x])) pretos++;
    const tinta = pretos > 0 && pretos < celula.w * 0.9; // ignora sobra de linha da grade
    if (tinta && inicio === null) inicio = y;
    else if (!tinta && inicio !== null) {
      faixas.push(crop(celula, 0, inicio, celula.w, y));
      inicio = null;
    }
  }
  return faixas;
}

export interface Desenho {
  x0: number;
  x1: number;
  topo: number;
  base: number;
  imagem: Gray;
}

/** Letras da linha: colunas brancas separam as letras. */
export function segmentar(linha: Gray): Desenho[] {
  const colunas: boolean[] = [];
  for (let x = 0; x < linha.w; x++) {
    let tem = false;
    for (let y = 0; y < linha.h && !tem; y++) tem = preto(linha.d[y * linha.w + x]);
    colunas.push(tem);
  }
  const letras: Desenho[] = [];
  let inicio: number | null = null;
  for (let x = 0; x <= linha.w; x++) {
    const tinta = x < linha.w && colunas[x];
    if (tinta && inicio === null) inicio = x;
    else if (!tinta && inicio !== null) {
      let topo = -1, ultimo = -1;
      for (let y = 0; y < linha.h; y++) {
        let tem = false;
        for (let c = inicio; c < x && !tem; c++) tem = preto(linha.d[y * linha.w + c]);
        if (tem) {
          if (topo < 0) topo = y;
          ultimo = y;
        }
      }
      const base = ultimo + 1;
      letras.push({ x0: inicio, x1: x, topo, base, imagem: crop(linha, inicio, topo, x, base) });
      inicio = null;
    }
  }
  return letras;
}

function linhaDeBase(letras: Desenho[]) {
  // Counter.most_common(1): a base mais frequente; no empate, a que apareceu primeiro.
  const contagem = new Map<number, number>();
  for (const l of letras) contagem.set(l.base, (contagem.get(l.base) ?? 0) + 1);
  let melhor = letras[0].base, vezes = -1;
  for (const [base, n] of contagem) if (n > vezes) { melhor = base; vezes = n; }
  return melhor;
}

/** Mesma chave do desktop: '<topo - linha de base>|<w>x<h>|<bits em hex>' (1 = branco, MSB primeiro, linha a linha). */
export function chave(im: Gray, topo: number, base: number) {
  const porLinha = Math.ceil(im.w / 8);
  let hex = '';
  for (let y = 0; y < im.h; y++)
    for (let b = 0; b < porLinha; b++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        const x = b * 8 + bit;
        if (x < im.w && im.d[y * im.w + x] >= 128) byte |= 0x80 >> bit;
      }
      hex += byte.toString(16).padStart(2, '0');
    }
  return `${topo - base}|${im.w}x${im.h}|${hex}`;
}

export function chaves(letras: Desenho[]) {
  const base = linhaDeBase(letras);
  return letras.map((l) => chave(l.imagem, l.topo, base));
}

function espacos(letras: Desenho[]) {
  const r = new Set<number>();
  for (let i = 1; i < letras.length; i++) if (letras[i].x0 - letras[i - 1].x1 >= ESPACO_MIN) r.add(i);
  return r;
}

type Contagem = Map<string, number>;
export interface DadosLetras {
  versao: number;
  letras: Record<string, Record<string, number>>;
}

export class Dicionario {
  letras = new Map<string, Contagem>();
  alterado = false;
  /** Onde salvar (localStorage); null = só na memória (testes). */
  armazenamento: string | null;

  constructor(dados: DadosLetras[] = [], armazenamento: string | null = null) {
    this.armazenamento = armazenamento;
    for (const d of dados) this.somar(d);
  }

  /** Soma as contagens de outro dicionário (base, o salvo no navegador ou um letras.json importado). */
  somar(dados: DadosLetras) {
    let novos = 0;
    for (const [k, contagem] of Object.entries(dados?.letras ?? {})) {
      if (!this.letras.has(k)) { this.letras.set(k, new Map()); novos++; }
      const atual = this.letras.get(k)!;
      for (const [letra, vezes] of Object.entries(contagem)) if (Number.isFinite(vezes)) atual.set(letra, (atual.get(letra) ?? 0) + vezes);
    }
    return novos;
  }

  get tamanho() {
    return this.letras.size;
  }

  // ---------------------------------------------------------------- leitura
  letra(k: string, minimo = 1): string | null {
    const contagem = this.letras.get(k);
    if (!contagem || !contagem.size) return null;
    let letra = '', vezes = -1, total = 0;
    for (const [l, n] of contagem) {
      total += n;
      if (n > vezes) { letra = l; vezes = n; }
    }
    return vezes >= minimo && vezes / total >= CERTEZA ? letra : null;
  }

  /** Texto exato da linha, ou null se alguma letra for desconhecida ou incerta (vista menos de `minimo` vezes). */
  lerLinha(linha: Gray, minimo = 1): string | null {
    const letras = segmentar(linha);
    if (!letras.length) return '';
    const esp = espacos(letras);
    const texto: string[] = [];
    const ks = chaves(letras);
    for (let i = 0; i < ks.length; i++) {
      const l = this.letra(ks[i], minimo);
      if (l === null) return null;
      texto.push((esp.has(i) ? ' ' : '') + l);
    }
    return texto.join('');
  }

  // ---------------------------------------------------------------- aprendizado
  /** Associa cada desenho a uma letra do texto, se o número de letras bater. Devolve se aprendeu. */
  aprenderLinha(linha: Gray, texto: string, peso = 1): boolean {
    const caracteres = semEspacos(texto);
    const letras = segmentar(linha);
    if (!letras.length) return false;
    const ks = chaves(letras);
    let pares: [string, string][] | null;
    if (letras.length === [...caracteres].length) {
      const cs = [...caracteres];
      pares = ks.map((k, i) => [k, cs[i]]);
    } else {
      // Letras encostadas já conhecidas ("ro", "/3"): se a leitura do dicionário forma exatamente o texto, cada
      // desenho ganha mais uma vez a sua leitura.
      const lidas = ks.map((k) => this.letra(k));
      if (!lidas.includes(null) && lidas.join('') === caracteres) pares = ks.map((k, i) => [k, lidas[i]!]);
      else pares = this.alinharColada(ks, caracteres);
      if (pares === null) return false;
    }
    for (const [k, l] of pares) {
      if (!this.letras.has(k)) this.letras.set(k, new Map());
      const c = this.letras.get(k)!;
      c.set(l, (c.get(l) ?? 0) + peso);
    }
    this.alterado = true;
    return true;
  }

  /** Letras encostadas viram um desenho só ('rr', 'fi'): se todas as outras letras da linha já são conhecidas, o
   * desenho que sobra recebe as letras que sobram (2 ou 3). Qualquer dúvida: null (não aprende). */
  private alinharColada(ks: string[], caracteres: string): [string, string][] | null {
    const cs = [...caracteres];
    const sobra = cs.length - ks.length + 1;
    if (sobra < 2 || sobra > 3) return null;
    const conhecidas = ks.map((k) => this.letra(k));
    const desconhecidas = conhecidas.flatMap((l, i) => (l === null ? [i] : []));
    if (desconhecidas.length !== 1) return null;
    const i = desconhecidas[0];
    const antes = conhecidas.slice(0, i) as string[], depois = conhecidas.slice(i + 1) as string[];
    if ([...antes, ...depois].some((l) => [...l].length !== 1)) return null;
    if (antes.join('') !== cs.slice(0, i).join('') || depois.join('') !== cs.slice(i + sobra).join('')) return null;
    return [[ks[i], cs.slice(i, i + sobra).join('')]];
  }

  /** Soma `peso` a cada par (desenho, letra) já alinhado por quem chama. */
  aprenderChaves(pares: [string, string][], peso = 1) {
    for (const [k, l] of pares) {
      if (!this.letras.has(k)) this.letras.set(k, new Map());
      const c = this.letras.get(k)!;
      c.set(l, (c.get(l) ?? 0) + peso);
    }
    if (pares.length) this.alterado = true;
  }

  /** Distribui o texto pelas linhas da célula conforme o número de letras de cada uma. */
  aprenderCelula(celula: Gray, texto: string, peso = 1): boolean {
    const caracteres = semEspacos(texto);
    const cs = [...caracteres];
    const faixas = linhasDeTexto(celula);
    const quantas = faixas.map((f) => segmentar(f).length);
    if (!faixas.length) return false;
    if (quantas.reduce((a, b) => a + b, 0) !== cs.length) {
      // Letras encostadas numa das linhas: as outras linhas, já conhecidas, dizem que parte do texto sobra.
      const lidas = faixas.map((f) => this.lerLinha(f)).map((l) => (l === null ? null : semEspacos(l)));
      if (lidas.filter((l) => l === null).length !== 1) return false;
      const i = lidas.indexOf(null);
      const antes = lidas.slice(0, i).join(''), depois = lidas.slice(i + 1).join('');
      if (!caracteres.startsWith(antes) || !caracteres.endsWith(depois)) return false;
      const meio = caracteres.slice(antes.length, caracteres.length - depois.length);
      return !!meio && this.aprenderLinha(faixas[i], meio, peso);
    }
    let inicio = 0;
    faixas.forEach((f, i) => {
      this.aprenderLinha(f, cs.slice(inicio, inicio + quantas[i]).join(''), peso);
      inicio += quantas[i];
    });
    return true;
  }

  /** Texto da célula só com letras confirmadas (vistas CONFIRMADA vezes); null se alguma não estiver.
   * Célula vazia: ''. É a leitura usada pela trava do reforço — nada do OCR entra aqui. */
  lerConfirmado(celula: Gray): string | null {
    const textos = linhasDeTexto(celula).map((f) => this.lerLinha(f, CONFIRMADA));
    if (textos.some((t) => t === null)) return null;
    return juntarQuebras(textos as string[]);
  }

  /** Texto da célula (linhas quebradas já unidas), ou null se alguma linha ficou sem leitura confiável.
   * `ocr` são as linhas que o OCR devolveu para a célula. Cada linha é lida pelo dicionário; se tiver letra
   * desconhecida, usa a linha do OCR correspondente (e aprende com ela). */
  lerCelula(celula: Gray, ocrLinhas: string[]): string | null {
    const faixas = linhasDeTexto(celula);
    const ocr = ocrLinhas.map((l) => l.trim()).filter(Boolean);
    if (!faixas.length) return juntarQuebras(ocr); // sem tinta detectada: fica o que o OCR leu
    const quantas = faixas.map((f) => segmentar(f).length);
    // Liga cada linha do OCR à faixa com o mesmo número de letras, na ordem.
    let pares = new Map<number, string>();
    let j = 0;
    quantas.forEach((n, i) => {
      if (j < ocr.length && [...semEspacos(ocr[j])].length === n) pares.set(i, ocr[j++]);
    });
    if (ocr.length === faixas.length) {
      // mesma quantidade: a ordem basta (letras coladas)
      const todos = new Map<number, string>();
      faixas.forEach((_, i) => todos.set(i, pares.get(i) ?? ocr[i]));
      pares = todos;
    }
    const textos: (string | null)[] = [];
    faixas.forEach((faixa, i) => {
      let exato = this.lerLinha(faixa);
      const doOcr = pares.get(i);
      if (exato !== null && doOcr !== undefined && semEspacos(exato) === semEspacos(doOcr) && this.lerLinha(faixa, CONFIRMADA) === null)
        // Dicionário e OCR — duas leituras independentes — dizem o mesmo: a letra ainda não confirmada ganha +1.
        this.aprenderLinha(faixa, exato);
      if (exato === null && doOcr !== undefined) {
        // OCR com MENOS letras do que desenhos cortou parte do texto: não serve. Com mais pode ser letra encostada.
        if (this.aprenderLinha(faixa, doOcr) || [...semEspacos(doOcr)].length >= quantas[i]) exato = doOcr;
      }
      textos.push(exato);
    });
    if (textos.some((t) => t === null)) return null;
    return juntarQuebras(textos as string[]);
  }

  /** Aprende com um valor digitado só se ele difere do que o dicionário lê hoje (uma correção de fato). */
  aprenderCorrecao(celula: Gray, texto: string) {
    const valor = (texto || '').split(/\s+/).filter(Boolean).join(' ');
    if (!valor || valor.includes('NÃO LIDO') || valor.includes('[CONFERIR]')) return false;
    if (this.lerConfirmado(celula) === valor) return false;
    return this.aprenderCelula(celula, valor, PESO_CORRECAO); // conferência humana: já vale como confirmada
  }

  /** Correções da janela (campo SKU e resumo) ensinam as letras: uma célula de SKU e uma de variação por produto. */
  aprenderCorrecoes(celulasSku: Gray[], variacoes: Gray[], skuDigitado: string, resumo: string, quantidades?: Gray[]) {
    let aprendeu = false;
    const comSku = celulasSku.filter((c) => linhasDeTexto(c).length);
    const skus = (skuDigitado || '').split('|').map((v) => v.trim()).filter(Boolean);
    if (skus.length && skus.length === comSku.length) comSku.forEach((c, i) => (aprendeu = this.aprenderCorrecao(c, skus[i]) || aprendeu));
    const linhas = (resumo || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('|').map((p) => p.trim()));
    if (linhas.length && linhas.length === variacoes.length && linhas.every((l) => l.length === 4)) {
      variacoes.forEach((c, i) => (aprendeu = this.aprenderCorrecao(c, linhas[i][3]) || aprendeu));
      if (celulasSku.length === linhas.length)
        celulasSku.forEach((c, i) => {
          if (linhasDeTexto(c).length) aprendeu = this.aprenderCorrecao(c, linhas[i][0]) || aprendeu;
        });
      if (quantidades && quantidades.length === linhas.length)
        quantidades.forEach((c, i) => {
          if (/^\d+$/.test(linhas[i][1])) aprendeu = this.aprenderCorrecao(c, linhas[i][1]) || aprendeu;
        });
    }
    if (aprendeu) this.salvar();
    return aprendeu;
  }

  // ---------------------------------------------------------------- arquivo
  paraJson(): DadosLetras {
    const letras: DadosLetras['letras'] = {};
    for (const k of [...this.letras.keys()].sort()) letras[k] = Object.fromEntries(this.letras.get(k)!);
    return { versao: 1, letras };
  }

  salvar() {
    if (!this.armazenamento || !this.alterado) return;
    try {
      localStorage.setItem(this.armazenamento, JSON.stringify(this.paraJson()));
      this.alterado = false;
    } catch {
      /* armazenamento cheio ou indisponível: o dicionário continua valendo nesta sessão */
    }
  }
}

let padraoAtual: Dicionario | null = null;
const CHAVE_VERSAO_BASE = 'etiqueta-letras-base';

/** Dicionário do site: o de fábrica (o que o desktop aprendeu + treino com lotes reais) + o aprendido neste navegador.
 * Navegador novo começa pela base; navegador que já usava o site soma a base nova UMA vez quando ela muda (sem perder
 * o que aprendeu sozinho). */
export function padrao(): Dicionario {
  if (!padraoAtual) {
    let salvo: DadosLetras | null = null, versaoAplicada: string | null = null;
    try {
      if (typeof localStorage !== 'undefined') {
        const texto = localStorage.getItem(CHAVE_ARMAZENAMENTO);
        salvo = texto ? (JSON.parse(texto) as DadosLetras) : null;
        versaoAplicada = localStorage.getItem(CHAVE_VERSAO_BASE);
      }
    } catch {
      salvo = null; // salvo corrompido: recomeça da base
    }
    // O salvo já inclui a base aplicada antes (como no desktop, o arquivo guarda tudo).
    padraoAtual = new Dicionario(salvo ? [salvo] : [LETRAS_BASE], CHAVE_ARMAZENAMENTO);
    if (versaoAplicada !== String(VERSAO_BASE)) {
      if (salvo) {
        padraoAtual.somar(LETRAS_BASE);
        padraoAtual.alterado = true;
        padraoAtual.salvar();
      }
      try {
        localStorage.setItem(CHAVE_VERSAO_BASE, String(VERSAO_BASE));
      } catch {
        /* sem armazenamento: a base vale nesta sessão */
      }
    }
  }
  return padraoAtual;
}

/** Troca o dicionário padrão (testes). */
export function usar(d: Dicionario) {
  padraoAtual = d;
}

/** Importa um letras.json (por exemplo, o aprendido no programa de desktop): soma as contagens e salva. */
export function importar(texto: string) {
  const dados = JSON.parse(texto) as DadosLetras;
  if (!dados || typeof dados.letras !== 'object') throw new Error('Arquivo de letras inválido.');
  const d = padrao();
  const antes = d.tamanho;
  d.somar(dados);
  d.alterado = true;
  d.salvar();
  return { novos: d.tamanho - antes, total: d.tamanho };
}
