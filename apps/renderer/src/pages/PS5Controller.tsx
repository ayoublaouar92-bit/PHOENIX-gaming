import { useEffect, useRef, useState } from "react";

const buttons = [
  { label: "Cross", bit: 0 },
  { label: "Circle", bit: 1 },
  { label: "Square", bit: 2 },
  { label: "Triangle", bit: 3 },
  { label: "Left", bit: 4 },
  { label: "Right", bit: 5 },
  { label: "Up", bit: 6 },
  { label: "Down", bit: 7 },
  { label: "L2", bit: 16 },
  { label: "R2", bit: 17 },
  { label: "L1", bit: 8 },
  { label: "R1", bit: 9 },
  { label: "L3", bit: 10 },
  { label: "R3", bit: 11 },
  { label: "Options", bit: 12 },
  { label: "Create", bit: 13 },
  { label: "Touchpad", bit: 14 },
  { label: "PS", bit: 15 },
];
type Input = { bit: number } | { stick: number; x: number; y: number };

type ControllerState = [number, number, number, number, number, number];

export function PS5Controller({ token }: { token: number }) {
  const held = useRef(new Map<number, Input>());
  const presses = useRef(new Map<number, { since: number; timer?: number }>());
  const axes = useRef([0, 0, 0, 0]);
  const [values, setValues] = useState<ControllerState>([0, 0, 0, 0, 0, 0]);
  const [error, setError] = useState("");

  function clearPress(id: number) {
    window.clearTimeout(presses.current.get(id)?.timer);
    presses.current.delete(id);
  }

  function publish() {
    const state: ControllerState = [0, 0, 0, 0, 0, 0];
    for (const input of held.current.values()) {
      if ("bit" in input) {
        if (input.bit < 16) state[0] |= 1 << input.bit;
        else state[1] |= 1 << (input.bit - 16);
      } else {
        state[2 + input.stick * 2] = input.x;
        state[3 + input.stick * 2] = input.y;
      }
    }
    setValues(state);
    void window.api.previewInput(token, ...state).catch((e) => setError(String(e.message || e)));
  }

  function release(id: number) {
    clearPress(id);
    if (held.current.delete(id)) publish();
  }

  function pressButton(id: number, bit: number) {
    if (presses.current.has(id)) {
      clearPress(id);
      if (held.current.delete(id)) publish();
    }
    presses.current.set(id, { since: performance.now() });
    held.current.set(id, { bit });
    publish();
  }

  function releaseButton(id: number) {
    const press = presses.current.get(id);
    if (!press) {
      release(id);
      return;
    }
    if (press.timer !== undefined) return;
    const delay = 65 - (performance.now() - press.since);
    if (delay <= 0) release(id);
    else press.timer = window.setTimeout(() => release(id), delay);
  }

  function setAxis(stick: number, axis: 0 | 1, value: number) {
    axes.current[stick * 2 + axis] = value;
    held.current.set(100 + stick, {
      stick,
      x: axes.current[stick * 2] ?? 0,
      y: axes.current[stick * 2 + 1] ?? 0,
    });
    publish();
  }

  useEffect(() => {
    const reset = () => {
      presses.current.forEach((_, id) => clearPress(id));
      held.current.clear();
      axes.current.fill(0);
      publish();
    };
    const visibility = () => {
      if (document.hidden) reset();
    };
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", visibility);
      presses.current.forEach((_, id) => clearPress(id));
      held.current.clear();
      void window.api.previewInput(token, 0, 0, 0, 0, 0, 0).catch(() => {});
    };
  }, [token]);

  return (
    <section className="ps5-controls">
      <h2>Virtual Controller</h2>
      <fieldset>
        <legend>Buttons</legend>
        {buttons.map(({ label, bit }) => (
          <button
            type="button"
            key={label}
            aria-pressed={Boolean(bit < 16 ? values[0] & (1 << bit) : values[1] & (1 << (bit - 16)))}
            aria-label={label}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              pressButton(event.pointerId, bit);
            }}
            onPointerUp={(event) => releaseButton(event.pointerId)}
            onLostPointerCapture={(event) => releaseButton(event.pointerId)}
            onPointerCancel={(event) => release(event.pointerId)}
            onKeyDown={(event) => {
              if ((event.key === " " || event.key === "Enter") && !event.repeat) {
                event.preventDefault();
                pressButton(-bit - 1, bit);
              }
            }}
            onKeyUp={() => releaseButton(-bit - 1)}
            onBlur={() => release(-bit - 1)}
          >
            {label}
          </button>
        ))}
      </fieldset>

      {["Left stick", "Right stick"].map((label, stick) => (
        <fieldset key={label}>
          <legend>{label}</legend>
          <label>
            Horizontal
            <input type="range" min={-32767} max={32767} value={axes.current[stick * 2]} onChange={(event) => setAxis(stick, 0, Number(event.target.value))} />
          </label>
          <label>
            Vertical
            <input type="range" min={-32767} max={32767} value={axes.current[stick * 2 + 1]} onChange={(event) => setAxis(stick, 1, Number(event.target.value))} />
          </label>
        </fieldset>
      ))}
      <p>Controller active</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
