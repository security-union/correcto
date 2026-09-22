import { useEffect, useState } from "react";
import type { MicrowaveEvent, MicrowaveState } from "./microwave";

// The oven you click. The door, the Start key and the Stop key send events;
// the magnetron glows while it's energized; the display counts the cook time
// down. When the magnetron is on with the door open, everything turns alarm
// red: that is the one rule.

export function OvenSchematic({
  state,
  cookMs,
  send,
  disabled = false,
}: {
  state: MicrowaveState;
  cookMs: number;
  send: (event: MicrowaveEvent) => void;
  disabled?: boolean;
}) {
  const open = state.door === "open";
  const on = state.magnetron;
  const cooking = state.phase === "cooking";
  const broken = on && open;
  const remaining = useCountdown(state.phase, cookMs);
  const display = state.phase === "error" ? "door" : clock(remaining);
  const click = (event: MicrowaveEvent) => () => { if (!disabled) send(event); };

  return (
    <div className={`oven${on ? " on" : ""}${broken ? " broken" : ""}${disabled ? " disabled" : ""}`}>
      <svg viewBox="0 0 320 200" role="group" aria-label={`Microwave: ${state.phase}, door ${state.door}, magnetron ${on ? "on" : "off"}`}>
        <rect x="20" y="30" width="280" height="140" rx="10" className="body" />
        {/* cavity and magnetron glow */}
        <rect x="36" y="46" width="180" height="108" rx="6" className="cavity" />
        <rect x="40" y="50" width="172" height="100" rx="4" className={`glow${on ? " on" : ""}${broken ? " alarm" : ""}`} />
        <text className="label cavity-label" x="126" y="104" textAnchor="middle">magnetron {on ? "ON" : "off"}</text>
        {/* door, hinged on the left; click to open or close */}
        <g className={`door${open ? " open" : ""}`} onClick={click({ type: open ? "closeDoor" : "openDoor" })} role="button" aria-label={open ? "Close door" : "Open door"}>
          <rect x="34" y="44" width="184" height="112" rx="6" className="door-frame" />
          <rect x="46" y="56" width="160" height="88" rx="4" className="door-glass" />
          <rect x="204" y="90" width="8" height="24" rx="2" className="handle" />
        </g>
        <text className="label" x="126" y="182" textAnchor="middle">door {state.door} · click the door</text>
        {/* control panel */}
        <rect x="228" y="46" width="60" height="30" rx="4" className="display" />
        <text className="digits" x="258" y="67" textAnchor="middle">{display}</text>
        <g onClick={click({ type: "pressStart" })} role="button" aria-label="Start">
          <rect x="228" y="86" width="60" height="22" rx="4" className={`key${cooking ? " lit" : ""}`} />
          <text className="label key-label" x="258" y="101" textAnchor="middle">start</text>
        </g>
        <g onClick={click({ type: "pressStop" })} role="button" aria-label="Stop">
          <rect x="228" y="114" width="60" height="22" rx="4" className="key" />
          <text className="label key-label" x="258" y="129" textAnchor="middle">stop</text>
        </g>
        <text className="label" x="258" y="160" textAnchor="middle">{state.phase}</text>
      </svg>
    </div>
  );
}

/**
 * Milliseconds left on the display. Counts down while cooking, holds while
 * paused, resets when idle. Presentation only; the model knows nothing of it.
 */
function useCountdown(phase: MicrowaveState["phase"], cookMs: number): number {
  const [remaining, setRemaining] = useState(cookMs);
  useEffect(() => {
    if (phase === "idle" || phase === "error") { setRemaining(cookMs); return; }
    if (phase !== "cooking") return; // paused: hold the value
    const from = remaining;
    const startedAt = Date.now();
    const id = window.setInterval(() => setRemaining(Math.max(0, from - (Date.now() - startedAt))), 100);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, cookMs]);
  return remaining;
}

function clock(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
