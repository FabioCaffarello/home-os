import {
  ApplicationUser,
  ApplicationUserId,
  IdentitySubject,
} from "@home-os/core/identity";
import { PersistedStateError } from "../persistence-error";

export type PersistedApplicationUser = {
  id: string;
  identity_subject: string;
  active: boolean;
};

/** Reconstitutes the local authorization model without provider data. */
export function applicationUserFromRow(
  row: PersistedApplicationUser,
): ApplicationUser {
  const subject = IdentitySubject.parse(row.identity_subject);
  if (!subject.ok) throw new PersistedStateError("ApplicationUser");
  try {
    return new ApplicationUser(
      new ApplicationUserId(row.id),
      subject.value,
      row.active,
    );
  } catch (cause) {
    throw new PersistedStateError("ApplicationUser", { cause });
  }
}
