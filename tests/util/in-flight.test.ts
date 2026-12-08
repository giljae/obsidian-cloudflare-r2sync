import { describe, it, expect } from "vitest";
import { InFlight } from "../../src/util/in-flight";

describe("InFlight", () => {
  it("runs the task once while it is in flight", async () => {
    const gate = new InFlight<number>();
    let calls = 0;
    const task = () =>
      new Promise<number>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(calls), 10);
      });
    const [a, b] = await Promise.all([gate.run(task), gate.run(task)]);
    expect(calls).toBe(1);
    expect(a).toBe(1);
    expect(b).toBe(1);
  });

  it("allows a new run after the first settles", async () => {
    const gate = new InFlight<number>();
    let calls = 0;
    const task = async () => ++calls;
    await gate.run(task);
    await gate.run(task);
    expect(calls).toBe(2);
  });
});
