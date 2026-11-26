// Localiza o ID do pedido Shopee pelas legendas "Pedido", "ID pedido" ou "ID do pedido".
// O código pode estar na mesma linha, à direita ou logo abaixo da legenda. Com mais de um candidato, não escolhe.
// Também confere se envio e lista são do mesmo pedido pelo final do ID (tradução de identificacao.py do desktop).
import type { LinhaOcr } from './ocr';
import { Gray, crop } from './imagem';
import * as layout from './layout';
import * as letras from './letras';

const LEGENDA = /\b(?:id\s*(?:do\s*)?)?pedido\b\s*[:#.\-]?/i;

/** Normaliza uma leitura e devolve o ID se tiver o formato Shopee (AAMMDD + 8 letras/números). */
export function normalizarId(texto: string) {
  const limpo = (texto || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (limpo.length !== 14) return '';
  // Os 6 primeiros são a data: corrige trocas comuns do OCR.
  const data = limpo.slice(0, 6).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
  const id = data + limpo.slice(6);
  return /^\d{6}[0-9A-Z]{8}$/.test(id) && !id.startsWith('BR') ? id : '';
}

function candidatosNoTexto(texto: string) {
  const achados = new Set<string>();
  for (const token of texto.split(/[\s:|,;]+/)) {
    const id = normalizarId(token);
    if (id) achados.add(id);
  }
  // O OCR às vezes separa o código com espaços: tenta o trecho inteiro.
  if (!achados.size) {
    const inteiro = normalizarId(texto.trim());
    if (inteiro) achados.add(inteiro);
  }
  return achados;
}

export function extrairId(linhas: LinhaOcr[]): string {
  const achados = new Set<string>();
  for (const l of linhas) {
    const m = l.text.match(LEGENDA);
    if (!m) continue;
    const depois = l.text.slice((m.index ?? 0) + m[0].length);
    let locais = candidatosNoTexto(depois);
    if (!locais.size) {
      // À direita, na mesma altura.
      for (const o of linhas)
        if (o !== l && o.x > l.x + l.w * 0.5 && Math.abs(o.y - l.y) < Math.max(l.h, o.h) * 0.8)
          candidatosNoTexto(o.text).forEach((v) => locais.add(v));
    }
    if (!locais.size) {
      // Logo abaixo.
      for (const o of linhas)
        if (o !== l && o.y > l.y && o.y - l.y < Math.max(l.h, 20) * 3 && Math.abs(o.x - l.x) < 150)
          candidatosNoTexto(o.text).forEach((v) => locais.add(v));
    }
    locais.forEach((v) => achados.add(v));
    locais = new Set();
  }
  return achados.size === 1 ? [...achados][0] : '';
}

// ------------------------------------------------------------------ par envio / lista pelo final do ID (desktop)

/** Medido em 92 IDs reais: nenhum par com os mesmos 5 últimos caracteres (com 3, já houve repetição). */
export const FINAL = 5;
// Letras que o OCR troca entre si nesta fonte (medido: C/G em 3 de 17 pedidos reais).
const PARECIDAS = ['CG', 'O0DQ', 'I1L', 'S5', 'B8', 'Z2'];
const SEM_LEITURA = '?';
// Desenho que a segmentação parte em dois: o "W" da lista sai como dois "V". Aplicado aos dois lados.
const COMPOSTAS: [string, string][] = [['VV', 'W']];
/** Uma leitura do final: por posição, o conjunto de letras possíveis ('?' = sem leitura). */
export type Final = Set<string>[];

const normalizar = (t: string) => (t || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase();
function canonico(texto: string) {
  let t = normalizar(texto);
  for (const [de, para] of COMPOSTAS) t = t.split(de).join(para);
  return t;
}

/** A linha do valor do ID no envio e na lista girada, ou null se o recorte não tiver uma linha só. O recorte fixo pode
 * cortar a última letra: estende para a direita e fica só com a primeira palavra (o ID termina no primeiro vão). */
export function linhasDoId(envio: Gray, listaGirada: Gray): (Gray | null)[] {
  // Vão que encerra o ID: no envio (fonte maior) só o vão grande até o quadro "R" (140+ pontos); na lista, o espaço.
  const lados: [Gray, readonly [number, number, number, number], number][] = [
    [envio, layout.RECORTE_ID_ENVIO, 40], [listaGirada, layout.RECORTE_ID_LISTA, letras.ESPACO_MIN],
  ];
  return lados.map(([im, [esq, cima, , baixo], vao]) => {
    const faixas = letras.linhasDeTexto(crop(im, esq, cima, Math.min(im.w, esq + 460), baixo));
    if (faixas.length !== 1) return null;
    const glifos = letras.segmentar(faixas[0]);
    if (!glifos.length) return null;
    let fim = glifos[glifos.length - 1].x1;
    for (let i = 1; i < glifos.length; i++) if (glifos[i].x0 - glifos[i - 1].x1 >= vao) { fim = glifos[i - 1].x1; break; }
    return crop(faixas[0], 0, 0, fim, faixas[0].h);
  });
}

/** ID inteiro lido só pelas letras aprendidas (sem OCR), ou ''. */
export function lerPorLetras(linha: Gray | null) {
  if (!linha) return '';
  return normalizarId((letras.padrao().lerLinha(linha) || '').split(/\s+/).join(''));
}

/** Envio e lista com o MESMO ID lido (duas leituras independentes concordando) ensinam as letras do ID. */
export function aprenderId(linhas: (Gray | null)[], ids: string[]) {
  const [a, b] = ids;
  if (!a || a !== b || linhas.some((l) => !l)) return;
  const d = letras.padrao();
  let aprendeu = false;
  linhas.forEach((l, i) => {
    if (d.lerLinha(l!) !== ids[i]) aprendeu = d.aprenderLinha(l!, ids[i]) || aprendeu;
  });
  if (aprendeu) d.salvar();
}

/** Os FINAL últimos caracteres lidos só pelos desenhos aprendidos: uma letra só tem mais de uma possibilidade quando o
 * PRÓPRIO DESENHO já foi visto como letras diferentes ("0" e "O" são o mesmo desenho nesta fonte). Desenho nunca visto:
 * posição sem leitura; mais de uma posição assim, ou leitura curta: null. */
export function finalPorLetras(linha: Gray | null): Final | null {
  if (!linha) return null;
  const glifos = letras.segmentar(linha);
  if (!glifos.length) return null;
  const d = letras.padrao();
  const posicoes: Set<string>[] = [];
  for (const k of letras.chaves(glifos).reverse()) {
    const letra = d.letra(k);
    if (letra !== null) for (const c of [...canonico(letra)].reverse()) posicoes.unshift(new Set([c]));
    else {
      const vistas = new Set([...(d.letras.get(k)?.keys() ?? [])].filter((c) => [...c].length === 1).map(normalizar));
      if (!vistas.size && posicoes.length >= FINAL) break; // desenho desconhecido antes do final: não importa
      posicoes.unshift(vistas.size ? vistas : new Set([SEM_LEITURA]));
    }
    if (posicoes.length >= FINAL) break;
  }
  if (posicoes.length < FINAL) return null;
  const final = posicoes.slice(-FINAL);
  return final.filter((p) => p.has(SEM_LEITURA)).length <= 1 ? final : null;
}

/** Final lido pelo OCR, no mesmo formato (uma letra exata por posição), ou null. */
export function finalDoOcr(valor: string): Final | null {
  const t = [...canonico(valor)];
  return t.length >= FINAL ? t.slice(-FINAL).map((c) => new Set([c])) : null;
}

const comum = (x: Set<string>, y: Set<string>) => [...x].some((c) => y.has(c));
const semLeitura = (x: Set<string>, y: Set<string>) => x.has(SEM_LEITURA) || y.has(SEM_LEITURA);

/** Mesmo pedido: em cada posição, alguma letra em comum; no máximo 1 posição sem leitura. */
function compativeis(a: Final, b: Final) {
  const sem = a.filter((x, i) => semLeitura(x, b[i])).length;
  return sem <= 1 && a.every((x, i) => semLeitura(x, b[i]) || comum(x, b[i]));
}
/** Alguma posição lida nos dois lados sem nenhuma letra em comum: sinal de pedido trocado. */
const conflito = (a: Final, b: Final) => a.some((x, i) => !semLeitura(x, b[i]) && !comum(x, b[i]));
/** As únicas diferenças são trocas que o OCR costuma fazer (C/G, S/5...): não confirma, mas também não acusa. */
function parecidos(a: Final, b: Final) {
  const trocas = a.map((x, i) => [x, b[i]] as const).filter(([x, y]) => !semLeitura(x, y) && !comum(x, y));
  return trocas.length > 0 && trocas.length <= 2 && trocas.every(([x, y]) => PARECIDAS.some((g) => [...x].some((c) => g.includes(c)) && [...y].some((c) => g.includes(c))));
}
export const textoDoFinal = (f: Final) => f.map((p) => (p.size === 1 ? [...p][0] : `[${[...p].sort().join('')}]`)).join('');

export interface Leitura {
  final: Final;
  /** Leitura pelos desenhos aprendidos (true) ou pelo OCR (false). */
  porDesenhos: boolean;
  /** Pelos desenhos, o ID INTEIRO saiu válido (14 caracteres). Letras encostadas (um desenho, duas letras) ou partidas
   * deslocam o final e o fariam parecer outro pedido — medido num lote real da Shopee: 13 desenhos num ID de 14. */
  completa?: boolean;
}

/** Confere se envio e lista são do mesmo pedido pelos FINAL últimos caracteres do ID — regra do desktop:
 * 'confirmado' (alguma leitura de cada lado compatível), 'provavel' (só trocas típicas do OCR), 'diferente' (letras
 * lidas que não batem) e 'nao_confirmado' (faltou leitura).
 * No site o OCR é o Tesseract, que troca letras com frequência: só o ID INTEIRO lido pelos DESENHOS dos dois lados pode
 * acusar 'diferente'; com OCR envolvido ou leitura incompleta, o conflito fica 'nao_confirmado' (pendente). */
export function conferirParFinais(envio: Leitura[], lista: Leitura[]): string {
  if (envio.some((x) => lista.some((y) => compativeis(x.final, y.final)))) return 'confirmado';
  if (!envio.length || !lista.length) return 'nao_confirmado';
  if (envio.some((x) => lista.some((y) => parecidos(x.final, y.final)))) return 'provavel';
  // "Diferente" só com o ID inteiro lido pelos desenhos dos dois lados (leitura completa e válida).
  const confiavel = (l: Leitura) => l.porDesenhos && l.completa;
  const todosConflitam = envio.every((x) => lista.every((y) => conflito(x.final, y.final)));
  if (todosConflitam && envio.some(confiavel) && lista.some(confiavel)) {
    const soDesenhos = envio.filter(confiavel).every((x) => lista.filter(confiavel).every((y) => conflito(x.final, y.final)));
    if (soDesenhos) return 'diferente';
  }
  return 'nao_confirmado';
}

/** Leituras do final de um lado: a do OCR (se houver ID) e a dos desenhos aprendidos. */
export function leiturasDoLado(idOcr: string, linha: Gray | null): Leitura[] {
  const r: Leitura[] = [];
  const doOcr = finalDoOcr(idOcr);
  if (doOcr) r.push({ final: doOcr, porDesenhos: false });
  const porLetras = finalPorLetras(linha);
  if (porLetras) r.push({ final: porLetras, porDesenhos: true, completa: !!lerPorLetras(linha) });
  return r;
}
