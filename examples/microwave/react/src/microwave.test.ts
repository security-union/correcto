// The checker, in Vitest, on the same model the store runs. The expected
// results are the conformance fixtures every Correcto core must match.
import { explore } from "correcto";
import { readFileSync } from "node:fs";
import { describe as suite, expect, it } from "vitest";
import { buggyMicrowave, describe, environment, microwave, rules, transitionRules } from "./microwave";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../../conformance/${name}.json`, import.meta.url), "utf8"));
const config = { machines: { oven: microwave.initial() }, environment, rules, transitionRules, describe };

suite("microwave", () => {
  it("the fixed oven holds every rule, exhaustively", async () => {
    const result = await explore(microwave, config);
    const expected = fixture("microwave-fixed");
    expect(result.invariant).toBeNull();
    expect(result.exhaustive).toBe(true);
    expect(result.worlds_explored).toBe(expected.worlds_explored);
  });

  it("the buggy oven heats with the door open, in two moves", async () => {
    const result = await explore(buggyMicrowave, config);
    const expected = fixture("microwave-buggy");
    expect(result.invariant).toBe(expected.invariant);
    expect(result.worlds_explored).toBe(expected.worlds_explored);
    expect(result.steps.map((s) => [s.label, s.after_text])).toEqual(expected.steps.map((s: { label: string; after_text: unknown }) => [s.label, s.after_text]));
    console.log(result.text);
  });
});
