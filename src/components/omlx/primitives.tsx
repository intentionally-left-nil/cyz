import type { ReactNode } from "react";
import type { OmlxHealth } from "@/lib/omlxClient";
import { cn } from "@/lib/utils";

export type BadgeTone = "ok" | "warn" | "error" | "muted";
export type AuthStatus = "unverified" | "checking" | "valid" | "invalid" | "error";

export const ACTIVE_TASK_STATUSES = new Set(["queued", "pending", "downloading"]);
export const RETRYABLE_TASK_STATUSES = new Set(["failed", "cancelled", "error"]);

export const INPUT_CLASS =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

const BADGE_TONE_CLASSES: Record<BadgeTone, string> = {
  ok: "border-border bg-secondary text-foreground",
  warn: "border-border bg-muted text-foreground",
  error: "border-destructive/40 bg-destructive/10 text-destructive",
  muted: "border-border bg-background text-muted-foreground",
};

export function formatError(err: unknown): string {
  return err instanceof Error ? err.message : "Unexpected error";
}

export function isTaskActive(status: string): boolean {
  return ACTIVE_TASK_STATUSES.has(status);
}

export function isTaskRetryable(status: string): boolean {
  return RETRYABLE_TASK_STATUSES.has(status);
}

export function healthTone(health: OmlxHealth | null): BadgeTone {
  if (!health) return "muted";
  if (health.state === "running") return "ok";
  if (health.state === "loading") return "warn";
  return "error";
}

export function healthLabel(health: OmlxHealth | null): string {
  if (!health) return "Checking...";
  if (health.state === "running") return "Running";
  if (health.state === "loading") return "Starting up";
  return "Unreachable";
}

export function authTone(status: AuthStatus): BadgeTone {
  if (status === "valid") return "ok";
  if (status === "checking") return "warn";
  if (status === "invalid" || status === "error") return "error";
  return "muted";
}

export function StatusBadge({
  tone,
  children,
  className,
}: {
  tone: BadgeTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
        BADGE_TONE_CLASSES[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full bg-primary transition-all" style={{ width: `${clamped}%` }} />
    </div>
  );
}

export function ActionBanners({ error, notice }: { error: string | null; notice: string | null }) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <output className="block rounded-md border bg-secondary px-4 py-2.5 text-sm text-foreground">
          {notice}
        </output>
      )}
    </>
  );
}
