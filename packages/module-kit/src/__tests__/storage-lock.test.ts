import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { setDataDir, writeJsonAtomic } from "../storage-core";

let tempDir: string | null = null;

afterEach(async () => {
  setDataDir(null);
  if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  tempDir = null;
});

describe("verrou de fichier inter-processus", () => {
  it("libere le verrou apres une ecriture", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kit-lock-"));
    setDataDir(tempDir);
    await writeJsonAtomic("email-assistant/state.json", { ok: true });
    const written = await fs.readFile(
      path.join(tempDir, "email-assistant", "state.json"),
      "utf8"
    );
    expect(JSON.parse(written)).toEqual({ ok: true });
    await expect(
      fs.access(path.join(tempDir, "email-assistant", "state.json.lock"))
    ).rejects.toThrow();
  });

  it("reprend un verrou laisse par un processus mort", async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "kit-lock-"));
    setDataDir(tempDir);
    const lockPath = path.join(tempDir, "email-assistant", "state.json.lock");
    await fs.mkdir(path.dirname(lockPath), { recursive: true });
    await fs.writeFile(lockPath, "dead");
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(lockPath, old, old);
    await writeJsonAtomic("email-assistant/state.json", { recovered: true });
    const written = await fs.readFile(
      path.join(tempDir, "email-assistant", "state.json"),
      "utf8"
    );
    expect(JSON.parse(written)).toEqual({ recovered: true });
  });
});
