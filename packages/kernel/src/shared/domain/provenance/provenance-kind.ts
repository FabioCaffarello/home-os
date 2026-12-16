/**
 * De onde um valor veio. É a distinção central do sistema — ver ADR-0006.
 *
 * - `OBSERVED`    veio direto de um payload de fonte externa;
 * - `DECLARED`    um fato que uma pessoa testemunhou e assina;
 * - `CALCULATED`  derivado por fórmula de OBSERVED/DECLARED/CALCULATED;
 * - `ASSUMED`     premissa explícita de um humano, de uma regra versionada ou do LLM;
 * - `INTERPRETED` juízo qualitativo — **nunca** alimenta cálculo.
 *
 * ### ⚠️ `DECLARED` é a quinta, e não estava entre as originais
 *
 * As quatro originais não sabiam representar **um fato que uma pessoa
 * testemunhou**. Um registro feito por quem opera o sistema — algo que ela fez
 * ou presenciou — não veio de fonte externa, não é derivado, não é premissa (ela
 * não *supõe* que aconteceu) e não é juízo.
 *
 * Isso não é filosofia: `ASSUMED` **não alimenta `CALCULATED`**, então tratar
 * esse registro como premissa tornaria **inconstruível** todo número derivado
 * dele. No projeto de origem, sem essa quinta origem, um módulo inteiro não
 * teria um único número representável.
 *
 * **A parede que importa não se moveu:** `INTERPRETED` continua fora de
 * `CALCULATED`. O que a emenda reconhece é que *fato* tem duas origens neste
 * sistema — o que uma fonte publicou e o que uma pessoa declara, assinando, ter
 * feito ou testemunhado. O custo é declarado: a superfície do que pode virar
 * conta ficou maior, e por isso a admissão é uma só e mora em um lugar só.
 *
 * ⚠️ **E `DECLARED` não substitui fato de fonte.** Um dado que uma fonte publica
 * — um valor de prestação de contas, um registro oficial — não pode entrar como
 * `DECLARED`: seria alguém digitando o documento da fonte, que é o caminho que o
 * ADR-0006 fecha. Onde o fato tem de vir de fonte, a restrição deve viver no
 * próprio banco, admitindo só as origens factuais externas.
 */
export const PROVENANCE_KINDS = [
  "OBSERVED",
  "DECLARED",
  "CALCULATED",
  "ASSUMED",
  "INTERPRETED",
] as const;

export type ProvenanceKind = (typeof PROVENANCE_KINDS)[number];

/**
 * Os únicos tipos que podem ser entrada de um cálculo.
 *
 * ⚠️ **São os que representam fato.** `DECLARED` entrou aqui junto com a quinta
 * origem, e é a **única** admissão nova desde o ADR-0006 — cada uma alarga a
 * superfície do que pode virar conta, e a lista existe para que a pergunta
 * *"quem pode alimentar um cálculo?"* tenha um lugar só.
 */
export const CALCULABLE_KINDS: readonly ProvenanceKind[] = [
  "OBSERVED",
  "DECLARED",
  "CALCULATED",
];

export const AUTHORS = ["SYSTEM", "LLM", "HUMAN"] as const;
export type Author = (typeof AUTHORS)[number];
