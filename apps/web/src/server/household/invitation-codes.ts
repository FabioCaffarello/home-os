import "server-only";

import type { InvitationCodeService } from "@home-os/core/household";

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/** 256-bit random code; only SHA-256 digests cross the persistence boundary. */
export class WebCryptoInvitationCodeService implements InvitationCodeService {
  async issue() {
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const code = `HHI-${hex(bytes)}`;
    return { code, digest: await this.digest(code) };
  }

  async digest(code: string): Promise<string> {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(code),
    );
    return hex(new Uint8Array(digest));
  }
}
