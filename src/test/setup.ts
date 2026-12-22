import { afterEach } from "vitest";
import { baseLocale, overwriteGetLocale } from "@/paraglide/runtime";

// Bun has a global `Worker` and happy-dom a canvas to hand to it, so a page would
// start drawing the model railway (docs/railway.md) in the middle of a test.
// Without `Worker` it does not; a test that needs one stubs its own.
Reflect.deleteProperty(globalThis, "Worker");

// A test that switches the locale (`overwriteGetLocale(() => "en")`) would
// carry it into the next test. Put the base locale back after every test.
afterEach(() => {
    overwriteGetLocale(() => baseLocale);
});
