// The checker, in Vitest, on the same model the store runs. The expected
// results come from the conformance fixtures every Correcto core must match.
import { explore } from "correcto";
import { readFileSync } from "node:fs";
import { describe as suite, expect, it } from "vitest";
import { buggyCoffee, coffee, describe, environment, rules, transitionRules } from "./coffee";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../../conformance/${name}.json`, import.meta.url), "utf8"));
const config = { machines: { machine: coffee.initial({ water: 1 }) }, environment, rules, transitionRules, describe };

suite("coffee machine", () => {
  it("the fixed machine holds every rule, exhaustively", async () => {
    const result = await explore(coffee, config);
    const expected = fixture("coffee-machine-fixed");
    expect(result.invariant).toBeNull();
    expect(result.exhaustive).toBe(true);
    expect(result.worlds_explored).toBe(expected.worlds_explored);
  });

  it("the buggy machine runs the pump with the lid open, in two moves", async () => {
    const result = await explore(buggyCoffee, config);
    const expected = fixture("coffee-machine-buggy");
    expect(result.invariant).toBe(expected.invariant);
    expect(result.worlds_explored).toBe(expected.worlds_explored);
    expect(result.steps.map((s) => [s.label, s.after_text])).toEqual(expected.steps.map((s: { label: string; after_text: unknown }) => [s.label, s.after_text]));
    console.log(result.text);
  });
});
