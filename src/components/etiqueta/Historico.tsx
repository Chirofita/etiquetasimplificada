import { useEffect, useMemo, useState } from 'react';
import { apagarAntigos, listar, marcarImpresso, type RegistroEtiqueta } from '@/lib/etiqueta/historico';
import { Modal } from './PrintNodeConfig';

/** Histórico de exportações: busca, reexportação sem repetir OCR, impressão informada e limpeza. */
export function Historico({
  fechar,
  reexportar,
}: {
  fechar: () => void;
  reexportar: (registros: RegistroEtiqueta[], formato: 'txt' | 'pdf' | 'printnode') => Promise<void>;
}) {
  const [regs, setRegs] = useState<RegistroEtiqueta[]>([]);
  const [busca, setBusca] = useState('');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState('');
  const recarregar = () => listar().then(setRegs).catch((e) => setMsg(String(e)));
  useEffect(() => {
    recarregar();
  }, []);
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase();
    if (!t) return regs;
    return regs.filter((r) =>
      [r.controle?.pedido, r.controle?.destinatario, r.rastreio, r.arquivo, r.sku].some((v) => (v || '').toLowerCase().includes(t)),
    );
  }, [regs, busca]);
  const escolhidos = regs.filter((r) => sel.has(r.id!));
  const alternar = (id: number) => setSel((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  });

  return (
    <Modal titulo="Histórico de exportações" fechar={fechar} largo>
      <p className="mb-3 text-sm text-marca-suave">
        Guardado só neste navegador. Reexportar usa a imagem e os dados daquela exportação, sem repetir o OCR.
        Exportado, reexportação e impressão informada são estados distintos.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="campo flex-1" placeholder="Buscar por pedido, nome, rastreio, SKU ou arquivo" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <button className="botao" onClick={() => setSel(new Set(filtrados.map((r) => r.id!)))}>Selecionar visíveis</button>
        <button className="botao" onClick={() => setSel(new Set())}>Limpar seleção</button>
      </div>
      <div className="max-h-[50vh] overflow-auto rounded border border-marca-borda">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-marca-lilas text-left text-marca-escuro">
            <tr>
              <th className="p-2"></th><th className="p-2">Data</th><th className="p-2">Pedido</th><th className="p-2">Destinatário</th>
              <th className="p-2">Rastreio</th><th className="p-2">Tipo</th><th className="p-2">Impressão informada</th><th className="p-2">Arquivo</th>
            </tr>
          </thead>
          <tbody>
            {filtrados.map((r) => (
              <tr key={r.id} className={`cursor-pointer border-t border-marca-borda ${sel.has(r.id!) ? 'bg-marca-lilas' : 'hover:bg-marca-fundo'}`} onClick={() => alternar(r.id!)}>
                <td className="p-2"><input type="checkbox" readOnly checked={sel.has(r.id!)} /></td>
                <td className="p-2 whitespace-nowrap">{new Date(r.data).toLocaleString('pt-BR')}</td>
                <td className="p-2 font-mono">{r.controle?.pedido || '—'}</td>
                <td className="p-2">{r.controle?.destinatario || '—'}</td>
                <td className="p-2 font-mono">{r.rastreio || '—'}</td>
                <td className="p-2">{r.tipo}</td>
                <td className="p-2 whitespace-nowrap">{r.impressoEm ? new Date(r.impressoEm).toLocaleString('pt-BR') : '—'}</td>
                <td className="p-2">{r.arquivo}</td>
              </tr>
            ))}
            {!filtrados.length && (
              <tr><td colSpan={8} className="p-6 text-center text-marca-suave">Nenhum registro.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="botao-principal" disabled={!escolhidos.length} onClick={() => reexportar(escolhidos, 'txt').then(recarregar)}>Exportar seleção TXT</button>
        <button className="botao" disabled={!escolhidos.length} onClick={() => reexportar(escolhidos, 'pdf').then(recarregar)}>Exportar seleção PDF</button>
        <button className="botao" disabled={!escolhidos.length} onClick={() => reexportar(escolhidos, 'printnode').then(recarregar)}>Imprimir seleção via PrintNode</button>
        <button className="botao" disabled={!escolhidos.length} onClick={async () => { await marcarImpresso(escolhidos.map((r) => r.id!)); setMsg(`${escolhidos.length} registro(s) marcados como impressos (informado por você; a impressora não é consultada).`); recarregar(); }}>
          Informar que imprimi a seleção
        </button>
        <div className="flex-1" />
        <button
          className="botao"
          onClick={async () => {
            const t = window.prompt('Apagar imagens e dados das etiquetas exportadas há mais de quantos dias?', '90');
            if (t === null) return;
            const dias = Number(t);
            if (!window.confirm(`Apagar os registros com mais de ${dias} dia(s)? Essas etiquetas deixam de ser reconhecidas como repetidas. Não dá para desfazer.`)) return;
            try {
              const n = await apagarAntigos(dias);
              setMsg(`${n} registro(s) apagados.`);
              setSel(new Set());
              recarregar();
            } catch (e) {
              setMsg((e as Error).message);
            }
          }}
        >
          Apagar registros antigos…
        </button>
      </div>
      {msg && <p className="mt-3 text-sm text-marca-roxo">{msg}</p>}
    </Modal>
  );
}
