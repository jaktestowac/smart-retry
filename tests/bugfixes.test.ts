import { describe, expect, test, vi } from "vitest";
import {
  ConditionNotMetError,
  retry,
  retryUntilCondition,
  retryWithAbortSignal,
  retryWithCustomExecution,
  retryWithJitter,
  retryWithMaxTotalAttempts,
  retryWithSchedule,
  retryWithTimeout,
} from "../src/index";

describe("retryWithAbortSignal", () => {
  test("removes its abort listener after every delay", async () => {
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, "addEventListener");
    const remove = vi.spyOn(controller.signal, "removeEventListener");
    let calls = 0;

    const result = await retryWithAbortSignal(
      () => {
        calls++;
        if (calls < 4) throw new Error("fail");
        return "ok";
      },
      { retries: 5, delay: 1, factor: 1, signal: controller.signal },
    );

    expect(result).toBe("ok");
    expect(add).toHaveBeenCalledTimes(3);
    expect(remove).toHaveBeenCalledTimes(3);
  });

  test("rejects during the delay with signal.reason as cause", async () => {
    const controller = new AbortController();
    const reason = new Error("user cancelled");
    setTimeout(() => controller.abort(reason), 20);
    const started = Date.now();

    const err = await retryWithAbortSignal(
      () => {
        throw new Error("fail");
      },
      { retries: 3, delay: 5000, signal: controller.signal },
    ).catch((e) => e);

    expect(Date.now() - started).toBeLessThan(1000);
    expect(err.message).toBe("Aborted");
    expect(err.name).toBe("AbortError");
    expect(err.cause).toBe(reason);
  });

  test("passes the signal to fn", async () => {
    const controller = new AbortController();
    const fn = vi.fn((_signal: AbortSignal) => "ok");
    await retryWithAbortSignal(fn, { signal: controller.signal });
    expect(fn).toHaveBeenCalledWith(controller.signal);
  });
});

describe("retryUntilCondition", () => {
  test("honours shouldRetry for errors thrown by fn", async () => {
    const fn = vi.fn(() => {
      throw new Error("fatal");
    });
    await expect(
      retryUntilCondition(fn, () => true, { retries: 3, delay: 1, shouldRetry: () => false }),
    ).rejects.toThrow("fatal");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test("exposes the last result when the condition is never met", async () => {
    let n = 0;
    const err = await retryUntilCondition(
      () => ++n,
      (v) => v > 10,
      { retries: 2, delay: 1 },
    ).catch((e) => e);

    expect(err).toBeInstanceOf(ConditionNotMetError);
    expect(err.message).toBe("Condition not met");
    expect(err.lastResult).toBe(3);
  });
});

describe("retryWithCustomExecution", () => {
  test("honours shouldRetry", async () => {
    const execute = vi.fn(async () => ({ success: false, error: new Error("fatal") }));
    await expect(
      retryWithCustomExecution(() => 1, { retries: 3, delay: 1, execute, shouldRetry: () => false }),
    ).rejects.toThrow("fatal");
    expect(execute).toHaveBeenCalledTimes(1);
  });

  test("retries when execute itself throws", async () => {
    let calls = 0;
    const result = await retryWithCustomExecution(() => 1, {
      retries: 3,
      delay: 1,
      execute: async (fn) => {
        calls++;
        if (calls < 3) throw new Error("execute blew up");
        return { success: true, value: fn() };
      },
    });
    expect(result).toBe(1);
    expect(calls).toBe(3);
  });
});

describe("retryWithMaxTotalAttempts", () => {
  test("works without an options argument", async () => {
    await expect(retryWithMaxTotalAttempts(() => "ok", 2)).resolves.toBe("ok");
  });

  test.each([0, -1, 1.5, NaN])("rejects maxAttempts=%s without calling fn", async (maxAttempts) => {
    const fn = vi.fn(() => "ok");
    await expect(retryWithMaxTotalAttempts(fn, maxAttempts)).rejects.toBeInstanceOf(RangeError);
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("input validation", () => {
  test.each([-1, 1.5, NaN])("retry rejects retries=%s without calling fn", async (retries) => {
    const fn = vi.fn(() => "ok");
    await expect(retry(fn, { retries })).rejects.toBeInstanceOf(RangeError);
    expect(fn).not.toHaveBeenCalled();
  });

  test("retries=Infinity is allowed", async () => {
    await expect(retry(() => "ok", { retries: Infinity })).resolves.toBe("ok");
  });

  test.each([-1, NaN, Infinity])("retry rejects delay=%s", async (delay) => {
    await expect(retry(() => "ok", { delay })).rejects.toBeInstanceOf(RangeError);
  });

  test("other variants validate too", async () => {
    await expect(retryWithJitter(() => "ok", { retries: -1 })).rejects.toBeInstanceOf(RangeError);
    await expect(retryWithTimeout(() => "ok", { timeout: -5 })).rejects.toBeInstanceOf(RangeError);
    await expect(retryWithSchedule(() => "ok", [10, -1])).rejects.toBeInstanceOf(RangeError);
  });
});
