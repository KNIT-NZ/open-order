import http from "node:http";
import https from "node:https";

const ERR_MSG = "NETWORK_FORBIDDEN_IN_DIFFERENTIAL_CI";

function forbid(): never {
  throw new Error(ERR_MSG);
}

/**
 * Installs a hard zero-network guard before any target code is imported.
 * Any outbound fetch or Node http/https request throws immediately.
 */
export function installNetworkGuard(): void {
  (globalThis as unknown as { fetch: unknown }).fetch = async () => forbid();
  (http as unknown as { request: unknown }).request = forbid;
  (http as unknown as { get: unknown }).get = forbid;
  (https as unknown as { request: unknown }).request = forbid;
  (https as unknown as { get: unknown }).get = forbid;
}
