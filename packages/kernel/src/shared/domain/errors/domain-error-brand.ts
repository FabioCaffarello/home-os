/**
 * A marca que faz `instanceof` sobreviver a duas cópias do mesmo módulo.
 *
 * **`instanceof` compara referência de classe, e o bundler do Next duplica
 * módulos.** `apps/web` consome os workspaces como fonte TypeScript, via
 * `transpilePackages`, e o Server Component acaba com uma cópia de
 * `NotFoundError` diferente da que o container instanciou. O `instanceof` do
 * `mapError` devolve `false`, e um 404 legítimo sai como **500**.
 *
 * Foi assim que apareceu: a primeira página a resolver um registro inexistente
 * respondeu 500 com `NotFoundError` no log — o erro certo, recusado pela
 * checagem que existia para reconhecê-lo. É o mesmo problema que o registro
 * global de tokens resolveu no container, e pela mesma razão.
 *
 * A marca é um `Symbol.for`, que é único **por realm** e não por módulo. Um
 * `error.name === 'NotFoundError'` resolveria também, e foi recusado: o Next
 * lança erros internos de navegação com nomes próprios, e casar por nome
 * transformaria o `notFound()` do próprio framework num erro de domínio nosso.
 * A marca só existe onde nós a pomos.
 */
const BRAND = Symbol.for("bravera.domain.error");

interface Branded {
  readonly [BRAND]?: readonly string[];
}

/**
 * Marca a instância com **a cadeia inteira**, da base à classe concreta.
 *
 * A cadeia é obrigatória, e a primeira versão desta função a ignorava: marcava
 * uma etiqueta só e punha o `Symbol.hasInstance` na base. Como `hasInstance` é
 * herdado, `SearchValidationError instanceof EntityValidationError` passou a
 * devolver `true` — duas subclasses irmãs viraram a mesma coisa, e o teste que
 * separava as duas caiu na hora.
 *
 * Marcando a cadeia, cada classe declara o próprio predicado com a própria
 * etiqueta e continua satisfazendo o da base. É o que `instanceof` já fazia pelo
 * protótipo, refeito sobre um dado que sobrevive a duas cópias do módulo.
 *
 * O uso é o par: `brandDomainError(this, 'Base', 'Concreta')` no construtor e
 * `static [Symbol.hasInstance] = domainErrorPredicate('Concreta')` na classe.
 */
export function brandDomainError(
  error: Error,
  ...tags: readonly string[]
): void {
  Object.defineProperty(error, BRAND, { value: tags, enumerable: false });
}

export function domainErrorPredicate(tag: string): (value: unknown) => boolean {
  return (value: unknown): boolean =>
    typeof value === "object" &&
    value !== null &&
    ((value as Branded)[BRAND]?.includes(tag) ?? false);
}
