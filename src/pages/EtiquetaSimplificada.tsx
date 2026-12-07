import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gray, fromPngBlob, rotate270, toPngBlob } from '@/lib/etiqueta/imagem';
import { gerarZpl, lerZpl } from '@/lib/etiqueta/zpl';
import { ORIENTACOES, type Orientacao } from '@/lib/etiqueta/montagem';
import { aprenderConferencia, criarPedidos, criarPedidosChecklist, criarPedidosEnvios, criarPedidosPlanilha, criarPedidosTiktokPdf, criarPedidosMl, ligarControle, type DeclaracaoPdf, lojaDe, montar, paginasExtras, processar, type Configuracao, type Loja, type Pedido } from '@/lib/etiqueta/lote';
import * as mlPdf from '@/lib/etiqueta/mercadolivre-pdf';
import { eArquivoMl, liberarDesenhos, paginasDoPdf, vendasDasPaginas, type VendaMl } from '@/lib/etiqueta/mercadolivre';
import { declaracoesDasPaginas, eDeclaracao } from '@/lib/etiqueta/declaracao';
import { desenharPaginaTiktok, eTiktokPdf, pedidosTiktokDasPaginas, type PedidoTiktokPdf } from '@/lib/etiqueta/tiktok-pdf';
import { desenharEtiquetaPdf, eEtiquetasPdf, etiquetasDasPaginas, lerPlanilhaShopee, parear, type EtiquetaPdf } from '@/lib/etiqueta/shopee-planilha';
import { checklistsDasPaginas, eChecklist, type Checklist } from '@/lib/etiqueta/checklist';
import { eArquivoTiktok } from '@/lib/etiqueta/tiktok';
import { identificar } from '@/lib/etiqueta/identidade';
import { abrirZips } from '@/lib/etiqueta/zip';
import * as letras from '@/lib/etiqueta/letras';
import { classificar, registrar, type RegistroEtiqueta, type Situacao } from '@/lib/etiqueta/historico';
import { destaqueQuantidade } from '@/lib/etiqueta/quantidade';
import { montarResumo, type Controle } from '@/lib/etiqueta/controle';
import { baixar, pdfDoLote, semExtensao } from '@/lib/etiqueta/exportar';
import { prepararOcr } from '@/lib/etiqueta/ocr';
import { carregarConfig, enviar } from '@/lib/etiqueta/printnode';
import { Previa } from '@/components/etiqueta/Previa';
import { Historico } from '@/components/etiqueta/Historico';
import { Visualizador, imagemDoPedido, type FormatoVisualizador, type TipoEtiqueta } from '@/components/etiqueta/Visualizador';
import { PrintNodeConfig } from '@/components/etiqueta/PrintNodeConfig';
import { Button } from '@/components/ui/button';
import { Moon, Sun, X } from 'lucide-react';
import { FILTROS, alternarFiltro, correspondeFiltro, naoSalvos, ordemDeSaida, organizarPorLoja, pendencias, planejarNumero, imagemNumerada, proximaPendencia, zplNumerado, type FiltroLote } from '@/lib/atualizacao';

type Aba = 'lote' | 'etiqueta' | 'envio' | 'lista' | 'controle';
const ABAS: [Aba, string][] = [
  ['lote', 'Lote e seleção'], ['etiqueta', 'Etiqueta simplificada'], ['envio', 'Envio original'], ['lista', 'Lista original'], ['controle', 'Dados de controle (TXT)'],
];
const pronto = (p: Pedido) => p.resultado !== null && !p.erro;
const repetida = (s: Situacao) => s === 'Já exportada' || s === 'Repetida no lote';

/** Itens a exportar (do lote atual ou recuperados do histórico). */
interface Exportavel {
  numero: number;
  resultado: Gray;
  sku: string;
  controle: Controle | null;
  identidade: { hash: string; rastreio: string } | null;
  /** TikTok: etiquetas extras com a lista do pedido, logo depois da etiqueta (não numeradas, como no desktop). */
  extras: Gray[];
}
const NOMES_LOJA = { shopee: 'Shopee', tiktok: 'TikTok Shop', mercadolivre: 'Mercado Livre' } as const;
const LIMITE_PEDIDOS = 300; // vários arquivos juntos (cada arquivo: até 100), como no desktop

// Tela inicial (como a do desktop): cartão central com as abas das lojas, a área de arquivos e os Ajustes recolhidos.
type LojaAba = 'shopee' | 'mercado-livre' | 'tiktok';
const LOJAS: { id: LojaAba; nome: string; logo: string; logoClaro?: string; emBreve?: boolean }[] = [
  { id: 'shopee', nome: 'Shopee', logo: '/icones/shopee_aba.png' },
  { id: 'mercado-livre', nome: 'Mercado Livre', logo: '/icones/mercadolivre_aba.png' },
  { id: 'tiktok', nome: 'TikTok Shop', logo: '/icones/tiktok_aba.png', logoClaro: '/icones/tiktok_aba_claro.png' },
];
const ABA_DA_LOJA: Record<Loja, LojaAba> = { shopee: 'shopee', tiktok: 'tiktok', mercadolivre: 'mercado-livre' };
const DICAS: Record<LojaAba | 'misto', [string, string]> = {
  shopee: ['Abra o arquivo da Shopee', 'Use "Etiqueta de Envio e Lista de Empacotamento" para sair com SKU. O ZIP baixado abre direto.'],
  'mercado-livre': ['Abra o arquivo do Mercado Livre', 'O ZIP baixado já traz o TXT e o Controle.pdf (de onde vêm o SKU, a quantidade e a variação). Também dá para abrir os dois arquivos juntos.'],
  tiktok: ['Abra o arquivo do TikTok Shop', 'Use "Shipping label + Packing slip" do Seller Center.'],
  misto: ['Abra os arquivos dos pedidos', 'Shopee, TikTok Shop e Mercado Livre — inclusive juntos, ou vários ZIPs num só.'],
};

/** Opções em pílulas (como os Ajustes do desktop). */
function Pilulas<T extends string | number | boolean>({ opcoes, valor, mudar, desabilitado }: {
  opcoes: [T, string][]; valor: T; mudar: (v: T) => void; desabilitado?: boolean;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {opcoes.map(([v, texto]) => (
        <button key={String(v)} type="button" disabled={desabilitado} aria-pressed={valor === v} onClick={() => mudar(v)}
          className={`rounded-full border px-3 py-1 text-sm transition disabled:cursor-not-allowed disabled:opacity-50 ${valor === v ? 'border-marca-rosa bg-action font-semibold text-action-foreground' : 'border-marca-borda text-marca-suave hover:text-marca-texto'}`}>
          {texto}
        </button>
      ))}
    </div>
  );
}

export default function EtiquetaSimplificada() {
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const ref = useRef<Pedido[]>([]);
  ref.current = pedidos;
  const [indice, setIndice] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [progresso, setProgresso] = useState({ feito: 0, total: 0, etapa: '' });
  const [orientacao, setOrientacao] = useState<Orientacao>('horizontal-rolo');
  const [altura, setAltura] = useState(1248);
  const [dpi, setDpi] = useState<203 | 300 | 600>(203);
  const [gerarResumo, setGerarResumo] = useState(true);
  const [tema, setTema] = useState<'escuro' | 'claro'>('escuro');
  const [numerar, setNumerar] = useState(true);
  // Sempre ativa ao abrir (como no desktop): dá para desmarcar num lote; na próxima abertura volta marcada.
  const [agrupada, setAgrupada] = useState(true);
  const [filtro, setFiltro] = useState<FiltroLote>('');
  const [salvos, setSalvos] = useState<Set<number>>(new Set());
  const [semNumero, setSemNumero] = useState(0);
  const [letrasTotal, setLetrasTotal] = useState(0);
  const entradaLetras = useRef<HTMLInputElement>(null);
  const [lojaEscolhida, setLojaEscolhida] = useState<LojaAba>('shopee'); // aba clicada (vale enquanto não há lote)
  const [ajustesAbertos, setAjustesAbertos] = useState(false); // fechados por padrão, como no desktop
  useEffect(() => {
    try {
      setTema(localStorage.getItem('tema') === 'claro' ? 'claro' : 'escuro');
      setNumerar(localStorage.getItem('numerar') !== 'false');
    } catch { /* armazenamento indisponível: manter padrões */ }
    setLetrasTotal(letras.padrao().tamanho);
  }, []);
  async function importarLetras(f: File) {
    try {
      const r = letras.importar(await f.text());
      setLetrasTotal(r.total);
      if (ref.current.length && !ocupado) revalidarTravas(ref.current, cfg); // as travas do lote aberto já aproveitam
      setAviso({ tipo: 'ok', texto: `Letras importadas: ${r.novos} desenho(s) novo(s), ${r.total} no total.${pedidos.length ? ' As travas do lote aberto foram refeitas.' : ''}` });
    } catch (e) {
      setAviso({ tipo: 'erro', texto: `Não foi possível importar as letras: ${(e as Error).message}` });
    }
  }
  function mudarTema(valor: 'escuro' | 'claro') {
    setTema(valor);
    try { localStorage.setItem('tema', valor); } catch { /* escolha nesta sessão */ }
  }
  function mudarNumeracao(valor: boolean) {
    setNumerar(valor);
    try { localStorage.setItem('numerar', String(valor)); } catch { /* escolha nesta sessão */ }
  }
  function fecharLote() {
    const faltam = naoSalvos(pedidos, salvos);
    if (!window.confirm(`Fechar lote? ${faltam} pedido(s) ainda não foram salvos nem enviados.\n\nOs pedidos sairão da tela. O histórico será mantido.`)) return;
    setPedidos([]); ref.current = []; setIndice(0); setArquivo(''); setAba('lote');
    setFiltro(''); setSalvos(new Set()); setSemNumero(0); setAviso(null);
  }
  async function salvarSelecao(formato: 'txt' | 'pdf' | 'printnode') {
    const selecionados = ref.current.filter((p) => p.selecionado);
    const pendentes = selecionados.filter((p) => !pronto(p)).length;
    if (pendentes && !window.confirm(`${pendentes} pedido(s) selecionados estão com erro ou pendentes.\n\nSalvar ou enviar apenas os prontos?\nEscolha Não / Cancelar para conferir as pendências.`)) {
      setFiltro('pendente'); setAba('lote'); return;
    }
    // Prontos, mas com algo a conferir (reforço travado, variação, quantidade...): avisa antes; você decide.
    const comPendencia = selecionados.filter(pronto).map((p) => ({ n: ref.current.indexOf(p) + 1, lista: pendencias(p) })).filter((x) => x.lista.length);
    if (comPendencia.length) {
      let linhas = comPendencia.slice(0, 12).map((x) => `Pedido ${String(x.n).padStart(2, '0')}: ${x.lista.join(', ')}`).join('\n');
      if (comPendencia.length > 12) linhas += `\n… e mais ${comPendencia.length - 12}`;
      if (!window.confirm(`${comPendencia.length} pedido(s) selecionado(s) têm algo a conferir:\n\n${linhas}\n\nSalvar mesmo assim?\n(Cancelar = mostrar só os pendentes para conferir)`)) {
        setFiltro('pendente'); setAba('lote'); return;
      }
    }
    const items = exportaveis(selecionados.filter(pronto));
    if (formato === 'printnode') await imprimirPrintNode(items);
    else await exportar(items, formato);
  }
  function prepararSaida(items: Exportavel[], usarNumeracao: boolean) {
    const ordenados = ordemDeSaida(items, agrupada);
    // Girada = montada para o rolo 10×15 (o TikTok vertical também tem 816 × 1200, mas não é girado).
    const girada = (item: Exportavel) => item.controle?.girada ?? (item.resultado.w === 816 && item.resultado.h === 1200);
    const numeros = ordenados.map((item, i) => usarNumeracao ? planejarNumero(item.resultado, i + 1, ordenados.length, girada(item)) : null);
    setSemNumero(usarNumeracao ? numeros.filter((n) => !n).length : 0);
    return { ordenados, numeros };
  }
  const [arquivo, setArquivo] = useState('');
  const [aba, setAba] = useState<Aba>('lote');
  const [modal, setModal] = useState<'' | 'historico' | 'visualizador' | 'printnode'>('');
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const cfg: Configuracao = { orientacao, altura };

  const atualizar = useCallback((i: number, m: Partial<Pedido>) => {
    setPedidos((lista) => lista.map((p, k) => (k === i ? { ...p, ...m } : p)));
  }, []);

  const atualizarSituacoes = useCallback(async (base?: Pedido[]) => {
    const lista = base ?? ref.current;
    if (!lista.length) return;
    try {
      const comId = lista.map((p) => p.identidade);
      const estados = await classificar(comId.filter(Boolean) as NonNullable<Pedido['identidade']>[]);
      const porIndice: Situacao[] = [];
      let k = 0;
      lista.forEach((p) => porIndice.push(p.identidade ? estados[k++] : 'Histórico indisponível'));
      setPedidos((atual) => atual.map((p, i) => ({ ...p, identidade: p.identidade ?? lista[i]?.identidade ?? null, situacao: porIndice[i] ?? p.situacao })));
    } catch {
      setPedidos((atual) => atual.map((p) => ({ ...p, situacao: 'Histórico indisponível' })));
    }
  }, []);

  /** O lote inteiro aproveita o que foi aprendido: os pedidos ainda com "reforço travado" são remontados (sem OCR) com
   * o dicionário de agora. Sem isso, os primeiros pedidos do lote ficam travados mesmo depois que os seguintes
   * confirmaram as mesmas letras (medido no lote real da TikTok: os 6 primeiros). */
  function revalidarTravas(lista: Pedido[], c: Configuracao): Pedido[] {
    let mudou = false;
    const nova = lista.map((p) => {
      if (!p.resultado || p.erro || !p.controle?.travados?.length) return p;
      const m = montar(p, c);
      if (m.erro || !m.resultado) return p; // não piora: mantém a etiqueta que já existia
      mudou = true;
      return { ...p, ...m };
    });
    if (mudou) {
      ref.current = nova;
      setPedidos((atual) => atual.map((p, i) => (nova[i] !== lista[i] ? { ...p, resultado: nova[i].resultado, erro: nova[i].erro, controle: nova[i].controle } : p)));
    }
    return nova;
  }

  async function processarLote(entradaLista: Pedido[], c: Configuracao) {
    const lista = [...entradaLista];
    setOcupado(true);
    // Só carrega o leitor de texto (OCR, que baixa arquivos grandes) se algum pedido precisar dele. Mercado Livre e os
    // PDFs da Shopee (etiqueta + checklist) e do TikTok Shop (etiqueta + Packing List) já trazem os dados exatos do texto.
    const precisaOcr = (p: Pedido) => lojaDe(p) !== 'mercadolivre' && !p.controle?.exato && !(p.declaracao?.checklist?.dados && p.declaracao.checklist.rastreio);
    if (lista.some(precisaOcr)) {
      setProgresso({ feito: 0, total: lista.length, etapa: 'Carregando o leitor de texto (OCR)…' });
      try {
        await prepararOcr();
      } catch {
        setAviso({ tipo: 'erro', texto: 'Não foi possível carregar o OCR (precisa de internet na primeira vez). Digite os SKUs manualmente.' });
      }
    }
    for (let i = 0; i < lista.length; i++) {
      setProgresso({ feito: i, total: lista.length, etapa: `Lendo pedido ${i + 1} de ${lista.length}…` });
      const atual = { ...lista[i], ...(ref.current[i] ? { selecionado: ref.current[i].selecionado } : {}) };
      let m: Partial<Pedido>;
      try {
        m = await processar(atual, c);
      } catch (e) {
        m = { resultado: null, erro: (e as Error).message };
      }
      lista[i] = { ...atual, ...m };
      atualizar(i, m);
    }
    setProgresso({ feito: lista.length, total: lista.length, etapa: 'Refazendo as travas com o que o lote ensinou…' });
    revalidarTravas(lista.map((p, i) => ({ ...p, selecionado: ref.current[i]?.selecionado ?? p.selecionado })), c);
    setLetrasTotal(letras.padrao().tamanho);
    setProgresso({ feito: lista.length, total: lista.length, etapa: 'Verificando repetidas…' });
    await atualizarSituacoes(lista);
    setOcupado(false);
  }

  /** Abre um ou vários arquivos (Shopee, TikTok Shop e Mercado Livre podem vir juntos no mesmo lote), como no desktop.
   * Arquivo recusado não impede os outros: a recusa é avisada. Os pedidos são numerados em sequência no lote.
   * Mercado Livre: o Controle.pdf (produtos de cada venda) vem junto com o TXT; aberto sozinho depois, liga as vendas
   * aos pedidos do lote aberto que estavam sem venda. ZIP (o baixado da loja, ou vários ZIPs num só) abre direto: os
   * arquivos de dentro entram como se tivessem sido escolhidos. */
  async function abrir(escolhidos: File[]) {
    if (!escolhidos.length) return;
    if (ocupado) return setAviso({ tipo: 'erro', texto: 'Ainda processando o lote anterior. Aguarde terminar e abra o arquivo de novo.' });
    try {
      await abrirArquivos(escolhidos);
    } catch (e) {
      console.error(e);
      setAviso({ tipo: 'erro', texto: `Não foi possível abrir o arquivo: ${(e as Error)?.message ?? e}` });
    } finally {
      liberarDesenhos().catch(() => {});
    }
  }

  async function abrirArquivos(escolhidos: File[]) {
    setAviso({ tipo: 'ok', texto: `Lendo ${escolhidos.length} arquivo(s)…` });
    const { arquivos: abertos, recusados, ignorados } = await abrirZips(escolhidos);
    const origem = new Map(abertos.map((a) => [a.arquivo, a.origem]));
    const arquivos = abertos.map((a) => a.arquivo);
    const lista: Pedido[] = [];
    const ehPdf = (f: File) => /\.pdf$/i.test(f.name);
    let vendas: VendaMl[] | null = null;
    const pdfs: string[] = [];
    // PDF: o Controle.pdf do Mercado Livre ou a declaração de conteúdo da Shopee (modelo com a declaração em PDF).
    const declaracoes: DeclaracaoPdf[] = [];
    let paginasSemDeclaracao = 0;
    // Shopee, modelo "ZPL + Apenas a Lista de Empacotamento": o PDF é o "Checklist de carregamento" (um bloco por pedido).
    const checklists: Checklist[] = [];
    let blocosSemId = 0;
    // Shopee, modelo "planilha XLSX + etiquetas em PDF" (Central do Vendedor): pares exatos por ID do pedido e rastreio.
    const ehXlsx = (f: File) => /\.xlsx$/i.test(f.name);
    const planilha: Checklist[] = [];
    const etiquetasPdf: { pdf: Uint8Array; etiquetas: EtiquetaPdf[]; arquivo: string }[] = [];
    let etiquetasSemId = 0;
    // TikTok Shop em PDF (etiqueta + Packing List): o rastreio, que está nas duas páginas, liga uma à outra.
    const tiktokPdfs: { pdf: Uint8Array; pedidos: PedidoTiktokPdf[]; arquivo: string }[] = [];
    let tiktokSemPar = 0;
    // Mercado Livre em PDF (etiquetas 10x15 + folha de resumo): o número do Envio, nos dois lados, liga uma à outra.
    const mlPdfs: { pdf: Uint8Array; pares: mlPdf.ParMlPdf[]; arquivo: string }[] = [];
    const avisosMlPdf: string[] = [];
    for (const f of arquivos.filter(ehXlsx)) {
      try {
        if (f.size > 25 * 1024 * 1024) throw new Error('limite de 25 MB por arquivo.');
        const r = await lerPlanilhaShopee(new Uint8Array(await f.arrayBuffer()));
        if (!r) throw new Error('não é a planilha de pedidos da Shopee (faltam as colunas order_sn, tracking_number e product_info).');
        planilha.push(...r);
      } catch (e) {
        recusados.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    for (const f of arquivos.filter(ehPdf)) {
      try {
        if (f.size > 25 * 1024 * 1024) throw new Error('limite de 25 MB por arquivo.');
        const bytes = new Uint8Array(await f.arrayBuffer());
        let paginas;
        try {
          paginas = await paginasDoPdf(bytes.slice());
        } catch (e) {
          throw new Error(`Não foi possível ler o PDF (${(e as Error).message}).`);
        }
        if (mlPdf.eMercadoLivrePdf(paginas)) {
          const e = mlPdf.etiquetasDasPaginas(paginas);
          const r = mlPdf.parear(e.etiquetas, mlPdf.resumoDasPaginas(paginas));
          if (!r.pares.length) throw new Error('nenhuma etiqueta com produtos na folha de resumo (mesmo número de Envio).');
          mlPdfs.push({ pdf: bytes, pares: r.pares, arquivo: f.name });
          if (e.ignoradas) avisosMlPdf.push(`${f.name}: ${e.ignoradas} etiqueta(s) sem número de Envio legível foram ignoradas.`);
          if (r.semResumo.length) avisosMlPdf.push(`${f.name}: etiqueta(s) sem produtos na folha de resumo (não abertas): ${r.semResumo.join(', ')}.`);
          if (r.semProduto.length) avisosMlPdf.push(`${f.name}: envio(s) sem produto lido na folha de resumo (não abertos): ${r.semProduto.join(', ')}.`);
          if (r.resumoSemEtiqueta.length) avisosMlPdf.push(`${f.name}: envio(s) da folha de resumo sem etiqueta: ${r.resumoSemEtiqueta.join(', ')}.`);
          if (r.quantidadeDiferente.length) avisosMlPdf.push(`${f.name}: a quantidade da etiqueta não bate com a folha de resumo, confira: ${r.quantidadeDiferente.join(', ')}.`);
        } else if (eTiktokPdf(paginas)) {
          const r = pedidosTiktokDasPaginas(paginas);
          if (!r.pedidos.length) throw new Error('nenhuma etiqueta com Packing List de mesmo rastreio.');
          tiktokPdfs.push({ pdf: bytes, pedidos: r.pedidos, arquivo: f.name });
          tiktokSemPar += r.semPar + r.ilegiveis;
        } else if (eEtiquetasPdf(paginas)) {
          const r = etiquetasDasPaginas(paginas);
          if (!r.etiquetas.length) throw new Error('etiquetas sem ID de pedido ou rastreio legível.');
          etiquetasPdf.push({ pdf: bytes, etiquetas: r.etiquetas, arquivo: f.name });
          etiquetasSemId += r.ignoradas;
        } else if (eDeclaracao(paginas)) {
          const r = declaracoesDasPaginas(paginas);
          if (!r.declaracoes.length) throw new Error('declaração de conteúdo sem código de rastreamento legível.');
          declaracoes.push(...r.declaracoes.map((d) => ({ ...d, pdf: bytes, arquivo: f.name })));
          paginasSemDeclaracao += r.ignoradas;
        } else if (eChecklist(paginas)) {
          const r = checklistsDasPaginas(paginas);
          if (!r.pedidos.length) throw new Error('checklist de carregamento sem ID de pedido legível.');
          checklists.push(...r.pedidos);
          blocosSemId += r.ignoradas;
        } else {
          vendas = [...(vendas ?? []), ...vendasDasPaginas(paginas)];
          pdfs.push(f.name);
        }
      } catch (e) {
        recusados.push(`${f.name}: ${(e as Error).message} Em PDF são aceitos: Controle.pdf do Mercado Livre; Shopee (declaração de conteúdo, checklist de carregamento ou etiquetas da Central do Vendedor); TikTok Shop (etiqueta + Packing List).`);
      }
    }
    const nomePdf = pdfs.join(', ');
    const textos = arquivos.filter((f) => !ehPdf(f) && !ehXlsx(f));
    if (!textos.length && vendas && ref.current.some((p) => lojaDe(p) === 'mercadolivre')) {
      const { pedidos: novos, ligados } = ligarControle(ref.current, vendas, nomePdf);
      ref.current = novos;
      setPedidos(novos);
      setAviso(ligados
        ? { tipo: 'ok', texto: `${nomePdf}: ${ligados} pedido(s) do Mercado Livre ligados às vendas do PDF.` }
        : { tipo: 'erro', texto: `${nomePdf}: nenhuma venda deste PDF corresponde aos pedidos do Mercado Livre que estavam sem venda.` });
      if (ligados) processarLote(novos, cfg);
      return;
    }
    for (const f of textos) {
      try {
        if (f.size > 25 * 1024 * 1024) throw new Error('limite de 25 MB por arquivo.');
        if (/\.rar$/i.test(f.name)) throw new Error('RAR não é aceito; abra o ZIP baixado ou extraia e abra o TXT/ZPL original.');
        const texto = await f.text();
        let novos: Pedido[];
        if (eArquivoMl(texto)) novos = criarPedidosMl(texto, vendas, nomePdf);
        else if (eArquivoTiktok(texto)) novos = criarPedidos(await lerZpl(texto, true));
        else {
          // Shopee: o TXT de sempre (pares envio/lista) ou, no modelo com a declaração em PDF, só as etiquetas de envio.
          // O modelo novo só vale com a declaração aberta junto E com TODAS as etiquetas do TXT tendo um rastreio que
          // está na declaração; em qualquer outro caso, é o TXT de sempre (as duas imagens vêm em pé, 816 × 1218, então
          // o formato da imagem não separa os modelos).
          let soEnvios: Gray[] | null = null;
          let soChecklist: Gray[] | null = null;
          // Com o checklist de carregamento aberto junto, o TXT traz só as etiquetas de envio (o par é feito pelo ID do pedido).
          if (checklists.length && !declaracoes.length) soChecklist = await lerZpl(texto, true, false);
          else if (declaracoes.length) {
            const imagens = await lerZpl(texto, true, false);
            const conhecidos = new Set(declaracoes.map((d) => d.rastreio));
            const rastreios = await Promise.all(imagens.map(async (im) => (await identificar(im)).rastreio));
            if (rastreios.every((r) => r && conhecidos.has(r))) soEnvios = imagens;
          }
          try {
            novos = soChecklist ? criarPedidosChecklist(soChecklist, checklists)
              : soEnvios ? criarPedidosEnvios(soEnvios, declaracoes) : criarPedidos(await lerZpl(texto, true));
          } catch (e) {
            throw new Error(`${(e as Error).message} Se for o modelo "Etiqueta de Envio ZPL + Declaração de Conteúdo", abra o ZIP inteiro (ou o TXT e o PDF juntos).`);
          }
        }
        for (const p of novos) lista.push({ ...p, numero: lista.length + 1, arquivo: origem.get(f) ?? f.name });
      } catch (e) {
        recusados.push(`${f.name}: ${(e as Error).message}`);
      }
    }
    if (etiquetasPdf.length) {
      // PDF com o checklist impresso embaixo de cada etiqueta: os produtos vêm dele. Sem checklist, vêm da planilha XLSX.
      const todas = etiquetasPdf.flatMap((e) => e.etiquetas);
      const sozinhas = todas.filter((e) => !e.itens);
      if (sozinhas.length && !planilha.length) recusados.push(`${etiquetasPdf.map((e) => e.arquivo).join(', ')}: ${sozinhas.length} etiqueta(s) sem checklist de carregamento no PDF. Abra também a planilha de pedidos (XLSX).`);
      const r = parear(sozinhas, planilha);
      if (sozinhas.length && planilha.length) {
        if (r.semPlanilha.length) recusados.push(`Etiqueta(s) sem pedido na planilha: ${r.semPlanilha.join(', ')}.`);
        if (r.rastreioDiferente.length) recusados.push(`Rastreio da etiqueta diferente da planilha (não ligados): ${r.rastreioDiferente.join(', ')}.`);
      }
      const dadosDe = new Map<EtiquetaPdf, Checklist>(r.pares.map((x) => [x.etiqueta, { ...x.dados, destinatario: x.etiqueta.destinatario }]));
      for (const e of todas) if (e.itens) dadosDe.set(e, { id: e.id, pacote: '', itens: e.itens, pagina: e.pagina, rastreio: e.rastreio, destinatario: e.destinatario });
      const pares: { envio: Gray; dados: Checklist; rastreio: string }[] = [];
      for (const e of todas) {
        const dados = dadosDe.get(e);
        if (!dados) continue;
        const fonte = etiquetasPdf.find((f) => f.etiquetas.includes(e))!;
        pares.push({ envio: await desenharEtiquetaPdf(fonte.pdf, e), dados, rastreio: e.rastreio });
      }
      for (const p of criarPedidosPlanilha(pares)) lista.push({ ...p, numero: lista.length + 1, arquivo: etiquetasPdf[0].arquivo });
    }
    for (const m of mlPdfs) {
      const pares: { envio: Gray; dados: Checklist; rastreio: string }[] = [];
      for (const x of m.pares) pares.push({ envio: await mlPdf.desenharEtiquetaMl(m.pdf, x.etiqueta), dados: x.dados, rastreio: x.etiqueta.envio });
      for (const p of criarPedidosPlanilha(pares, 'mercadolivre')) lista.push({ ...p, numero: lista.length + 1, arquivo: m.arquivo });
    }
    recusados.push(...avisosMlPdf);
    for (const t of tiktokPdfs) {
      const pares: { envio: Gray; lista: Gray; dados: PedidoTiktokPdf }[] = [];
      for (const dados of t.pedidos)
        pares.push({ envio: await desenharPaginaTiktok(t.pdf, dados.paginaEtiqueta), lista: await desenharPaginaTiktok(t.pdf, dados.paginaLista), dados });
      for (const p of criarPedidosTiktokPdf(pares)) lista.push({ ...p, numero: lista.length + 1, arquivo: t.arquivo });
    }
    if (tiktokSemPar) recusados.push(`TikTok Shop (PDF): ${tiktokSemPar} página(s) sem etiqueta/Packing List de mesmo rastreio, ou ilegíveis, foram ignoradas. Confira se algum pedido ficou de fora.`);
    if (etiquetasSemId) recusados.push(`Etiquetas do PDF: ${etiquetasSemId} sem ID de pedido ou rastreio legível foram ignoradas.`);
    if (!lista.length)
      return setAviso({ tipo: 'erro', texto: recusados.length ? `Arquivo não suportado:\n${recusados.join('\n')}` : 'PDF lido, mas falta o TXT das etiquetas: selecione o TXT e o PDF juntos (ou abra o ZIP baixado).' });
    // Lote com mais de uma loja: Shopee, TikTok Shop e Mercado Livre, nessa ordem (dentro de cada loja, a ordem dos arquivos).
    lista.splice(0, lista.length, ...organizarPorLoja(lista));
    if (lista.length > LIMITE_PEDIDOS) return setAviso({ tipo: 'erro', texto: `${lista.length} pedidos: o limite é ${LIMITE_PEDIDOS} por vez. Abra menos arquivos.` });
    const avisos: string[] = [];
    if (recusados.length) avisos.push(`Alguns arquivos não foram abertos (os demais foram abertos normalmente):\n${recusados.join('\n')}`);
    const pedidosMl = lista.filter((p) => p.ml);
    if (pedidosMl.length && !vendas) avisos.push('Mercado Livre: falta o Controle.pdf (é dele que vêm o SKU, a quantidade e a variação). Abra o PDF agora (só ele) ou abra o TXT e o PDF juntos.');
    else if (pedidosMl.some((p) => !p.ml!.venda))
      avisos.push(`Mercado Livre: ${pedidosMl.filter((p) => !p.ml!.venda).length} de ${pedidosMl.length} pedido(s) não estão no Controle.pdf aberto (PDF de outro lote?). Confira antes de imprimir.`);
    if (blocosSemId) avisos.push(`Checklist de carregamento: ${blocosSemId} bloco(s) sem ID de pedido legível foram ignorados. Confira se algum pedido ficou sem lista.`);
    if (paginasSemDeclaracao) avisos.push(`Declaração de conteúdo: ${paginasSemDeclaracao} página(s) sem título ou sem código de rastreamento foram ignoradas. Confira se algum pedido ficou sem declaração.`);
    if (avisos.length) setAviso({ tipo: 'erro', texto: avisos.join('\n\n') });
    else if (ignorados) setAviso({ tipo: 'ok', texto: `ZIP aberto. ${ignorados} arquivo(s) de dentro que não são TXT, ZPL ou PDF foram ignorados.` });
    else setAviso(null);
    setPedidos(lista);
    setFiltro(''); setSalvos(new Set()); setSemNumero(0);
    ref.current = lista;
    setIndice(0);
    // Nome-base das exportações: o arquivo escolhido de onde vieram os pedidos (o TXT ou o ZIP), ou "lote-N-arquivos".
    const origens = [...new Set(lista.map((p) => p.arquivo ?? ''))];
    const agora = new Date(), p2 = (n: number) => String(n).padStart(2, '0');
    setArquivo(origens.length === 1 ? origens[0]
      : `lote-${origens.length}-arquivos-${agora.getFullYear()}${p2(agora.getMonth() + 1)}${p2(agora.getDate())}-${p2(agora.getHours())}${p2(agora.getMinutes())}.txt`);
    setAba('lote');
    processarLote(lista, cfg);
  }

  function invalidarTudo(texto: string) {
    setPedidos((l) => l.map((p) => ({ ...p, resultado: null, erro: texto })));
  }

  function mudarOrientacao(o: Orientacao) {
    setOrientacao(o);
    setAltura(o === 'vertical' ? 1280 : 1248);
    if (pedidos.length) invalidarTudo('Configuração alterada. Clique em Atualizar prévia ou Reprocessar lote.');
  }

  function reprocessar() {
    const min = orientacao === 'vertical' ? 1200 : 1248;
    if (!(altura >= min && altura <= 2400)) return setAviso({ tipo: 'erro', texto: `Altura entre ${min} e 2400 pontos nesta orientação.` });
    const lista = ref.current.map((p) => ({ ...p, resultado: null, erro: 'Reprocessando…' }));
    setPedidos(lista);
    ref.current = lista;
    processarLote(lista, cfg);
  }

  function atualizarPrevia() {
    const p = pedidos[indice];
    if (!p) return;
    aprenderConferencia(p); // clicar é conferência humana: ensina as letras (a trava passa a aceitar)
    const m = montar(p, cfg);
    const novos = ref.current.map((q, k) => (k === indice ? { ...q, ...m } : q));
    ref.current = novos;
    setPedidos(novos);
    revalidarTravas(novos, cfg);
    setLetrasTotal(letras.padrao().tamanho);
  }

  /** Conferido (F2): você conferiu o pedido aberto na declaração. Confirma (como Atualizar prévia, que ensina as
   * letras e refaz a trava) e abre o próximo pedido pendente, para resolver as pendências em sequência. */
  function conferido() {
    const p = ref.current[indice];
    if (!p || ocupado) return;
    aprenderConferencia(p);
    const m = montar(p, cfg);
    if (m.controle && !m.erro && m.controle.par && m.controle.par !== 'confirmado') m.controle = { ...m.controle, parConferido: true };
    let novos = ref.current.map((q, k) => (k === indice ? { ...q, ...m } : q));
    ref.current = novos;
    setPedidos(novos);
    // As letras que este F2 ensinou valem para o lote todo: outros pedidos travados podem liberar.
    novos = revalidarTravas(novos, cfg);
    setLetrasTotal(letras.padrao().tamanho);
    if (m.erro) return; // a etiqueta não saiu: fica neste pedido para corrigir
    const proximo = proximaPendencia(novos, indice);
    if (proximo === null) setAviso({ tipo: 'ok', texto: 'Conferido. Nenhuma outra pendência no lote.' });
    else setIndice(proximo);
  }
  const conferidoRef = useRef(conferido);
  conferidoRef.current = conferido;
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'F2') { e.preventDefault(); conferidoRef.current(); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, []);

  function escolher(modo: 'all' | 'new' | 'ready' | 'none') {
    setPedidos((l) => l.map((p) => ({ ...p, selecionado: modo === 'all' || (modo === 'new' && p.situacao === 'Nova') || (modo === 'ready' && pronto(p)) })));
  }

  // ------------------------------------------------------------ exportação

  async function permitir(items: Exportavel[]) {
    if (!items.length) return false;
    try {
      const estados = await classificar(items.map((i) => i.identidade).filter(Boolean) as { hash: string; rastreio: string }[]);
      const rep = estados.filter((s) => s !== 'Nova').length;
      return !rep || window.confirm(`${rep} de ${items.length} etiquetas selecionadas já foram exportadas ou se repetem nesta seleção.\n\nExportar todas mesmo assim?\nPara evitar repetições, cancele e use "Somente novos".`);
    } catch (e) {
      return window.confirm(`Não foi possível consultar duplicidades: ${(e as Error).message}\n\nExportar mesmo assim?`);
    }
  }

  async function registrarItens(items: Exportavel[], destino: string, origem: string, printnode = false) {
    if (origem === arquivo) setSalvos((antes) => new Set([...antes, ...items.map((i) => i.numero)]));
    try {
      const comId = items.filter((i) => i.identidade);
      const pngs = await Promise.all(comId.map((i) => toPngBlob(i.resultado)));
      await registrar(comId.map((i, k) => ({ numero: i.numero, identidade: i.identidade!, sku: i.sku, controle: i.controle, png: pngs[k] })), destino, origem, printnode);
    } catch (e) {
      setAviso({ tipo: 'erro', texto: `Arquivo gerado, mas não entrou no histórico: ${(e as Error).message}` });
    }
    await atualizarSituacoes();
  }

  async function exportar(items: Exportavel[], formato: 'txt' | 'pdf' | 'png', origem = arquivo, extracao = false) {
    // Extração (Visualizador): a pessoa escolheu as etiquetas de propósito, então não pergunta por repetidas nem registra.
    if (!extracao && !(await permitir(items))) return;
    const saida = prepararSaida(items, numerar && formato !== 'png');
    items = saida.ordenados;
    const soTiktok = items.every((i) => i.controle?.loja === 'tiktok');
    // Mercado Livre sai sempre no rolo 10x15 (layout único), como no desktop.
    const modo = items.every((i) => i.controle?.loja === 'mercadolivre' && !i.controle.exato) ? 'mercadolivre-rolo' : `${soTiktok ? 'tiktok-' : ''}${orientacao}`;
    const nome = `${semExtensao(origem || 'etiquetas')}-${modo}.${formato}`;
    let conteudo: Blob | string;
    try {
      // Cada etiqueta numerada e, logo depois, as extras com a lista do pedido (TikTok), sem número.
      if (formato === 'pdf') conteudo = pdfDoLote(items.flatMap((item, i) => [imagemNumerada(item.resultado, saida.numeros[i] ?? null), ...item.extras]), dpi);
      else if (formato === 'txt') conteudo = items.map((item, i) => zplNumerado(item.resultado, saida.numeros[i] ?? null) + item.extras.map(gerarZpl).join('')).join('');
      else conteudo = await toPngBlob(items[0].resultado);
    } catch (e) {
      return setAviso({ tipo: 'erro', texto: `Erro ao salvar: ${(e as Error).message}` });
    }
    baixar(conteudo, nome);
    let extra = ' Resumo não gerado (opção desmarcada).';
    if (gerarResumo) {
      try {
        const bytes = typeof conteudo === 'string' ? conteudo : await conteudo.arrayBuffer();
        const texto = await montarResumo(items, nome, bytes, origem);
        baixar('﻿' + texto, `${semExtensao(nome)}-resumo.txt`);
        extra = ' O resumo (.txt) também foi baixado.';
      } catch (e) {
        extra = ` O resumo NÃO foi salvo: ${(e as Error).message}`;
      }
    }
    if (!extracao) await registrarItens(items, nome, origem);
    setAviso({ tipo: 'ok', texto: `${items.length} etiqueta(s) exportadas em ${nome}.${extra}${formato === 'pdf' ? ' Imprima em tamanho real (100%).' : ''}` });
  }

  async function imprimirPrintNode(items: Exportavel[], origem = arquivo, forcar = false): Promise<void> {
    if (enviando || !(await permitir(items))) return;
    const config = carregarConfig();
    if (!config.chave || !config.impressoraId) {
      setAviso({ tipo: 'erro', texto: 'Escolha a impressora do PrintNode antes de imprimir.' });
      setModal('printnode');
      return;
    }
    if (!forcar && !window.confirm(`Enviar ${items.length} etiqueta(s) para:\n${config.impressoraNome}\n\nAs etiquetas, com os dados dos destinatários, passam pelos servidores do PrintNode.`)) return;
    setEnviando(true);
    const saida = prepararSaida(items, numerar);
    items = saida.ordenados;
    const zpls = items.map((item, i) => zplNumerado(item.resultado, saida.numeros[i] ?? null) + item.extras.map(gerarZpl).join(''));
    const { enviados, erro } = await enviar(config, zpls, `${semExtensao(origem || 'etiquetas')} - ${items.length} etiqueta(s)`, forcar);
    for (const { grupo, trabalho } of enviados)
      await registrarItens(grupo.map((k) => items[k]), `PrintNode: ${config.impressoraNome} • trabalho ${trabalho}`, origem, true);
    setEnviando(false);
    if (erro && erro.status === 409 && !enviados.length && !forcar) {
      if (window.confirm(`${erro.message}\n\nEnviar de novo mesmo assim? A impressora vai imprimir outra vez.`)) return imprimirPrintNode(items, origem, true);
    } else if (erro) {
      const feitas = enviados.reduce((a, e) => a + e.grupo.length, 0);
      setAviso({ tipo: 'erro', texto: `${erro.message}${enviados.length ? ` ${feitas} de ${items.length} etiquetas JÁ foram enviadas (estão no histórico); as outras não.` : ' Nenhuma etiqueta foi enviada.'}` });
    } else {
      setAviso({ tipo: 'ok', texto: `${items.length} etiqueta(s) enviadas para ${config.impressoraNome} (trabalho ${enviados.map((e) => e.trabalho).join(', ')}). O PrintNode recebeu; confira a impressão.` });
    }
  }

  async function reexportarHistorico(regs: RegistroEtiqueta[], formato: 'txt' | 'pdf' | 'printnode') {
    const items: Exportavel[] = await Promise.all(
      regs.map(async (r) => ({ numero: r.original, resultado: await fromPngBlob(r.imagem), sku: r.sku, controle: r.controle, identidade: { hash: r.hash, rastreio: r.rastreio }, extras: paginasExtras(r.controle, r.sku, null) })),
    );
    if (formato === 'printnode') await imprimirPrintNode(items, 'historico');
    else await exportar(items, formato, 'historico');
  }

  /** Visualizador: extrai só os pedidos escolhidos. Simplificada = a etiqueta montada (com as páginas extras da lista, como
   * na exportação normal); normal = a etiqueta de envio como veio no arquivo. PDF e TXT saem num arquivo só; PNG, um por etiqueta. */
  async function extrairDoVisualizador(escolhidos: Pedido[], formato: FormatoVisualizador, tipo: TipoEtiqueta) {
    const nomeDe = (p: Pedido) => (p.controle?.pedido || `etiqueta-${p.numero}`).replace(/[^\w.-]+/g, '_');
    const base = semExtensao(arquivo || 'etiquetas');
    if (formato === 'png') {
      for (const p of escolhidos) {
        const imagem = imagemDoPedido(p, tipo);
        if (!imagem) continue;
        baixar(await toPngBlob(imagem), `${tipo}-${nomeDe(p)}.png`, 'image/png');
        await new Promise((ok) => setTimeout(ok, 250)); // o navegador recusa downloads em rajada
      }
      return;
    }
    if (tipo === 'simplificada') return exportar(exportaveis(escolhidos), formato, arquivo, true);
    const imagens = escolhidos.flatMap((p) => { const i = imagemDoPedido(p, 'normal'); return i ? [i] : []; });
    if (formato === 'pdf') baixar(pdfDoLote(imagens, dpi), `${base}-normal.pdf`, 'application/pdf');
    else baixar(imagens.map((i) => gerarZpl(i)).join(''), `${base}-normal.txt`);
  }

  // ------------------------------------------------------------ dados derivados

  const selecionados = pedidos.filter((p) => p.selecionado);
  const prontos = selecionados.filter(pronto);
  const podeExportar = !ocupado && !enviando && selecionados.length > 0;
  const atual = pedidos[indice];
  const exportaveis = (lista: Pedido[]): Exportavel[] => lista.flatMap((p) => p.resultado ? [{ numero: p.numero, resultado: p.resultado, sku: p.sku, controle: p.controle, identidade: p.identidade, extras: paginasExtras(p.controle, p.sku, p.lista) }] : []);
  // A Packing List da TikTok e a DANFE do Mercado Livre já vêm em pé; a lista da Shopee vem deitada.
  const listaGirada = useMemo(() => (atual ? (lojaDe(atual) !== 'shopee' || atual.declaracao ? atual.lista : rotate270(atual.lista)) : null), [atual?.lista]);
  const doMl = !!atual && lojaDe(atual) === 'mercadolivre' && !atual.declaracao;
  const lojasDoLote = new Set(pedidos.map(lojaDe));
  const lojaDoLote = lojasDoLote.size === 1 ? [...lojasDoLote][0] : null; // lote misto: sem cor de loja

  useEffect(() => {
    const evitar = (e: BeforeUnloadEvent) => {
      if (ocupado) e.preventDefault();
    };
    window.addEventListener('beforeunload', evitar);
    return () => window.removeEventListener('beforeunload', evitar);
  }, [ocupado]);

  const status = pedidos.length
    ? `${pedidos.length} pedidos (${ORIENTACOES[orientacao]}) • ${selecionados.length} selecionados • ${prontos.length} prontos. ` +
      (ocupado ? 'Lendo SKUs / gerando, aguarde…' : podeExportar ? 'Salve os selecionados em TXT ou PDF.' : 'Selecione pedidos prontos para salvar.')
    : `Abra o arquivo original (o ZIP baixado, ou o TXT/ZPL) da Shopee, da TikTok Shop ou do Mercado Livre (com o Controle.pdf). Um ou vários arquivos, até ${LIMITE_PEDIDOS} pedidos.`;

  // Cor de destaque: a da loja do lote (lote misto: neutro); sem lote, a da aba escolhida.
  const lojaDestaque = pedidos.length ? (lojaDoLote ? ABA_DA_LOJA[lojaDoLote] : 'nenhuma') : lojaEscolhida;
  const contagemLoja = (id: LojaAba) => pedidos.filter((p) => ABA_DA_LOJA[lojaDe(p)] === id).length;
  const [tituloArea] = DICAS[pedidos.length ? (lojaDoLote ? ABA_DA_LOJA[lojaDoLote] : 'misto') : lojaEscolhida];

  return (
    <div
      data-tema={tema} data-loja={lojaDestaque} className="etiqueta-app flex min-h-screen flex-col bg-marca-fundo text-marca-texto"
      onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
      onDragLeave={() => setArrastando(false)}
      onDrop={(e) => { e.preventDefault(); setArrastando(false); abrir([...e.dataTransfer.files]); }}
    >
      <header className="border-b-2 border-marca-rosa bg-surface px-4 py-3 text-marca-texto sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-bold">Etiqueta Simplificada</h1>
          <div className="flex flex-wrap gap-2">
            <div className="flex gap-1" role="group" aria-label="Tema">
              <Button variant="outline" className="botao-topo" aria-pressed={tema === 'escuro'} onClick={() => mudarTema('escuro')}><Moon />Escuro</Button>
              <Button variant="outline" className="botao-topo" aria-pressed={tema === 'claro'} onClick={() => mudarTema('claro')}><Sun />Claro</Button>
            </div>
            <button className="botao-topo" onClick={() => setModal('visualizador')}>Visualizador</button>
            <button className="botao-topo" onClick={() => setModal('historico')}>Histórico</button>
            <button className="botao-topo" onClick={() => setModal('printnode')}>PrintNode…</button>
            <a className="botao-topo" href="/logout">Sair</a>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 py-5 sm:px-6">
        <input ref={entrada} type="file" multiple accept=".txt,.zpl,.pdf,.zip,.xlsx,text/plain,application/pdf,application/zip,application/x-zip-compressed" className="hidden" onChange={(e) => { abrir([...(e.target.files ?? [])]); e.target.value = ''; }} />

        {/* ================= Cartão central ================= */}
        <section className="mx-auto w-full max-w-[860px] overflow-hidden rounded-xl border border-marca-borda bg-surface">
          {/* Abas das lojas (logo em cima, nome embaixo) */}
          <div className="grid grid-cols-3 gap-2 p-2" role="tablist" aria-label="Loja">
            {LOJAS.map((l) => {
              const n = contagemLoja(l.id);
              const ativa = pedidos.length ? n > 0 : lojaEscolhida === l.id;
              return (
                <button key={l.id} role="tab" aria-selected={ativa} disabled={!!pedidos.length && !n}
                  onClick={() => !pedidos.length && setLojaEscolhida(l.id)}
                  className={`flex flex-col items-center gap-1 rounded-lg px-2 py-2 transition ${ativa ? 'bg-marca-fundo text-marca-texto' : 'text-marca-suave hover:text-marca-texto'} disabled:cursor-default`}>
                  <img src={tema === 'claro' && l.logoClaro ? l.logoClaro : l.logo} alt="" className="h-[26px] w-auto" />
                  <span className="text-sm font-bold">{l.nome}</span>
                  <span className="min-h-4 text-xs text-marca-roxo">{pedidos.length ? (n ? `${n} pedido${n !== 1 ? 's' : ''}` : '') : ''}</span>
                </button>
              );
            })}
          </div>
          <div className="h-px bg-marca-borda" />

          {!pedidos.length ? (
            // Área de abrir arquivo: borda tracejada, tudo centralizado
            <div className="p-4">
              <div className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-10 text-center transition ${arrastando ? 'border-marca-rosa bg-marca-fundo' : 'border-marca-borda'}`}>
                <p className="text-lg font-bold">{tituloArea}</p>
                <div className="mb-5" />
                <button className="botao-principal px-6 py-3 text-base" disabled={ocupado} onClick={() => entrada.current?.click()}>⤒  Escolher arquivos</button>
              </div>
            </div>
          ) : (
            // Com lote aberto, a área vira uma linha: outros arquivos + saída
            <div className="space-y-2 p-4">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button className="botao" disabled={ocupado} onClick={() => entrada.current?.click()}>⤒  Outros arquivos</button>
                <span className="mx-1 hidden h-6 w-px bg-marca-borda sm:block" />
                <button className="botao-principal" disabled={!podeExportar} onClick={() => salvarSelecao('txt')}>Salvar TXT</button>
                <button className="botao" disabled={!podeExportar} onClick={() => salvarSelecao('pdf')}>PDF</button>
                <button className="botao" disabled={!podeExportar || enviando} onClick={() => salvarSelecao('printnode')}>{enviando ? 'Enviando…' : 'PrintNode'}</button>
                <button className="botao" disabled={ocupado || !atual || !pronto(atual)} onClick={() => exportar(exportaveis([atual]), 'png')}>PNG</button>
                <button className="botao" disabled={ocupado || !pedidos.length} onClick={reprocessar}>Reprocessar</button>
                <Button variant="outline" className="botao" disabled={ocupado || enviando} onClick={fecharLote}><X />Fechar lote</Button>
              </div>
              <p className="truncate text-center text-xs text-marca-suave">{arquivo} • {pedidos.length} pedido{pedidos.length !== 1 ? 's' : ''}</p>
            </div>
          )}

          {/* Ajustes: linha clicável com o resumo; abre a etiqueta de exemplo e as opções */}
          <div className="h-px bg-marca-borda" />
          <button type="button" aria-expanded={ajustesAbertos} onClick={() => setAjustesAbertos((v) => !v)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm">
            <span className="font-bold">☰  Ajustes</span>
            <span className="flex-1" />
            <span className="text-marca-suave">{ajustesAbertos ? '▴' : '▾'}</span>
          </button>
          {ajustesAbertos && (
            <div className="grid gap-4 px-4 pb-4 sm:grid-cols-[auto_1fr]">
              <figure className="hidden sm:block">
                <img src="/icones/exemplo_etiqueta_mini.png" alt="Exemplo de etiqueta simplificada" className="w-[210px] rounded border border-marca-borda bg-white" />
                <figcaption className="mt-1 text-xs text-marca-suave">Sai assim (exemplo, dados inventados)</figcaption>
              </figure>
              <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 text-sm">
                <span>Orientação</span>
                <Pilulas<Orientacao> opcoes={[['horizontal-rolo', 'Girado 10×15'], ['horizontal', 'Horizontal'], ['vertical', 'Vertical']]} valor={orientacao} mudar={mudarOrientacao} desabilitado={ocupado} />
                <span>Altura</span>
                <span className="flex items-center gap-2">
                  <input type="number" className="campo w-24" min={orientacao === 'vertical' ? 1200 : 1248} max={2400} value={altura} disabled={ocupado || orientacao === 'horizontal-rolo'}
                    onChange={(e) => { setAltura(Number(e.target.value)); if (pedidos.length) invalidarTudo('Configuração alterada. Clique em Atualizar prévia ou Reprocessar lote.'); }} />
                  <span className="text-xs text-marca-suave">pontos (só horizontal e vertical)</span>
                </span>
                <span>DPI do PDF</span>
                <Pilulas<203 | 300 | 600> opcoes={[[203, '203'], [300, '300'], [600, '600']]} valor={dpi} mudar={setDpi} />
                <span>Resumo .txt</span>
                <Pilulas<boolean> opcoes={[[true, 'Gerar'], [false, 'Não gerar']]} valor={gerarResumo} mudar={setGerarResumo} />
                <span>Ordem</span>
                <span className="flex flex-wrap items-center gap-2">
                  <Pilulas<boolean> opcoes={[[true, 'Agrupada por SKU e tamanho'], [false, 'Do arquivo']]} valor={agrupada} mudar={setAgrupada} />
                  <span className="text-xs text-marca-suave">Sempre Shopee, TikTok Shop e Mercado Livre, nessa ordem.</span>
                </span>
                <span>Numerar</span>
                <Pilulas<boolean> opcoes={[[true, '1/100 no canto'], [false, 'Não numerar']]} valor={numerar} mudar={mudarNumeracao} />
                <span>Letras</span>
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-marca-suave">{letrasTotal} desenho(s) aprendidos neste navegador</span>
                  <input ref={entradaLetras} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importarLetras(f); e.target.value = ''; }} />
                  <button className="botao px-2 py-1 text-xs" disabled={ocupado} onClick={() => entradaLetras.current?.click()}>Importar letras.json</button>
                  <button className="botao px-2 py-1 text-xs" onClick={() => baixar(JSON.stringify(letras.padrao().paraJson()), 'letras.json')}>Baixar</button>
                </span>
              </div>
              {orientacao === 'horizontal-rolo' && (
                <p className="text-xs text-marca-suave sm:col-span-2">Girado: etiqueta reduzida a 2/3 para térmica de 4" com rolo 10×15. Rastreio e QR codes legíveis; o código de barras da NF-e (44 dígitos) não foi lido nos testes — os números continuam impressos. Gire o rolo 90° para a esquerda para ler.</p>
              )}
              {orientacao === 'horizontal' && (
                <p className="text-xs text-error sm:col-span-2">Atenção: 1728 pontos de largura não cabem em térmica de 4" (sai só metade do envio). Use impressora comum (PDF em A4, 100%) ou o modo girado.</p>
              )}
            </div>
          )}
        </section>

        {aviso && (
          <div className={`mx-auto flex w-full max-w-[860px] items-start justify-between gap-4 rounded border px-4 py-3 text-sm ${aviso.tipo === 'erro' ? 'border-error bg-error-surface text-error' : 'border-marca-borda bg-marca-lilas text-marca-escuro'}`}>
            <span className="whitespace-pre-line">{aviso.texto}</span>
            <button onClick={() => setAviso(null)} aria-label="Fechar aviso">×</button>
          </div>
        )}

        {ocupado && (
          <div className="mx-auto w-full max-w-[860px] rounded border border-marca-borda bg-surface px-4 py-3">
            <div className="mb-2 text-sm text-marca-roxo">{progresso.etapa}</div>
            <div className="h-2 overflow-hidden rounded bg-marca-lilas">
              <div className="h-full bg-marca-roxo transition-all" style={{ width: `${progresso.total ? (progresso.feito / progresso.total) * 100 : 0}%` }} />
            </div>
          </div>
        )}

        {/* ================= Pedido aberto (só com lote) ================= */}
        {atual && (
          <section className="cartao">
            <h2 className="cartao-titulo">Pedido aberto</h2>
            <select className="campo w-full" value={indice} onChange={(e) => setIndice(Number(e.target.value))}>
              {pedidos.map((p, i) => (
                <option key={i} value={i}>Pedido {String(i + 1).padStart(2, '0')} — {pronto(p) && !pendencias(p).length ? 'Pronto' : 'Erro / pendente'}{p.controle?.pedido ? ` • ${p.controle.pedido}` : ''}</option>
              ))}
            </select>
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              <span className="font-semibold">SKU</span>
              <input className="campo min-w-[240px] flex-1 font-mono" value={atual.sku} disabled={ocupado}
                onChange={(e) => atualizar(indice, { sku: e.target.value, resultado: null, erro: 'Atualize a prévia após editar.' })} />
              {!doMl && (<>
                <span className="font-semibold">Início da tabela</span>
                <input type="number" className="campo w-24" min={0} max={815} value={atual.top} disabled={ocupado}
                  onChange={(e) => atualizar(indice, { top: Number(e.target.value), resultado: null, erro: 'Atualize a prévia após editar.' })} />
              </>)}
              <button className="botao" disabled={ocupado} onClick={atualizarPrevia}>Atualizar prévia</button>
              <button className="botao-principal" disabled={ocupado} onClick={conferido} title="Conferi na declaração: confirma e abre o próximo pendente">Conferido ✓ (F2)</button>
            </div>
            <p className={`mt-3 text-sm ${atual.erro || pendencias(atual).length ? 'text-error' : 'text-marca-roxo'}`}>
              {atual.erro || (pendencias(atual).length
                ? `A conferir: ${pendencias(atual).join('; ')}.`
                : `${destaqueQuantidade(atual.controle?.resumo ?? '') ? destaqueQuantidade(atual.controle?.resumo ?? '') + ' • ' : ''}${lojaDe(atual) !== 'shopee' ? `${NOMES_LOJA[lojaDe(atual)]} • ` : ''}${atual.resultado && atual.controle?.loja !== 'shopee' && atual.controle?.listaExtra ? '+ etiqueta(s) com a lista do pedido • ' : ''}Pronto para salvar. Você pode revisar ou corrigir este pedido se necessário.`)}
            </p>
          </section>
        )}

        {!!pedidos.length && (
        <section className="rounded-lg border border-marca-borda bg-surface">
          <nav className="flex flex-wrap border-b border-marca-borda bg-marca-lilas">
            {ABAS.map(([k, t]) => (
              <button key={k} className={`px-4 py-2 text-sm font-semibold ${aba === k ? 'border-b-2 border-marca-roxo bg-surface text-marca-roxo' : 'text-marca-suave hover:text-marca-escuro'}`} onClick={() => setAba(k)}>{k === 'lista' && doMl ? 'DANFE original' : k === 'lista' && atual?.declaracao ? (atual.declaracao.checklist ? 'Lista (PDF)' : 'Declaração (PDF)') : t}</button>
            ))}
          </nav>
          <div className="p-4">
            {aba === 'lote' && (
              <TabelaLote pedidos={pedidos} ocupado={ocupado} indice={indice} escolher={escolher}
                alternar={(i) => atualizar(i, { selecionado: !pedidos[i].selecionado })}
                abrirPedido={(i) => { setIndice(i); setAba('etiqueta'); }}
                abrirArquivo={() => entrada.current?.click()} arrastando={arrastando} filtro={filtro} mudarFiltro={setFiltro} />
            )}
            {aba === 'etiqueta' && <Previa imagem={atual?.resultado ?? null} vazio={atual ? atual.erro || 'Gerando…' : 'Abra um arquivo para ver a prévia.'} />}
            {aba === 'envio' && <Previa imagem={atual?.envio ?? null} vazio="Abra um arquivo." />}
            {aba === 'lista' && <Previa imagem={listaGirada} vazio="Abra um arquivo." />}
            {aba === 'controle' && (atual ? (
              <DadosControle pedido={atual} ocupado={ocupado} mudar={(c, invalida) => atualizar(indice, invalida
                ? { controle: c, resultado: null, erro: 'Dados do reforço alterados. Clique em Atualizar prévia para atualizar a etiqueta.' }
                : { controle: c })} />
            ) : <p className="text-marca-suave">Abra um arquivo.</p>)}
          </div>
        </section>
        )}
      </main>

      <footer className="border-t border-marca-rosa bg-surface px-6 py-2 text-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-2">
          <span>{status}{semNumero > 0 && ` ${semNumero} etiqueta(s) ficaram sem número por falta de área branca livre.`}</span>
          <span className="text-marca-suave">Imprima em tamanho real (100%)</span>
        </div>
      </footer>

      {modal === 'historico' && <Historico fechar={() => setModal('')} reexportar={reexportarHistorico} />}
      {modal === 'visualizador' && <Visualizador fechar={() => setModal('')} pedidos={pedidos} abrirArquivo={() => entrada.current?.click()} extrair={extrairDoVisualizador} />}
      {modal === 'printnode' && <PrintNodeConfig fechar={() => setModal('')} />}
    </div>
  );
}

function TabelaLote({ pedidos, ocupado, indice, escolher, alternar, abrirPedido, abrirArquivo, arrastando, filtro, mudarFiltro }: {
  pedidos: Pedido[]; ocupado: boolean; indice: number; escolher: (m: 'all' | 'new' | 'ready' | 'none') => void;
  alternar: (i: number) => void; abrirPedido: (i: number) => void; abrirArquivo: () => void; arrastando: boolean; filtro: FiltroLote; mudarFiltro: (f: FiltroLote) => void;
}) {
  if (!pedidos.length)
    return (
      <button onClick={abrirArquivo} className={`flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-16 text-center ${arrastando ? 'border-marca-rosa bg-marca-lilas' : 'border-marca-borda'}`}>
        <span className="text-lg font-semibold text-marca-escuro">Arraste aqui o ZIP ou o TXT/ZPL original da Shopee, da TikTok Shop ou do Mercado Livre</span>
      </button>
    );
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button className="botao" disabled={ocupado} onClick={() => escolher('all')}>Selecionar todos</button>
        <button className="botao" disabled={ocupado} onClick={() => escolher('new')}>Somente novos</button>
        <button className="botao" disabled={ocupado} onClick={() => escolher('ready')}>Somente prontos</button>
        <button className="botao" disabled={ocupado} onClick={() => escolher('none')}>Desmarcar</button>
        <span className="ml-auto text-xs text-marca-suave">Clique em Incluir para marcar/desmarcar • duplo clique abre o pedido</span>
      </div>
      <div className="mb-2 flex flex-wrap gap-2 text-xs">
        {FILTROS.map(({ id, nome }) => <Button key={id} variant="outline" size="sm" aria-pressed={filtro === id} className={`legenda legenda-${id}`} onClick={() => mudarFiltro(alternarFiltro(filtro, id))}>{nome} ({pedidos.filter((p) => correspondeFiltro(p, id)).length})</Button>)}
      </div>
      <div className="max-h-[55vh] overflow-auto rounded border border-marca-borda">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-marca-lilas text-left text-marca-escuro">
            <tr><th className="p-2 text-center">Incluir</th><th className="p-2 text-center">Pedido</th><th className="p-2">Loja</th><th className="p-2">ID (OCR)</th><th className="p-2">Destinatário (OCR)</th><th className="p-2">Quantidade</th><th className="p-2">Situação</th></tr>
          </thead>
          <tbody>
            {pedidos.map((p, i) => {
              if (!correspondeFiltro(p, filtro)) return null;
              const alerta = destaqueQuantidade(p.controle?.resumo ?? '');
              const pend = pendencias(p);
              const cor = p.erro || pend.length ? 'bg-error-surface text-error' : !p.selecionado ? 'text-marca-suave' : repetida(p.situacao) ? 'bg-repeat-surface text-marca-escuro' : alerta ? 'bg-quantity-surface' : '';
              let situacao: string = p.situacao;
              if (p.erro) situacao += ' • ' + p.erro;
              else if (pend.length) situacao += ' • ' + pend.join('; ');
              else if (p.controle?.aviso) situacao += ' • Observação de OCR';
              return (
                <tr key={i} className={`border-t border-marca-borda ${cor} ${i === indice ? 'outline outline-2 -outline-offset-2 outline-marca-rosa' : ''}`} onDoubleClick={() => abrirPedido(i)}>
                  <td className="p-2 text-center">
                    <button disabled={ocupado} className="rounded border border-marca-borda bg-surface px-2 py-0.5 text-xs font-semibold" onClick={() => alternar(i)}>{p.selecionado ? 'Sim' : 'Não'}</button>
                  </td>
                  <td className="p-2 text-center">{i + 1}</td>
                  <td className="p-2">{NOMES_LOJA[lojaDe(p)]}</td>
                  <td className="p-2 font-mono">{p.controle?.pedido || ''}</td>
                  <td className="p-2">{p.controle?.destinatario || ''}</td>
                  <td className="p-2">{p.controle ? alerta || '1 unidade' : ''}</td>
                  <td className="p-2" title={p.controle?.aviso || ''}>{situacao}</td>
                </tr>
              );
            })}
            {!pedidos.some((p) => correspondeFiltro(p, filtro)) && <tr><td colSpan={7}className="p-6 text-center text-marca-suave">Nenhum pedido nesta condição.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DadosControle({ pedido, ocupado, mudar }: { pedido: Pedido; ocupado: boolean; mudar: (c: Controle, invalida: boolean) => void }) {
  const c = pedido.controle ?? { pedido: '', destinatario: '', resumo: '', aviso: '' };
  const editar = (campo: keyof Controle, valor: string) =>
    mudar({ ...c, [campo]: valor, aviso: 'Dados de controle editados pelo usuário.' }, campo === 'resumo' && valor !== c.resumo);
  return (
    <div className="space-y-3 text-sm">
      <label className="block">
        <span className="font-semibold">ID do pedido</span>
        <input className="campo mt-1 w-full font-mono" disabled={ocupado} value={c.pedido} onChange={(e) => editar('pedido', e.target.value)} />
      </label>
      <label className="block">
        <span className="font-semibold">Nome do destinatário</span>
        <input className="campo mt-1 w-full" disabled={ocupado} value={c.destinatario} onChange={(e) => editar('destinatario', e.target.value)} />
      </label>
      <label className="block">
        <span className="font-semibold">Resumo: SKU | QTD | PRODUTO | VARIAÇÃO (uma linha por produto)</span>
        <textarea className="campo mt-1 h-40 w-full font-mono" disabled={ocupado} value={c.resumo} onChange={(e) => editar('resumo', e.target.value)} />
      </label>
      <p className="text-marca-roxo">{c.aviso || (pedido.ml ? 'Dados do ZPL e do Controle.pdf do Mercado Livre (sem OCR).' : 'Dados reconhecidos por OCR. Quantidades corrigidas atualizam o destaque após gerar a prévia; a tabela original é preservada.')}</p>
      <p className="text-marca-suave">Ao corrigir o resumo, clique em Atualizar prévia para refazer o reforço. A correção muda o reforço e o resumo.txt; a tabela original permanece na imagem.</p>
    </div>
  );
}
