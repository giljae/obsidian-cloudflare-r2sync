/**
 * Pure three-way decision table (spec §10.2). No I/O: the engine classifies
 * each path from the local base and the remote listing, then calls this.
 */
import type { ConflictMode, PlanInput, SyncAction, SyncPlanItem } from "../types";

function plan(path: string, action: SyncAction, reason: string): SyncPlanItem {
  return { path, action, reason };
}

function planConflict(path: string, mode: ConflictMode, reason: string): SyncPlanItem {
  return { path, action: "conflict", reason, conflictMode: mode };
}

function fingerprintsMatch(input: PlanInput): boolean {
  return (
    input.localFingerprint !== undefined &&
    input.remoteFingerprint !== undefined &&
    input.localFingerprint === input.remoteFingerprint
  );
}

function noBaseline(input: PlanInput): SyncPlanItem {
  const { path, local, remote } = input;
  if (local === "L0" && remote === "R0") return plan(path, "skip", "Neither side exists");
  if (local === "L+" && remote === "R0") return plan(path, "upload", "New local file");
  if (local === "L0" && remote === "R+") return plan(path, "download", "New remote file");
  if (local === "L+" && remote === "R+") {
    return fingerprintsMatch(input)
      ? plan(path, "adopt", "First sync — identical content")
      : planConflict(path, "both", "First sync — content differs");
  }
  return plan(path, "skip", "No action needed");
}

function withBaseline(input: PlanInput): SyncPlanItem {
  const { path, local, remote } = input;
  if (local === "L=" && remote === "R=") return plan(path, "skip", "Both sides match the base");
  if (local === "LΔ" && remote === "R=") return plan(path, "upload", "Local changed, remote unchanged");
  if (local === "L=" && remote === "RΔ") return plan(path, "download", "Remote changed, local unchanged");
  if (local === "LΔ" && remote === "RΔ") {
    return fingerprintsMatch(input)
      ? plan(path, "adopt", "Both changed to identical content")
      : planConflict(path, "both", "Both changed with different content");
  }
  if (local === "L0" && remote === "R=") return plan(path, "delete-remote", "Locally deleted, remote unchanged");
  if (local === "L=" && remote === "R0") return plan(path, "delete-local", "Remotely deleted, local unchanged");
  if (local === "L0" && remote === "R0") return plan(path, "forget", "Deleted on both sides");
  if (local === "LΔ" && remote === "R0") return planConflict(path, "local-only", "Local changed but remote was deleted");
  if (local === "L0" && remote === "RΔ") return planConflict(path, "remote-only", "Remote changed but local was deleted");
  return plan(path, "skip", `Unhandled state local=${local} remote=${remote}`);
}

export function planPath(input: PlanInput): SyncPlanItem {
  if (!input.hasBaseline || input.local === "L+" || input.remote === "R+") {
    return noBaseline(input);
  }
  return withBaseline(input);
}
