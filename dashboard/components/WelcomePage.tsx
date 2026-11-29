"use client";

import CargoRoadBackground from "./CargoRoadBackground";

interface Props {
  onEnter: () => void;
}

const story = [
  { step: "01", title: "Cargo starts its journey", detail: "Follow the vehicles carrying it on the map.", icon: "→", color: "blue" },
  { step: "02", title: "Something needs a closer look", detail: "Vehicle health and driver safety observations explain what changed.", icon: "!", color: "amber" },
  { step: "03", title: "You see the evidence", detail: "Check measurements, warnings and history—or explore a recorded journey.", icon: "✓", color: "teal" },
];

export default function WelcomePage({ onEnter }: Props) {
  return (
    <main className="welcome-page cargo-welcome h-screen overflow-hidden bg-[#080b10] text-[#e6eaf0]">
      <CargoRoadBackground />
      <div className="welcome-orbit" aria-hidden="true" />
      <div className="cargo-welcome-glow" aria-hidden="true" />
      <div className="cargo-welcome-content relative mx-auto flex h-full max-w-6xl flex-col px-6 py-5 sm:px-10">
        <header className="flex shrink-0 items-center justify-between gap-4 border-b border-white/10 pb-4">
          <span className="flex items-center gap-2 text-base font-semibold"><span className="h-2 w-2 rounded-full bg-teal-300" aria-hidden="true" />ColdChain</span>
          <span className="text-xs text-[#a5afbc]">Cargo journeys, clearer decisions</span>
        </header>

        <div className="cargo-welcome-story flex min-h-0 flex-1 flex-col justify-center gap-7">
          <section className="welcome-reveal max-w-3xl">
            <p className="mb-3 inline-block rounded-full border border-blue-400/30 bg-blue-400/10 px-3 py-1 text-sm text-blue-200">Every cargo journey has a story.</p>
            <h1 className="cargo-welcome-title text-3xl font-semibold leading-tight tracking-tight sm:text-5xl">
              <span className="cargo-title-accent">Cargo on the move.</span><br />
              Clarity when it matters.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#a5afbc]">
              See the journey. Understand the warning. Know what to check next.
            </p>
          </section>

          <section className="cargo-story-grid grid gap-3 sm:grid-cols-3" aria-label="Your cargo journey">
            {story.map(({ step, title, detail, icon, color }, index) => (
              <article key={step} data-accent={color} className="welcome-feature cargo-story-card rounded-xl border p-5" style={{ animationDelay: `${index * 100}ms` }}>
                <div className="cargo-chapter mb-3 flex items-center justify-between text-xs">
                  <span>Chapter {step}</span>
                  <span className="cargo-story-icon" aria-hidden="true">{icon}</span>
                </div>
                <h2 className="text-sm font-semibold">{title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[#a5afbc]">{detail}</p>
              </article>
            ))}
          </section>

          <div>
            <button type="button" onClick={onEnter} className="inline-flex items-center gap-3 rounded-lg bg-gradient-to-r from-blue-500 to-teal-500 px-5 py-3 text-sm font-semibold text-white transition-colors hover:from-blue-400 hover:to-teal-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-300">
              Explore the cargo dashboard <span aria-hidden="true">→</span>
            </button>
            <p className="mt-2 text-xs text-[#a5afbc]">Live observations or a recorded replay—you choose.</p>
          </div>
        </div>

        <footer className="shrink-0 border-t border-white/10 pt-3 text-xs leading-relaxed text-[#a5afbc]">
          Vehicle observations support cargo journeys. Cargo temperature and refrigeration status are not measured here.
        </footer>
      </div>
    </main>
  );
}
