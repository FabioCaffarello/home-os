import type {
  ApplicationUser,
  ApplicationUserRepository,
} from "@home-os/core/identity";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DomainTestScenario } from "../domain-test-scenario";

export type ApplicationUserRepositoryContractAdapter = {
  repository: ApplicationUserRepository;
  seed(user: ApplicationUser): Promise<void>;
  close(): Promise<void>;
};

export function defineApplicationUserRepositoryContract(
  adapterName: string,
  createAdapter: () => Promise<ApplicationUserRepositoryContractAdapter>,
): void {
  describe(`${adapterName} satisfies ApplicationUserRepository`, () => {
    let adapter: ApplicationUserRepositoryContractAdapter | undefined;

    beforeEach(async () => {
      adapter = await createAdapter();
    });

    afterEach(async () => {
      await adapter?.close();
    });

    it("returns the exact active and inactive local accounts", async () => {
      const scenario = new DomainTestScenario();
      const active = scenario.applicationUser().build();
      const inactive = scenario.applicationUser().inactive().build();
      if (!adapter)
        throw new Error("Repository contract adapter was not created");
      await adapter.seed(active);
      await adapter.seed(inactive);

      const activeResult = await adapter.repository.findByIdentitySubject(
        active.identitySubject,
      );
      const inactiveResult = await adapter.repository.findByIdentitySubject(
        inactive.identitySubject,
      );

      expect(activeResult).not.toBe(active);
      expect(activeResult?.id.equals(active.id)).toBe(true);
      expect(activeResult?.identitySubject.equals(active.identitySubject)).toBe(
        true,
      );
      expect(activeResult?.active).toBe(true);
      expect(inactiveResult?.id.equals(inactive.id)).toBe(true);
      expect(inactiveResult?.active).toBe(false);
    });

    it("returns no account for an identity subject that was not provisioned", async () => {
      const scenario = new DomainTestScenario();
      const user = scenario.applicationUser().build();
      const missingSubject = scenario.identitySubject("test_subject_missing");
      if (!adapter)
        throw new Error("Repository contract adapter was not created");
      await adapter.seed(user);

      await expect(
        adapter.repository.findByIdentitySubject(missingSubject),
      ).resolves.toBeUndefined();
    });
  });
}
