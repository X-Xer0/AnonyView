import { vi } from "vitest";
import { Socket } from "node:net";
// Run before importing production modules. No unmocked network or loopback in unit tests.
const blocked = (): never => { throw new Error("Offline test. Inject a synthetic transport."); };
globalThis.fetch = async () => blocked();
vi.spyOn(Socket.prototype, "connect").mockImplementation(blocked);
