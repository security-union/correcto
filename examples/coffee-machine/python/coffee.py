#!/usr/bin/env python3
"""The coffee machine, in Python, on Correcto's generic FFI surface.

The logic is the Rust model registered under the name "coffee-machine"; this
file is the pump (a print), the timer (threading.Timer), and a keyboard loop.
State, events and effects cross the boundary as JSON.

    python3 coffee.py            # b brew, l lid, r refill, q quit
    python3 coffee.py --buggy    # drive the version with the bug
    python3 coffee.py --check    # run the checker on the buggy model
"""
import json
import os
import sys
import threading

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "bindings", "python"))
from correcto_ffi import EffectHandler, Machine, Observer, check_text, models  # noqa: E402

FIXED, BUGGY = "coffee-machine", "coffee-machine-buggy"


class SimulatedHardware(EffectHandler):
    """The host owns time. Arm on ArmBrewTimer, send BrewTimer when it fires."""

    def __init__(self, brew_seconds=3.0):
        self.brew_seconds = brew_seconds
        self.timer = None
        self.machine = None

    def perform(self, effect_json):
        effect = json.loads(effect_json)
        if effect == "CancelBrewTimer":
            if self.timer:
                self.timer.cancel()
                self.timer = None
            print("  [hw] brew timer cancelled")
        elif "Pump" in effect:
            print(f"  [hw] pump {'ON' if effect['Pump']['on'] else 'off'}")
        elif "ArmBrewTimer" in effect:
            generation = effect["ArmBrewTimer"]["generation"]
            if self.timer:
                self.timer.cancel()
            fire = lambda: self.machine.send(json.dumps({"BrewTimer": {"generation": generation}}))
            self.timer = threading.Timer(self.brew_seconds, fire)
            self.timer.daemon = True
            self.timer.start()
            print(f"  [hw] brew timer armed: {self.brew_seconds}s, generation {generation}")


class Printer(Observer):
    def __init__(self):
        self.machine = None

    def on_transition(self, event_json, after_json, effects_json, ignored):
        event = json.loads(event_json)
        name = event[0].lower() + event[1:] if isinstance(event, str) else f"brewTimer(generation: {event['BrewTimer']['generation']})"
        print(f"  {name}  {'ignored' if ignored else '→  ' + self.machine.describe()}")


def main():
    model = BUGGY if "--buggy" in sys.argv or "--check" in sys.argv else FIXED
    if "--check" in sys.argv:
        print(check_text(model=model))
        return

    hardware, printer = SimulatedHardware(), Printer()
    machine = Machine(model=model, params_json=json.dumps({"water": 2}), handler=hardware, observer=printer)
    hardware.machine = printer.machine = machine

    print(f"coffee machine (python on correcto; models in this library: {', '.join(models())})")
    print(f"  running: {model}")
    print("  b  press brew      l  open / close the lid")
    print("  r  refill (lid must be open)      q  quit")
    print()
    print(f"  {machine.describe()}")

    for line in sys.stdin:
        key = line.strip().lower()
        if key == "b":
            machine.send(json.dumps("PressBrew"))
        elif key == "l":
            lid_open = json.loads(machine.state_json())["lid"] == "Open"
            machine.send(json.dumps("LidClosed" if lid_open else "LidOpened"))
        elif key == "r":
            machine.send(json.dumps("Refilled"))
        elif key == "q":
            return
        else:
            print("  b, l, r or q")


if __name__ == "__main__":
    main()
