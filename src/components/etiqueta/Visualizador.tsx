import { useEffect, useMemo, useState } from 'react';
import { buscar } from '@/lib/etiqueta/busca';
import { listar, type RegistroEtiqueta } from '@/lib/etiqueta/historico';
import { Modal } from './PrintNodeConfig';

export type FormatoVisualizador = 'txt' | 'pdf' | 'png';

/** Visualizador das etiquetas já exportadas: pesquisa, miniaturas, marcar quais e baixar em TXT (ZPL), PDF ou PNG.
 * Função à parte: só lê o histórico e não mexe no lote aberto. */
export function Visualizador({ fechar, exportar }: { fechar: () => void; exportar: (registros: RegistroEtiqueta[], formato: FormatoVisualizador) => Promise<void> }) {
  const [regs, setRegs] = useState<RegistroEtiqueta[]>([]);
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [ampliada, setAmpliada] = useState<RegistroEtiqueta | null>(null);
  const [msg, setMsg] = useState('');
  const [carregando, setCarregando] = useState(true);
  useEffect(() => {
    listar().then(setRegs).catch((e) => setMsg(String(e))).finally(() => setCarregando(false));
  }, []);
  const filtrados = useMemo(() => buscar(regs, busca), [regs, busca]);
  const [urls, setUrls] = useState<Map<number, string>>(new Map());
  useEffect(() => {
    const novas = new Map(filtrados.map((r) => [r.id!, URL.createObjectURL(r.imagem)] as [number, string]));
    setUrls(novas);
    return () => novas.forEach((u) => URL.revokeObjectURL(u));
  }, [filtrados]);
  const escolhidos = regs.filter((r) => sel.has(r.id!));
  const alternar = (id: number) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  async function baixar(formato: FormatoVisualizador) {
    if (formato === 'png' && escolhidos.length > 10 && !window.confirm(`O PNG baixa um arquivo por etiqueta (${escolhidos.length}). Continuar?`)) return;
    try {
      await exportar(escolhidos, formato);
      setMsg(`${escolhidos.length} etiqueta(s) enviadas para download em ${formato.toUpperCase()}.`);
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <Modal titulo="Visualizador de etiquetas" fechar={fechar} largo>
      <p className="mb-3 text-sm text-marca-suave">
        Etiquetas já exportadas neste navegador. Pesquise, marque as que quer e baixe só elas em TXT, PDF ou PNG. Isto não altera o lote aberto.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="campo flex-1" placeholder="Pesquisar por ID do pedido, nome da cliente, rastreio ou SKU" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus />
        <button className="botao" onClick={() => setSel(new Set([...sel, ...filtrados.map((r) => r.id!)]))}>Marcar visíveis</button>
        <button className="botao" onClick={() => setSel(new Set())}>Limpar marcação</button>
      </div>
      <p className="mb-2 text-sm" aria-live="polite">{filtrados.length} de {regs.length} etiqueta(s) • {escolhidos.length} marcada(s)</p>
      <div className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-auto rounded border border-marca-borda p-3 sm:grid-cols-3 lg:grid-cols-5">
        {filtrados.map((r) => (
          <div key={r.id} className={`rounded border p-2 text-xs ${sel.has(r.id!) ? 'border-marca-rosa bg-marca-lilas' : 'border-marca-borda'}`}>
            <label className="mb-1 flex cursor-pointer items-center gap-2 font-semibold">
              <input type="checkbox" checked={sel.has(r.id!)} onChange={() => alternar(r.id!)} />
              <span className="truncate font-mono">{r.controle?.pedido || r.rastreio || `#${r.original}`}</span>
            </label>
            <button className="block w-full" onClick={() => setAmpliada(r)} aria-label={`Ampliar etiqueta ${r.controle?.pedido || r.rastreio}`}>
              <img src={urls.get(r.id!)} alt="" className="w-full bg-white" loading="lazy" />
            </button>
            <div className="mt-1 truncate" title={r.controle?.destinatario}>{r.controle?.destinatario || '—'}</div>
            <div className="truncate font-mono" title={r.sku}>{r.sku || '—'}</div>
            <div className="truncate text-marca-suave">{new Date(r.data).toLocaleString('pt-BR')} • {r.tipo}</div>
          </div>
        ))}
        {!filtrados.length && <p className="col-span-full p-6 text-center text-marca-suave">{carregando ? 'Carregando…' : 'Nenhuma etiqueta encontrada.'}</p>}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="botao-principal" disabled={!escolhidos.length} onClick={() => baixar('txt')}>Baixar marcadas em TXT</button>
        <button className="botao" disabled={!escolhidos.length} onClick={() => baixar('pdf')}>Baixar marcadas em PDF</button>
        <button className="botao" disabled={!escolhidos.length} onClick={() => baixar('png')}>Baixar marcadas em PNG</button>
      </div>
      {msg && <p className="mt-3 text-sm text-marca-roxo">{msg}</p>}
      {ampliada && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-overlay p-4" onClick={() => setAmpliada(null)} role="dialog" aria-label="Etiqueta ampliada">
          <img src={urls.get(ampliada.id!)} alt="Etiqueta ampliada" className="max-h-full max-w-full bg-white" />
        </div>
      )}
    </Modal>
  );
}
