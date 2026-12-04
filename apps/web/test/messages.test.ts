import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/lib/messages";

describe("public copy", () => {
  it("every key has a Vietnamese and an English text", () => {
    for (const [k, v] of Object.entries(MESSAGES)) {
      expect(v.vi.trim(), `${k}.vi`).not.toBe("");
      expect(v.en.trim(), `${k}.en`).not.toBe("");
    }
  });
  it("each attack and rule shown by the wizard has copy", () => {
    for (const k of ["s6.over_cap", "s6.steal_usdt", "s6.forbidden_call", "s6.rule.spend_cap", "s6.rule.allowlist", "s6.rule.revoked"]) {
      expect(MESSAGES).toHaveProperty([k]);
    }
  });
});
