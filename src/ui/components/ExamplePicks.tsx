import './examplePicks.css';

/** General examples to tap and add (CS-520). Hides any the player already has, and itself when none are left. */
export function ExamplePicks({ names, taken, onPick }: { names: readonly string[]; taken: readonly string[]; onPick: (name: string) => void }) {
  const have = new Set(taken.map((t) => t.trim().toLowerCase()));
  const left = names.filter((n) => !have.has(n.toLowerCase()));
  if (!left.length) return null;
  return (
    <div className="cs-example-picks" role="group" aria-label="Examples to add">
      <span aria-hidden="true">Tap to add</span>
      {left.map((name) => (
        <button key={name} type="button" className="cs-btn" aria-label={`Add ${name}`} onClick={() => onPick(name)}>{name}</button>
      ))}
    </div>
  );
}
