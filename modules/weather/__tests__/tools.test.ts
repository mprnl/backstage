import { describe, expect, it } from "vitest";
import {
  assertToolError,
  assertToolOk,
  createTestContext,
  expectValidModule,
  runTool,
} from "@backstage/module-kit/testing";

import module from "../module";
import { getWeatherTool } from "../tools";

const observation = {
  city: "Paris",
  temperatureC: 12.4,
  feelsLikeC: 11,
  humidity: 78,
  windMs: 3.5,
  description: "ciel couvert",
};

function weatherContext(current: () => Promise<typeof observation | null>) {
  return createTestContext({
    moduleId: "weather",
    weather: { current, forecast: async () => null },
  });
}

describe("outil meteo", () => {
  it("declare un manifeste valide", () => {
    expect(() => expectValidModule(module)).not.toThrow();
  });

  it("rend la meteo quand l'hote fournit une observation", async () => {
    const result = assertToolOk(
      await runTool(
        getWeatherTool,
        { city: "Paris" },
        weatherContext(async () => observation)
      )
    );
    expect(result.text).toContain("Paris");
    expect(result.text).toContain("12.4°C");
    expect(result.text).toContain("ciel couvert");
    expect(result.text).toContain("Humidité : 78%");
    expect(result.text).toContain("Vent : 3.5 m/s");
    expect(result.text).not.toContain("\u2014");
  });

  it("signale une observation absente comme une erreur", async () => {
    assertToolError(
      await runTool(
        getWeatherTool,
        { city: "Nowhere" },
        weatherContext(async () => null)
      ),
      /Nowhere/
    );
  });

  it("signale la capacite meteo absente comme une erreur", async () => {
    const ctx = createTestContext({ moduleId: "weather" });
    assertToolError(
      await runTool(getWeatherTool, { city: "Paris" }, ctx),
      /ctx\.weather/
    );
  });

  it("exige une ville non vide", async () => {
    const parsed = getWeatherTool.params.safeParse({ city: "  " });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe("Ville requise");
    }
    const result = await runTool(
      getWeatherTool,
      { city: "  " },
      weatherContext(async () => observation)
    );
    expect(result.status).toBe("error");
  });
});
