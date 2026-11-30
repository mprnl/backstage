import { describe, expect, it, vi } from "vitest";

import { accreditationsApi } from "@/modules/accreditations/ui/api";

describe("accreditationsApi", () => {
  it("transmet chaque action avec son entree", async () => {
    const call = vi.fn(async () => ({}));
    const api = accreditationsApi(call);

    await api.load();
    expect(call).toHaveBeenLastCalledWith("load", {});

    await api.create({ artist: "A", venue: "V", concertDate: "2026-12-01" });
    expect(call).toHaveBeenLastCalledWith("create", {
      artist: "A",
      venue: "V",
      concertDate: "2026-12-01",
    });

    await api.edit({ id: "a1", artist: "B" });
    expect(call).toHaveBeenLastCalledWith("edit", { id: "a1", artist: "B" });

    await api.updateStatus("a1", "sent");
    expect(call).toHaveBeenLastCalledWith("updateStatus", { id: "a1", status: "sent" });

    await api.remove("a1");
    expect(call).toHaveBeenLastCalledWith("remove", { id: "a1" });

    await api.scan();
    expect(call).toHaveBeenLastCalledWith("scan", {});
  });
});
