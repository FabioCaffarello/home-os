import { defineHouseholdCommandWriteContract } from "./support/household/household-command-write.contract";
import { inMemoryHouseholdCommandWriteAdapter } from "./support/household/in-memory-household-command-write-adapter";

defineHouseholdCommandWriteContract("in-memory transaction adapter", async () =>
  inMemoryHouseholdCommandWriteAdapter(),
);
