/** Milissegundos num dia. */
const DAY = 86_400_000;

/**
 * A meia-noite **UTC** do dia de uma data.
 *
 * ### ⚠️ Por que dia, e por que UTC
 *
 * Prazo, data de publicação e data de sessão são **datas de calendário**; o
 * `asOf` que chega do `Clock` é um **instante com hora**. Comparar os dois crus
 * produz erros de um dia que ninguém vê: um prazo que vence em 30/11 apareceria
 * vencido às 00h01 do próprio 30/11, e uma coleta de hoje sairia com "há 1 dia".
 *
 * O dia é o **UTC** porque é como todas as datas deste sistema são gravadas — um
 * `--date 2026-03-04` vira meia-noite UTC, e as chaves de período são o
 * `slice(0, 10)` do ISO. Uma convenção diferente aqui faria a borda do dia
 * divergir do resto do sistema.
 *
 * ### Três cópias viraram uma
 *
 * ⚠️ No projeto de origem, este arquivo nasceu quando a terceira cópia da mesma
 * função ia ser escrita. As duas primeiras concordavam por acaso: nada as
 * ligava, e uma mudança de convenção numa delas não apareceria na outra. Duas
 * cópias de uma regra são duas regras.
 *
 * ⚠️ **Não usa `new Date()` sem argumento**, e não pode: o ESLint recusa em
 * `domain/`. Data de referência entra por parâmetro, vinda do `Clock` injetado.
 */
export function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Dias de calendário de `from` até `to`. Negativo quando `to` é anterior.
 *
 * Zero **no mesmo dia**, qualquer que seja a hora dos dois — é a razão de a
 * função existir em vez de uma subtração de `getTime()`.
 */
export function daysBetweenUtc(from: Date, to: Date): number {
  return (startOfUtcDay(to) - startOfUtcDay(from)) / DAY;
}
