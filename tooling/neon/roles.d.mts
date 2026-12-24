export interface RoleProvisioningTarget {
  database: string;
  admin: string;
  migrator: string;
  runtime: string;
}

export interface TemporaryRolePasswords {
  migrator: string;
  runtime: string;
}

export interface ExpectedRoleLoginState {
  migrator: boolean;
  runtime: boolean;
}

export function temporaryRolePasswords(): TemporaryRolePasswords;

export function provisionRoles(
  client: import("pg").Client,
  target: RoleProvisioningTarget,
  passwords?: TemporaryRolePasswords,
): Promise<void>;

export function reconcileRolePrivileges(
  ownerClient: import("pg").Client,
  migratorClient: import("pg").Client,
  target: RoleProvisioningTarget,
  expectedLoginState: ExpectedRoleLoginState,
): Promise<void>;

export function enableProvisionedRoleLogins(
  client: import("pg").Client,
  target: RoleProvisioningTarget,
): Promise<void>;

export function isDedicatedLocalRolesTarget(value: string): boolean;
