import { migrationStatus } from "./migrate";

try {
  await migrationStatus("local");
} catch {
  console.error(
    "Migration status unavailable or target rejected; database details withheld.",
  );
  process.exitCode = 1;
}
