import { CodeHighlight } from "@mantine/code-highlight";
import { Alert, Anchor, Badge, Box, Button, Code, Container, Divider, Grid, Group, Paper, Stack, Text, Title } from "@mantine/core";
import { explore, type CheckResult } from "correcto";
import { useCallback, useState } from "react";
import { useStore } from "zustand";
import { OvenSchematic } from "./OvenSchematic";
import { buggyMicrowave, describe, environment, microwave, rules, transitionRules, type MicrowaveEvent, type MicrowaveState } from "./microwave";
import microwaveSource from "./microwave?raw";
import plainSource from "./plainStore?raw";
import { makeMicrowaveStore, type MicrowaveStore } from "./store";
import "./styles.css";

// Every code block on this page is cut from a file that runs on this page, between a
// `// ---- name` line and the next `// ---- end` (or `// ---- end name`, for a block inside
// another). Parts marked skip…endskip are shown as "// …".
const sliceOf = (source: string, name: string): string => {
  const found = source.match(new RegExp(`// ---- ${name}\\n([\\s\\S]*?)^[ \\t]*// ---- end(?: ${name})?$`, "m"));
  return found ? dedent(found[1].trimEnd()) : `// (${name} not found)`;
};
const dedent = (code: string): string => {
  const indents = code.split("\n").filter((line) => line.trim()).map((line) => line.match(/^[ \t]*/)![0].length);
  const common = Math.min(...indents);
  return code.split("\n").map((line) => line.slice(common)).join("\n");
};
const slice = (name: string) => sliceOf(microwaveSource, name);
const elide = (code: string): string =>
  code
    .replace(/^([ \t]*)\/\/ ---- skip\n[\s\S]*?^[ \t]*\/\/ ---- endskip(?:\n|$)/gm, "$1// …\n")
    .replace(/^[ \t]*\/\/ ---- .*(?:\n|$)/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const storeInYourApp = `import { create } from "zustand";
import { model } from "correcto/zustand";
import { microwave } from "./microwave";  // the logic, once
import { hardware } from "./hardware";    // the side effects, once

export const useMicrowave = create(model(microwave, undefined, hardware));

// in a component
const send = useMicrowave((store) => store.send);
<Button onClick={() => send({ type: "pressStart" })}>Start</Button>`;

const chapters = [
  { id: "case", n: 1, label: "The oven", title: "A microwave, straight out of the textbook" },
  { id: "usual", n: 2, label: "The usual way", title: "How everyone fixes it, and why that's the bug" },
  { id: "model", n: 3, label: "Model first", title: "One function, one rule, every order" },
  { id: "wire", n: 4, label: "Wire it up", title: "Same Zustand store, model installed" },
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
function Listing({ title, file, code, language = "tsx" }: { title: string; file: string; code: string; language?: string }) {
  return (
    <Paper withBorder radius="md" mb="md" style={{ overflow: "hidden", borderLeft: "4px solid var(--mantine-color-indigo-5)" }}>
      <Group justify="space-between" px="md" py={6} bg="var(--mantine-color-gray-0)" style={{ borderBottom: "1px solid var(--mantine-color-gray-3)" }}>
        <Text fz="sm" fw={600}>{title}</Text>
        <Code fz="xs" c="dimmed" bg="transparent">{file}</Code>
      </Group>
      <CodeHighlight code={elide(code)} language={language} radius={0} withCopyButton={false} defaultExpanded />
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
        {/* A hint for first-time visitors, hidden during a replay and while a result is on screen so it can't be misread as the trace. */}
        <Text fz="sm" c="dimmed">{busy || result ? "" : "Try it yourself: press start, open the door, press stop."}</Text>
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
            Nobody writes Mealy state machines in their apps. They should. Every app already is one, it's just spread across a
            store, some hooks and a timer, held together by whatever the last person remembered to check. Write it down as one
            pure function and it becomes math. Math has proofs.
          </Text>
          <Text fz="lg" c="dimmed" mb="lg">
            Five minutes, on the textbook microwave. The oven on the right is live, and every code block runs on this page.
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
              The example I give people is the one from Clarke, Grumberg and Peled's <i>Model Checking</i>, chapter 4. A
              microwave. One rule everybody already trusts with their hand: door open, magnetron off.
            </Text>
            <Text mb="md">
              The oven has Start, Stop, a door and a cook timer. That's four events from a person and one from a clock, and
              the store sees them one at a time in whatever order they show up. Three events have six orders. Six have seven
              hundred and twenty. Nobody tests seven hundred and twenty orders.
            </Text>
            <Text>
              The door is the interesting one. It's not a button in the UI, it's the physical world, and the physical world
              opens it one tick after Start.
            </Text>
          </Box>
        </Chapter>

        <Chapter id="usual">
          <Box maw="70ch">
            <Text mb="md">
              Here's the oven as a plain Zustand store, the shape most React projects start with. Actions set fields and poke
              hardware inline. The whole thing is fifty lines and I'll spare you most of them. This is the line that matters:
            </Text>
            <Listing title="The door handler, first draft" file="plainStore.ts" code={sliceOf(plainSource, "plainDoor")} />
            <Text mb="md">
              Open the door mid-cook and the magnetron stays on, because this only sets the door. The code that cuts the
              magnetron hangs off Stop and off the timer, not off the door. The tests are green, because none of them opens
              the door while cooking.
            </Text>
            <Text mb="md">So someone adds the fix everybody adds:</Text>
            <Listing title="The door handler, after the bug report" file="plainStore.ts" code={sliceOf(plainSource, "patchedDoor")} />
            <Text mb="md">
              It works. Look at what it encodes, though. The rule now lives in one engineer's memory. Every action that touches
              the magnetron has to remember the door. The timer callback has to remember the door. Whoever adds Defrost next
              year has to know the rule exists. This is one place where someone remembered, and the tests check exactly the
              orders someone thought of.
            </Text>
            <Text>The stuck magnetron was the symptom. The missing rule is the bug.</Text>
          </Box>
        </Chapter>

        <Grid gap={40} mt={0}>
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Stack gap={0}>
              <Chapter id="model">
                <Text mb="md">
                  Same oven, one function. State and an event go in, the next state and a list of effects come out. Effects
                  are data, like <Code>{"{ type: \"magnetron\", on: false }"}</Code>. Nothing inside the function touches
                  hardware. The whole model is a hundred lines in <Code>microwave.ts</Code>; here's the door case, written the way the plain store had it,
                  magnetron forgotten, so the checker has something to find:
                </Text>
                <Listing title="The door case in the step function" file="microwave.ts" code={slice("stepDoor") + "\n\n" + slice("doorBuggy")} />
                <Text mb="md">
                  Now the rule. Not a test that runs one order, a sentence about every state the oven can ever be in. Rules see
                  the whole world, every machine plus its timers; with one machine, <Code>the(world)</Code> is its state.
                  Correcto calls this a rule. A formal methods person calls it an invariant. Same thing.
                </Text>
                <Listing title="The rule" file="microwave.ts" code={slice("rules")} />
                <Text mb="md">
                  Last, the environment: what the world is allowed to do to the oven and how often. Press Start twice, open and
                  close the door twice, press Stop once, and the timer fires whenever it's armed. That's the domain. The
                  checker tries every order of those, breadth first, so the first rule it breaks comes with the shortest path.
                </Text>
                <Box hiddenFrom="md" mb="md">{ovenPanel("oven")}</Box>
                <Text mb="md">
                  The oven beside this text is running that model, bug included. Play with it, it works. Then press the button.
                </Text>
                <Button size="md" loading={busy && hasBug} onClick={() => check(true)} mb="md">Find the bug</Button>
                <Text mb="md">
                  Two moves: press Start, open the door. The oven replays them and stops there. Nobody told Correcto which order
                  to try. It had the rule and the domain, nothing else.
                </Text>
                <Listing title="What Correcto printed" file="checker output" language="plaintext" code={result?.forBuggy ? result.report.text : "Press Find the bug."} />
                <Text mb="md">
                  In a project that same call sits in a Vitest file against the same model object the store uses. Here it ran
                  in your browser.
                </Text>
                <Title order={3} fz="lg" mt="xl" mb="sm">The fix, and the proof</Title>
                <Text mb="md">
                  The fix is the missing output. Opening the door mid-cook pauses: magnetron off, countdown held. One function
                  changes and nothing else does.
                </Text>
                <Listing title="The door opens while cooking, fixed" file="microwave.ts" code={slice("doorFixed")} />
                <Button size="md" color="green" loading={busy && !hasBug} onClick={() => check(false)} mb="md">Check the fixed version</Button>
                <Text mb="md">
                  Thirty-eight states this time, pause and resume included, and every one keeps the rule. The badge flips to
                  verified. Until that check passed, the honest word was fixed.
                </Text>
                <Alert variant="light" color="indigo" radius="md" mb="md">
                  <Text fw={500} mb={4}>Nobody wrote a test called "door opens while cooking".</Text>
                  <Text>
                    A passing test says one order is fine. A passing check says no order in the domain breaks the rule. Types
                    don't catch this one either; the bug is a missing transition, and no type says "opening the door must
                    change the phase". Types for the shapes, the checker for the transitions.
                  </Text>
                </Alert>
                <Text c="dimmed" fz="sm">
                  Why Mealy, for the people who want the name: outputs sit on the transitions, which is where "cut the magnetron
                  now" belongs. Moore machines put outputs on states, which is where a screen belongs. One function gives you
                  both: the next state is what React renders, the effect list is what the hardware does.
                </Text>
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
              The verified function is the one that ships. Zustand stays Zustand, selectors and devtools and all. Correcto is one
              middleware in place of the object literal, and <Code>send</Code> replaces the actions. Every effect the function
              returns goes to one hardware function, which is where the real <Code>setTimeout</Code> and the real relay live.
            </Text>
            <Listing title="Your store, with the model installed" file="store.ts" code={storeInYourApp} />
            <Listing title="Install and check" file="terminal" language="bash" code={"npm install correcto zustand\nnpx vitest"} />
            <Text mb="md">
              Write the function, write the rule, run the check. A pass is a proof about the model you wrote. A failure is the
              shortest event sequence that breaks your rule, replayed.
            </Text>
            <Text c="dimmed">
              The honest part. Correcto proves safety only: nothing bad happens, not that the food gets hot. The domain is
              bounded by budgets, or the search never ends. The checker's engine is Rust compiled to wasm and ships inside the
              package. The same framework exists for Swift and Rust.
            </Text>
          </Box>
        </Chapter>

        <Box mt={56}>
          <Title order={3} fz="md" mb="sm">What the oven did</Title>
          <Code block mih="5em" c={log.length === 0 ? "dimmed" : undefined}>{log.length === 0 ? "Nothing yet." : log.join("\n")}</Code>
        </Box>

        <Divider my={48} />
        <Text c="dimmed" fz="sm" maw="70ch">
          Everything on this page is in the Correcto repo under <Code>examples/microwave/react</Code>: the model in{" "}
          <Code>microwave.ts</Code>, the plain store in <Code>plainStore.ts</Code>, the hardware in <Code>hardware.ts</Code>.
          The framework is <Code>typescript/</Code>, with the same framework as <Code>swift/</Code> and <Code>rust/</Code>.
          The example is the microwave oven from Clarke, Grumberg and Peled, <i>Model Checking</i>, chapter 4.
        </Text>
      </Container>
    </>
  );
}
