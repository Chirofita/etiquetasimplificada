import { useEffect, useMemo, useRef, useState } from 'react';
import { buscar, textoDoPedido } from '@/lib/etiqueta/busca';
import { Gray, toImageData } from '@/lib/etiqueta/imagem';
import type { Pedido } from '@/lib/etiqueta/lote';
import { Modal } from './PrintNodeConfig';

export type FormatoVisualizador = 'pdf' | 'txt' | 'png';
export type TipoEtiqueta = 'simplificada' | 'normal';

/** A etiqueta de cada pedido no tipo pedido: simplificada = a montada pelo programa; normal = a etiqueta de envio como
 * veio no arquivo (imagem de 1 ponto = ainda não desenhada). */
export function imagemDoPedido(p: Pick<Pedido, 'resultado' | 'envio'>, tipo: TipoEtiqueta): Gray | null {
  if (tipo === 'simplificada') return p.resultado;
  return p.envio && p.envio.w > 1 && p.envio.h > 1 ? p.envio : null;
}

function Miniatura({ imagem, largura = 220 }: { imagem: Gray | null; largura?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !imagem) return;
    const grande = document.createElement('canvas');
    grande.width = imagem.w; grande.height = imagem.h;
    grande.getContext('2d')!.putImageData(toImageData(imagem), 0, 0);
    const escala = largura / imagem.w;
    c.width = Math.round(imagem.w * escala); c.height = Math.round(imagem.h * escala);
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(grande, 0, 0, c.width, c.height);
  }, [imagem, largura]);
  if (!imagem) return <div className="flex aspect-[2/3] items-center justify-center bg-marca-fundo p-2 text-center text-marca-suave">Etiqueta indisponível</div>;
  return <canvas ref={ref} className="w-full bg-white" />;
}

/** Visualizador do lote aberto: pesquisa, miniaturas, marcar quais e extrair só elas em PDF, TXT ou PNG, na etiqueta
 * simplificada (padrão) ou na normal (a do arquivo). Função à parte: não altera o lote nem o processamento. */
export function Visualizador({
  fechar, pedidos, abrirArquivo, extrair,
}: {
  fechar: () => void;
  pedidos: Pedido[];
  abrirArquivo: () => void;
  extrair: (escolhidos: Pedido[], formato: FormatoVisualizador, tipo: TipoEtiqueta) => Promise<void>;
}) {
  const [busca, setBusca] = useState('');
  const [tipo, setTipo] = useState<TipoEtiqueta>('simplificada');
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [ampliada, setAmpliada] = useState<Pedido | null>(null);
  const [msg, setMsg] = useState('');
  const [trabalhando, setTrabalhando] = useState(false);
  const filtrados = useMemo(() => buscar(pedidos, busca, textoDoPedido), [pedidos, busca]);
  const disponivel = (p: Pedido) => imagemDoPedido(p, tipo) !== null;
  const escolhidos = pedidos.filter((p) => sel.has(p.numero) && disponivel(p));
  const alternar = (n: number) => setSel((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  async function baixar(formato: FormatoVisualizador) {
    if (formato === 'png' && escolhidos.length > 10 && !window.confirm(`O PNG baixa um arquivo por etiqueta (${escolhidos.length}). Continuar?`)) return;
    setTrabalhando(true);
    try {
      await extrair(escolhidos, formato, tipo);
      setMsg(`${escolhidos.length} etiqueta(s) ${tipo === 'simplificada' ? 'simplificadas' : 'normais'} enviadas para download em ${formato.toUpperCase()}.`);
    } catch (e) {
      setMsg(`Erro: ${(e as Error).message}`);
    } finally {
      setTrabalhando(false);
    }
  }

  return (
    <Modal titulo="Visualizador de etiquetas" fechar={fechar} largo>
      {!pedidos.length ? (
        <div className="p-6 text-center">
          <p className="mb-4 text-marca-suave">Abra o arquivo (ZIP, TXT, PDF ou XLSX) para ver as etiquetas, pesquisar e extrair só as que você quer.</p>
          <button className="botao-principal" onClick={() => { fechar(); abrirArquivo(); }}>Abrir arquivo…</button>
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm text-marca-suave">
            Etiquetas do lote aberto. Pesquise, marque as que quer e extraia só elas. Isto não altera o lote.
          </p>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input className="campo flex-1" placeholder="Pesquisar por ID do pedido, nome da cliente, SKU ou rastreio" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus />
            <div className="flex gap-1" role="group" aria-label="Tipo de etiqueta">
              <button className={tipo === 'simplificada' ? 'botao-principal' : 'botao'} aria-pressed={tipo === 'simplificada'} onClick={() => setTipo('simplificada')}>Simplificada</button>
              <button className={tipo === 'normal' ? 'botao-principal' : 'botao'} aria-pressed={tipo === 'normal'} onClick={() => setTipo('normal')}>Normal (do arquivo)</button>
            </div>
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span aria-live="polite">{filtrados.length} de {pedidos.length} etiqueta(s) • {escolhidos.length} marcada(s)</span>
            <button className="botao" onClick={() => setSel(new Set([...sel, ...filtrados.filter(disponivel).map((p) => p.numero)]))}>Marcar visíveis</button>
            <button className="botao" onClick={() => setSel(new Set())}>Limpar marcação</button>
            <button className="botao ml-auto" onClick={() => { fechar(); abrirArquivo(); }}>Abrir outro arquivo…</button>
          </div>
          <div className="grid max-h-[55vh] grid-cols-2 gap-3 overflow-auto rounded border border-marca-borda p-3 sm:grid-cols-3 lg:grid-cols-5">
            {filtrados.map((p) => {
              const ok = disponivel(p);
              return (
                <div key={p.numero} className={`rounded border p-2 text-xs ${sel.has(p.numero) && ok ? 'border-marca-rosa bg-marca-lilas' : 'border-marca-borda'}`}>
                  <label className="mb-1 flex cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" disabled={!ok} checked={sel.has(p.numero) && ok} onChange={() => alternar(p.numero)} />
                    <span className="truncate font-mono">#{p.numero} {p.controle?.pedido || ''}</span>
                  </label>
                  <button className="block w-full" disabled={!ok} onClick={() => setAmpliada(p)} aria-label={`Ampliar etiqueta ${p.numero}`}>
                    <Miniatura imagem={imagemDoPedido(p, tipo)} />
                  </button>
                  <div className="mt-1 truncate" title={p.controle?.destinatario}>{p.controle?.destinatario || '—'}</div>
                  <div className="truncate font-mono" title={p.sku}>{p.sku || '—'}</div>
                  {!ok && tipo === 'simplificada' && <div className="text-error">{p.erro || 'ainda não pronta'}</div>}
                </div>
              );
            })}
            {!filtrados.length && <p className="col-span-full p-6 text-center text-marca-suave">Nenhuma etiqueta encontrada.</p>}
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button className="botao-principal" disabled={!escolhidos.length || trabalhando} onClick={() => baixar('pdf')}>Extrair em PDF</button>
            <button className="botao" disabled={!escolhidos.length || trabalhando} onClick={() => baixar('txt')}>Extrair em TXT</button>
            <button className="botao" disabled={!escolhidos.length || trabalhando} onClick={() => baixar('png')}>Extrair em PNG</button>
          </div>
        </>
      )}
      {msg && <p className="mt-3 text-sm text-marca-roxo">{msg}</p>}
      {ampliada && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-overlay p-4" onClick={() => setAmpliada(null)} role="dialog" aria-label="Etiqueta ampliada">
          <div className="max-h-full w-[min(90vw,560px)] overflow-auto"><Miniatura imagem={imagemDoPedido(ampliada, tipo)} largura={816} /></div>
        </div>
      )}
    </Modal>
  );
}
