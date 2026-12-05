import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/lib/messages";

describe("public copy", () => {
  it("every key has English text, and no Vietnamese is left", () => {
    for (const [k, v] of Object.entries(MESSAGES)) {
      expect(typeof v, k).toBe("string");
      expect(v.trim(), k).not.toBe("");
      // Vietnamese-only letters (ă â đ ê ô ơ ư and tone marks) must not appear in the copy.
      expect(v, k).not.toMatch(/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i);
    }
  });
  it("each attack and rule shown by the wizard has copy", () => {
    for (const k of ["s6.over_cap", "s6.steal_usdt", "s6.forbidden_call", "s6.rule.spend_cap", "s6.rule.allowlist", "s6.rule.revoked"]) {
      expect(MESSAGES).toHaveProperty([k]);
    }
  });
});
