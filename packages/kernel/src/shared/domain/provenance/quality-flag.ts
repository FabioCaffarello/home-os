import { InvalidArgumentError } from "../errors/invalid-argument.error";

/**
 * Ressalvas sobre um valor que continua sendo válido.
 *
 * Não são erros: são avisos que acompanham o número até a tela. Um valor
 * `NON_RECURRING` entra na série, mas quem agrega sabe descontá-lo; um dado
 * `STALE` alimenta a análise, mas o painel de frescor o denuncia.
 *
 * - `ESTIMATED`      valor estimado pela fonte, não apurado;
 * - `RESTATED`       a fonte reapresentou o número depois da publicação original;
 * - `NON_RECURRING`  contém efeito extraordinário;
 * - `PARTIAL_PERIOD` o período não está completo;
 * - `STALE`          coletado há mais tempo que o TTL do dado;
 * - `UNAUDITED_SOURCE` não veio do canal oficial e auditado do publicador;
 * - `SUSPECT_DISCONTINUITY` está a ordens de grandeza da própria vizinhança.
 * - `SUPERSEDED_BY_PRECEDENCE` perdeu para uma leitura de procedência mais forte
 *   do mesmo período. A medida continua inteira, com o endereço dela.
 *
 * `UNAUDITED_SOURCE` existe porque uma fonte pode declarar a origem de cada
 * ponto — cálculo próprio, dado revendido de terceiro, automação de raspagem —
 * e nada disso sobreviveria ao fato se não houvesse onde guardar. No projeto de
 * origem, a série de menor confiança do catálogo chegava justamente por
 * automação, e era a que decidiria um veto.
 *
 * A ressalva viaja com o número; a origem exata fica no snapshot, a uma
 * desreferência do `pointer` — que é para isso que o `pointer` existe. Sem a
 * ressalva, um valor raspado entraria indistinguível de um valor oficial
 * auditado, e recuperar a diferença depois exigiria reler todos os snapshots.
 */
/**
 * `SUSPECT_DISCONTINUITY` só pode existir **junto com o detector que a
 * levanta**: uma ressalva que nada emite é um enum morto que promete uma
 * proteção inexistente.
 *
 * Ela é a ressalva mais forte da lista, e por isso vale dizer o que ela **não**
 * é: não é "valor errado". É *"este ponto está a ordens de grandeza da própria
 * vizinhança, e ninguém sabe se é erro de escala ou um ano realmente atípico"* —
 * os dois acontecem, e o detector não os distingue. O fato marcado **continua
 * gravado, com procedência intacta**; o que muda é que ele deixa de votar numa
 * agregação, e a exclusão é reportada.
 */
export const QUALITY_FLAGS = [
  "ESTIMATED",
  "RESTATED",
  "NON_RECURRING",
  "PARTIAL_PERIOD",
  "STALE",
  "UNAUDITED_SOURCE",
  "SUSPECT_DISCONTINUITY",
  "SUPERSEDED_BY_PRECEDENCE",
] as const;

export type QualityFlag = (typeof QUALITY_FLAGS)[number];

/** Normaliza para uma lista sem repetição, na ordem canônica. */
export function normaliseQualityFlags(
  flags: readonly QualityFlag[],
): readonly QualityFlag[] {
  for (const flag of flags) {
    if (!(QUALITY_FLAGS as readonly string[]).includes(flag)) {
      throw new InvalidArgumentError(
        `Unknown quality flag: ${flag}. Expected: ${QUALITY_FLAGS.join(", ")}.`,
      );
    }
  }

  const present = new Set(flags);
  return Object.freeze(QUALITY_FLAGS.filter((flag) => present.has(flag)));
}
