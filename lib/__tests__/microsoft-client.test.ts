import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock } from "vitest";

// ---------------------------------------------------------------------------
// Mocks hoistés (accessibles depuis vi.mock factory + tests)
// ---------------------------------------------------------------------------
const mockReadFile: Mock = vi.fn();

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
import {
  createMicrosoftAuthUrl,
  loadMicrosoftTokens,
  isMicrosoftLinked,
  getMicrosoftTokensFromCode,
  getMicrosoftAccessToken,
  getDefaultTodoListId,
  createMicrosoftTodoTask,
  updateMicrosoftTodoTask,
  deleteMicrosoftTodoTask,
} from "../microsoft-client";
import { jsonResponse, withHttpDouble } from "@/lib/http-double";

const ORIGINAL_ENV = { ...process.env };

function setEnv() {
  process.env.MICROSOFT_CLIENT_ID = "test-id";
  process.env.MICROSOFT_CLIENT_SECRET = "test-secret";
  process.env.MICROSOFT_REDIRECT_URI = "http://localhost:3000/api/auth/microsoft/callback";
}

describe("microsoft-client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    setEnv();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  describe("createMicrosoftAuthUrl", () => {
    it("should throw when env vars are missing", () => {
      process.env.MICROSOFT_CLIENT_ID = "";
      expect(() => createMicrosoftAuthUrl("state")).toThrow(
        "MICROSOFT_CLIENT_ID, MICROSOFT_CLIENT_SECRET et MICROSOFT_REDIRECT_URI doivent etre configures",
      );
    });

    it("should build the authorize URL with scopes and state", () => {
      const url = createMicrosoftAuthUrl("my-state");
      expect(url).toContain("login.microsoftonline.com/common/oauth2/v2.0/authorize");
      expect(url).toContain("client_id=test-id");
      expect(url).toContain("state=my-state");
      expect(url).toContain("redirect_uri=http%3A%2F%2Flocalhost%3A3000%2Fapi%2Fauth%2Fmicrosoft%2Fcallback");
      expect(url).toContain("scope=");
    });
  });

  describe("loadMicrosoftTokens", () => {
    it("should return null when the token file does not exist", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));

      const tokens = await loadMicrosoftTokens();
      expect(tokens).toBeNull();
    });

    it("should parse and return tokens when the file exists", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({ access_token: "abc", refresh_token: "def" }),
      );

      const tokens = await loadMicrosoftTokens();
      expect(tokens?.access_token).toBe("abc");
      expect(tokens?.refresh_token).toBe("def");
    });
  });

  describe("isMicrosoftLinked", () => {
    it("should return false when no token file exists", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));

      expect(await isMicrosoftLinked()).toBe(false);
    });

    it("should return true when tokens have a refresh_token", async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ refresh_token: "valid" }));

      expect(await isMicrosoftLinked()).toBe(true);
    });

    it("should return false when tokens lack a refresh_token", async () => {
      mockReadFile.mockResolvedValue(JSON.stringify({ access_token: "test" }));

      expect(await isMicrosoftLinked()).toBe(false);
    });
  });

  describe("getMicrosoftTokensFromCode", () => {
    const tokenRoute = (response: Response) => [{ match: /\/token$/, response }];

    it("should throw when the token response has no refresh_token", async () => {
      await withHttpDouble(
        tokenRoute(jsonResponse({ access_token: "abc" })),
        async () => {
          await expect(getMicrosoftTokensFromCode("code")).rejects.toThrow(
            "Aucun refresh token recu",
          );
        }
      );
    });

    it("should throw on HTTP error", async () => {
      await withHttpDouble(
        tokenRoute(new Response("invalid_grant", { status: 400 })),
        async () => {
          await expect(getMicrosoftTokensFromCode("code")).rejects.toThrow(
            "Microsoft token error 400",
          );
        }
      );
    });

    it("should return tokens on success", async () => {
      await withHttpDouble(
        tokenRoute(jsonResponse({ access_token: "abc", refresh_token: "def" })),
        async () => {
          const tokens = await getMicrosoftTokensFromCode("code");
          expect(tokens.access_token).toBe("abc");
          expect(tokens.refresh_token).toBe("def");
        }
      );
    });
  });

  describe("getMicrosoftAccessToken", () => {
    beforeEach(() => {
      vi.unstubAllGlobals();
    });

    it("should throw if no tokens exist", async () => {
      mockReadFile.mockRejectedValue(new Error("ENOENT"));

      await expect(getMicrosoftAccessToken()).rejects.toThrow("non lie");
    });

    it("should return the stored access token when not expired", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "valid",
          refresh_token: "refresh",
          expiry_date: Date.now() + 3_600_000,
        }),
      );

      expect(await getMicrosoftAccessToken()).toBe("valid");
    });

    it("should refresh the token when expired", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "expired",
          refresh_token: "refresh",
          expiry_date: Date.now() - 60_000,
        }),
      );
      await withHttpDouble(
        [
          {
            match: /\/token$/,
            response: jsonResponse({ access_token: "refreshed", expires_in: 3600 }),
          },
        ],
        async () => {
          expect(await getMicrosoftAccessToken()).toBe("refreshed");
        }
      );
    });

    it("should throw after max retries when refresh fails", async () => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "expired",
          refresh_token: "refresh",
          expiry_date: Date.now() - 60_000,
        }),
      );

      await withHttpDouble(
        [{ match: /\/token$/, response: new Response("invalid_grant", { status: 400 }) }],
        async () => {
          await expect(getMicrosoftAccessToken()).rejects.toThrow(
            "a echoue apres 3 tentatives",
          );
        }
      );
    });
  });

  describe("getDefaultTodoListId", () => {
    beforeEach(() => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "valid",
          refresh_token: "refresh",
          expiry_date: Date.now() + 3_600_000,
        }),
      );
    });

    it("should prefer the well-known tasks list", async () => {
      await withHttpDouble(
        [
          {
            match: /\/me\/todo\/lists/,
            response: jsonResponse({
              value: [
                { id: "list-1", displayName: "Perso", wellknownListName: "none" },
                { id: "list-tasks", displayName: "Tâches", wellknownListName: "tasks" },
              ],
            }),
          },
        ],
        async (double) => {
          expect(await getDefaultTodoListId()).toBe("list-tasks");
          expect(double.calls[0]?.url).toContain("/me/todo/lists");
        }
      );
    });

    it("should fall back to the first list when no tasks list exists", async () => {
      await withHttpDouble(
        [
          {
            match: /\/me\/todo\/lists/,
            response: jsonResponse({
              value: [{ id: "list-1", displayName: "Perso", wellknownListName: "none" }],
            }),
          },
        ],
        async () => {
          expect(await getDefaultTodoListId()).toBe("list-1");
        }
      );
    });

    it("should throw when there are no lists", async () => {
      await withHttpDouble(
        [{ match: /\/me\/todo\/lists/, response: jsonResponse({ value: [] }) }],
        async () => {
          await expect(getDefaultTodoListId()).rejects.toThrow("Aucune liste");
        }
      );
    });
  });

  describe("createMicrosoftTodoTask", () => {
    beforeEach(() => {
      mockReadFile.mockResolvedValue(
        JSON.stringify({
          access_token: "valid",
          refresh_token: "refresh",
          expiry_date: Date.now() + 3_600_000,
        }),
      );
    });

    it("should POST title, due date (UTC) and notes to the list", async () => {
      await withHttpDouble(
        [
          {
            match: /\/me\/todo\/lists\/list-1\/tasks/,
            response: jsonResponse({ id: "task-1", title: "Acheter du pain", status: "notStarted" }),
          },
        ],
        async (double) => {
          const task = await createMicrosoftTodoTask("list-1", {
            title: "Acheter du pain",
            dueAt: "2026-08-08T08:00:00.000Z",
            notes: "Boulangerie",
          });

          expect(task.id).toBe("task-1");
          const call = double.calls[0];
          expect(call?.url).toContain("/me/todo/lists/list-1/tasks");
          expect(call?.init.method).toBe("POST");
          expect(JSON.parse(call?.init.body as string)).toEqual({
            title: "Acheter du pain",
            status: "notStarted",
            dueDateTime: { dateTime: "2026-08-08T08:00:00.000Z", timeZone: "UTC" },
            body: { contentType: "text", content: "Boulangerie" },
          });
        }
      );
    });

    it("should omit dueDateTime and body when absent", async () => {
      await withHttpDouble(
        [
          {
            match: /\/me\/todo\/lists\/list-1\/tasks/,
            response: jsonResponse({ id: "task-2", title: "Sans date", status: "notStarted" }),
          },
        ],
        async (double) => {
          await createMicrosoftTodoTask("list-1", { title: "Sans date" });

          expect(JSON.parse(double.calls[0]?.init.body as string)).toEqual({
            title: "Sans date",
            status: "notStarted",
          });
        }
      );
    });
  });
});

describe("mutations des taches Microsoft To Do", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...ORIGINAL_ENV };
    setEnv();
    mockReadFile.mockResolvedValue(
      JSON.stringify({
        access_token: "valid",
        refresh_token: "refresh",
        expiry_date: Date.now() + 3_600_000,
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...ORIGINAL_ENV };
  });

  it("envoie un PATCH partiel, avec remise a zero des champs vides", async () => {
    await withHttpDouble(
      [
        {
          match: /\/me\/todo\/lists\/list-1\/tasks\/task-1$/,
          response: jsonResponse({ id: "task-1", title: "Modifie", status: "completed" }),
        },
      ],
      async (double) => {
        const task = await updateMicrosoftTodoTask("list-1", "task-1", {
          title: "Modifie",
          dueAt: "",
          notes: "",
          status: "completed",
        });

        expect(task.title).toBe("Modifie");
        const call = double.calls[0];
        expect(call?.init.method).toBe("PATCH");
        expect(JSON.parse(call?.init.body as string)).toEqual({
          title: "Modifie",
          dueDateTime: null,
          body: null,
          status: "completed",
        });
      }
    );
  });

  it("supprime une tache", async () => {
    await withHttpDouble(
      [
        {
          match: /\/me\/todo\/lists\/list-1\/tasks\/task-1$/,
          response: jsonResponse({}),
        },
      ],
      async (double) => {
        await deleteMicrosoftTodoTask("list-1", "task-1");

        expect(double.calls[0]?.init.method).toBe("DELETE");
      }
    );
  });
});
