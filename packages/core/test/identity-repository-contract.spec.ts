import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { defineApplicationUserRepositoryContract } from "./support/identity/application-user-repository.contract";
import { InMemoryApplicationUserRepository } from "./support/identity/in-memory-application-user.repository";

defineApplicationUserRepositoryContract("in-memory adapter", async () => {
  const repository = new InMemoryApplicationUserRepository();
  return {
    repository,
    async seed(user) {
      repository.seed(user);
    },
    async close() {},
  };
});

describe("InMemoryApplicationUserRepository test setup", () => {
  it("rejects an ambiguous duplicate identity subject in fixture setup", () => {
    const scenario = new DomainTestScenario();
    const user = scenario.applicationUser().build();
    const sameSubject = scenario
      .applicationUser()
      .withIdentitySubject(user.identitySubject)
      .build();
    const repository = new InMemoryApplicationUserRepository();
    repository.seed(user);

    expect(() => repository.seed(sameSubject)).toThrow(
      "Duplicate test application identity subject",
    );
  });
});
