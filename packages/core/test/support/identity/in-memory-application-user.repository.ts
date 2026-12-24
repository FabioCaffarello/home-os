import {
  ApplicationUser,
  ApplicationUserId,
  type ApplicationUserRepository,
  IdentitySubject,
} from "@home-os/core/identity";

type UserSnapshot = Readonly<{
  id: string;
  identitySubject: string;
  active: boolean;
}>;

/** Test adapter that stores explicit row snapshots and reconstitutes on reads. */
export class InMemoryApplicationUserRepository
  implements ApplicationUserRepository
{
  private readonly usersBySubject = new Map<string, UserSnapshot>();

  seed(user: ApplicationUser): void {
    const subject = user.identitySubject.value;
    if (this.usersBySubject.has(subject)) {
      throw new Error("Duplicate test application identity subject");
    }
    const id = user.id.toString();
    this.usersBySubject.set(
      subject,
      Object.freeze({
        id,
        identitySubject: subject,
        active: user.active,
      }),
    );
  }

  async findByIdentitySubject(
    subject: IdentitySubject,
  ): Promise<ApplicationUser | undefined> {
    const snapshot = this.usersBySubject.get(subject.value);
    if (!snapshot) return undefined;

    const storedSubject = IdentitySubject.parse(snapshot.identitySubject);
    if (!storedSubject.ok) {
      throw new Error("Stored test application identity is invalid");
    }
    return new ApplicationUser(
      new ApplicationUserId(snapshot.id),
      storedSubject.value,
      snapshot.active,
    );
  }
}
