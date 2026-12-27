import type { OmlxDeviceInfo, OmlxHealth, OmlxModel } from "@/lib/omlxClient";

export type ModelFit = "fits" | "tight" | "too-large" | "unknown";
export type ModelLoadability = "loadable" | "needs-free-ram" | "unavailable" | "unknown";

export interface RecommendedModel {
  repoId: string;
  name: string;
  family: string;
  description: string;
  supportsVision: true;
  diskSizeBytes: number;
  estimatedMemoryBytes: number;
}

export interface MemoryBudget {
  bytes: number | null;
  source: "ceiling" | "device" | null;
}

export interface MemorySnapshot {
  availableBytes: number | null;
  maxPossibleBytes: number | null;
  source: "ceiling" | "device" | null;
}

const GB = 1024 ** 3;
// Conservative share of unified memory reserved for model weights + KV cache
// when oMLX's memory guard ceiling is not reported.
const FALLBACK_DEVICE_MEMORY_RATIO = 0.7;
// Optimistic upper bound if the user closes other apps / unloads other models.
const MAX_FREED_DEVICE_MEMORY_RATIO = 0.85;

export const RECOMMENDED_MODELS: readonly RecommendedModel[] = [
  {
    repoId: "mlx-community/gemma-4-e4b-it-4bit",
    name: "Gemma 4 E4B",
    family: "Gemma 4",
    description: "Compact vision-language model for fast image understanding on smaller Macs.",
    supportsVision: true,
    diskSizeBytes: 5.5 * GB,
    estimatedMemoryBytes: 8 * GB,
  },
  {
    repoId: "mlx-community/gemma-4-12B-it-OptiQ-4bit",
    name: "Gemma 4 12B (OptiQ 4-bit)",
    family: "Gemma 4",
    description: "Mixed-precision 4-bit Gemma 4 VLM balancing quality and memory footprint.",
    supportsVision: true,
    diskSizeBytes: 8 * GB,
    estimatedMemoryBytes: 12 * GB,
  },
  {
    repoId: "mlx-community/Inkling-2-Mini-oQ4e-mtp",
    name: "Inkling-2-Mini (oQ4e + MTP)",
    family: "Inkling 2",
    description:
      "26.4B MoE multimodal model with vision encoder and bundled DSpark draft for oMLX.",
    supportsVision: true,
    diskSizeBytes: 16 * GB,
    estimatedMemoryBytes: 22 * GB,
  },
  {
    repoId: "mlx-community/gemma-4-31b-it-4bit",
    name: "Gemma 4 31B",
    family: "Gemma 4",
    description: "Higher-capacity Gemma 4 vision-language model for Macs with 32 GB+ RAM.",
    supportsVision: true,
    diskSizeBytes: 18.5 * GB,
    estimatedMemoryBytes: 26 * GB,
  },
];

export function resolveMemoryBudget(
  health: OmlxHealth | null,
  deviceInfo: OmlxDeviceInfo | null,
): MemoryBudget {
  if (health?.finalCeiling && health.finalCeiling > 0) {
    return { bytes: health.finalCeiling, source: "ceiling" };
  }
  if (deviceInfo?.memoryGb && deviceInfo.memoryGb > 0) {
    return {
      bytes: deviceInfo.memoryGb * GB * FALLBACK_DEVICE_MEMORY_RATIO,
      source: "device",
    };
  }
  return { bytes: null, source: null };
}

export function resolveMemorySnapshot(
  health: OmlxHealth | null,
  deviceInfo: OmlxDeviceInfo | null,
): MemorySnapshot {
  const currentUsed = health?.currentModelMemory ?? 0;
  if (health?.finalCeiling && health.finalCeiling > 0) {
    const deviceMax =
      deviceInfo?.memoryGb && deviceInfo.memoryGb > 0
        ? deviceInfo.memoryGb * GB * MAX_FREED_DEVICE_MEMORY_RATIO
        : 0;
    return {
      availableBytes: Math.max(0, health.finalCeiling - currentUsed),
      maxPossibleBytes: Math.max(health.finalCeiling, deviceMax),
      source: "ceiling",
    };
  }
  if (deviceInfo?.memoryGb && deviceInfo.memoryGb > 0) {
    const totalRam = deviceInfo.memoryGb * GB;
    return {
      availableBytes: Math.max(0, totalRam * FALLBACK_DEVICE_MEMORY_RATIO - currentUsed),
      maxPossibleBytes: totalRam * MAX_FREED_DEVICE_MEMORY_RATIO,
      source: "device",
    };
  }
  return { availableBytes: null, maxPossibleBytes: null, source: null };
}

export function withReclaimedMemory(
  snapshot: MemorySnapshot,
  reclaimedBytes: number,
): MemorySnapshot {
  if (snapshot.availableBytes === null || snapshot.maxPossibleBytes === null) {
    return snapshot;
  }
  return {
    ...snapshot,
    availableBytes: Math.min(snapshot.maxPossibleBytes, snapshot.availableBytes + reclaimedBytes),
  };
}

export function classifyLoadability(
  requiredRamBytes: number,
  snapshot: MemorySnapshot,
  disk?: { requiredBytes: number; availableBytes: number | null },
): ModelLoadability {
  if (
    disk &&
    disk.availableBytes !== null &&
    disk.requiredBytes > 0 &&
    disk.requiredBytes > disk.availableBytes
  ) {
    return "unavailable";
  }
  if (
    requiredRamBytes <= 0 ||
    snapshot.availableBytes === null ||
    snapshot.maxPossibleBytes === null
  ) {
    return "unknown";
  }
  if (requiredRamBytes <= snapshot.availableBytes) return "loadable";
  if (requiredRamBytes <= snapshot.maxPossibleBytes) return "needs-free-ram";
  return "unavailable";
}

export function evaluateModelFit(model: RecommendedModel, budgetBytes: number | null): ModelFit {
  if (budgetBytes === null || budgetBytes <= 0) return "unknown";
  if (budgetBytes >= model.estimatedMemoryBytes) return "fits";
  if (budgetBytes >= model.diskSizeBytes) return "tight";
  return "too-large";
}

export function isModelInstalled(
  model: RecommendedModel,
  installedModels: readonly OmlxModel[],
): boolean {
  const fullId = model.repoId.toLowerCase();
  const slashIndex = fullId.lastIndexOf("/");
  const shortId = slashIndex === -1 ? fullId : fullId.slice(slashIndex + 1);
  return installedModels.some((m) => {
    const id = m.id.toLowerCase();
    return id === fullId || id === shortId;
  });
}
