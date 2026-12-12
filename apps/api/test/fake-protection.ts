import type { SignInProtection } from "../src/features/sign-in-protection/protection.ts";

/** For route tests that never reach sign-in: any use fails loudly. */
export const unusedProtection = new Proxy({} as SignInProtection, {
  get(_, key) {
    throw new Error(`sign-in protection is not set up in this test (${String(key)})`);
  },
});
