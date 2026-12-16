/**
 * Sucesso ou falha, sem exceção.
 *
 * Usado pelos motores determinísticos: dado ausente não é situação
 * excepcional, é resultado esperado — `Left(InsufficientEvidence)` em vez de
 * throw.
 *
 * Portado de FC3 em forma reduzida: `chainEach` e `of` ficaram de fora até
 * existir um chamador. O iterador foi mantido, porque `const [ok, error] = e`
 * é o modo como os use cases do FC3 consomem isso.
 */
export class Either<Ok = unknown, ErrorType = Error>
  implements Iterable<Ok | ErrorType>
{
  private constructor(
    private readonly _ok: Ok,
    private readonly _error: ErrorType,
  ) {}

  get ok(): Ok {
    return this._ok;
  }

  get error(): ErrorType {
    return this._error;
  }

  isOk(): boolean {
    return this._error === null;
  }

  isFail(): boolean {
    return this._error !== null;
  }

  static ok<T, ErrorType = Error>(value: T): Either<T, ErrorType> {
    return new Either<T, ErrorType>(value, null as ErrorType);
  }

  static fail<ErrorType = Error, Ok = unknown>(
    error: ErrorType,
  ): Either<Ok, ErrorType> {
    return new Either<Ok, ErrorType>(null as Ok, error);
  }

  /** Executa `fn` capturando exceções como falha. */
  static safe<Ok = unknown, ErrorType = Error>(
    fn: () => Ok,
  ): Either<Ok, ErrorType> {
    try {
      return Either.ok(fn());
    } catch (error) {
      return Either.fail(error as ErrorType);
    }
  }

  /** Transforma o valor de sucesso. A falha passa intacta. */
  map<NewOk>(fn: (value: Ok) => NewOk): Either<NewOk, ErrorType> {
    return this.isOk()
      ? Either.ok(fn(this._ok))
      : Either.fail<ErrorType, NewOk>(this._error);
  }

  /** Encadeia outra operação que também pode falhar. */
  chain<NewOk, NewError = Error>(
    fn: (value: Ok) => Either<NewOk, NewError>,
  ): Either<NewOk, ErrorType | NewError> {
    return this.isOk()
      ? fn(this._ok)
      : Either.fail<ErrorType | NewError, NewOk>(this._error);
  }

  asArray(): [Ok, ErrorType] {
    return [this._ok, this._error];
  }

  *[Symbol.iterator](): Iterator<Ok | ErrorType> {
    yield this._ok;
    yield this._error;
  }
}
