import type { ClaimCheck, ClaimLabel, ParticipantResult } from "./types";

const labelText: Record<ClaimLabel, string> = {
  supported: "Supported",
  contradicted: "Contradicted",
  mixed: "Mixed",
  insufficient: "Insufficient evidence",
};

const labelClass: Record<ClaimLabel, string> = {
  supported: "border-olive-light bg-positive-bg text-olive-dark",
  contradicted: "border-danger-line bg-danger-bg text-danger",
  mixed: "border-caution-line bg-caution-bg text-caution",
  insufficient: "border-line bg-surface text-muted",
};

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

type ClaimListProps = {
  claims: ClaimCheck[];
  participants: ParticipantResult[];
};

function participantLabel(participants: ParticipantResult[], participantId: string): string {
  const match = participants.find((person) => person.participantId === participantId);
  if (!match) return "Unknown speaker";
  return match.isYou ? `${match.displayName} (you)` : match.displayName;
}

export function ClaimList({ claims, participants }: ClaimListProps) {
  if (claims.length === 0) {
    return (
      <section
        aria-labelledby="claims-heading"
        className="rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
      >
        <h2 id="claims-heading" className="font-display text-[18px] font-bold tracking-[-0.5px]">
          Claim checks
        </h2>
        <p className="mt-2 text-label leading-[1.7] text-muted">
          No factual claims were found in this debate, or claim verification was not available.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="claims-heading"
      className="rounded-[10px] border border-line bg-card p-5 sm:p-7.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="claims-heading" className="font-display text-[18px] font-bold tracking-[-0.5px]">
          Claim checks
        </h2>
        <p className="text-label text-muted">Separate from the debate score.</p>
      </div>

      <ul className="mt-5 grid gap-5">
        {claims.map((claim) => (
          <li key={claim.claimId} className="border-t border-line pt-5 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex rounded border px-2 py-1 text-meta font-bold ${labelClass[claim.label]}`}
              >
                {labelText[claim.label]}
              </span>
              <span className="text-label text-muted">
                {participantLabel(participants, claim.participantId)}
              </span>
            </div>

            <p className="mt-2 text-label leading-[1.7] wrap-break-word">"{claim.text}"</p>

            {claim.source ? (
              <p className="mt-2 text-label leading-[1.6] text-muted wrap-break-word">
                Source:{" "}
                <a
                  href={claim.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-bold text-ink underline underline-offset-2"
                >
                  {claim.source.title}
                </a>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                accessed{" "}
                <time dateTime={claim.source.accessedAt}>
                  {dateFormat.format(new Date(claim.source.accessedAt))}
                </time>
              </p>
            ) : (
              <p className="mt-2 text-label leading-[1.6] text-muted">
                Verification unavailable — no reliable source was found.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
