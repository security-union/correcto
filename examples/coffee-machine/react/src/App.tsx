import { CodeHighlight } from "@mantine/code-highlight";
import { Alert, Anchor, Badge, Box, Button, Code, Container, Divider, Grid, Group, List, Paper, Stack, Table, Text, Title } from "@mantine/core";
import { explore, type CheckResult } from "correcto";
import { useCallback, useState } from "react";
import { useStore } from "zustand";
import { buggyCoffee, coffee, describe, environment, rules, transitionRules, type CoffeeEvent, type CoffeeState } from "./coffee";
import coffeeSource from "./coffee?raw";
import hardwareSource from "./hardware?raw";
import { Machine } from "./Machine";
import plainSource from "./plainStore?raw";
import { makeCoffeeStore, type CoffeeStore } from "./store";
import storeSource from "./store?raw";
import "./styles.css";

// The code on this page is the code that runs: slices of coffee.ts, cut at its `// ---- name` markers.
const sliceOf = (source: string, name: string): string => {
  const m = source.match(new RegExp(`// ---- ${name}\\n([\\s\\S]*?)^[ \\t]*// ---- end$`, "m"));
  return m ? m[1].trimEnd() : `// (${name} not found)`;
};
const slice = (name: string) => sliceOf(coffeeSource, name);
// Parts marked `// ---- skip … // ---- endskip` in the source are shown as "// …": still the real
// code, just not all of it on the page.
const elide = (code: string): string =>
  code
    .replace(/^([ \t]*)\/\/ ---- skip\n[\s\S]*?^[ \t]*\/\/ ---- endskip(?:\n|$)/gm, "$1// …\n")
    .replace(/^[ \t]*\/\/ ---- .*(?:\n|$)/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const yourTests = `test("brew() turns the pump on")             // passes
test("the timer turns the pump off")         // passes
test("openLid() when idle changes nothing")  // passes`;

const storeAfter = `import { create } from "zustand";
import { model } from "correcto/zustand";
import { coffee } from "./coffee";      // the logic, once
import { hardware } from "./hardware";  // the side effects, once

export const useCoffee = create(model(coffee, { water: 2 }, hardware));

// in a component
const water = useCoffee((store) => store.water);
const send  = useCoffee((store) => store.send);
<Button onClick={() => send({ type: "pressBrew" })}>
  Brew
</Button>`;

const testFile = `import { explore } from "correcto";
import { buggyCoffee, environment, rules, transitionRules, describe } from "./coffee";

const result = await explore(buggyCoffee, {
  machines: { machine: buggyCoffee.initial({ water: 1 }) },
  environment, rules, transitionRules, describe,
});
result.worlds_explored;   // 15
result.invariant;         // "the pump never runs with the lid open"
result.steps;             // [{ label: "press brew", event: {…}, after: {…} }, { label: "lid opens", … }]`;

const chapters = [
  { id: "why", n: 1, label: "Why", title: "The bug you can't reproduce" },
  { id: "problem", n: 2, label: "The problem", title: "Why your tests can't catch it" },
  { id: "correcto", n: 3, label: "The idea", title: "Model first: what Correcto is" },
  { id: "see-it", n: 4, label: "See it", title: "Find the bug" },
  { id: "fix", n: 5, label: "The fix", title: "The fix, and the proof" },
  { id: "how", n: 6, label: "Your store", title: "Your Zustand store, before and after" },
  { id: "try", n: 7, label: "Try it", title: "Try it, and what it costs" },
];

function Chapter({ id, children }: { id: string; children: React.ReactNode }) {
  const c = chapters.find((x) => x.id === id)!;
  return (
    <Box component="section" id={c.id} mt={72} style={{ scrollMarginTop: 72 }}>
      <Text fz="sm" fw={600} c="indigo.7" mb={4}>{c.n}. {c.label}</Text>
      <Title order={2} mb="md">{c.title}</Title>
      {children}
    </Box>
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

export function App() {
  const [log, setLog] = useState<string[]>([]);
  const append = useCallback((line: string) => setLog((l) => [...l, line]), []);
  const make = useCallback(
    (buggy: boolean) => {
      setLog([]);
      return { buggy, ...makeCoffeeStore({
        buggy,
        log: append,
        onTransition: (change) => append(`  ${eventName(change.event)}  ${change.ignored ? "ignored" : "→  " + describe(change.after)}`),
      }) };
    },
    [append],
  );
  const [bundle, setBundle] = useState(() => make(true));
  const state = useStore(bundle.store as CoffeeStore);
  const [result, setResult] = useState<{ forBuggy: boolean; r: CheckResult<CoffeeState, CoffeeEvent> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [replay, setReplay] = useState<{ step: number; total: number; label: string } | null>(null);

  const check = async (buggy: boolean) => {
    if (busy) return;
    setBusy(true);
    setResult(null);
    const fresh = make(buggy);
    setBundle(fresh);
    document.getElementById("machine")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    const model = buggy ? buggyCoffee : coffee;
    const r = await explore(model, { machines: { machine: model.initial({ water: 1 }) }, environment, rules, transitionRules, describe });
    for (let i = 0; i < r.steps.length; i++) {
      const step = r.steps[i];
      setReplay({ step: i + 1, total: r.steps.length, label: step.label });
      await sleep(1100);
      if (step.event) fresh.store.getState().send(step.event);
    }
    if (r.invariant) {
      await sleep(400);
      fresh.hardware.pause();
      append("  paused here so you can look; press any button to continue");
    }
    setReplay(null);
    setResult({ forBuggy: buggy, r });
    setBusy(false);
  };

  const hasBug = bundle.buggy;
  const idle = state.phase.kind === "idle";
  const lidOpen = state.lid === "open";
  const broken = state.pumpOn && lidOpen;
  const verified = !hasBug && result && !result.forBuggy && !result.r.invariant && result.r.exhaustive;
  const badge = hasBug
    ? { color: "red", text: "has a bug" }
    : verified ? { color: "green", text: `verified · ${result!.r.worlds_explored} states` } : { color: "gray", text: "fixed, not yet checked" };
  const send = state.send;

  const machinePanel = (
    <Paper withBorder radius="lg" p="lg" id="machine" aria-live="polite">
      <Group justify="space-between" mb="xs" mih={26}>
        <Badge color={badge.color} variant="light">{badge.text}</Badge>
        {replay && <Text fz="xs" ff="monospace" c="dimmed">move {replay.step} of {replay.total}: {replay.label}</Text>}
      </Group>
      <Machine state={state} brewMs={3000} />
      <Code block mt="sm">{describe(state)}</Code>
      <Alert mt="xs" color={broken ? "red" : "green"} variant="light" py="xs">
        {broken ? "Rule broken: the pump is running with the lid open." : "Rule holds: pump off, or lid closed."}
      </Alert>
      {result && !busy && (
        <Text mt="sm" fw={500}>
          {result.r.invariant
            ? `Correcto explored ${result.r.worlds_explored} states and broke the rule in ${result.r.steps.length} moves. Shortest path there is.`
            : `Correcto explored ${result.r.worlds_explored} states. Every one of them keeps the rule.`}
        </Text>
      )}
      <Group mt="md" gap="xs">
        <Button color="dark" disabled={busy || !idle || lidOpen || state.water === 0} onClick={() => send({ type: "pressBrew" })}>Brew</Button>
        <Button color="dark" disabled={busy} onClick={() => send({ type: lidOpen ? "lidClosed" : "lidOpened" })}>{lidOpen ? "Close lid" : "Open lid"}</Button>
        <Button color="dark" disabled={busy || !idle || !lidOpen} onClick={() => send({ type: "refilled" })}>Refill</Button>
        <Button variant="default" disabled={busy} onClick={() => setBundle(make(hasBug))}>Reset</Button>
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
              {chapters.map((c) => <Anchor key={c.id} href={`#${c.id}`} fz="sm" c="dimmed" underline="never">{c.n}. {c.label}</Anchor>)}
            </Group>
          </Group>
        </Container>
      </Box>

      <Container size="lg" py={40}>
        <Box maw="70ch">
          <Title order={1} fz={{ base: 32, md: 42 }} lh={1.15} mb="sm">
            Correcto is a framework for building software model first: write the model, prove its rules, then build the app on it.
          </Title>
          <Text fz="lg" c="dimmed" mb="lg">
            The model is the state, the events that can arrive, the effects it may ask for, and the rules that must always hold.
            Correcto checks that model against every order of events, and your Zustand store runs the very same function. This
            is a five-minute tutorial for React engineers: a bug you've shipped, why your tests miss it, and what changes when the
            model comes first. Every code block on this page is code that runs on this page.
          </Text>
          <Group gap="sm">
            <Button component="a" href="#see-it">Jump to the demo</Button>
            <Button component="a" href="#try" variant="default">How to try it</Button>
          </Group>
        </Box>

        <Chapter id="why">
          <Box maw="70ch">
            <Text fz="lg" mb="md">
              A support ticket says the coffee machine kept pumping water with the lid open. You open the app. You press brew, you
              open the lid, the pump stops. Works fine. You mark the ticket "cannot reproduce," and it comes back the next week from
              a different device.
            </Text>
            <Text mb="md">
              The bug is real. It happens when the events land in an order you never tried by hand: the lid opens in the window after
              the brew starts and before the timer fires.
            </Text>
            <Text mb="lg">
              What the timer is for: a brew takes three seconds. The machine doesn't watch the cup fill. When you press brew it turns
              the pump on and starts a three-second timer, and when the timer fires the brew is done: pump off, one cup less in the
              tank. That timer is the only thing in this machine that happens later, on its own, after the code that started it has
              returned. Which is exactly where the bug lives. Here is the machine as a Zustand store, the way most of us would write it.
            </Text>
            <Listing title="The store, the way you'd write it" file="plainStore.ts" code={sliceOf(plainSource, "plain")} />
            <Text mb="sm">The tests you'd write for it all pass:</Text>
            <Listing title="The tests you'd write" file="your test file" code={yourTests} />
            <Text>
              Look at <Code>openLid</Code>. It sets the lid and nothing else. If a brew is running, <Code>phase</Code> stays{" "}
              <Code>brewing</Code>, the timer keeps counting, the pump stays on. The tests don't notice because none of them opens the
              lid during a brew. Also notice where the logic lives: in four actions, each doing its own <Code>set</Code> and its own
              side effects. There is no one place that says what the machine may do.
            </Text>
          </Box>
        </Chapter>

        <Chapter id="problem">
          <Box maw="70ch">
            <Text mb="md">
              Two things produce events here and they don't coordinate: the person, and the timer. The person can press brew and
              open the lid. The timer fires three seconds after a brew starts. The reducer sees those events one at a time, in
              whatever order they land.
            </Text>
            <Text mb="md">
              A test fixes one order. Brew, then done: fine. Three events have six orders. Six events have seven hundred and twenty.
              Add "the person presses brew twice" and "the timer fires late" and nobody is enumerating that by hand. You wrote three
              tests, for the three orders you thought of. The bug is in one you didn't.
            </Text>
            <Text>
              That's the whole problem. Not that you were careless; the code above is what a good engineer writes on a normal day.
              It's that a test can only ever prove the one order you tried.
            </Text>
          </Box>
        </Chapter>

        <Chapter id="correcto">
          <Box maw="70ch">
            <Text mb="md">
              The usual order is screens first, effects wherever they fit, and state that grows a flag at a time until nobody can say
              what it means. Model first turns that around. Before any screen, you write the model: the state, the events that can
              arrive, the effects the logic may ask for as data, and the rules that must always hold. Correcto is the framework for
              doing that in one place and keeping it true: the reducer above is the model, the store runs it, and a checker proves the
              rules. Screens come last and only send events, so they can't break a rule.
            </Text>
            <Text mb="md">
              Here is the same coffee machine as a model. The state is the same. The four actions became four events. The bodies of
              the actions became one function, <Code>step</Code>, and the side effects the actions used to perform became values it
              returns. The timer is the clearest case: instead of calling <Code>setTimeout</Code>, <Code>step</Code> returns{" "}
              <Code>armBrewTimer</Code> as an effect, something outside starts the real timer, and when it fires it comes back as a{" "}
              <Code>brewTimer</Code> event that <Code>step</Code> handles like any other. The number it carries, the generation, says
              which brew it belongs to, so a timer left over from an abandoned brew can't finish the next one.
            </Text>
            <Listing title="The model's state, events and effects" file="coffee.ts" code={slice("types")} />
            <Listing title="The model: one function" file="coffee.ts" code={slice("step")} />
            <Text mb="md">The lid case, still with the bug from the plain store, so we can find it in a minute:</Text>
            <Listing title="The lid case, with the bug" file="coffee.ts" code={slice("lidBuggy")} />
            <Text mb="md">A rule is a sentence about every state the machine can ever be in, not a test:</Text>
            <Listing title="The rules" file="coffee.ts" code={slice("rules")} />
            <Text mb="md">And you tell the checker what can happen, and how often:</Text>
            <Listing title="The environment: what can happen" file="coffee.ts" code={slice("environment")} />
            <Text>
              Correcto's checker tries every order those can happen in, breadth-first, and stops at the first state that breaks a
              rule, so the path it hands you is the shortest one that exists. When nothing breaks, it tells you how many states it
              covered, and that's a proof, not a hope.
            </Text>
          </Box>
        </Chapter>

        <Grid gap={40} mt={0}>
          <Grid.Col span={{ base: 12, md: 7 }}>
            <Stack gap={0}>
              <Chapter id="see-it">
                <Text mb="md">
                  The machine on the right is the model from chapter 3, with the bug, in a Zustand store. Press Brew, let it finish,
                  open the lid while idle. Everything works and the banner says the rule holds. That's the state your tests left it in.
                </Text>
                <Box hiddenFrom="md" mb="md">{machinePanel}</Box>
                <Text mb="md">Now let Correcto look for the bug, and watch the machine act out what it finds.</Text>
                <Button size="md" loading={busy && hasBug} onClick={() => check(true)} mb="md">Find the bug</Button>
                <Text mb="md">
                  Two moves. Press brew, open the lid. The pump is running with the lid open, and the machine stays there so you can
                  look at it. Nobody told Correcto which order to try; it had the rules and the budget above.
                </Text>
                <Listing title="What Correcto printed" file="checker output" language="plaintext" code={result?.forBuggy ? result.r.text : "Press Find the bug."} />
                <Title order={3} fz="md" mt="lg" mb="xs">Where that ran</Title>
                <Text mb="md">
                  In your test file, against the same model object the store uses. <Code>explore</Code> hands your{" "}
                  <Code>step</Code>, rules and environment to Correcto's engine, which runs the search and calls back into your
                  functions for every step. The engine is compiled to WebAssembly and ships inside the npm package; you never see it.
                  It ran here in the browser just now, and it runs the same way in Vitest:
                </Text>
                <Listing title="The test that ran it" file="coffee.test.ts" code={testFile} />
                <Title order={3} fz="md" mt="lg" mb="xs">When Correcto runs</Title>
                <Table withTableBorder withColumnBorders fz="sm" mb="md">
                  <Table.Thead>
                    <Table.Tr><Table.Th>When</Table.Th><Table.Th>What runs</Table.Th><Table.Th>Where</Table.Th></Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    <Table.Tr>
                      <Table.Td>Test time: <Code>npx vitest</Code>, CI</Table.Td>
                      <Table.Td>
                        <Code>explore</Code>: the breadth-first search over every order of events, and the shortest
                        counterexample when a rule fails
                      </Table.Td>
                      <Table.Td>The engine, inside the npm package</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Td>Run time</Table.Td>
                      <Table.Td>The middleware: <Code>step</Code> on every <Code>send</Code>, effects to hardware. No search.</Table.Td>
                      <Table.Td>Your app, in the store</Table.Td>
                    </Table.Tr>
                    <Table.Tr>
                      <Table.Td>Boot or build</Table.Td>
                      <Table.Td>Nothing. No code generation, no compiled model. <Code>step</Code> is an import.</Table.Td>
                      <Table.Td>Nowhere</Table.Td>
                    </Table.Tr>
                  </Table.Tbody>
                </Table>
                <Text c="dimmed" fz="sm">
                  The shortest path isn't a separate pass. The search is breadth-first, so the first failing state it reaches is
                  the one fewest moves away; the path is read back once, at that moment, and only inside <Code>explore</Code>.
                  This page calls <Code>explore</Code> in the browser for the demo. Your app never does.
                </Text>
              </Chapter>

              <Chapter id="fix">
                <Text mb="md">
                  The fix is the case the reducer was missing. When the lid opens mid-brew, stop the brew: idle, pump off, timer
                  cancelled. Those last two are effects the model returns; the hardware performs them.
                </Text>
                <Grid gap="md" mb="md">
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <Listing title="Before: the lid case" file="coffee.ts" code={slice("lidBuggy")} small />
                  </Grid.Col>
                  <Grid.Col span={{ base: 12, sm: 6 }}>
                    <Listing title="After: the lid case" file="coffee.ts" code={slice("lidFixed")} small />
                  </Grid.Col>
                </Grid>
                <Text mb="md">
                  Notice the generation counter in <Code>brewTimer</Code>: every brew gets a number and a timer carrying an old one is
                  ignored, so a slow timer from brew one can't end brew two. Same idea throughout: the state knows everything the
                  logic needs, and nothing is decided inside an effect.
                </Text>
                <Text mb="md">Now run Correcto on the fixed version.</Text>
                <Button size="md" color="green" loading={busy && !hasBug} onClick={() => check(false)} mb="md">Check the fixed version</Button>
                <Text mb="md">
                  Sixty states this time, because brews can now finish and the tank can run dry, and every one of them keeps the rules.
                  The budget was fully explored. The badge on the machine says "verified" because that is now a fact, not an adjective.
                </Text>
                <Alert variant="light" color="indigo" radius="md">
                  <Text fw={500} mb={4}>Notice what nobody wrote: a test called "lid opens during brew."</Text>
                  <Text>
                    You wrote the rule, and Correcto checked it against all sixty states this machine can reach. A passing test tells
                    you the one order you tried is fine. This tells you there is no order that isn't.
                  </Text>
                </Alert>
              </Chapter>
            </Stack>
          </Grid.Col>
          <Grid.Col span={{ base: 12, md: 5 }} visibleFrom="md">
            <Box style={{ position: "sticky", top: 72 }} mt={72}>{machinePanel}</Box>
          </Grid.Col>
        </Grid>

        <Chapter id="how">
          <Box maw="70ch">
            <Text mb="md">
              This is the whole change to your store. Zustand stays Zustand: <Code>create</Code>, selectors, devtools, persist,
              React Native, all unchanged. Correcto is one middleware, <Code>model(...)</Code>, that replaces the object literal you
              used to write.
            </Text>
          </Box>
          <Grid gap="md" mb="md">
            <Grid.Col span={{ base: 12, md: 6 }}>
              <Listing title="Before: the plain store" file="plainStore.ts" code={sliceOf(plainSource, "plain")} small />
            </Grid.Col>
            <Grid.Col span={{ base: 12, md: 6 }}>
              <Listing title="After: the same store, with Correcto installed" file="store.ts" code={storeAfter} small />
            </Grid.Col>
          </Grid>
          <Box maw="70ch">
            <Text mb="sm">What moved where:</Text>
            <Table withTableBorder withColumnBorders mb="md" fz="sm">
              <Table.Thead>
                <Table.Tr><Table.Th>In the plain store</Table.Th><Table.Th>With Correcto</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                <Table.Tr><Table.Td>Four actions: <Code>brew</Code>, <Code>openLid</Code>, <Code>closeLid</Code>, <Code>refill</Code></Table.Td><Table.Td>Four events, and one <Code>send</Code></Table.Td></Table.Tr>
                <Table.Tr><Table.Td>The body of each action, with its own <Code>set(...)</Code> calls</Table.Td><Table.Td>One function, <Code>step(state, event)</Code>, that returns the next state</Table.Td></Table.Tr>
                <Table.Tr><Table.Td><Code>pump.on()</Code> and <Code>setTimeout</Code> inside the actions</Table.Td><Table.Td>Effects returned as data; one <Code>hardware</Code> function performs them</Table.Td></Table.Tr>
                <Table.Tr><Table.Td>The timer's callback calling <Code>set</Code> directly</Table.Td><Table.Td>The timer sends a <Code>brewTimer</Code> event; <Code>step</Code> decides what it means</Table.Td></Table.Tr>
                <Table.Tr><Table.Td>Tests for the orders you thought of</Table.Td><Table.Td>Rules, checked against every order by <Code>explore</Code></Table.Td></Table.Tr>
                <Table.Tr><Table.Td>Anything can <Code>setState</Code> anything</Table.Td><Table.Td>Model fields change only through <Code>send</Code>; in development, anything else throws</Table.Td></Table.Tr>
              </Table.Tbody>
            </Table>
            <Text mb="md">
              What the middleware does on <Code>send</Code>: run <Code>step</Code>, write the next state under the event's name so
              devtools shows it, hand each returned effect to your hardware function, in FIFO order. That's all. This page's store is
              exactly that, with a switch between the buggy and fixed models for the tutorial:
            </Text>
            <Listing title="This page's store" file="store.ts" code={sliceOf(storeSource, "store")} />
            <Text mb="md">
              And the hardware function, the only code that performs anything. Here the pump is a log line and the timer is{" "}
              <Code>setTimeout</Code>. It's the same <Code>setTimeout</Code> the plain store had; it just lives in one place now and
              reports back by sending an event.
            </Text>
            <Listing title="The hardware function" file="hardware.ts" code={sliceOf(hardwareSource, "hardware")} />
          </Box>
        </Chapter>

        <Chapter id="try">
          <Box maw="70ch">
            <List type="ordered" spacing="sm" mb="lg">
              <List.Item><Text span fw={600}>Take a store you have.</Text> Turn each action into an event type. Move the action bodies into one <Code>step(state, event)</Code> that returns the next state.</List.Item>
              <List.Item><Text span fw={600}>Pull the side effects out.</Text> Wherever an action called a device or <Code>setTimeout</Code>, return an effect instead, and perform it in one <Code>hardware</Code> function that reports back with <Code>send</Code>.</List.Item>
              <List.Item><Text span fw={600}>Install it.</Text> <Code>create(model(yourModel, params, hardware))</Code>. Components keep their selectors; <Code>send</Code> replaces the actions.</List.Item>
              <List.Item><Text span fw={600}>Write the rules and check them.</Text> What must never be true, what can happen and how often, then <Code>explore</Code> in Vitest. A failure prints the trace you saw in chapter 4.</List.Item>
            </List>
            <Listing title="Install and check" file="terminal" language="bash" code={"npm install correcto zustand\nnpx vitest"} />
            <Text mb="md">
              The honest part. The model is TypeScript and stays TypeScript; the checker's engine is Rust compiled to WebAssembly,
              shipped in the package, and you never build or read it. Correcto proves safety only: nothing bad happens, not that the
              brew eventually finishes. You bound the search with budgets, or it doesn't end. And the same framework exists for Swift
              and Rust today; Python and Kotlin are next.
            </Text>
            <Text>
              To change this page: edit <Code>examples/coffee-machine/react/src/coffee.ts</Code>, run <Code>npx vitest</Code>, and watch
              Correcto tell you exactly which order you just broke.
            </Text>
          </Box>
        </Chapter>

        <Box mt={56}>
          <Title order={3} fz="md" mb="sm">What the machine did</Title>
          <Code block mih="5em" c={log.length === 0 ? "dimmed" : undefined}>{log.length === 0 ? "Nothing yet." : log.join("\n")}</Code>
        </Box>

        <Divider my={48} />
        <Text c="dimmed" fz="sm" maw="70ch">
          Everything on this page is in the Correcto repo under <Code>examples/coffee-machine/react</Code>. The framework is{" "}
          <Code>packages/correcto-ts</Code>; the same framework exists as a Swift package at the root and as <Code>rust/</Code>.
        </Text>
      </Container>
    </>
  );
}

function eventName(event: CoffeeEvent): string {
  return event.type === "brewTimer" ? `brewTimer(generation: ${event.generation})` : event.type;
}
