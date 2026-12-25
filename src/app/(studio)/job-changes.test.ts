import { describe, expect, it } from "vitest";
import type { JobActivity } from "@/lib/generations";
import { jobChanges } from "./job-changes";

const job = (id: string, status: JobActivity["status"]): JobActivity => ({ id, status, kind: "image", prompt: "", modelName: "", completedAt: null });
const ids = (jobs: JobActivity[]) => jobs.map((j) => j.id);

describe("jobChanges", () => {
  it("announces nothing on a tab's first check", () => {
    const { finished, moved } = jobChanges([job("a", "succeeded"), job("b", "running")], null);
    expect(ids(finished)).toEqual([]);
    expect(moved).toBe(false);
  });

  it("announces a job once, when it finishes or fails", () => {
    const first = jobChanges([job("a", "running"), job("b", "queued")], null);
    const second = jobChanges([job("a", "succeeded"), job("b", "failed")], first.next);
    expect(ids(second.finished)).toEqual(["a", "b"]);
    const third = jobChanges([job("a", "succeeded"), job("b", "failed")], second.next);
    expect(ids(third.finished)).toEqual([]);
    expect(third.moved).toBe(false);
  });

  it("announces a job that started and finished between two checks", () => {
    const first = jobChanges([job("old", "succeeded")], null);
    const second = jobChanges([job("quick", "succeeded"), job("old", "succeeded")], first.next);
    expect(ids(second.finished)).toEqual(["quick"]);
    expect(second.moved).toBe(true);
  });

  it("notices a job that started", () => {
    const first = jobChanges([], null);
    const second = jobChanges([job("a", "queued")], first.next);
    expect(second.moved).toBe(true);
    expect(ids(second.finished)).toEqual([]);
  });
});
