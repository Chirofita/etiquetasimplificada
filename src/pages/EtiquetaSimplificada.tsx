import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gray, fromPngBlob, rotate270, toPngBlob } from '@/lib/etiqueta/imagem';
import { gerarZpl, lerZpl } from '@/lib/etiqueta/zpl';
import { ORIENTACOES, type Orientacao } from '@/lib/etiqueta/montagem';
import { aprenderConferencia, criarPedidos, lojaDe, montar, paginasExtras, processar, type Configuracao, type Pedido } from '@/lib/etiqueta/lote';
import * as letras from '@/lib/etiqueta/letras';
import { classificar, registrar, type RegistroEtiqueta, type Situacao } from '@/lib/etiqueta/historico';
import { destaqueQuantidade } from '@/lib/etiqueta/quantidade';
import { montarResumo, type Controle } from '@/lib/etiqueta/controle';
import { baixar, pdfDoLote, semExtensao } from '@/lib/etiqueta/exportar';
import { prepararOcr } from '@/lib/etiqueta/ocr';
import { carregarConfig, enviar } from '@/lib/etiqueta/printnode';
import { Previa } from '@/components/etiqueta/Previa';
import { Historico } from '@/components/etiqueta/Historico';
import { PrintNodeConfig } from '@/components/etiqueta/PrintNodeConfig';
import { Button } from '@/components/ui/button';
import { Moon, Sun, X } from 'lucide-react';
import { FILTROS, alternarFiltro, correspondeFiltro, naoSalvos, ordemDeSaida, pendencias, planejarNumero, imagemNumerada, proximaPendencia, zplNumerado, type FiltroLote } from '@/lib/atualizacao';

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
const NOMES_LOJA = { shopee: 'Shopee', tiktok: 'TikTok Shop' } as const;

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
  const [modal, setModal] = useState<'' | 'historico' | 'printnode'>('');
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
    setProgresso({ feito: 0, total: lista.length, etapa: 'Carregando o leitor de texto (OCR)…' });
    try {
      await prepararOcr();
    } catch {
      setAviso({ tipo: 'erro', texto: 'Não foi possível carregar o OCR (precisa de internet na primeira vez). Digite os SKUs manualmente.' });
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

  async function abrir(f: File) {
    if (ocupado) return;
    setAviso(null);
    try {
      if (f.size > 25 * 1024 * 1024) throw new Error('Limite de 25 MB por arquivo.');
      if (/\.(pdf|rar|zip)$/i.test(f.name)) throw new Error('PDF, RAR e ZIP não são aceitos. Abra o TXT/ZPL original da Shopee ou da TikTok Shop.');
      const imagens = await lerZpl(await f.text(), true);
      const lista = criarPedidos(imagens);
      setPedidos(lista);
      setFiltro(''); setSalvos(new Set()); setSemNumero(0);
      ref.current = lista;
      setIndice(0);
      setArquivo(f.name);
      setAba('lote');
      processarLote(lista, cfg);
    } catch (e) {
      setAviso({ tipo: 'erro', texto: `Arquivo não suportado: ${(e as Error).message}` });
    }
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

  async function exportar(items: Exportavel[], formato: 'txt' | 'pdf' | 'png', origem = arquivo) {
    if (!(await permitir(items))) return;
    const saida = prepararSaida(items, numerar && formato !== 'png');
    items = saida.ordenados;
    const soTiktok = items.every((i) => i.controle?.loja === 'tiktok');
    const nome = `${semExtensao(origem || 'etiquetas')}-${soTiktok ? 'tiktok-' : ''}${orientacao}.${formato}`;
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
    await registrarItens(items, nome, origem);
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

  // ------------------------------------------------------------ dados derivados

  const selecionados = pedidos.filter((p) => p.selecionado);
  const prontos = selecionados.filter(pronto);
  const podeExportar = !ocupado && !enviando && selecionados.length > 0;
  const atual = pedidos[indice];
  const exportaveis = (lista: Pedido[]): Exportavel[] => lista.flatMap((p) => p.resultado ? [{ numero: p.numero, resultado: p.resultado, sku: p.sku, controle: p.controle, identidade: p.identidade, extras: paginasExtras(p.controle, p.sku, p.lista) }] : []);
  // A Packing List da TikTok já vem em pé; a lista da Shopee vem deitada.
  const listaGirada = useMemo(() => (atual ? (lojaDe(atual) === 'tiktok' ? atual.lista : rotate270(atual.lista)) : null), [atual?.lista]);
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
    : 'Abra o arquivo original (TXT/ZPL) da Shopee ou da TikTok Shop. Até 100 pedidos por lote.';

  return (
    <div
      data-tema={tema} data-loja={arquivo && lojaDoLote ? lojaDoLote : 'nenhuma'} className="etiqueta-app flex min-h-screen flex-col bg-marca-fundo text-marca-texto"
      onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
      onDragLeave={() => setArrastando(false)}
      onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) abrir(f); }}
    >
      <header className="border-b-4 border-marca-rosa bg-surface px-6 py-4 text-marca-texto">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Etiqueta <span className="text-marca-rosa">Simplificada</span></h1>
            <p className="text-sm text-marca-suave">Uma etiqueta por pedido • envio + lista (Shopee e TikTok Shop) em uma folha • processamento no seu navegador</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button className="botao-topo" onClick={() => setModal('historico')}>Histórico</button>
            <button className="botao-topo" onClick={() => setModal('printnode')}>PrintNode…</button>
            <div className="flex gap-1" role="group" aria-label="Tema">
              <Button variant="outline" className="botao-topo" aria-pressed={tema === 'escuro'} onClick={() => mudarTema('escuro')}><Moon />Escuro</Button>
              <Button variant="outline" className="botao-topo" aria-pressed={tema === 'claro'} onClick={() => mudarTema('claro')}><Sun />Claro</Button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <input ref={entrada} type="file" accept=".txt,.zpl,text/plain" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) abrir(f); e.target.value = ''; }} />
          <button className="botao-principal" disabled={ocupado} onClick={() => entrada.current?.click()}>1. Abrir TXT / ZPL</button>
          <button className="botao-principal mr-4" disabled={!podeExportar} onClick={() => salvarSelecao('txt')}>2. Salvar lote TXT</button>
          <button className="botao" disabled={!podeExportar} onClick={() => salvarSelecao('pdf')}>Salvar lote PDF</button>
          <button className="botao" disabled={!podeExportar || enviando} onClick={() => salvarSelecao('printnode')}>{enviando ? 'Enviando…' : 'Imprimir via PrintNode'}</button>
          <button className="botao" disabled={ocupado || !atual || !pronto(atual)} onClick={() => exportar(exportaveis([atual]), 'png')}>PNG</button>
          {!!pedidos.length && <Button variant="outline" className="botao" disabled={ocupado || enviando} onClick={fecharLote}><X />Fechar lote</Button>}
          {arquivo && <span className="ml-auto truncate text-sm text-marca-suave">Arquivo: <b>{arquivo}</b></span>}
        </div>

        {aviso && (
          <div className={`flex items-start justify-between gap-4 rounded border px-4 py-3 text-sm ${aviso.tipo === 'erro' ? 'border-error bg-error-surface text-error' : 'border-marca-borda bg-marca-lilas text-marca-escuro'}`}>
            <span className="whitespace-pre-line">{aviso.texto}</span>
            <button onClick={() => setAviso(null)} aria-label="Fechar aviso">×</button>
          </div>
        )}

        {ocupado && (
          <div className="rounded border border-marca-borda bg-surface px-4 py-3">
            <div className="mb-2 text-sm text-marca-roxo">{progresso.etapa}</div>
            <div className="h-2 overflow-hidden rounded bg-marca-lilas">
              <div className="h-full bg-marca-roxo transition-all" style={{ width: `${progresso.total ? (progresso.feito / progresso.total) * 100 : 0}%` }} />
            </div>
          </div>
        )}

        <section className="cartao">
          <h2 className="cartao-titulo">Ajustes <span className="ml-2 font-normal normal-case text-marca-suave">{orientacao === 'horizontal-rolo' ? 'Girado 10×15' : orientacao === 'vertical' ? 'Vertical' : 'Horizontal'} • {dpi} DPI • {gerarResumo ? 'com resumo' : 'sem resumo'} • {numerar ? 'numeradas' : 'sem numeração'} • {agrupada ? 'agrupada por SKU e tamanho' : 'ordem do arquivo'}</span></h2>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <span className="text-sm font-semibold">Orientação</span>
            {(Object.keys(ORIENTACOES) as Orientacao[]).map((o) => (
              <label key={o} className="flex items-center gap-2 text-sm">
                <input type="radio" name="orientacao" disabled={ocupado} checked={orientacao === o} onChange={() => mudarOrientacao(o)} className="accent-marca-roxo" />
                {ORIENTACOES[o]}{o === 'horizontal-rolo' ? ' • padrão' : ''}
              </label>
            ))}
            <button className="botao ml-auto" disabled={ocupado || !pedidos.length} onClick={reprocessar}>Reprocessar lote</button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
            <label className="flex items-center gap-2">
              <span className="font-semibold">Altura</span>
              <input type="number" className="campo w-24" min={orientacao === 'vertical' ? 1200 : 1248} max={2400} value={altura} disabled={ocupado || orientacao === 'horizontal-rolo'}
                onChange={(e) => { setAltura(Number(e.target.value)); if (pedidos.length) invalidarTudo('Configuração alterada. Clique em Atualizar prévia ou Reprocessar lote.'); }} />
              <span className="text-marca-suave">pontos (padrão 1248; vertical 1280)</span>
            </label>
            <label className="flex items-center gap-2">
              <span className="font-semibold">DPI do PDF</span>
              <select className="campo" value={dpi} onChange={(e) => setDpi(Number(e.target.value) as 203 | 300 | 600)}>
                <option value={203}>203</option><option value={300}>300</option><option value={600}>600</option>
              </select>
              <span className="text-marca-suave">(o da impressora)</span>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-marca-roxo" checked={gerarResumo} onChange={(e) => setGerarResumo(e.target.checked)} />
              Gerar resumo (.txt) ao salvar
            </label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-marca-roxo" checked={numerar} onChange={(e) => mudarNumeracao(e.target.checked)} />Numerar</label>
            <label className="flex items-center gap-2" title="Por SKU e tamanho em ordem lógica (PP, P, M, G, GG... / 34, 36, 38...); pedidos com vários produtos no fim">
              <input type="checkbox" className="accent-marca-roxo" checked={agrupada} onChange={(e) => setAgrupada(e.target.checked)} />
              Agrupada por produto (SKU e tamanho)
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="font-semibold">Letras aprendidas</span>
            <span className="text-marca-suave">{letrasTotal} desenho(s) neste navegador • a trava do reforço usa só letras vistas 3 vezes</span>
            <input ref={entradaLetras} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importarLetras(f); e.target.value = ''; }} />
            <button className="botao" disabled={ocupado} onClick={() => entradaLetras.current?.click()}>Importar letras.json</button>
            <button className="botao" onClick={() => baixar(JSON.stringify(letras.padrao().paraJson()), 'letras.json')}>Baixar letras.json</button>
          </div>
          {orientacao === 'horizontal-rolo' && (
            <p className="mt-3 text-sm text-error">
              Girado: etiqueta reduzida a 2/3 para térmica de 4" com rolo 10×15. Código de rastreio e QR codes legíveis; o código de barras da NF-e (44 dígitos) não foi lido nos testes — os números continuam impressos. Gire o rolo 90° para a esquerda para ler.
            </p>
          )}
          {orientacao === 'horizontal' && (
            <p className="mt-3 text-sm text-error">Atenção: 1728 pontos de largura não cabem em térmica de 4" (sai só metade do envio). Use impressora comum (PDF em A4, 100%) ou o modo girado.</p>
          )}
        </section>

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
              <span className="font-semibold">Início da tabela</span>
              <input type="number" className="campo w-24" min={0} max={815} value={atual.top} disabled={ocupado}
                onChange={(e) => atualizar(indice, { top: Number(e.target.value), resultado: null, erro: 'Atualize a prévia após editar.' })} />
              <button className="botao" disabled={ocupado} onClick={atualizarPrevia}>Atualizar prévia</button>
              <button className="botao-principal" disabled={ocupado} onClick={conferido} title="Conferi na declaração: confirma e abre o próximo pendente">Conferido ✓ (F2)</button>
            </div>
            <p className={`mt-3 text-sm ${atual.erro || pendencias(atual).length ? 'text-error' : 'text-marca-roxo'}`}>
              {atual.erro || (pendencias(atual).length
                ? `A conferir: ${pendencias(atual).join('; ')}.`
                : `${destaqueQuantidade(atual.controle?.resumo ?? '') ? destaqueQuantidade(atual.controle?.resumo ?? '') + ' • ' : ''}${lojaDe(atual) === 'tiktok' ? 'TikTok Shop • ' : ''}${atual.resultado && atual.controle?.loja === 'tiktok' && atual.controle.listaExtra ? '+ etiqueta(s) com a lista do pedido • ' : ''}Pronto para salvar. Você pode revisar ou corrigir este pedido se necessário.`)}
            </p>
          </section>
        )}

        <section className="rounded-lg border border-marca-borda bg-surface">
          <nav className="flex flex-wrap border-b border-marca-borda bg-marca-lilas">
            {ABAS.map(([k, t]) => (
              <button key={k} className={`px-4 py-2 text-sm font-semibold ${aba === k ? 'border-b-2 border-marca-roxo bg-surface text-marca-roxo' : 'text-marca-suave hover:text-marca-escuro'}`} onClick={() => setAba(k)}>{t}</button>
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
      </main>

      <footer className="border-t border-marca-rosa bg-surface px-6 py-2 text-sm">
        <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-2">
          <span>{status}{semNumero > 0 && ` ${semNumero} etiqueta(s) ficaram sem número por falta de área branca livre.`}</span>
          <span className="text-marca-suave">Imprima em tamanho real (100%)</span>
        </div>
      </footer>

      {modal === 'historico' && <Historico fechar={() => setModal('')} reexportar={reexportarHistorico} />}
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
        <span className="text-lg font-semibold text-marca-escuro">Arraste aqui o TXT/ZPL original da Shopee ou da TikTok Shop</span>
        <span className="mt-1 text-sm text-marca-suave">ou clique para escolher • Shopee: "Etiqueta de Envio e Lista de Empacotamento" • TikTok: "Shipping label + Packing slip" • até 100 pedidos / 25 MB</span>
        <span className="mt-3 text-xs text-marca-suave">O arquivo é lido no seu navegador; nada é enviado para servidores (exceto se você usar o PrintNode).</span>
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
      <p className="text-marca-roxo">{c.aviso || 'Dados reconhecidos por OCR. Quantidades corrigidas atualizam o destaque após gerar a prévia; a tabela original é preservada.'}</p>
      <p className="text-marca-suave">Ao corrigir o resumo, clique em Atualizar prévia para refazer o reforço. A correção muda o reforço e o resumo.txt; a tabela original permanece na imagem.</p>
    </div>
  );
}
