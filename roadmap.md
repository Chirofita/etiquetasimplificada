# Atualização 08/12
- [x] Shopee, PDF da Central do Vendedor sem nota: a etiqueta traz "DACE RESUMIDA - Declaração Auxiliar de Conteúdo
      Eletrônica" no lugar de "DANFE SIMPLIFICADO" e o PDF caía em "falta o TXT" (era tomado por checklist sozinho).
      `eEtiquetasPdf` aceita os dois documentos; leitura, checklist e montagem são as mesmas. Conferido com o PDF real
      de 08/12 (3 etiquetas, 2 páginas): 3 de 3 com produtos; o de 04/12 (DANFE) segue 22 de 22.

# Atualização 04/12
- [x] Abrir PDF sem travar a tela: a parte pesada do desenho de cada página (tons de cinza, recorte e preto e branco,
      ~3/4 do tempo) roda num Web Worker (`desenho-worker.ts`, chamado por `desenharFaixaDaPagina`), com as MESMAS
      funções de `imagem.ts`; o pdf.js continua desenhando na tela. Vale para os 4 PDFs (Shopee, declaração, TikTok,
      Mercado Livre). Medido com um PDF sintético de 100 etiquetas (50 páginas): antes 50 travadas de 75–116 ms
      (~3,3 s de tela parada); depois nenhuma tarefa longa, pior travada 13–38 ms, tempo total igual ou menor.
      Etiquetas idênticas ponto a ponto (mesma soma de conferência dos pixels com e sem o ajudante). Se o ajudante
      falhar, ele é desligado e a página é desenhada na tela como antes (testado com falha simulada: mesmo resultado).
- [x] Shopee, PDF da Central do Vendedor com página mista (etiqueta de sempre ao lado da etiqueta dos Correios/PAC, em
      que "DESTINATÁRIO" fica mais abaixo e o "ID pedido" acima dele): as duas etiquetas da página eram ignoradas
      ("sem ID de pedido ou rastreio legível"). As faixas de cada etiqueta agora são contadas por coluna, a primeira
      da coluna começa no topo da página e, havendo também o objeto dos Correios (AA123456789BR), vale o rastreio da
      Shopee (`shopee-planilha.ts`, `etiquetasDasPaginas`). Conferido com o PDF real de 04/12: 22 de 22 lidas.

# Atualização 02/12
- [x] Mercado Livre: envio sem o campo "NF:" (transportadoras Jet/Imile) liga à DANFE que vem logo depois, conferindo o
      primeiro nome do destinatário (`mercadolivre.ts`, `lerArquivo`).
- [x] Shopee "Etiqueta de Envio ZPL + Apenas a Lista de Empacotamento" (`checklist.ts`): o TXT só com os envios e o PDF
      "Checklist de carregamento" (texto de verdade, 2 pedidos por página, sem rastreio). O par é pelo ID do pedido,
      lido da etiqueta (OCR do recorte fixo, letras aprendidas) e comparado com o ID do PDF; ID inteiro igual =
      confirmado, final de 5 caracteres igual ou troca típica do OCR = provável (pede Conferido), empate ou ausente =
      não liga. Etiqueta no MESMO layout do modelo de sempre (envio, SKU:, ID Pedido, tabela Variação/Qnt/SKU e reforço),
      nas 3 orientações; só os dados vêm do PDF.
      Testado no navegador (Chromium) só a leitura do PDF, o desenho e a montagem com 1 lote real de 2 pedidos; falta
      conferir o OCR do ID no app com um lote real.

# Atualização 25/11 (trazida do desktop)
- [x] Etapa 1: trava do reforço, dicionário de letras (importa o letras.json do desktop), pendências e Conferido (F2).
- [x] Etapa 2: par envio/lista da Shopee pelo final do ID (5 últimos caracteres; letras do ID aprendidas pelo desenho;
      o Tesseract sozinho nunca acusa "lista de outro pedido", só os desenhos dos dois lados).
- [x] Etapa 3 (adiantada): TikTok Shop — arquivo ^GFA, etiqueta girada/horizontal/vertical, lista extra, rastreio
      redesenhado, trava e par pelo rastreio (dígitos do Tracking number aprendidos pelo desenho; o Tesseract sozinho
      nunca acusa "lista de outro pedido").
- [x] Etapa 4 (26/11): Mercado Livre — o TXT (etiqueta de envio + DANFE, ZPL de texto) desenhado no navegador
      (`zpl-render.ts`), o Controle.pdf lido com o pdf.js (`public/vendor/pdfjs-6.5.438`), envio ↔ DANFE pela NF, venda
      pelo Pack ID, pela Venda ou pelo Envio (modelo novo de 26/11), etiqueta 10x15 e lista extra. Sem OCR. Códigos de
      barras e QR gerados pelo mesmo gerador do desktop (idênticos); gabarito em `src/test/fixtures/mercadolivre.json`.
      Lote real de 26/11 (7 vendas): mesmos dados, vendas e SKUs do desktop, 7 prontos, rastreio/chave/QR lidos 7/7.
- [x] Etapa 5: tela nova (abas das lojas, vários arquivos no mesmo lote).
- [x] ZIP aberto direto (26/11, `zip.ts`): o ZIP baixado da Shopee ou do Mercado Livre (TXT + Controle.pdf) e ZIP de
      ZIPs (os do dia juntos num só). Sem biblioteca; "stored" e "deflate", nomes em UTF-8 ou CP850 (Windows), CRC-32
      conferido, limites de tamanho (ZIP-bomba). ZIPs reais: extração igual byte a byte à do Python; o do dia (Mercado
      Livre + 4 da Shopee) abriu 27 pedidos num lote só.
- [x] Shopee "Etiqueta de Envio ZPL + Declaração de Conteúdo" (26/11, em teste, `declaracao.ts`): o TXT só com os
      envios e a declaração em PDF com texto. Par exato pelo rastreio (código de barras do envio = "Código de
      Rastreamento" do PDF), SKU/variação/quantidade do texto, sem OCR e sem trava. Etiqueta 10x15: envio girado a 2/3,
      a declaração do PDF em pé e a faixa. Testado com 1 pedido real; falta um lote com vários pedidos e produtos.
      Só no site (o desktop precisaria de uma biblioteca para desenhar PDF).

# Atualização 12/11
- [x] Temas claro/escuro com escolha salva.
- [x] Filtros da legenda e aviso de pendências.
- [x] Fechar lote com confirmação, preservar histórico e renomear botões.
- [x] Numeração segura em TXT/PDF/PrintNode e resumo dos Ajustes.
- [x] Testes de regras e conferência no navegador (TXT de teste, downloads, histórico, temas e envio PrintNode simulado; impressão física não realizada).
## Atualização 02/12 (2) — Shopee: planilha XLSX + etiquetas em PDF (Central do Vendedor)
- Aceita o XLSX de pedidos (order_sn, tracking_number, product_info) junto com o PDF de etiquetas (duas por página).
- Par exato por ID do pedido e rastreio impressos na etiqueta (sem OCR). Mesmo layout da etiqueta padrão, nas três orientações.

## Atualização 02/12 (3) — TikTok Shop: PDF "Shipping label + Packing slip"
- Aceita o PDF (etiqueta J&T + Packing List, uma página cada). O rastreio, que está nas duas páginas, liga uma à outra.
- Order ID, produto, variação, Seller SKU e quantidade vêm do texto do PDF (sem OCR, sem trava de letras). Mesmas orientações da TikTok em ZPL.

## Atualização 02/12 (4) — Visualizador de etiquetas
- Botão "Visualizador" no topo: mostra as etiquetas do lote aberto em miniaturas, com pesquisa (ID do pedido, nome, SKU, rastreio, arquivo).
- Marcar quais e extrair só elas em PDF, TXT ou PNG, na etiqueta Simplificada (padrão) ou Normal (a do arquivo). Função à parte: não altera o lote; não usa o histórico.

## Correção 02/12 — PDF não carregava no navegador
- O pdf.js transfere o buffer ao worker: depois de ler o texto do PDF, o mesmo arquivo não podia mais ser desenhado ("ArrayBuffer is detached"). Agora cada leitura recebe uma cópia.

## Atualização 02/12 (5) — Abertura mais limpa e mais rápida
- Tela de abrir arquivo sem textos de apoio e sem o resumo ao lado de Ajustes. Falhas ao abrir viram aviso na tela.
- Shopee em PDF lê o nome do destinatário da etiqueta.
- PDF aberto uma vez com a página reaproveitada; PDFs com dados exatos não carregam o OCR.

## Atualização 03/12 — Mercado Livre: PDF "etiqueta 10x15 + folha de resumo"
- Aceita o PDF do Mercado Livre com uma página 10×19 por pedido (faixa de recorte + etiqueta 10×15) e, no fim, as folhas A4 "Identificação / Produtos".
- Par exato pelo número do Envio, nos dois lados (sem OCR, sem TXT, sem DANFE). SKU, quantidade, cor e tamanho vêm da folha de resumo.
- Mesmo molde da Shopee em PDF: Girado 10×15, Horizontal e Vertical, com a tabela Variação / Qnt / SKU e o reforço para conferência.
- Produto sem SKU sai como "SEM SKU" (tamanho e cor na coluna Variação). Avisa se a quantidade da etiqueta não bate com o resumo.

## 03/12/2026 — Login
- `src/lib/auth.ts` + middleware em `src/start.ts`: sem cookie de sessão assinado, nenhuma página nem `/api/*` (inclui `/api/printnode`) é entregue; tela de login em `/login`, botão Sair (`/logout`). Usuários `atacadodamoda` e `alemdamedia` com hash PBKDF2 (senha não está no repositório). Definir `SESSION_SECRET` (16+ caracteres) nos segredos do Lovable. Trocar a senha: gerar novo sal/hash com `derivar()` e atualizar `USUARIOS`.

## 07/12/2026 — Shopee "ZPL + Declaração de Conteúdo": mesmo layout das outras etiquetas
- A etiqueta deste modelo deixou de ter layout próprio (envio girado + declaração em pé + faixa) e passou a sair como as demais
  Shopee em PDF: `SKU:`, "Rastreio <código>" (no lugar do "ID Pedido", que a declaração não traz), tabela Variação | Qnt | SKU e
  reforço para conferência, nas três orientações (Girado 10×15, Horizontal e Vertical). Usa `juntarChecklist` com o novo
  `rotuloId`; os bens vêm do texto da declaração (sem OCR, sem trava).
- A variação numérica que a declaração imprime como decimal ("44.0") aparece como "44" (`variacaoLimpa`, só para "<número>.0").
- A aba "Declaração (PDF)" continua mostrando o desenho original da declaração para conferir. `comporDeclaracao` (layout antigo)
  ficou em `declaracao.ts` sem uso.
- Limites, iguais aos das outras Shopee em PDF: até 3 itens por etiqueta no Girado/Horizontal (com 4 ou mais, o aviso manda usar o
  Vertical com altura maior); no Vertical a etiqueta de 1218 pontos precisa de altura acima de 1280 (testado com 1400).
- Testes: `src/test/declaracao-montagem.test.ts`. Conferido no Chrome com o TXT e o PDF reais (1 pedido), lendo o PDF com o pdf.js.
  Falta imprimir um lote real e um pedido real com vários itens.
- Observação: o código de barras da faixa "DANFE simplificado" (44 dígitos) perde a leitura na redução a 2/3 do modo girado
  (no desktop em Python foi corrigido refazendo as barras); aqui não foi mexido.

## 07/12/2026 — Lote misto: Shopee, TikTok Shop e Mercado Livre, nessa ordem
- Ao abrir arquivos de lojas diferentes juntos, o lote passa a ficar em blocos: Shopee, depois TikTok Shop, depois Mercado Livre
  (`organizarPorLoja`, em `atualizacao.ts`). Dentro de cada loja fica a ordem dos arquivos; os pedidos são renumerados em sequência.
- A saída (TXT, PDF, PNG e PrintNode) usa a mesma ordem: a loja é a primeira chave de `ordemDeSaida`; dentro de cada loja vale a
  opção "Agrupada por SKU e tamanho" ou "Do arquivo". Pedido sem loja registrada (histórico antigo) conta como Shopee.
- Testes: `src/test/ordem-lojas.test.ts` (ordem, 300 pedidos sem perder, repetir ou trocar de loja, histórico antigo).
- Conferido com um lote real de 50 pedidos (11 Shopee, 34 TikTok Shop, 5 Mercado Livre; arquivos abertos fora de ordem) no Chrome,
  com o fluxo de abrir copiado da página: 0 pedidos trocados ou perdidos, blocos na ordem certa, numeração 1 a 50. TikTok em PDF e
  Mercado Livre bateram 100% com uma leitura independente dos mesmos PDFs; o TikTok em TXT (imagem + OCR) bateu 17 de 17 com o PDF
  do mesmo pedido. Shopee em TXT: etiquetas conferidas contra a lista original; onde o SKU do cabeçalho foi lido errado o sistema
  marcou "reforço travado" e a etiqueta saiu certa. Lote de 300 pedidos: sem erro. OCR e leitor de códigos usados na verificação
  foram o Tesseract e o OpenCV instalados no servidor, não o tesseract.js e o zxing-wasm do site: o resultado no navegador pode variar.
- Achados: o ZIP do TikTok traz o mesmo lote em TXT e em PDF (abrir os dois imprime tudo duas vezes); o PDF da NF-e é recusado com a
  mensagem do Controle.pdf do Mercado Livre (confusa); RAR não era aberto (resolvido no mesmo dia, abaixo); no Horizontal, o Mercado Livre continua
  no layout único 816 × 1200.

## 07/12/2026 — RAR aberto direto, como o ZIP (ainda não testado com a biblioteca de verdade)
- O arquivo "Shipping label + Packing slip" do TikTok Shop baixa em .rar. Antes: "RAR não é aceito". Agora `abrirZips` troca o RAR pelos
  arquivos de dentro, igual ao ZIP (origem = nome do RAR; avisos "lote.rar › arquivo.txt"). Vale também RAR dentro de ZIP e ZIP dentro
  de RAR (até 3 níveis, como antes). O formato é reconhecido pela assinatura do arquivo, não pelo nome (RAR chamado .zip abre).
- `src/lib/etiqueta/rar.ts`: usa a biblioteca `node-unrar-js` 2.0.2 (unrar oficial em WebAssembly, MIT, versão fixa no `package.json`). É
  carregada só na primeira vez que se abre um RAR (importação dinâmica); o `.wasm` (parte dos ~612 kB do pacote) vem do jsDelivr, na mesma versão, e fica
  guardado enquanto a página estiver aberta. O conteúdo do RAR nunca sai do navegador.
- Mesmos limites do ZIP (25 MB por arquivo, 200 MB no total, 1000 arquivos), conferidos pelo tamanho do cabeçalho ANTES de descompactar;
  só TXT, ZPL, PDF, XLSX e pacotes de dentro são descompactados. Recusados com mensagem própria: RAR com senha, danificado, grande
  demais para a memória, e a falta de internet na primeira vez (diz para extrair o RAR e abrir o arquivo de dentro). RAR em várias
  partes (.part1.rar) não é suportado pela biblioteca: cai em "danificado ou incompleto".
- Testes: `src/test/rar.test.ts` (18), com um extrator de mentira no mesmo contrato da biblioteca (`usarUnrar`, como `usarPdfjs`): assinatura,
  limites, senha, nomes com `\`, __MACOSX, RAR dentro de ZIP e o contrário, mensagens de erro. A mensagem do ZIP "nenhum TXT, ZPL ou PDF
  dentro do ZIP." continua igual. NÃO verificado: a biblioteca de verdade (sem rede aqui para instalar). O RAR real do usuário foi
  reconhecido como RAR5 pela assinatura e tem 33 pedidos do TikTok Shop em TXT que não estão no ZIP do mesmo dia.
- Para conferir no Lovable: abrir o .rar sozinho (esperado: 33 pedidos do TikTok Shop) e junto com os ZIPs do lote de 50 (esperado: 83,
  na ordem Shopee, TikTok Shop, Mercado Livre). Se a primeira abertura falhar, a mensagem na tela diz o motivo.
