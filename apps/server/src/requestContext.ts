// Who is acting in the current request. Set once per request after authentication, read by
// appendAudit so every owner action records the signed-in wallet (several wallets may share a workspace).
import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  /** Signed-in owner wallet (SIWE), checksummed. Absent for the local console and admin-password scripts. */
  by?: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();
