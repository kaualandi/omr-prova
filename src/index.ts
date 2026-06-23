import { renderPdfToGray } from "./render.ts";
import { gradePage, type PageResult } from "./omr.ts";
import { basename } from "node:path";

interface OmrOutput {
  arquivo: string;
  geradoEm: string;
  totalPaginas: number;
  paginas: {
    pagina: number;
    alignResidual: number;
    respostas: { questao: number; resposta: string | null; status: string }[];
  }[];
}

function parseArgs(argv: string[]) {
  const args = argv.slice(2);
  let pdf: string | undefined;
  let out: string | undefined;
  let dpi = 200;
  let verbose = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-o" || a === "--out") out = args[++i];
    else if (a === "--dpi") dpi = parseInt(args[++i]!, 10);
    else if (a === "-v" || a === "--verbose") verbose = true;
    else if (!a.startsWith("-")) pdf = a;
  }
  return { pdf, out, dpi, verbose };
}

async function main() {
  const { pdf, out, dpi, verbose } = parseArgs(process.argv);
  if (!pdf) {
    console.error(
      "Uso: bun run src/index.ts <arquivo.pdf> [-o saida.json] [--dpi 200] [-v]\n" +
        "  Lê um PDF de cartões-resposta (1 cartão por página) e retorna o JSON das respostas.\n" +
        "  resposta = \"A\"..\"E\", ou null quando em branco / em dúvida / rasurado.",
    );
    process.exit(1);
  }

  const file = Bun.file(pdf);
  if (!(await file.exists())) {
    console.error(`Arquivo não encontrado: ${pdf}`);
    process.exit(1);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const pages = renderPdfToGray(bytes, dpi);

  const results: PageResult[] = pages.map((img, i) => gradePage(img, i + 1));

  const output: OmrOutput = {
    arquivo: basename(pdf),
    geradoEm: new Date().toISOString(),
    totalPaginas: results.length,
    paginas: results.map((p) => ({
      pagina: p.pagina,
      alignResidual: p.alignResidual,
      respostas: p.respostas.map((r) => ({
        questao: r.questao,
        // JSON não tem `undefined`; representamos dúvida/branco/rasura como null
        resposta: r.resposta ?? null,
        status: r.status,
      })),
    })),
  };

  const json = JSON.stringify(output, null, 2);
  if (out) {
    await Bun.write(out, json);
    console.error(`JSON salvo em ${out}`);
  } else {
    console.log(json);
  }

  if (verbose) {
    for (const p of results) {
      const linha = p.respostas
        .map((r) => `${r.questao}:${r.resposta ?? "·"}`)
        .join(" ");
      console.error(`p${p.pagina} (res=${p.alignResidual}px): ${linha}`);
    }
  }
}

main();
