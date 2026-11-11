// Histórico local de exportações (IndexedDB, só neste navegador). A identidade não depende de texto do OCR.
import type { Controle } from './controle';
import type { Identidade } from './identidade';

export type Situacao = 'Nova' | 'Já exportada' | 'Repetida no lote' | 'Verificando…' | 'Histórico indisponível';

export interface RegistroEtiqueta {
  id?: number;
  exportId: string;
  data: string; // ISO
  arquivo: string;
  origem: string;
  posicao: number;
  original: number;
  hash: string;
  rastreio: string;
  sku: string;
  controle: Controle | null;
  imagem: Blob; // PNG da etiqueta exportada
  tipo: string;
  impressoEm: string | null;
}

const NOME = 'etiqueta-simplificada';
let banco: Promise<IDBDatabase> | null = null;

function abrir() {
  if (!banco)
    banco = new Promise((ok, erro) => {
      const req = indexedDB.open(NOME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        const s = db.createObjectStore('etiquetas', { keyPath: 'id', autoIncrement: true });
        s.createIndex('hash', 'hash');
        s.createIndex('rastreio', 'rastreio');
        s.createIndex('data', 'data');
      };
      req.onsuccess = () => ok(req.result);
      req.onerror = () => erro(req.error);
    });
  return banco;
}

function pedir<T>(req: IDBRequest<T>) {
  return new Promise<T>((ok, erro) => {
    req.onsuccess = () => ok(req.result);
    req.onerror = () => erro(req.error);
  });
}

async function loja(modo: IDBTransactionMode) {
  return (await abrir()).transaction('etiquetas', modo).objectStore('etiquetas');
}

export async function conhecido(id: Identidade) {
  const s = await loja('readonly');
  if ((await pedir(s.index('hash').count(id.hash))) > 0) return true;
  return !!id.rastreio && (await pedir(s.index('rastreio').count(id.rastreio))) > 0;
}

export async function classificar(ids: Identidade[]): Promise<Situacao[]> {
  const hashes = new Set<string>(), codigos = new Set<string>();
  const r: Situacao[] = [];
  for (const id of ids) {
    const antes = await conhecido(id);
    const repetida = hashes.has(id.hash) || (!!id.rastreio && codigos.has(id.rastreio));
    r.push(antes ? 'Já exportada' : repetida ? 'Repetida no lote' : 'Nova');
    hashes.add(id.hash);
    if (id.rastreio) codigos.add(id.rastreio);
  }
  return r;
}

export interface ParaRegistrar {
  numero: number;
  identidade: Identidade;
  sku: string;
  controle: Controle | null;
  png: Blob;
}

/** Registra uma exportação. `printnode` muda os rótulos (ENVIADO AO PRINTNODE). */
export async function registrar(items: ParaRegistrar[], arquivo: string, origem: string, printnode = false) {
  const exportId = crypto.randomUUID();
  const data = new Date().toISOString();
  const [novo, repetido] = printnode ? ['ENVIADO AO PRINTNODE', 'REENVIO AO PRINTNODE'] : ['EXPORTADO', 'REEXPORTAÇÃO / REIMPRESSÃO SOLICITADA'];
  const tipos = await Promise.all(items.map((i) => conhecido(i.identidade)));
  const s = await loja('readwrite');
  await Promise.all(
    items.map((item, n) =>
      pedir(
        s.add({
          exportId, data, arquivo, origem, posicao: n + 1, original: item.numero, hash: item.identidade.hash,
          rastreio: item.identidade.rastreio, sku: item.sku, controle: item.controle, imagem: item.png,
          tipo: tipos[n] ? repetido : novo, impressoEm: null,
        } satisfies RegistroEtiqueta),
      ),
    ),
  );
  return exportId;
}

export async function listar(): Promise<RegistroEtiqueta[]> {
  const s = await loja('readonly');
  const todos = (await pedir(s.getAll())) as RegistroEtiqueta[];
  return todos.sort((a, b) => (b.id ?? 0) - (a.id ?? 0));
}

export async function marcarImpresso(ids: number[]) {
  const agora = new Date().toISOString();
  const s = await loja('readwrite');
  for (const id of ids) {
    const r = (await pedir(s.get(id))) as RegistroEtiqueta | undefined;
    if (r && !r.impressoEm) {
      r.impressoEm = agora;
      await pedir(s.put(r));
    }
  }
}

/** Remove imagens e dados das etiquetas exportadas há mais de `dias` dias; devolve quantas saíram. */
export async function apagarAntigos(dias: number) {
  if (!Number.isInteger(dias) || dias < 1) throw new Error('Informe um número de dias maior que zero.');
  const limite = new Date(Date.now() - dias * 86400000).toISOString();
  const s = await loja('readwrite');
  const chaves = await pedir(s.index('data').getAllKeys(IDBKeyRange.upperBound(limite, true)));
  for (const k of chaves) await pedir(s.delete(k));
  return chaves.length;
}
