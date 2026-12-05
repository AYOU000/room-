import { scenarioLabel, scenarioOrder, type ScenarioKey } from "./sampleResults";

// Design-preview only: cycle every result state without a backend.
export function ScenarioSwitcher({
  value,
  onChange,
}: {
  value: ScenarioKey;
  onChange: (value: ScenarioKey) => void;
}) {
  return (
    <fieldset className="rounded-[9px] border border-dashed border-[#c9c9bd] px-4 pt-2 pb-3.5">
      <legend className="px-1.5 text-[9px] font-bold tracking-[1px] text-faint">
        SAMPLE DATA · PREVIEW STATE
      </legend>
      <div className="flex flex-wrap gap-2">
        {scenarioOrder.map((key) => (
          <label
            key={key}
            className="cursor-pointer rounded-full border border-line bg-card px-3 py-1.5 text-[11px] font-bold text-muted transition-colors has-checked:border-ink has-checked:bg-ink has-checked:text-white has-focus-visible:outline-3 has-focus-visible:outline-focus"
          >
            <input
              type="radio"
              name="result-scenario"
              value={key}
              checked={value === key}
              onChange={() => onChange(key)}
              className="sr-only"
            />
            {scenarioLabel[key]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
