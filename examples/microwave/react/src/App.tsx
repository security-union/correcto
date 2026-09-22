import { CodeHighlight } from "@mantine/code-highlight";
import { Alert, Anchor, Badge, Box, Button, Code, Container, Divider, Grid, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { explore, type CheckResult } from "correcto";
import { useCallback, useState } from "react";
import { useStore } from "zustand";
import hardwareSource from "./hardware?raw";
import { OvenSchematic } from "./OvenSchematic";
import { buggyMicrowave, describe, environment, microwave, rules, transitionRules, type MicrowaveEvent, type MicrowaveState } from "./microwave";
import microwaveSource from "./microwave?raw";
import plainSource from "./plainStore?raw";
import { makeMicrowaveStore, type MicrowaveStore } from "./store";
import storeSource from "./store?raw";
import "./styles.css";

// Every code block on this page is cut from a file that runs on this page, at its `// ---- name`
// markers. Parts marked skip…endskip are shown as "// …".
const sliceOf = (source: string, name: string): string => {
  const found = source.match(new RegExp(`// ---- ${name}\\n([\\s\\S]*?)^[ \\t]*// ---- end$`, "m"));
  return found ? found[1].trimEnd() : `// (${name} not found)`;
};
const slice = (name: string) => sliceOf(microwaveSource, name);
const elide = (code: string): string =>
  code
    .replace(/^([ \t]*)\/\/ ---- skip\n[\s\S]*?^[ \t]*\/\/ ---- endskip(?:\n|$)/gm, "$1// …\n")
    .replace(/^[ \t]*\/\/ ---- .*(?:\n|$)/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const usualTests = `test("start() turns the magnetron on")          // passes
test("the timer turns the magnetron off")        // passes
test("openDoor() when idle changes nothing")     // passes`;

const storeInYourApp = `import { create } from "zustand";
import { model } from "correcto/zustand";
import { microwave } from "./microwave";  // the logic, once
import { hardware } from "./hardware";    // the side effects, once

export const useMicrowave = create(model(microwave, undefined, hardware));

// in a component
const phase = useMicrowave((store) => store.phase);
const send  = useMicrowave((store) => store.send);
<Button onClick={() => send({ type: "pressStart" })}>Start</Button>`;

const testFile = `import { explore } from "correcto";
import { buggyMicrowave, environment, rules, transitionRules, describe } from "./microwave";

const result = await explore(buggyMicrowave, {
  machines: { oven: buggyMicrowave.initial() },
  environment, rules, transitionRules, describe,
});
result.worlds_explored;   // 15
result.invariant;         // "the magnetron is never on with the door open"
result.steps;             // [{ label: "press start", … }, { label: "door opens", … }]`;

const chapters = [
  { id: "case", n: 1, label: "The case study", title: "A microwave, from the model checking textbook" },
  { id: "usual", n: 2, label: "The usual way", title: "The store everyone writes, and the fix everyone adds" },
  { id: "model", n: 3, label: "Model first", title: "One function, one rule, every order" },
  { id: "wire", n: 4, label: "Wire it up", title: "The same Zustand store, with the model installed" },
];

function Chapter({ id, children }: { id: string; children: React.ReactNode }) {
  const chapter = chapters.find((candidate) => candidate.id === id)!;
  return (
    <Box component="section" id={chapter.id} mt={72} style={{ scrollMarginTop: 72 }}>
      <Text fz="sm" fw={600} c="indigo.7" mb={4}>{chapter.n}. {chapter.label}</Text>
      <Title order={2} mb="md">{chapter.title}</Title>
      {children}
    </Box>
  );
}

/** A named code block: what it is, which file it comes from, then the code. */
function Listing({ title, file, code, language = "tsx", small = false }: {
  title: string; file: string; code: string; language?: string; small?: boolean;
}) {
  return (
    <Paper withBorder radius="md" mb="md" style={{ overflow: "hidden", borderLeft: "4px solid var(--mantine-color-indigo-5)" }}>
      <Group justify="space-between" px="md" py={6} bg="var(--mantine-color-gray-0)" style={{ borderBottom: "1px solid var(--mantine-color-gray-3)" }}>
        <Text fz="sm" fw={600}>{title}</Text>
        <Code fz="xs" c="dimmed" bg="transparent">{file}</Code>
      </Group>
      <CodeHighlight code={elide(code)} language={language} radius={0} fz={small ? "xs" : undefined} withCopyButton={false} defaultExpanded />
    </Paper>
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const eventName = (event: MicrowaveEvent) => event.type;
const COOK_MS = 4000;

export function App() {
  const [log, setLog] = useState<string[]>([]);
  const append = useCallback((line: string) => setLog((lines) => [...lines, line]), []);
  const make = useCallback(
    (buggy: boolean) => {
      setLog([]);
      return { buggy, ...makeMicrowaveStore({
        buggy,
        cookMs: COOK_MS,
        log: append,
        onTransition: (change) => append(`  ${eventName(change.event)}  ${change.ignored ? "ignored" : "→  " + describe(change.after)}`),
      }) };
    },
    [append],
  );
  const [bundle, setBundle] = useState(() => make(true));
  const state = useStore(bundle.store as MicrowaveStore);
  const [result, setResult] = useState<{ forBuggy: boolean; report: CheckResult<MicrowaveState, MicrowaveEvent> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState<{ step: number; total: number; label: string } | null>(null);

  const check = async (buggy: boolean) => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    const fresh = make(buggy);
    setBundle(fresh);
    const visibleOven = ["oven-sticky", "oven"].map((id) => document.getElementById(id)).find((element) => element?.offsetParent);
    visibleOven?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const model = buggy ? buggyMicrowave : microwave;
    const report = await explore(model, { machines: { oven: model.initial() }, environment, rules, transitionRules, describe });
    for (let index = 0; index < report.steps.length; index++) {
      const step = report.steps[index];
      setReplay({ step: index + 1, total: report.steps.length, label: step.label });
      await sleep(1100);
      if (step.event) fresh.store.getState().send(step.event);
    }
    if (report.invariant) {
      await sleep(400);
      fresh.hardware.pause();
      append("  paused here so you can look; press any button to continue");
    } else {
      append(`  checked ${report.worlds_explored} states; no order breaks a rule, so there is nothing to replay`);
    }
    setReplay(null);
    setResult({ forBuggy: buggy, report });
    setBusy(false);
  };

  const hasBug = bundle.buggy;
  const open = state.door === "open";
  const broken = state.magnetron && open;
  const verified = !hasBug && result && !result.forBuggy && !result.report.invariant && result.report.exhaustive;
  const badge = hasBug
    ? { color: "red", text: "has a bug" }
    : verified ? { color: "green", text: `verified · ${result!.report.worlds_explored} states` } : { color: "gray", text: "fixed, not yet checked" };
  const send = state.send;

  const ovenPanel = (id?: string) => (
    <Paper withBorder radius="lg" p="lg" id={id} aria-live="polite">
      <Group justify="space-between" mb="xs" mih={26}>
        <Badge color={badge.color} variant="light">{badge.text}</Badge>
        {replay && <Text fz="xs" ff="monospace" c="dimmed">move {replay.step} of {replay.total}: {replay.label}</Text>}
      </Group>
      <OvenSchematic state={state} cookMs={COOK_MS} send={send} disabled={busy} />
      <Code block mt="sm">{describe(state)}</Code>
      <Alert mt="xs" color={broken ? "red" : "green"} variant="light" py="xs">
        {broken ? "Rule broken: the magnetron is on with the door open." : "Rule holds: magnetron off or door closed."}
      </Alert>
      {result && !busy && (
        <Text mt="sm" fw={500}>
          {result.report.invariant
            ? `Correcto explored ${result.report.worlds_explored} states and broke the rule in ${result.report.steps.length} moves. Shortest path there is.`
            : `Correcto explored ${result.report.worlds_explored} states. Every one of them keeps the rule.`}
        </Text>
      )}
      <Group mt="md" gap="xs" justify="space-between">
        <Text fz="sm" c="dimmed">Use the oven: click the door, start and stop.</Text>
        <Button variant="default" size="xs" disabled={busy} onClick={() => setBundle(make(hasBug))}>Reset</Button>
      </Group>
      <Text fz="xs" c="dimmed" mt="sm">
        Running: {hasBug ? "the version with the bug" : "the fixed version"}.{" "}
        <Anchor fz="xs" onClick={() => { setResult(null); setBundle(make(!hasBug)); }}>
          Switch to {hasBug ? "the fixed version" : "the version with the bug"}
        </Anchor>
      </Text>
    </Paper>
  );

  return (
    <>
      <Box component="header" style={{ position: "sticky", top: 0, zIndex: 10, background: "rgba(255,255,255,0.92)", backdropFilter: "blur(6px)", borderBottom: "1px solid var(--mantine-color-gray-3)" }}>
        <Container size="lg" py="xs">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Group gap="sm">
              <Text fw={700} fz="lg">Correcto</Text>
              <Text c="dimmed" fz="sm" visibleFrom="sm">Model-first software development.</Text>
            </Group>
            <Group gap="md" visibleFrom="md">
              {chapters.map((chapter) => <Anchor key={chapter.id} href={`#${chapter.id}`} fz="sm" c="dimmed" underline="never">{chapter.n}. {chapter.label}</Anchor>)}
            </Group>
          </Group>
        </Container>
      </Box>

      <Container size="lg" py={40}>
        <Grid gap={40} align="center">
        <Grid.Col span={{ base: 12, md: 7 }}>
        <Box maw="70ch">
          <Title order={1} fz={{ base: 34, md: 46 }} lh={1.1} mb="xs">
            Every app is a state machine. Nobody writes it down.
          </Title>
          <Text fz="lg" fw={500} c="dimmed" mb="md">
            Tests cover the event orders you thought of. The world sends the others.
          </Text>
          <Text fz="lg" mb="md">
            Nobody writes Mealy state machines in their apps. They should. Every app already is one. The machine exists, nobody
            wrote it down, so the logic sits wherever the last engineer left it, guarded by whatever they remembered. Written down as
            one pure function, the logic becomes math. Math has proofs.
          </Text>
          <Text fz="lg" c="dimmed" mb="lg">
            Correcto is model-first development: one function, its rules written next to it, and a check that runs every order
            events can arrive in. Five minutes, on the textbook microwave, with a live oven on the page. Every code block runs here.
          </Text>
          <Group gap="sm">
            <Button component="a" href="#model">Jump to the demo</Button>
            <Button component="a" href="#wire" variant="default">The store</Button>
          </Group>
        </Box>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 5 }} visibleFrom="md">{ovenPanel()}</Grid.Col>
        </Grid>

        <Chapter id="case">
          <Box maw="70ch">
            <Text fz="lg" mb="md">
              Clarke, Grumberg and Peled open chapter 4 of <i>Model Checking</i> with a microwave oven. Every CS program that
              teaches verification reaches for the same one, because the rule needs no explanation and the bug is visible from
              across the room. Door open, magnetron off. Everyone has trusted their hand to that rule while pulling a plate out
              early.
            </Text>
            <Text mb="md">
              The oven has Start, Stop, a door, a cook timer and a magnetron. Start with the door closed heats for the set time,
              then beeps. Stop cancels. Start with the door open is an error until the door closes. Four events from a person, one
              from a timer, one rule about the magnetron.
            </Text>
            <Text>
              Build the oven as a UI and the rule stops being obvious. The door is a sensor, not a button. The world opens the
              door whenever someone pulls the handle, including one tick after Start. Two sources of events, the person and the
              timer, and a store sees them one at a time, in whatever order they land. Three events have six orders. Six events
              have seven hundred and twenty.
            </Text>
          </Box>
        </Chapter>

        <Chapter id="usual">
          <Box maw="70ch">
            <Text mb="md">
              Here is the oven as a Zustand store, the shape most React projects start with. Actions set fields and call hardware
              inline. The cook time is four seconds on this page.
            </Text>
            <Listing title="The store most React projects start with" file="plainStore.ts" code={sliceOf(plainSource, "plain")} />
            <Text mb="sm">The usual tests pass:</Text>
            <Listing title="The usual tests" file="your test file" code={usualTests} />
            <Text mb="md">
              Open the door mid-cook and the magnetron stays on, because <Code>openDoor</Code> only sets the door. The code
              that turns the magnetron off hangs off the Stop button and the timer, not the door. None of the tests opens the door
              while cooking, so the tests stay green.
            </Text>
            <Text mb="md">
              The usual fix: <Code>openDoor</Code> also cuts the magnetron and kills the timer. The timer handle has to live
              somewhere now, so a variable appears next to the store.
            </Text>
            <Listing title="The usual fix" file="plainStore.ts" code={sliceOf(plainSource, "patched")} />
            <Text mb="md">
              Tests go green. The oven works. Look at what got encoded. The rule now lives in one engineer's memory. Every action
              touching the magnetron has to remember the door. The timer callback has to remember the door. The next person has to
              know the rule exists before adding Defrost. This store holds one place where someone remembered the rule, and the
              tests check exactly the orders someone thought of.
            </Text>
            <Text>The stuck magnetron was a symptom. The missing rule is the bug.</Text>
          </Box>
        </Chapter>

        <Grid gap={40} mt={0}>
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Stack gap={0}>
              <Chapter id="model">
                <Text mb="md">
                  Same oven, one function. State and event in, state and effects out. Effects are data. Nothing inside the
                  function touches hardware. The four actions become five events, the timer running out now being one of them,
                  and the side effects the actions used to perform become values the function returns.
                </Text>
                <Listing title="State, events and effects" file="microwave.ts" code={slice("types")} />
                <Listing title="The model: one function" file="microwave.ts" code={slice("step")} />
                <Text mb="md">
                  The function is a Mealy machine with lists as outputs. Mealy puts outputs on transitions, where "cut the
                  magnetron now" belongs. Moore puts outputs on states, where the screen belongs. One function returns both: the
                  new state is what React renders, the effect list is what the hardware performs. The bug in this oven is a missing
                  output on one transition, and in a Mealy machine a missing output is a value you point at.
                </Text>
                <Text mb="md">Here is that transition, written the way the plain store had it, magnetron forgotten, so the checker has something to find:</Text>
                <Listing title="The door opens while cooking, with the bug" file="microwave.ts" code={slice("doorBuggy")} />
                <Text mb="md">
                  The rule sits next to the model, in a form the checker reads. Rules see the whole world, every machine plus its
                  timers and messages. With one machine, <Code>the(world)</Code> is its state. Correcto calls this a rule. A formal
                  methods person calls the same thing an invariant.
                </Text>
                <Listing title="The rule" file="microwave.ts" code={slice("rules")} />
                <Text mb="md">And the environment: what the world is allowed to do to the oven, and how often.</Text>
                <Listing title="The environment: what can happen" file="microwave.ts" code={slice("environment")} />
                <Box hiddenFrom="md" mb="md">{ovenPanel("oven")}</Box>
                <Text mb="md">
                  The oven beside this text runs the model above, bug included. Press Start, open the door while idle, watch
                  the countdown finish. The banner says the rule holds, which is what the usual tests see. Now press Find the bug.
                </Text>
                <Button size="md" loading={busy && hasBug} onClick={() => check(true)} mb="md">Find the bug</Button>
                <Text mb="md">
                  The checker walks every order of events breadth first, so the first violation carries the shortest trace. Two
                  moves: press Start, open the door. The oven replays both and stays there. Nobody told Correcto which order to
                  try. The checker had the rule, the environment and the budgets, and nothing else.
                </Text>
                <Listing title="What Correcto printed" file="checker output" language="plaintext" code={result?.forBuggy ? result.report.text : "Press Find the bug."} />
                <Text mb="md">
                  That ran in the browser for the demo. In a project the same call sits in a test file, against the same model
                  object the store uses.
                </Text>
                <Listing title="The test that ran it" file="microwave.test.ts" code={testFile} />
                <Title order={3} fz="lg" mt="xl" mb="sm">The fix, and the proof</Title>
                <Text mb="md">
                  The fix is the missing output. Opening the door mid-cook pauses: magnetron off, countdown held. Close the door and
                  press Start to carry on. One transition changes and nothing else does.
                </Text>
                <Grid gap="md" mb="md">
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <Listing title="Before" file="microwave.ts" code={slice("doorBuggy")} small />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <Listing title="After" file="microwave.ts" code={slice("doorFixed")} small />
                  </Grid.Col>
                </Grid>
                <Button size="md" color="green" loading={busy && !hasBug} onClick={() => check(false)} mb="md">Check the fixed version</Button>
                <Text mb="md">
                  Thirty-eight states this time, the pause and resume paths included, and every one keeps the rule. The badge now
                  reads verified. Before the passing check, the honest word was fixed.
                </Text>
                <Alert variant="light" color="indigo" radius="md">
                  <Text fw={500} mb={4}>Nobody wrote a test called "door opens while cooking."</Text>
                  <Text>
                    A passing test says one order is fine. A passing check says no order in the budget breaks the rule. Types
                    don't catch this one either. The bug is a missing transition, and no type says "opening the door must change
                    the phase." Types for the shapes, the checker for the transitions.
                  </Text>
                </Alert>
              </Chapter>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 5 }} visibleFrom="md">
            <Box style={{ position: "sticky", top: 72 }} mt={72}>{ovenPanel("oven-sticky")}</Box>
          </Grid.Col>
        </Grid>

        <Chapter id="wire">
          <Box maw="70ch">
            <Text mb="md">
              The verified function is the one that runs. Zustand stays Zustand: <Code>create</Code>, selectors, devtools,
              persist, all unchanged. Correcto is one middleware, <Code>model(...)</Code>, in place of the object literal, and
              <Code>send</Code> replaces the actions.
            </Text>
            <Listing title="Your store, with the model installed" file="store.ts" code={storeInYourApp} />
            <Text mb="md">
              On every <Code>send</Code> the middleware runs the function, writes the next state, and hands each returned
              effect to the hardware function in order. This page's store is exactly that, plus a switch between the buggy and
              fixed models for the demo:
            </Text>
            <Listing title="This page's store" file="store.ts" code={sliceOf(storeSource, "store")} />
            <Text mb="md">
              The hardware function is the only code that performs anything. The magnetron relay is a log line here. The cook
              timer is the same <Code>setTimeout</Code> the plain store had, in one place now, reporting back by sending an event.
            </Text>
            <Listing title="The hardware function" file="hardware.ts" code={sliceOf(hardwareSource, "hardware")} />
            <Listing title="Install and check" file="terminal" language="bash" code={"npm install correcto zustand\nnpx vitest"} />
            <Text mb="md">
              Install, write the step function, write the rule, run the check. A pass is a proof about the model you wrote. A
              failure is the shortest event sequence breaking your rule, replayed.
            </Text>
            <Text c="dimmed">
              The honest part. The checker's engine is Rust compiled to WebAssembly, shipped in the package. Correcto proves
              safety only: nothing bad happens, not that the food gets hot. The search is bounded by budgets, or it never ends.
              The same framework exists for Swift and Rust today.
            </Text>
          </Box>
        </Chapter>

        <Box mt={56}>
          <Title order={3} fz="md" mb="sm">What the oven did</Title>
          <Code block mih="5em" c={log.length === 0 ? "dimmed" : undefined}>{log.length === 0 ? "Nothing yet." : log.join("\n")}</Code>
        </Box>

        <Divider my={48} />
        <Text c="dimmed" fz="sm" maw="70ch">
          Everything on this page is in the Correcto repo under <Code>examples/microwave/react</Code>. The framework is{" "}
          <Code>packages/correcto-ts</Code>; the same framework exists as a Swift package at the root and as <Code>rust/</Code>.
          The example is the microwave oven from Clarke, Grumberg and Peled, <i>Model Checking</i>, chapter 4.
        </Text>
      </Container>
    </>
  );
}
