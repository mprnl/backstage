import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock } from "vitest";

// ---------------------------------------------------------------------------
// Mocks hoistés (accessibles depuis vi.mock factory + tests)
// ---------------------------------------------------------------------------
const mockReadFile: Mock = vi.fn();

const { mockSetCredentials, mockRefreshAccessToken } = vi.hoisted(() => ({
  mockSetCredentials: vi.fn(),
  mockRefreshAccessToken: vi.fn(),
}));

vi.mock("google-auth-library", () => {
  class MockOAuth2Client {
    constructor() {}
    setCredentials = mockSetCredentials;
    refreshAccessToken = mockRefreshAccessToken;
  }
  return { OAuth2Client: MockOAuth2Client };
});

vi.mock("fs", () => ({
  promises: {
    mkdir: vi.fn().mockResolvedValue(undefined),
    open: vi.fn(async () => ({ writeFile: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) })),
    unlink: vi.fn().mockResolvedValue(undefined),
    stat: vi.fn(async () => ({ mtimeMs: Date.now() })),
    readFile: (...args: unknown[]) => mockReadFile(...args),
    writeFile: vi.fn().mockResolvedValue(undefined),
    rename: vi.fn().mockResolvedValue(undefined),
  },
}));

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------
import { withHttpDouble } from "@/lib/http-double";

import {
  createOAuth2Client,
  loadTokens,
  isGoogleLinked,
  hasGoogleTokens,
  getGoogleHealth,
  exchangeAuthorizationCode,
} from "../google-client";

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
const ORIGINAL_ENV = { ...process.env };

describe("google-client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  // -----------------------------------------------------------------------
  // createOAuth2Client
  // -----------------------------------------------------------------------
  describe("createOAuth2Client", () => {
    it("should throw when env vars are missing", () => {
      process.env.GOOGLE_CLIENT_ID = "";
      process.env.GOOGLE_CLIENT_SECRET = "";
      process.env.GOOGLE_REDIRECT_URI = "";

      expect(() => createOAuth2Client()).toThrow(
        "GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET et GOOGLE_REDIRECT_URI doivent etre configures",
      );
    });

    it("should return an OAuth2 client when env vars are set", () => {
      process.env.GOOGLE_CLIENT_ID = "test-id";
      process.env.GOOGLE_CLIENT_SECRET = "test-secret";
      process.env.GOOGLE_REDIRECT_URI =
        "http://localhost:3000/api/auth/google/callback";

      const client = createOAuth2Client();
      expect(client).toBeDefined();
    });
  });

  // -----------------------------------------------------------------------
  // loadTokens
  // -----------------------------------------------------------------------
  describe("loadTokens", () => {
    it("should return null when the token file does not exist", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));

      const tokens = await loadTokens("gmail");
      expect(tokens).toBeNull();
    });

    it("should parse and return tokens when the file exists", async () => {
      const tokenData = {
        access_token: "test-access-token",
        refresh_token: "test-refresh-token",
        expiry_date: Date.now() + 3_600_000,
      };
      mockReadFile.mockResolvedValue(JSON.stringify(tokenData));

      const tokens = await loadTokens("calendar");
      expect(tokens).not.toBeNull();
      expect(tokens!.access_token).toBe("test-access-token");
      expect(tokens!.refresh_token).toBe("test-refresh-token");
    });
  });

  // -----------------------------------------------------------------------
  // isGoogleLinked
  // -----------------------------------------------------------------------
  describe("isGoogleLinked", () => {
    it("should return false when no token file exists", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));

      const linked = await isGoogleLinked("gmail");
      expect(linked).toBe(false);
    });

    it("should return true when tokens have a refresh_token", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "test",
          refresh_token: "valid-refresh-token",
        }),
      );

      const linked = await isGoogleLinked("gmail");
      expect(linked).toBe(true);
    });

    it("should return false when tokens lack a refresh_token", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "test",
          // no refresh_token
        }),
      );

      const linked = await isGoogleLinked("gmail");
      expect(linked).toBe(false);
    });
  });

  // -----------------------------------------------------------------------
  // saveTokens
  // -----------------------------------------------------------------------
  describe("saveTokens", () => {
    it("should write tokens atomically (tmp + rename)", async () => {
      const fs = await import("fs");
      const { saveTokens } = await import("../google-client");
      const tokens = { access_token: "abc", refresh_token: "def" };
      await saveTokens("gmail", tokens);

      expect(fs.promises.mkdir).toHaveBeenCalled();
      expect(fs.promises.writeFile).toHaveBeenCalledWith(
        expect.stringContaining(".tmp"),
        expect.any(String),
        "utf-8",
      );
      expect(fs.promises.rename).toHaveBeenCalledWith(
        expect.stringContaining(".tmp"),
        expect.not.stringContaining(".tmp"),
      );
    });

    it("should preserve the original _obtainedAt across automatic refreshes", async () => {
      // Le fichier existant porte la date de liaison d'origine.
      mockReadFile.mockResolvedValue(
        JSON.stringify({ access_token: "old", refresh_token: "old", _obtainedAt: 123456 }),
      );
      const { saveTokens } = await import("../google-client");
      const fresh = { access_token: "new", refresh_token: "new" };

      // L'écriture passe par writeJsonAtomic : on capture le payload écrit.
      let written = "";
      const fs = await import("fs");
      (fs.promises.writeFile as Mock).mockImplementation(
        async (_path: string, content: string) => { written = content; },
      );

      await saveTokens("gmail", fresh);
      expect(JSON.parse(written)._obtainedAt).toBe(123456);
    });

    it("should stamp _obtainedAt when linking a brand-new account", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));
      const { saveTokens } = await import("../google-client");
      let written = "";
      const fs = await import("fs");
      (fs.promises.writeFile as Mock).mockImplementation(
        async (_path: string, content: string) => { written = content; },
      );

      await saveTokens("gmail", { access_token: "abc", refresh_token: "def" });
      const saved = JSON.parse(written) as { _obtainedAt?: number };
      expect(typeof saved._obtainedAt).toBe("number");
      expect(saved._obtainedAt).toBeGreaterThan(0);
    });

    it("should restart the _obtainedAt clock on manual re-link", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({ access_token: "old", refresh_token: "old", _obtainedAt: 123456 }),
      );
      const { saveTokens } = await import("../google-client");
      let written = "";
      const fs = await import("fs");
      (fs.promises.writeFile as Mock).mockImplementation(
        async (_path: string, content: string) => { written = content; },
      );

      await saveTokens("gmail", { access_token: "new", refresh_token: "new" }, { resetObtainedAt: true });
      const saved = JSON.parse(written) as { _obtainedAt?: number };
      expect(saved._obtainedAt).not.toBe(123456);
      expect(saved._obtainedAt).toBeGreaterThan(123456);
    });

    it("should preserve the stored refresh_token when the refresh response lacks one", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({ access_token: "old", refresh_token: "stored-refresh", _obtainedAt: 123456 }),
      );
      const { saveTokens } = await import("../google-client");
      let written = "";
      const fs = await import("fs");
      (fs.promises.writeFile as Mock).mockImplementation(
        async (_path: string, content: string) => { written = content; },
      );

      await saveTokens("gmail", { access_token: "new", expiry_date: Date.now() + 3600_000 });
      const saved = JSON.parse(written) as { refresh_token?: string; _obtainedAt?: number };
      expect(saved.refresh_token).toBe("stored-refresh");
      expect(saved._obtainedAt).toBe(123456);
    });
  });

  // -----------------------------------------------------------------------
  // getGoogleClient
  // -----------------------------------------------------------------------
  describe("getGoogleClient", () => {
    beforeEach(() => {
      mockSetCredentials.mockClear();
      mockRefreshAccessToken.mockClear();
      process.env.GOOGLE_CLIENT_ID = "id";
      process.env.GOOGLE_CLIENT_SECRET = "secret";
      process.env.GOOGLE_REDIRECT_URI = "https://redirect";
    });

    it("should throw if no tokens exist", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));
      const { getGoogleClient } = await import("../google-client");
      await expect(getGoogleClient("gmail")).rejects.toThrow("non lie");
    });

    it("should return client when tokens are valid and not expired", async () => {
      const future = Date.now() + 3600_000;
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "valid",
          refresh_token: "refresh",
          expiry_date: future,
        }),
      );
      const { getGoogleClient } = await import("../google-client");
      const client = await getGoogleClient("gmail");
      expect(client).toBeDefined();
      expect(mockSetCredentials).toHaveBeenCalled();
      expect(mockRefreshAccessToken).not.toHaveBeenCalled();
    });

    it("should refresh token if expired", async () => {
      const past = Date.now() - 3600_000;
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "expired",
          refresh_token: "refresh",
          expiry_date: past,
        }),
      );
      mockRefreshAccessToken.mockResolvedValue({
        credentials: { access_token: "refreshed", expiry_date: Date.now() + 3600_000 },
      });

      const { getGoogleClient } = await import("../google-client");
      const client = await getGoogleClient("gmail");
      expect(client).toBeDefined();
      expect(mockRefreshAccessToken).toHaveBeenCalled();
      expect(mockSetCredentials).toHaveBeenCalledWith(
        expect.objectContaining({ access_token: "refreshed" }),
      );
    });

    it("should throw after max retries when refresh fails", async () => {
      const past = Date.now() - 3600_000;
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "expired",
          refresh_token: "refresh",
          expiry_date: past,
        }),
      );
      mockRefreshAccessToken.mockRejectedValue(new Error("invalid_grant"));

      const { getGoogleClient } = await import("../google-client");
      await expect(getGoogleClient("gmail")).rejects.toThrow(
        "a echoue apres 3 tentatives",
      );
      // Vérifie que le retry a été tenté MAX_RETRIES fois
      expect(mockRefreshAccessToken).toHaveBeenCalledTimes(3);
    });
  });

  // -----------------------------------------------------------------------
  // getGmailClient / getCalendarClient
  // -----------------------------------------------------------------------
  describe("getGmailClient / getCalendarClient", () => {
    beforeEach(() => {
      process.env.GOOGLE_CLIENT_ID = "id";
      process.env.GOOGLE_CLIENT_SECRET = "secret";
      process.env.GOOGLE_REDIRECT_URI = "https://redirect";
      const future = Date.now() + 3600_000;
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "valid",
          refresh_token: "refresh",
          expiry_date: future,
        }),
      );
    });

    it("getGmailClient should call getGoogleClient with gmail", async () => {
      const { getGmailClient } = await import("../google-client");
      const client = await getGmailClient();
      expect(client).toBeDefined();
    });

    it("getCalendarClient should call getGoogleClient with calendar", async () => {
      const { getCalendarClient } = await import("../google-client");
      const client = await getCalendarClient();
      expect(client).toBeDefined();
    });
  });
});

describe("jetons et sante Google", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    process.env.GOOGLE_REDIRECT_URI = "http://localhost/callback";
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
  });

  it("detecte la presence d'un jeton meme sans refresh", async () => {
    mockReadFile.mockResolvedValue(JSON.stringify({ access_token: "abc" }));
    await expect(hasGoogleTokens("gmail")).resolves.toBe(true);

    mockReadFile.mockRejectedValue(new Error("absent"));
    await expect(hasGoogleTokens("gmail")).resolves.toBe(false);
  });

  it("derive la sante du compte depuis les jetons et la casse", async () => {
    mockReadFile.mockImplementation(async (file: string) => {
      if (String(file).includes(".google-health")) {
        return JSON.stringify({ gmail: { brokenSinceMs: Date.now() } });
      }
      return JSON.stringify({
        access_token: "abc",
        refresh_token: "refresh",
        _obtainedAt: Date.now(),
      });
    });

    const health = await getGoogleHealth("gmail");
    expect(health).toMatchObject({ linked: true, broken: true });
  });

  it("refuse un echange dont le corps n'est pas JSON", async () => {
    await withHttpDouble(
      [
        {
          match: "https://oauth2.googleapis.com/token",
          response: () => new Response("<html>refus</html>", { status: 400 }),
        },
      ],
      async () => {
        await expect(
          exchangeAuthorizationCode("code", "http://localhost/callback")
        ).rejects.toThrow("Échange du code Google refusé : HTTP 400");
      }
    );
  });
});

describe("rafraichissement bloque", () => {
  beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = "id";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    process.env.GOOGLE_REDIRECT_URI = "http://localhost/callback";
  });

  it("echoue apres le delai de securite au lieu de pendre", async () => {
    vi.useFakeTimers();
    const past = Date.now() - 3_600_000;
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        access_token: "expired",
        refresh_token: "refresh",
        expiry_date: past,
      })
    );
    mockRefreshAccessToken.mockReturnValue(new Promise(() => undefined));

    const { getGoogleClient } = await import("../google-client");
    const promise = getGoogleClient("gmail");
    const assertion = expect(promise).rejects.toThrow("expire");
    for (let index = 0; index < 4; index += 1) {
      await vi.advanceTimersByTimeAsync(60_000);
    }
    await assertion;
    vi.useRealTimers();
  });
});
