// Best-effort guard for a stubbed, zero-billed harness. This is not a sandbox.
import http from "node:http";
import http2 from "node:http2";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";

const ERR_MSG = "NETWORK_FORBIDDEN_IN_DIFFERENTIAL_CI";

function forbid(): never {
  throw new Error(ERR_MSG);
}

/**
 * Replaces fetch and the Node connection entry points.
 * Preload this module with node --import so it runs before the worker graph.
 */
export function installNetworkGuard(): void {
  (globalThis as unknown as { fetch: unknown }).fetch = async () => forbid();
  (http as unknown as { request: unknown }).request = forbid;
  (http as unknown as { get: unknown }).get = forbid;
  (https as unknown as { request: unknown }).request = forbid;
  (https as unknown as { get: unknown }).get = forbid;
  (net as unknown as { connect: unknown }).connect = forbid;
  (net as unknown as { createConnection: unknown }).createConnection = forbid;
  (tls as unknown as { connect: unknown }).connect = forbid;
  (http2 as unknown as { connect: unknown }).connect = forbid;
}

installNetworkGuard();
