# OMR — Cartão-resposta (CamScanner → JSON)

Reconhecimento óptico de marcas (OMR) para cartões-resposta escaneados pelo app
**CamScanner** e exportados em **PDF**. Lê o PDF (um cartão por página) e devolve
um **JSON** com a alternativa marcada de cada questão. Quando a questão está em
branco, rasurada ou ambígua (em dúvida), a resposta vem como `null`.

Feito em **TypeScript** rodando com **Bun**. O PDF é rasterizado por `mupdf`
(WASM, sem dependência de binários do sistema) e a análise de imagem é própria
(limiarização, componentes conexos, homografia) — `sharp` é usado só pelos
scripts de depuração.

## Layout do cartão suportado

O cartão deste projeto tem **36 questões**, distribuídas em **5 blocos** de até 8
linhas, cada questão com **5 alternativas (A–E)**:

```
bloco 1: Q1–Q8    bloco 2: Q9–Q16   bloco 3: Q17–Q24
bloco 4: Q25–Q32  bloco 5: Q33–Q36
```

A geometria fica em `src/template.ts` (posições normalizadas, 0–1, em relação à
página). Se o seu cartão for diferente, recalibre (veja abaixo).

## Instalação

Precisa do [Bun](https://bun.sh) instalado.

```bash
bun install
```

## Uso

```bash
# imprime o JSON no stdout
bun run omr "caminho/do/cartao.pdf"

# salva em arquivo e mostra um resumo legível por página no stderr
bun run omr "caminho/do/cartao.pdf" -o respostas.json -v

# opções:
#   -o, --out <arquivo>   grava o JSON nesse arquivo
#   --dpi <n>             resolução de rasterização (padrão 200)
#   -v, --verbose         imprime um resumo "q:alt" por página no stderr
```

### Exemplo de saída

O arquivo `respostas.json` é a saída real de um cartão de 16 páginas (1º
simulado, 3º ano). O PDF de origem **não** está no repositório porque contém
nomes de alunos — use um cartão seu:

```bash
bun run omr "seu-cartao.pdf" -o respostas.json -v
```

### Formato da saída

```jsonc
{
  "arquivo": "1º SIMULADO_3ºANO.pdf",
  "geradoEm": "2026-06-22T22:00:00.000Z",
  "totalPaginas": 16,
  "paginas": [
    {
      "pagina": 1,
      "alignResidual": 1.8,          // erro mediano do alinhamento (px); menor = melhor
      "respostas": [
        { "questao": 1, "resposta": "C", "status": "ok" },
        { "questao": 2, "resposta": "E", "status": "ok" }
        // ...
      ]
    }
  ]
}
```

- `resposta`: `"A"`..`"E"`, ou `null` quando **em branco / em dúvida / rasurado**
  (JSON não tem `undefined`; em código, `gradePage()` retorna `undefined`).
- `status`: explica o `null` — `"ok"` (marcada), `"blank"` (vazia), `"ambiguous"`
  (duas marcas, ou marca parcial/rasura).

## Como funciona

1. **Rasterização** (`src/render.ts`): cada página vira uma imagem em tons de
   cinza (200 dpi) via `mupdf`.
2. **Detecção das marcas** (`src/imageproc.ts`): limiar de Otsu + componentes
   conexos. Mantém só blobs sólidos e arredondados do tamanho de uma bolha
   preenchida, dentro da região da grade (descarta QR codes, cabeçalho, etc.).
3. **Alinhamento** (`src/align.ts`): a grade do gabarito (`template.ts`) é
   ajustada à página por **ICP** que estima uma **homografia** (perspectiva)
   sobre as marcas detectadas, com rejeição de outliers. A homografia corrige a
   distorção de perspectiva que o CamScanner deixa.
4. **Classificação** (`src/omr.ts`): para cada questão,
   - cada blob é atribuído à bolha mais próxima por um teste de **Voronoi**
     (só conta se for claramente mais perto que a 2ª bolha — tolera marcas
     deslocadas nas bordas sem confundir colunas vizinhas);
   - a "escuridão" (fração de pixels escuros) do interior de cada bolha também é
     medida, para pegar marcas pequenas/centradas e para detectar segunda marca;
   - decide: 1 marca → resposta; 0 marcas → branco; ≥2 marcas ou segunda bolha
     parcialmente preenchida → ambíguo (`null`).

### Por que homografia + Voronoi?

Scans de celular não são planos perfeitos: o CamScanner deixa uma leve distorção
não-linear, pior nos cantos. Um alinhamento só por translação/escala erra até
~40 px nas bordas (o suficiente para trocar a alternativa). A homografia derruba
o erro para ~1–3 px na maioria das páginas; o teste de Voronoi absorve o
resíduo restante nas marcas das colunas das pontas (A e E), que não têm vizinha
do lado de fora.

## Verificação visual

```bash
bun run verify "caminho/do/cartao.pdf" "1,4,9"
```

Gera `debug/decision_p<N>.png`: a folha com a grade detectada sobreposta — anel
**verde** na alternativa escolhida, anel azul-claro nas demais, e um ponto na
margem com o veredito (verde=ok, vermelho=ambíguo, laranja=branco). É a forma de
conferir, a olho, se a grade caiu sobre as bolhas impressas.

## Recalibrar para outro cartão

Se mudar o cartão (posições/quantidade de bolhas), ajuste `src/template.ts`. Para
um cartão com a mesma estrutura mas posições um pouco diferentes, rode:

```bash
bun run calibrate "caminho/do/cartao.pdf"
```

Ele agrega as marcas de todas as páginas e imprime `BLOCK_A_X`, `ALT_DX` e
`ROW_Y` prontos para colar em `src/template.ts`.

## Limitações

- Assume **um cartão por página**, todas com o mesmo layout.
- O alinhamento depende de haver marcas suficientes na página para ajustar a
  homografia. Páginas quase em branco ficam menos precisas (cai para um ajuste
  afim/identidade).
- Detecção de "rasura" cobre os casos comuns (duas bolhas marcadas; bolha
  apagada que deixou meia-marca). Riscos muito sutis a lápis podem escapar.
```
