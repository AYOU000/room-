import { useId, type ReactNode } from "react";

export type ConsentDetails = {
  topic: string;
  durationMinutes: number;
};

type ConsentPanelProps = {
  details: ConsentDetails;
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  disabled?: boolean;
};

type Item = { title: string; body: ReactNode };

function items(details: ConsentDetails): Item[] {
  return [
    {
      title: "Topic and length",
      body: (
        <>
          <span className="font-bold">"{details.topic}"</span> · {details.durationMinutes} minutes · both
          microphones open for the entire session.
        </>
      ),
    },
    {
      title: "AI limitations",
      body: "The AI feedback can be wrong. It is not proof of who is right. Use it as one opinion among many.",
    },
    {
      title: "Local transcript — temporary",
      body: "Your browser keeps the live transcript while the debate runs. It is cleared when the debate ends, you cancel, log out or switch accounts. If the browser is closed, the local copy is removed the next time this browser is online.",
    },
    {
      title: "External processing",
      body: "Speech is sent to an external speech-to-text service and an external large-language model for scoring and claim checks. Both services see the transcript during processing.",
    },
    {
      title: "Retained results",
      body: "The debate transcript is not stored on our servers. Derived results (four subscores, feedback text, claim-check labels) are kept in your private history.",
    },
  ];
}

export function ConsentPanel({ details, checked, onCheckedChange, disabled }: ConsentPanelProps) {
  const headingId = useId();
  const checkboxId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
    >
      <h2
        id={headingId}
        className="font-display text-[18px] font-bold tracking-[-0.5px]"
      >
        Before you mark yourself ready
      </h2>
      <p className="mt-1.5 text-label text-muted">
        Read these five points. Acknowledging them is required before the debate can start.
      </p>

      <ol className="mt-5 grid gap-4">
        {items(details).map((item, index) => (
          <li
            key={item.title}
            className="grid grid-cols-[32px_1fr] gap-3 border-t border-line pt-4 first:border-t-0 first:pt-0"
          >
            <span className="pt-0.5 text-label font-bold text-olive tabular-nums">
              {String(index + 1).padStart(2, "0")}
            </span>
            <div>
              <p className="text-label font-bold">{item.title}</p>
              <p className="mt-1 text-label leading-[1.7] text-muted wrap-break-word">{item.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <label
        htmlFor={checkboxId}
        className="mt-6 flex items-start gap-2.5 rounded-[7px] border border-line bg-surface p-3.5 text-label leading-[1.6]"
      >
        <input
          id={checkboxId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onCheckedChange(event.target.checked)}
          className="mt-0.5 size-5 shrink-0"
        />
        <span>
          I have reviewed the five points above and consent to the topic, the local transcript, the external
          processing and the retained results.
        </span>
      </label>
    </section>
  );
}
