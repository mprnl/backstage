import { describe, expect, it } from "vitest";

import config from "@/modules.config.json";
import { modules as composition } from "@/modules/index";

/**
 * Le registre actif est construit depuis `modules/index.ts` et
 * `modules.config.json`. Ce test vérifie le câblage réel, pas la logique du
 * registre (couverte par `kernel-registry.test.ts`).
 *
 * Les attendus sont dérivés de la composition et de la configuration, jamais
 * d'une liste figée : installer un module ne doit pas faire échouer la suite du
 * noyau (vérifié par #210). La liste figée ci-dessous est volontaire (#244) :
 * sans elle, la disparition d'un module ou d'un outil passerait inaperçue
 * puisque l'attente baisserait en même temps que le résultat.
 */
const { registry } = await import("@/lib/kernel/registry");

const moduleConfig: Record<string, { enabled?: boolean }> = config.modules;
const enabledDefinitions = composition.filter(
  (definition) => moduleConfig[definition.id]?.enabled === true
);

const expectedModules = composition.map((definition) => definition.id).sort();
const expectedEnabled = enabledDefinitions.map((definition) => definition.id).sort();
const expectedTools = enabledDefinitions
  .flatMap((definition) =>
    (definition.tools ?? []).map((tool) => `${definition.id}.${tool.name}`)
  )
  .sort((a, b) => a.localeCompare(b));
const expectedJobs = enabledDefinitions
  .flatMap((definition) =>
    (definition.jobs ?? []).map((job) => ({ id: job.id, key: `${definition.id}.${job.id}` }))
  )
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((entry) => entry.key);

const FROZEN_MODULES = [
  "accreditations",
  "calendar",
  "concerts",
  "daily-brief",
  "email-assistant",
  "emails",
  "followups",
  "github",
  "photo",
  "reminders",
  "schedule",
  "watch-later",
  "weather",
  "web",
];

const FROZEN_ENABLED_MODULES = [
  "accreditations",
  "calendar",
  "concerts",
  "daily-brief",
  "email-assistant",
  "emails",
  "followups",
  "github",
  "photo",
  "reminders",
  "schedule",
  "watch-later",
  "weather",
  "web",
];

const FROZEN_TOOLS = [
  "accreditations.scan",
  "calendar.create",
  "calendar.delete",
  "calendar.search",
  "calendar.update",
  "concerts.list",
  "concerts.prepare",
  "emails.reply",
  "emails.search",
  "emails.send",
  "emails.triage",
  "followups.schedule",
  "github.create_issue",
  "github.list_issues",
  "photo.add",
  "photo.list",
  "photo.update",
  "reminders.add",
  "reminders.list",
  "reminders.update",
  "schedule.get",
  "watch-later.add",
  "weather.get",
  "web.page_meta",
  "web.search",
];

const FROZEN_JOBS = [
  "accreditations.accreditations-follow-up",
  "daily-brief.daily-brief",
  "email-assistant.email-assistant",
  "reminders.reminders",
  "schedule.schedule-notifications",
];

describe("instantane fige du registre", () => {
  it("garde la liste des modules charges", () => {
    expect(registry.modules.map((definition) => definition.id).sort()).toEqual(FROZEN_MODULES);
  });

  it("garde la liste des modules actifs", () => {
    expect(registry.enabled.map((definition) => definition.id).sort()).toEqual(
      FROZEN_ENABLED_MODULES
    );
  });

  it("garde la liste des outils actifs", () => {
    expect(registry.tools.map((tool) => tool.name).sort((a, b) => a.localeCompare(b))).toEqual(
      FROZEN_TOOLS
    );
  });

  it("garde la liste des jobs actifs", () => {
    expect(registry.jobs.map((entry) => `${entry.moduleId}.${entry.job.id}`).sort()).toEqual(
      FROZEN_JOBS
    );
  });
});

describe("registre actif", () => {
  it("charge les modules listes dans la racine de composition", () => {
    expect(registry.modules.map((definition) => definition.id)).toEqual(expectedModules);
  });

  it("n'expose que les modules actives dans modules.config.json", () => {
    expect(registry.enabled.map((definition) => definition.id)).toEqual(expectedEnabled);
  });

  it("expose les outils du module sous leur nom qualifie", () => {
    expect(registry.tools.map((tool) => tool.name)).toEqual(expectedTools);
  });

  it("derive la confirmation du contrat, sans liste", () => {
    expect(registry.requireTool("reminders.add").confirmable).toBe(true);
    expect(registry.requireTool("reminders.add").requiresConfirmation).toBe(false);
    expect(registry.requireTool("reminders.list").confirmable).toBe(false);
  });

  it("expose les jobs declares par les modules actives", () => {
    expect(registry.jobs.map((entry) => `${entry.moduleId}.${entry.job.id}`)).toEqual(expectedJobs);
  });
});
