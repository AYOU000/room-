import { Link } from "react-router";
import { Kicker } from "../components/Kicker";
import { useAuthSession } from "../lib/auth-session";

const principles = [
  { title: "Listen first.", body: "Understand the argument before challenging it." },
  { title: "Question clearly.", body: "Good questions move a conversation forward." },
  { title: "Disagree better.", body: "Challenge ideas, not the person sharing them." },
];

function Hero() {
  const session = useAuthSession();

  return (
    <section className="grid items-center gap-9.5 py-16.5 md:grid-cols-[1fr_0.85fr] sm:gap-8.75 sm:py-18.75 tab:grid-cols-[1.1fr_0.9fr] tab:gap-22.5 tab:pt-25 tab:pb-26">
      <div className="min-w-0 max-w-155">
        <Kicker>
          <span aria-hidden="true" className="h-0.5 w-5.75 bg-olive" />
          THE ART OF DISAGREEMENT
        </Kicker>

        <h1 className="mt-5.75 mb-5.5 font-display text-[clamp(40px,11vw,61px)] leading-[1.08] font-bold tracking-[-2.8px] sm:mt-7 sm:text-[clamp(42px,6vw,60px)] sm:tracking-[-3px] tab:text-[clamp(46px,5.5vw,72px)] tab:tracking-[-4.2px]">
          Good ideas
          <br />
          deserve a <span className="text-olive">challenge.</span>
        </h1>

        <p className="m-0 max-w-108.75 text-[15px] leading-[1.8] text-muted sm:text-base">
          A place to question assumptions, defend your reasoning, and understand another point of view. One
          conversation at a time.
        </p>

        <Link
          to={session ? "/lobby" : "/login"}
          className="mt-7.5 inline-flex min-w-45 items-center justify-between gap-8.75 rounded-lg bg-ink px-5 py-4 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-ink-hover"
        >
          Start a debate <span aria-hidden="true" className="text-accent">↓</span>
        </Link>

        <p className="mt-6.75 flex items-center gap-2.5 text-label text-muted sm:mt-9">
          <span aria-hidden="true" className="text-[17px] text-olive">✳</span>
          Better arguments. Better understanding.
        </p>
      </div>

      <aside
        aria-label="Room principles"
        className="min-w-0 rounded-xl border border-line bg-card px-5.5 pt-5.5 pb-5 shadow-panel sm:px-7.25 sm:pt-6.75"
      >
        <div className="flex items-center justify-between border-b border-line pb-5.25 text-meta font-bold tracking-[0.08em] text-muted">
          <span>ROOM PRINCIPLES</span>
          <span>001 — 003</span>
        </div>

        <ol>
          {principles.map((principle, index) => (
            <li key={principle.title} className="grid grid-cols-[auto_minmax(0,1fr)] gap-4 sm:gap-6 border-b border-line py-5.5">
              <span className="pt-0.75 text-sm font-bold tabular-nums text-olive">{String(index + 1).padStart(2, "0")}</span>
              <div>
                <h2 className="font-display text-lg font-bold tracking-[-0.5px]">{principle.title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{principle.body}</p>
              </div>
            </li>
          ))}
        </ol>

        <div className="flex items-center justify-between pt-5 text-meta font-bold tracking-[0.08em] text-muted">
          <span>THINK IN PUBLIC.</span>
          <span aria-hidden="true" className="text-[19px] text-olive">✳</span>
        </div>
      </aside>
    </section>
  );
}

export function HomePage() {
  return <Hero />;
}
