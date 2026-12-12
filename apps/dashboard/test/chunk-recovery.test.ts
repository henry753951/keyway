import { describe, expect, test } from "bun:test";
import { isChunkLoadError, recoverChangedBuild } from "../src/lib/chunk-recovery";
import { diagnosticCode } from "../src/lib/route-diagnostics";

describe("release chunk recovery", () => {
  test("reloads a changed build only once and preserves the current route", async () => {
    const values = new Map<string, string>();
    let reloads = 0;
    const options = {
      currentEntry: "/assets/index-old.js",
      loadEntry: async () => "/assets/index-new.js",
      storage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
      },
      reload: () => {
        reloads++;
      },
    };
    expect(await recoverChangedBuild(options)).toBe(true);
    expect(await recoverChangedBuild(options)).toBe(false);
    expect(reloads).toBe(1);
  });

  test("does not reload for an unchanged build, offline response or maintenance", async () => {
    const options = {
      currentEntry: "/assets/index-current.js",
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("should not write");
        },
      },
      reload: () => {
        throw new Error("should not reload");
      },
    };
    expect(
      await recoverChangedBuild({ ...options, loadEntry: async () => options.currentEntry }),
    ).toBe(false);
    expect(await recoverChangedBuild({ ...options, loadEntry: async () => null })).toBe(false);
    expect(
      await recoverChangedBuild({
        ...options,
        loadEntry: async () => {
          throw new Error("offline");
        },
      }),
    ).toBe(false);
  });

  test("disabled session storage cannot cause a reload loop", async () => {
    expect(
      await recoverChangedBuild({
        currentEntry: "/assets/old.js",
        loadEntry: async () => "/assets/new.js",
        storage: {
          getItem: () => {
            throw new Error("denied");
          },
          setItem: () => {},
        },
        reload: () => {
          throw new Error("should not reload");
        },
      }),
    ).toBe(false);
  });

  test("render and API errors do not trigger automatic reload", () => {
    expect(isChunkLoadError(new TypeError("Importing a module script failed."))).toBe(true);
    expect(isChunkLoadError(new Error("Cannot read properties of undefined"))).toBe(false);
    expect(isChunkLoadError(new Error("API response is invalid"))).toBe(false);
    expect(diagnosticCode(new TypeError("Importing a module script failed."))).toBe(
      "chunk_fetch_failed",
    );
    expect(diagnosticCode(new ReferenceError("Cannot access 'value' before initialization"))).toBe(
      "uninitialized_binding",
    );
    expect(diagnosticCode(new SyntaxError("invalid syntax"))).toBe("syntax_error");
  });
});
