import { describe, expect, it, vi } from "vitest";
import { drainAfterActions } from "./drain-after-action.server";

function run(method: string, next: () => Promise<Response>) {
  const drain = vi.fn();
  const middleware = drainAfterActions(drain);
  const request = new Request("http://cadence.test/anything", { method });
  return { drain, result: middleware({ request }, next) };
}

describe("draining the outbox after actions", () => {
  it("drains once the action has finished", async () => {
    let actionDone = false;
    const { drain, result } = run("POST", async () => {
      actionDone = true;
      return new Response("ok");
    });

    const response = await result;

    expect(actionDone).toBe(true);
    expect(drain).toHaveBeenCalledTimes(1);
    expect(await response.text()).toBe("ok");
  });

  it("drains after an action that fails, and lets the failure through", async () => {
    const failure = new Response("nope", { status: 400 });
    const { drain, result } = run("POST", () => Promise.reject(failure));

    await expect(result).rejects.toBe(failure);
    expect(drain).toHaveBeenCalledTimes(1);
  });

  it("doesn't drain for a page load", async () => {
    const { drain, result } = run("GET", async () => new Response("page"));

    await result;

    expect(drain).not.toHaveBeenCalled();
  });
});
