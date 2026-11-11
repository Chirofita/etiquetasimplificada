import { createFileRoute } from "@tanstack/react-router";

// Proxy to the PrintNode API using the key stored on the server (PRINTNODE_API_KEY).
// Only the two calls the app needs are forwarded.
const PERMITIDOS: Record<string, string> = { printers: "GET", printjobs: "POST" };

async function repassar(request: Request, caminho: string) {
  const chave = process.env["PRINTNODE_API_KEY"];
  if (!chave) {
    return Response.json({ message: "A chave do PrintNode não foi configurada no app." }, { status: 401 });
  }
  if (PERMITIDOS[caminho] !== request.method) {
    return Response.json({ message: "Operação não permitida." }, { status: 403 });
  }
  const headers: Record<string, string> = {
    Authorization: "Basic " + btoa(chave.trim() + ":"),
    Accept: "application/json",
  };
  const idem = request.headers.get("X-Idempotency-Key");
  if (idem) headers["X-Idempotency-Key"] = idem;
  let body: string | undefined;
  if (request.method === "POST") {
    body = await request.text();
    headers["Content-Type"] = "application/json";
  }
  const resp = await fetch("https://api.printnode.com/" + caminho, { method: request.method, headers, body });
  return new Response(await resp.text(), {
    status: resp.status,
    headers: { "Content-Type": resp.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" },
  });
}

export const Route = createFileRoute("/api/printnode/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => repassar(request, params._splat ?? ""),
      POST: ({ request, params }) => repassar(request, params._splat ?? ""),
    },
  },
});
