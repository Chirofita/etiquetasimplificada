<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `add_connector` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

- Files in src/lib/etiqueta, src/components/etiqueta and src/pages are user-supplied calibrated code: never refactor; they are excluded from lint and tsconfig relaxes noUncheckedIndexedAccess/exactOptionalPropertyTypes for them.
- The / route uses ssr:false because the label tool is browser-only (OCR, IndexedDB, wasm).
- PrintNode calls go through the /api/printnode/$ server route, which adds the PRINTNODE_API_KEY secret; only GET printers and POST printjobs are forwarded.
- Keep output numbering and batch-filter rules in the browser-safe update module, separate from calibrated label assembly; number only output copies and store clean originals in history so reexports can be renumbered safely.
- Formats only ever get added: never remove, replace or narrow a file format the app already accepts (Shopee PDF with checklist, Shopee PDF + XLSX, Shopee ZPL + checklist PDF, Shopee ZPL + declaração PDF, TikTok TXT and PDF, Mercado Livre TXT + Controle.pdf and PDF, ZIP and RAR). A change must complement what exists. Before pushing, run `bun test` and confirm every format's tests still pass; a new format gets its own test.
