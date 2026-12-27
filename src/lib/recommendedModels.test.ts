import { describe, expect, test } from "@rstest/core";
import type { OmlxDeviceInfo, OmlxHealth, OmlxModel } from "./omlxClient";
import {
  classifyLoadability,
  evaluateModelFit,
  isModelInstalled,
  RECOMMENDED_MODELS,
  resolveMemoryBudget,
  resolveMemorySnapshot,
} from "./recommendedModels";

const GB = 1024 ** 3;

const baseHealth: OmlxHealth = {
  state: "running",
  defaultModel: null,
  modelCount: 0,
  loadedCount: 0,
  finalCeiling: null,
  currentModelMemory: 0,
  error: null,
};

const baseDevice: OmlxDeviceInfo = {
  chipName: "Apple M4 Max",
  gpuCores: 40,
  memoryGb: 64,
  architecture: "arm64",
  macosVersion: "15.4",
  metalAvailable: true,
};

describe("recommendedModels", () => {
  test("includes vision-capable Gemma 4 and Inkling 2 models", () => {
    expect(RECOMMENDED_MODELS.length).toBeGreaterThanOrEqual(4);
    expect(RECOMMENDED_MODELS.every((m) => m.supportsVision)).toBe(true);
    expect(RECOMMENDED_MODELS.some((m) => m.family === "Gemma 4")).toBe(true);
    expect(RECOMMENDED_MODELS.some((m) => m.family === "Inkling 2")).toBe(true);
  });

  test("resolveMemoryBudget prefers finalCeiling over device RAM", () => {
    expect(resolveMemoryBudget({ ...baseHealth, finalCeiling: 24 * GB }, baseDevice)).toEqual({
      bytes: 24 * GB,
      source: "ceiling",
    });
    expect(resolveMemoryBudget(baseHealth, baseDevice)).toEqual({
      bytes: 64 * GB * 0.7,
      source: "device",
    });
    expect(resolveMemoryBudget(baseHealth, { ...baseDevice, memoryGb: null })).toEqual({
      bytes: null,
      source: null,
    });
    expect(resolveMemoryBudget(null, null)).toEqual({
      bytes: null,
      source: null,
    });
  });

  test("evaluateModelFit classifies fits, tight, too-large, and unknown", () => {
    const [model] = RECOMMENDED_MODELS;
    if (!model) throw new Error("expected recommended model");
    expect(evaluateModelFit(model, null)).toBe("unknown");
    expect(evaluateModelFit(model, 0)).toBe("unknown");
    expect(evaluateModelFit(model, model.estimatedMemoryBytes)).toBe("fits");
    expect(evaluateModelFit(model, model.diskSizeBytes)).toBe("tight");
    expect(evaluateModelFit(model, model.diskSizeBytes - 1)).toBe("too-large");
  });

  test("isModelInstalled matches either full repoId or short folder name", () => {
    const [model] = RECOMMENDED_MODELS;
    if (!model) throw new Error("expected recommended model");
    const makeModel = (id: string): OmlxModel => ({
      id,
      displayName: id,
      path: `/models/${id}`,
      loaded: false,
      loading: false,
      type: "vlm",
      format: "mlx",
      sizeBytes: 1,
      memoryBytes: 0,
      pinned: false,
      isDefault: false,
    });
    expect(isModelInstalled(model, [])).toBe(false);
    expect(isModelInstalled(model, [makeModel("other-model")])).toBe(false);
    expect(isModelInstalled(model, [makeModel(model.repoId.toLowerCase())])).toBe(true);
    expect(isModelInstalled(model, [makeModel("gemma-4-e4b-it-4bit")])).toBe(true);
    expect(isModelInstalled({ ...model, repoId: "plain-name" }, [makeModel("plain-name")])).toBe(
      true,
    );
  });

  test("resolveMemorySnapshot computes available and max usable memory", () => {
    expect(
      resolveMemorySnapshot(
        { ...baseHealth, finalCeiling: 20 * GB, currentModelMemory: 6 * GB },
        baseDevice,
      ),
    ).toEqual({
      availableBytes: 14 * GB,
      maxPossibleBytes: 64 * GB * 0.85,
      source: "ceiling",
    });

    expect(
      resolveMemorySnapshot(
        { ...baseHealth, finalCeiling: 20 * GB, currentModelMemory: null },
        { ...baseDevice, memoryGb: null },
      ),
    ).toEqual({
      availableBytes: 20 * GB,
      maxPossibleBytes: 20 * GB,
      source: "ceiling",
    });

    expect(
      resolveMemorySnapshot({ ...baseHealth, currentModelMemory: 10 * GB }, baseDevice),
    ).toEqual({
      availableBytes: 64 * GB * 0.7 - 10 * GB,
      maxPossibleBytes: 64 * GB * 0.85,
      source: "device",
    });

    expect(resolveMemorySnapshot(null, baseDevice)).toEqual({
      availableBytes: 64 * GB * 0.7,
      maxPossibleBytes: 64 * GB * 0.85,
      source: "device",
    });

    expect(resolveMemorySnapshot(null, null)).toEqual({
      availableBytes: null,
      maxPossibleBytes: null,
      source: null,
    });
  });

  test("classifyLoadability splits into loadable, needs-free-ram, unavailable, and unknown", () => {
    const snap = { availableBytes: 8 * GB, maxPossibleBytes: 16 * GB, source: "ceiling" as const };
    expect(classifyLoadability(0, snap)).toBe("unknown");
    expect(
      classifyLoadability(4 * GB, { availableBytes: null, maxPossibleBytes: null, source: null }),
    ).toBe("unknown");
    expect(classifyLoadability(8 * GB, snap)).toBe("loadable");
    expect(classifyLoadability(12 * GB, snap)).toBe("needs-free-ram");
    expect(classifyLoadability(17 * GB, snap)).toBe("unavailable");
    expect(
      classifyLoadability(4 * GB, snap, { requiredBytes: 10 * GB, availableBytes: 5 * GB }),
    ).toBe("unavailable");
    expect(
      classifyLoadability(4 * GB, snap, { requiredBytes: 5 * GB, availableBytes: 10 * GB }),
    ).toBe("loadable");
    expect(classifyLoadability(4 * GB, snap, { requiredBytes: 5 * GB, availableBytes: null })).toBe(
      "loadable",
    );
  });
});
