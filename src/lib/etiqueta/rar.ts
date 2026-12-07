// RAR aberto no navegador, como o ZIP (zip.ts): o arquivo baixado vem em .rar e o site abre direto, sem extrair antes.
// Usa a biblioteca node-unrar-js (o unrar oficial da RARLab compilado em WebAssembly; MIT). Ela só é carregada na
// primeira vez que um RAR é aberto (o resto do site não baixa nada a mais). O .wasm vem do jsDelivr, como o do leitor
// de códigos (identidade.ts) e o do gerador (gerador.ts); o conteúdo do arquivo nunca sai do navegador.
// Limites iguais aos do ZIP (25 MB por arquivo, 200 MB no total; vêm do zip.ts). O tamanho de cada arquivo está no
// cabeçalho do RAR, então a conferência é feita ANTES de descompactar (proteção contra RAR-bomba). Sem senha e sem
// RAR em várias partes.
// Só os arquivos que interessam (TXT, ZPL, PDF, XLSX e ZIP/RAR dentro do RAR) são descompactados; o resto é só contado.

/** Versão da biblioteca: tem de ser a mesma do package.json (o .wasm do jsDelivr precisa ser o da mesma versão). */
export const VERSAO_UNRAR = '2.0.2';
const URL_WASM = `https://cdn.jsdelivr.net/npm/node-unrar-js@${VERSAO_UNRAR}/esm/js/unrar.wasm`;
const MAX_ENTRADAS = 1000;
/** Arquivos que interessam dentro do RAR (e os pacotes dentro dele, que o zip.ts abre). */
const UTEIS = /\.(txt|zpl|pdf|xlsx|zip|rar)$/i;

// O que se usa da biblioteca (os tipos dela não entram aqui: o teste troca a biblioteca por uma de mentira).
export interface CabecalhoRar {
  name: string;
  flags: { directory: boolean; encrypted: boolean };
  unpSize: number;
}
export interface ArquivoRar {
  fileHeader: CabecalhoRar;
  extraction?: Uint8Array | { data?: Uint8Array };
}
export interface ExtratorRar {
  getFileList(): { arcHeader: { flags: { headerEncrypted?: boolean } }; fileHeaders: Iterable<CabecalhoRar> };
  extract(opcoes: { files: (cabecalho: CabecalhoRar) => boolean }): { files: Iterable<ArquivoRar> };
}
export interface Unrar {
  createExtractorFromData(opcoes: { data: ArrayBuffer; wasmBinary?: ArrayBuffer }): Promise<ExtratorRar>;
}

/** Cria o extrator (biblioteca + .wasm). Troca-se nos testes: o mesmo contrato, sem baixar nada. */
const extratorPadrao = async (dados: ArrayBuffer): Promise<ExtratorRar> => {
  const [biblioteca, wasm] = await Promise.all([import('node-unrar-js') as unknown as Promise<Unrar>, carregarWasm()]);
  return biblioteca.createExtractorFromData({ data: dados, wasmBinary: wasm });
};
let criarExtrator = extratorPadrao;
let wasmPronto: Promise<ArrayBuffer> | null = null;
function carregarWasm() {
  wasmPronto ??= fetch(URL_WASM).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.arrayBuffer();
  });
  wasmPronto.catch(() => (wasmPronto = null)); // falhou (sem internet?): a próxima tentativa baixa de novo
  return wasmPronto;
}
export function usarUnrar(criar?: (dados: ArrayBuffer) => Promise<ExtratorRar>) {
  criarExtrator = criar ?? extratorPadrao; // sem argumento: volta ao leitor de verdade
}

/** RAR (4.x ou 5.x), pela assinatura do arquivo: o nome pode estar errado (RAR com nome .zip, ou o contrário). */
export function eRar(b: Uint8Array) {
  const sig = [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07];
  return b.length > 8 && sig.every((v, i) => b[i] === v) && (b[6] === 0x00 || (b[6] === 0x01 && b[7] === 0x00));
}
/** ZIP, pela assinatura ("PK"). */
export function eZip(b: Uint8Array) {
  return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05) && (b[3] === 0x04 || b[3] === 0x06);
}

/** Erro da biblioteca (UnrarError, com `reason`) em português. */
function erroDoRar(e: unknown): Error {
  const razao = String((e as { reason?: string })?.reason ?? '');
  const msg = (e as Error)?.message ?? String(e);
  if (/PASSWORD/.test(razao)) return new Error('RAR com senha não é aceito.');
  if (/BAD_ARCHIVE|BAD_DATA|UNKNOWN_FORMAT/.test(razao)) return new Error('RAR danificado, incompleto ou de um formato que não dá para ler.');
  if (/MEMORY/.test(razao)) return new Error('RAR grande demais para abrir no navegador.');
  return e instanceof Error && !razao ? e : new Error(`não foi possível ler o RAR (${razao || msg}).`);
}

const dadosDe = (x: ArquivoRar['extraction']): Uint8Array | undefined => (x instanceof Uint8Array ? x : x?.data);

/** Os arquivos úteis de um RAR (sem as pastas), já descompactados, e quantos foram ignorados. `restante` = bytes que
 * ainda podem ser descompactados (limite do total). Erro (Error) se não for um RAR que dá para ler com segurança. */
export async function lerRar(rar: Uint8Array, restante: number, limiteEntrada: number): Promise<{ entradas: { nome: string; dados: Uint8Array }[]; ignorados: number }> {
  if (!eRar(rar)) throw new Error('não é um RAR válido (ou está incompleto).');
  let extrator: ExtratorRar;
  try {
    extrator = await criarExtrator(rar.slice().buffer as ArrayBuffer);
  } catch (e) {
    if ((e as { reason?: string })?.reason) throw erroDoRar(e);
    throw new Error('não foi possível carregar o leitor de RAR (precisa de internet na primeira vez). Extraia o RAR e abra o arquivo de dentro.');
  }
  try {
    const lista = extrator.getFileList();
    if (lista.arcHeader?.flags?.headerEncrypted) throw new Error('RAR com senha não é aceito.');
    const nomeLimpo = (n: string) => n.replace(/\\/g, '/');
    const cabecalhos = [...lista.fileHeaders].filter((h) => !h.flags.directory);
    if (cabecalhos.length > MAX_ENTRADAS) throw new Error(`RAR com mais de ${MAX_ENTRADAS} arquivos.`);
    let ignorados = 0;
    const escolhidos = new Set<string>();
    let total = 0;
    for (const h of cabecalhos) {
      const nome = nomeLimpo(h.name), base = nome.split('/').pop() ?? nome;
      if (nome.startsWith('__MACOSX/') || base.startsWith('._') || !UTEIS.test(base)) {
        ignorados++;
        continue;
      }
      if (h.flags.encrypted) throw new Error(`${nome}: arquivo com senha não é aceito.`);
      if (h.unpSize > limiteEntrada) throw new Error(`${nome}: maior que o limite de 25 MB.`);
      total += h.unpSize;
      if (total > restante) throw new Error('o conteúdo do RAR passa do limite total de 200 MB.');
      escolhidos.add(h.name);
    }
    const entradas: { nome: string; dados: Uint8Array }[] = [];
    // A lista de arquivos tem de ser percorrida até o fim (senão a biblioteca deixa memória presa).
    for (const f of extrator.extract({ files: (h) => escolhidos.has(h.name) }).files) {
      if (f.fileHeader.flags.directory) continue;
      const dados = dadosDe(f.extraction);
      const nome = nomeLimpo(f.fileHeader.name);
      if (!dados) throw new Error(`${nome}: não foi possível descompactar.`);
      if (dados.length > limiteEntrada) throw new Error(`${nome}: maior que o limite de 25 MB.`);
      entradas.push({ nome, dados });
    }
    return { entradas, ignorados };
  } catch (e) {
    throw erroDoRar(e);
  }
}
