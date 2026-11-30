import { describe, expect, it, vi } from "vitest";

import { watchLaterApi } from "@/modules/watch-later/ui/api";

describe("watchLaterApi", () => {
  it("transmet chaque action avec son entree", async () => {
    const call = vi.fn(async () => ({}));
    const api = watchLaterApi(call);

    await api.load();
    expect(call).toHaveBeenLastCalledWith("load", {});

    await api.create({ url: "https://example.com", title: "Titre" });
    expect(call).toHaveBeenLastCalledWith("create", {
      url: "https://example.com",
      title: "Titre",
    });

    await api.remove("w1");
    expect(call).toHaveBeenLastCalledWith("remove", { id: "w1" });

    await api.reorder(["b", "a"]);
    expect(call).toHaveBeenLastCalledWith("reorder", { orderedIds: ["b", "a"] });
  });
});
