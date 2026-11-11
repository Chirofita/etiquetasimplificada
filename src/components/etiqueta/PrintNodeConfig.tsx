import { useState } from 'react';
import { apagarConfig, carregarConfig, impressoras, salvarConfig } from '@/lib/etiqueta/printnode';

export function PrintNodeConfig({ fechar }: { fechar: () => void }) {
  const inicial = carregarConfig();
  const [chave, setChave] = useState(inicial.chave);
  const [lista, setLista] = useState<{ id: number; nome: string; computador: string; estado: string }[]>(
    inicial.impressoraId ? [{ id: inicial.impressoraId, nome: inicial.impressoraNome, computador: '', estado: '' }] : [],
  );
  const [escolhida, setEscolhida] = useState<number | null>(inicial.impressoraId);
  const [msg, setMsg] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function testar() {
    setOcupado(true);
    setMsg('Consultando o PrintNode…');
    try {
      const l = await impressoras(chave);
      setLista(l);
      setMsg(l.length ? `${l.length} impressora(s) encontrada(s). Escolha uma e salve.` : 'Chave válida, mas nenhuma impressora na conta. Abra o PrintNode Client no computador da impressora.');
      if (l.length && !l.some((p) => p.id === escolhida)) setEscolhida(l[0].id);
    } catch (e) {
      setMsg((e as Error).message);
    }
    setOcupado(false);
  }

  return (
    <Modal titulo="PrintNode" fechar={fechar}>
      <p className="mb-3 text-sm text-marca-suave">
        Requer conta em printnode.com e o PrintNode Client aberto no computador da impressora. O envio é o mesmo ZPL do TXT: use uma impressora ZPL (Zebra ou compatível).
        A chave fica guardada só neste navegador.
      </p>
      <label className="text-sm font-semibold text-marca-escuro">Chave da API (printnode.com › Account › API)</label>
      <input className="campo mt-1 w-full" type="password" value={chave} onChange={(e) => setChave(e.target.value)} />
      <button className="botao mt-3" disabled={ocupado || !chave.trim()} onClick={testar}>Testar chave e buscar impressoras</button>
      {lista.length > 0 && (
        <div className="mt-4">
          <label className="text-sm font-semibold text-marca-escuro">Impressora</label>
          <select className="campo mt-1 w-full" value={escolhida ?? ''} onChange={(e) => setEscolhida(Number(e.target.value))}>
            {lista.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nome}{p.computador ? ` • ${p.computador}` : ''}{p.estado ? ` • ${p.estado}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}
      {msg && <p className="mt-3 whitespace-pre-line text-sm text-marca-roxo">{msg}</p>}
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        <button className="botao" onClick={() => { apagarConfig(); setChave(''); setLista([]); setEscolhida(null); setMsg('Configuração removida deste navegador.'); }}>
          Remover configuração
        </button>
        <button
          className="botao-principal"
          disabled={!chave.trim() || !escolhida}
          onClick={() => {
            const p = lista.find((x) => x.id === escolhida);
            salvarConfig({ chave: chave.trim(), impressoraId: escolhida, impressoraNome: p?.nome || `Impressora ${escolhida}` });
            fechar();
          }}
        >
          Salvar
        </button>
      </div>
    </Modal>
  );
}

export function Modal({ titulo, fechar, children, largo }: { titulo: string; fechar: () => void; children: React.ReactNode; largo?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && fechar()}>
      <div className={`max-h-[92vh] w-full overflow-auto rounded-lg bg-white shadow-xl ${largo ? 'max-w-6xl' : 'max-w-xl'}`}>
        <div className="flex items-center justify-between border-b-4 border-marca-rosa bg-marca-escuro px-5 py-3 text-white">
          <h2 className="text-lg font-bold">{titulo}</h2>
          <button className="text-2xl leading-none text-white/80 hover:text-white" onClick={fechar} aria-label="Fechar">×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
