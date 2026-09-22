import type { CoffeeState } from "./coffee";

// A schematic that reacts to the state. The lid swings, the tank drains, the
// pump lights while it runs, the cup fills during a brew. When the pump runs
// with the lid open, the pump goes alarm red: that is the one rule.

export function Machine({ state, brewMs }: { state: CoffeeState; brewMs: number }) {
  const brewing = state.phase.kind === "brewing";
  const lidOpen = state.lid === "open";
  const broken = state.pumpOn && lidOpen;
  const cups = 2;
  const levelH = (state.water / cups) * 56;
  const generation = state.phase.kind === "idle" ? 0 : state.phase.generation;

  return (
    <div className={`machine-svg${brewing ? " brewing" : ""}${broken ? " broken" : ""}`}>
      <svg viewBox="0 0 320 200" role="img" aria-label={`Coffee machine: ${describeAria(state)}`}>
        <rect x="90" y="40" width="200" height="150" rx="8" className="body" />

        <rect x="16" y="66" width="60" height="70" rx="4" className="tank" />
        <rect className="water-level" x="18" y={134 - levelH} width="56" height={levelH} />
        <text className="label" x="46" y="150" textAnchor="middle">
          tank · {state.water} of {cups}
        </text>
        <text className="label" x="46" y="164" textAnchor="middle">
          lid {lidOpen ? "open" : "closed"}
        </text>

        <g className={`lid${lidOpen ? " open" : ""}`}>
          <rect x="12" y="58" width="68" height="9" rx="2" className={`lid-plate${lidOpen ? " open" : ""}`} />
          <rect x="40" y="52" width="12" height="6" rx="1" className="lid-knob" />
        </g>

        <line x1="76" y1="110" x2="130" y2="110" className="pipe" />
        <circle className={`pump-body${state.pumpOn ? " on" : ""}${broken ? " alarm" : ""}`} cx="130" cy="110" r="18" />
        <text className="label" x="130" y="146" textAnchor="middle">
          pump {state.pumpOn ? "running" : "off"}
        </text>

        <rect x="170" y="70" width="90" height="48" rx="4" className={`heater${brewing ? " on" : ""}`} />
        <text className="label" x="215" y="98" textAnchor="middle">
          {brewing ? `brewing · ${brewMs / 1000}s` : "heater idle"}
        </text>
        <rect x="205" y="118" width="20" height="14" className="spout" />

        <g key={generation}>
          <rect x="196" y="140" width="38" height="38" rx="3" className="cup" />
          <rect className="cup-fill" x="198" y="176" width="34" height="0" />
        </g>
        <text className="label" x="215" y="192" textAnchor="middle">
          cup
        </text>
      </svg>
    </div>
  );
}

function describeAria(s: CoffeeState): string {
  return `${s.phase.kind}, lid ${s.lid}, ${s.water} cups of water, pump ${s.pumpOn ? "running" : "off"}`;
}
