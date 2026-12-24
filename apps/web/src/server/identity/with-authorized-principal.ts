import {
  type ApplicationUserRepository,
  type AuthenticatedPrincipal,
  authorizeApplicationUser,
  IdentitySubject,
} from "@home-os/core/identity";

type Store<Database> = {
  users: ApplicationUserRepository;
  database: Database;
  close(): Promise<void>;
};

export type PrivateOperationResult<Value> =
  | { status: "authorized"; value: Value }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "unavailable" };

/** Keeps local principal resolution and one private operation in one DB scope. */
export async function withAuthorizedPrincipal<Database, Value>(
  authenticate: () => Promise<string | null>,
  openStore: () => Promise<Store<Database>>,
  operation: (
    principal: AuthenticatedPrincipal,
    database: Database,
  ) => Promise<Value>,
): Promise<PrivateOperationResult<Value>> {
  try {
    const subjectValue = await authenticate();
    if (!subjectValue) return { status: "unauthenticated" };
    const subject = IdentitySubject.parse(subjectValue);
    if (!subject.ok) return { status: "forbidden" };

    const store = await openStore();
    try {
      const authorization = await authorizeApplicationUser(
        subject.value,
        store.users,
      );
      if (!authorization.ok) return { status: "forbidden" };
      return {
        status: "authorized",
        value: await operation(authorization.value, store.database),
      };
    } finally {
      await store.close();
    }
  } catch {
    return { status: "unavailable" };
  }
}
