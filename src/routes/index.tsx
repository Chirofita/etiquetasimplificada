import { createFileRoute } from "@tanstack/react-router";
import EtiquetaSimplificada from "@/pages/EtiquetaSimplificada";

export const Route = createFileRoute("/")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Etiqueta Simplificada" },
      { name: "description", content: "Junte envio e lista de produtos das etiquetas Shopee numa única etiqueta, direto no navegador." },
      { property: "og:title", content: "Etiqueta Simplificada" },
      { property: "og:description", content: "Junte envio e lista de produtos das etiquetas Shopee numa única etiqueta, direto no navegador." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EtiquetaSimplificada,
});
