# Contexto para continuar o trabalho (atualizado em 07/12/2026)

Leia também `AGENTS.md` (regras do projeto) e `roadmap.md` (histórico por data). Este arquivo resume o que foi feito
na conversa anterior e o que ainda está em aberto. O projeto é privado, ligado ao Lovable (o que entra no `main`
aparece lá; o site publicado só muda com Publish/Update; a versão portátil do Windows é separada e NÃO foi atualizada).

## O que já está no `main`
- **Mercado Livre**: erro "DANFE(s) sem etiqueta de envio correspondente" (etiqueta J&T sem "NF:") corrigido: liga pela
  NF e, sem NF, pela posição, conferindo o primeiro nome.
- **Shopee, formatos aceitos** (todos continuam aceitos; o PDF é o padrão recomendado por segurança):
  - ZPL + lista de empacotamento em PDF (checklist de carregamento);
  - XLSX de pedidos + PDF da Central do Vendedor (`shopee-planilha.ts`);
  - PDF da Central do Vendedor com o checklist impresso embaixo de cada etiqueta (duas lado a lado, ou duas por página).
    Vale com DANFE SIMPLIFICADO (com nota) e com DACE RESUMIDA (sem nota, desde 08/12/2026): os dois são aceitos.
  O nome do destinatário é lido da etiqueta (sem isso aparecia "sem destinatário").
- **Mercado Livre em PDF** (`mercadolivre-pdf.ts`): etiquetas 10x15 + folha de resumo, par pelo Envio, mesmo molde da Shopee em PDF (checklist).
- **TikTok Shop**: PDF "Shipping label + Packing slip" (`tiktok-pdf.ts`), pareado pelo rastreio, dados exatos do texto.
- **Visualizador** (botão no topo, `components/etiqueta/Visualizador.tsx`, `busca.ts`): pesquisa por ID do pedido, nome,
  SKU, rastreio; marca etiquetas e extrai em PDF, TXT ou PNG, Simplificada (padrão) ou Normal. Não mexe no lote.
- **Abrir arquivo**: mostra "Lendo…" e qualquer falha vira aviso na tela (antes podia não aparecer nada). Tela de abrir
  arquivo sem textos de apoio.
- **Velocidade**: o PDF é aberto uma vez e a página desenhada é reaproveitada (`desenharFaixaDaPagina`, `liberarDesenhos`);
  PDFs exatos (Shopee com checklist, TikTok) não carregam o OCR; commit do Guilherme 3384735 desenha no modo
  `intent: 'print'` do pdf.js.

- **Shopee "ZPL + Declaração de Conteúdo"** (07/12): agora no mesmo layout das outras (SKU, "Rastreio", tabela Variação | Qnt | SKU
  e reforço; três orientações), com os bens lidos da declaração. Até 3 itens no Girado/Horizontal. Ver `roadmap.md`.

- **Lote misto** (07/12): arquivos de lojas diferentes abertos juntos ficam em blocos Shopee → TikTok Shop → Mercado Livre
  (`organizarPorLoja`, `ordemDeSaida` em `src/lib/atualizacao.ts`; vale para a numeração e para a saída). Conferido com um lote real
  de 50 pedidos e um de 300, sem pedido trocado ou perdido. Ver `roadmap.md`.

- **RAR** (07/12, no `main` desde o commit 83b465f; falta publicar e conferir no Lovable): `src/lib/etiqueta/rar.ts` + `zip.ts` abrem .rar como o ZIP (também RAR dentro de ZIP e o contrário),
  com `node-unrar-js` 2.0.2 carregado só na primeira vez e o `.wasm` do jsDelivr. 18 testes com extrator de mentira (`usarUnrar`); a biblioteca de
  verdade nunca rodou aqui (sem rede). Primeira conferência: abrir o RAR real do TikTok Shop no Lovable (33 pedidos). Ver `roadmap.md`.

- **Login** (`src/lib/auth.ts`, middleware em `src/start.ts`): porteiro no servidor para páginas e `/api/*`; senhas só como hash PBKDF2; precisa de `SESSION_SECRET` no Lovable. Nunca colocar senha em texto no repositório.

## Regra do dono do projeto (08/12/2026)
- **Uma mudança nunca fica por cima da outra: só complementa.** Todo formato de arquivo já aceito continua aceito
  (Shopee: PDF com checklist — com DANFE ou com DACE —, PDF + XLSX, ZPL + checklist em PDF, ZPL + declaração em PDF; TikTok Shop: TXT e PDF;
  Mercado Livre: TXT + Controle.pdf e PDF; ZIP e RAR com qualquer um deles). Não remover, trocar nem restringir a
  detecção de um formato para encaixar outro. Antes de enviar ao `main`, rodar `bun test` e conferir que os testes de
  todos os formatos continuam passando; formato novo ganha teste próprio.

## Armadilhas que já custaram tempo
- O pdf.js consome o buffer que recebe: sempre passar `bytes.slice()`.
- Rodar testes fora da pasta do projeto: `bun test --preload ./stub.ts --preload ./stub2.ts <caminho absoluto>` (stubs
  de zxing/tesseract). Sem rede, `jspdf` e `zxing-wasm` não instalam: 5 testes (`declaracao`, dicionário de letras,
  gerador) falham por isso, não por código.
- A mensagem "nenhum TXT, ZPL ou PDF dentro do ZIP" é verificada por um teste: não mudar.
- Não reescrever o histórico do git; enviar para `main` com push normal.

## Em aberto / ideias não pedidas
- Lote misto: avisar quando o mesmo pedido do TikTok entra em TXT e em PDF (o ZIP traz os dois; abrir os dois duplica as etiquetas);
  mensagem própria para o PDF da NF-e (hoje sai a do Controle.pdf do Mercado Livre).
- Dicas na tela de abrir: texto "PDF é o recomendado", aviso nos formatos menos seguros (checklist por OCR) e linha
  "N etiquetas lidas, N com checklist".
- Visualizador como aba em vez de janela; colar lista de IDs para achar o pedido que falta (30 impressas, 29 enviadas).
- Teste de ponta a ponta no navegador real do usuário (aqui só foi possível com Chromium de teste e OCR simulado; para o RAR, conferir o build com `node-unrar-js` e a abertura do .rar).
