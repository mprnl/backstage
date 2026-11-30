import { describe, expect, it } from "vitest";

import { actionErrorMessage, DEFAULT_ACTION_ERROR_MESSAGE } from "@/components/ui/use-action";

describe("actionErrorMessage", () => {
  it("renvoie err.message quand c'est une Error non vide", () => {
    expect(actionErrorMessage(new Error("boom"))).toBe("boom");
  });

  it("fallback si message vide", () => {
    expect(actionErrorMessage(new Error("   "))).toBe(DEFAULT_ACTION_ERROR_MESSAGE);
  });

  it("fallback si pas une Error", () => {
    expect(actionErrorMessage("nope", "fallback")).toBe("fallback");
  });

  it("fallback par defaut pour null", () => {
    expect(actionErrorMessage(null)).toBe(DEFAULT_ACTION_ERROR_MESSAGE);
  });
});
