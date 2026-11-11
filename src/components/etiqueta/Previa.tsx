import { useEffect, useState } from 'react';
import { Gray, toPngBlob } from '@/lib/etiqueta/imagem';

const cache = new WeakMap<Gray, Promise<string>>();
export function urlDaImagem(im: Gray) {
  let p = cache.get(im);
  if (!p) {
    p = toPngBlob(im).then((b) => URL.createObjectURL(b));
    cache.set(im, p);
  }
  return p;
}

const ZOOMS = ['Ajustar', '50%', '75%', '100%', '150%', '200%'] as const;

/** Prévia com "Ajustar à janela" e zoom (apenas visual: não altera a etiqueta nem os arquivos). */
export function Previa({ imagem, vazio }: { imagem: Gray | null; vazio: string }) {
  const [url, setUrl] = useState('');
  const [zoom, setZoom] = useState<(typeof ZOOMS)[number]>('Ajustar');
  useEffect(() => {
    let vivo = true;
    if (imagem) urlDaImagem(imagem).then((u) => vivo && setUrl(u));
    else setUrl('');
    return () => {
      vivo = false;
    };
  }, [imagem]);
  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center gap-2 text-sm text-marca-suave">
        Visualização:
        <select className="rounded border border-marca-borda bg-white px-2 py-1" value={zoom} onChange={(e) => setZoom(e.target.value as typeof zoom)}>
          {ZOOMS.map((z) => (
            <option key={z}>{z === 'Ajustar' ? 'Ajustar à janela' : z}</option>
          ))}
        </select>
        {imagem && <span>{imagem.w} × {imagem.h} pontos</span>}
      </div>
      <div className="min-h-[420px] flex-1 overflow-auto rounded border border-marca-borda bg-[repeating-conic-gradient(#f3eef2_0%_25%,#fff_0%_50%)] bg-[length:20px_20px] p-3">
        {imagem && url ? (
          <img
            src={url}
            alt="Prévia"
            className={zoom === 'Ajustar' ? 'mx-auto max-h-[70vh] max-w-full border border-marca-borda bg-white shadow' : 'border border-marca-borda bg-white shadow'}
            style={zoom === 'Ajustar' ? { imageRendering: 'auto' } : { width: (imagem.w * parseInt(zoom)) / 100, maxWidth: 'none', imageRendering: 'pixelated' }}
          />
        ) : (
          <div className="flex h-full min-h-[400px] items-center justify-center text-center text-marca-suave">{vazio}</div>
        )}
      </div>
    </div>
  );
}
