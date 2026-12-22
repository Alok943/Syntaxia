import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/figtree/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "./style.css";
import { Portal, Contact, Terms } from "./Portal";
import { services } from "./services";
const people =
  "Anika Rao|Kabir Sethi|Riya Kapoor|Neel Mehta|Mira Sen|Aarav Nair|Sonal Das|Vivaan Bhat|Tara Shah|Rohan Joshi|Isha Jain|Dhruv Bose|Naina Paul|Aman Malik|Sara Roy|Ravi Menon|Dev Arora|Priya Rao|Zara Khan|Arjun Basu".split(
    "|",
  );
const roles = [
  "Product director",
  "Robotics founder",
  "Design lead",
  "Climate investor",
  "Education researcher",
  "AI engineer",
  "Urban planner",
  "Healthcare founder",
  "Mobility lead",
  "Social entrepreneur",
];
const faq = [
  [
    "Who can enter?",
    "School and college students across India can enter for free, solo or in teams of up to four. Students under 18 need guardian permission.",
  ],
  [
    "Do I have to code?",
    "No. Start with a problem you have seen. A service, a physical product or a digital solution can all qualify.",
  ],
  [
    "What should I submit?",
    "Describe the problem and your solution. Upload one PDF or PPTX presentation up to 20 MB. You can also link to a prototype or video.",
  ],
  [
    "How are entries judged?",
    "Jurors score problem clarity (20), originality (25), feasibility (25) and potential impact (30). Organisers publish the shortlist after review.",
  ],
  [
    "Can I update my entry?",
    "Save and return to your draft as often as you like. Final submission locks your entry. Contact the organisers if you need help.",
  ],
];
const timeline = [
  [
    "01 Jan – 28 Feb",
    "Online submissions",
    "Build your team, describe your solution and upload your pitch deck.",
  ],
  [
    "01 – 20 Mar",
    "Jury review",
    "Industry leaders evaluate entries and select up to 100 teams.",
  ],
  [
    "10 Apr · Gurgaon",
    "Pitch & expo",
    "Present on stage and demonstrate your solution at your team stall.",
  ],
  [
    "11 Apr · Gurgaon",
    "Awards day",
    "Join the cultural programme, results announcement and prize ceremony.",
  ],
];
function Brand() {
  return (
    <a className="brand" href="#home">
      <svg viewBox="0 0 48 30" width="38" aria-hidden="true">
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          d="M4 3h10l30 24H34zM44 3H34L4 27h10z"
        />
      </svg>
      SYNTAXIA
    </a>
  );
}
function Header({ route, session }) {
  let [open, set] = useState(false);
  return (
    <header
      onClick={(e) => {
        if (e.target.closest("a")) set(false);
      }}
    >
      <Brand />
      <nav className={open ? "open" : ""}>
        {["Challenge", "Timeline", "Jury", "FAQs"].map((t) => (
          <a key={t} href={"#" + t.toLowerCase()}>
            {t}
          </a>
        ))}
      </nav>
      <div className="actions">
        {session ? (
          session.role === "organiser" || session.role === "juror" ? (
            <a href="#admin">Review desk</a>
          ) : (
            <a href="#student">My entry</a>
          )
        ) : (
          <a href="#signin">Sign in</a>
        )}
        <a className="btn" href="#register">
          Register ↗
        </a>
        <button
          className="menu"
          aria-expanded={open}
          aria-label="Menu"
          onClick={() => set(!open)}
        >
          {open ? "×" : "☰"}
        </button>
      </div>
    </header>
  );
}
function Title({ n, children }) {
  return (
    <h2>
      <small>{n}</small>
      {children}
    </h2>
  );
}
function Home() {
  let [page, set] = useState(0);
  return (
    <>
      <div className="hero">
        <div className="copy">
          <div className="label">
            <i /> Student innovation challenge
          </div>
          <h1>
            Rewrite what’s
            <br />
            <em>possible.</em>
          </h1>
          <p>For school and college students across India.</p>
          <a className="btn" href="#register">
            Register your team <span>↗</span>
          </a>
        </div>
      </div>
      <div className="strip">
        <div>
          <strong>₹1,80,000</strong> Prize pool
        </div>
        <b>✸</b>
        <div>
          <strong>100</strong> Finalist teams
        </div>
        <b>✸</b>
        <div>
          <strong>2 days</strong> in Gurgaon
        </div>
      </div>
      <section id="challenge">
        <Title n="01">The challenge</Title>
        <div className="grid two">
          <article>
            <small>Stage 01 / Online</small>
            <h3>Start with a problem.</h3>
            <p>
              What would you change about your school, street or city? Show who
              it affects, how your idea works and why it could make a
              difference. You have two months to submit your deck.
            </p>
          </article>
          <article>
            <small>Stage 02 / In person</small>
            <h3>Take it to Gurgaon.</h3>
            <p>
              Up to 100 teams will pitch to the jury and run their own expo
              stalls at the two-day grand finale.
            </p>
            <strong>1st ₹1,00,000　 2nd ₹50,000　 3rd ₹30,000</strong>
          </article>
        </div>
      </section>
      <section id="timeline" className="dark">
        <Title n="02">Timeline</Title>
        <p>Provisional dates · 2027 · IST</p>
        <div className="grid">
          {timeline.map(([date, t, p]) => (
            <article key={t}>
              <small>{date}</small>
              <h3>{t}</h3>
              <p>{p}</p>
            </article>
          ))}
        </div>
      </section>
      <section id="jury">
        <Title n="03">Meet the jury</Title>
        <div className="spread">
          <p>20 industry perspectives · Illustrative profiles</p>
          <div>
            <button
              aria-label="Previous jurors"
              onClick={() => set((page + 4) % 5)}
            >
              ←
            </button>
            　{page + 1} / 5　
            <button
              aria-label="Next jurors"
              onClick={() => set((page + 1) % 5)}
            >
              →
            </button>
          </div>
        </div>
        <div className="grid" aria-live="polite">
          {people.slice(page * 4, page * 4 + 4).map((name, i) => (
            <article key={name}>
              <div className="avatar">{name.split(" ").map((n) => n[0])}</div>
              <h3>{name}</h3>
              {roles[(page * 4 + i) % 10]}
            </article>
          ))}
        </div>
        <h3>Finale speakers · Sample programme</h3>
        {[
          "Leela Anand — Designing for accessibility",
          "Om Varma — From a sketch to a working model",
          "Dia Gill — Testing ideas in the field",
        ].map((s) => (
          <p key={s}>{s}</p>
        ))}
      </section>
      <section id="faqs">
        <Title n="04">FAQs</Title>
        {faq.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>
    </>
  );
}
function App() {
  let [route, set] = useState(location.hash.slice(1) || "home");
  let [session, setSession] = useState(null);
  let [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    let active = true;
    services.auth
      .getSession()
      .then((user) => {
        if (active) setSession(user);
      })
      .catch(() => {
        if (active) setSession(null);
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    const unsubscribe = services.auth.subscribe((user) => {
      setSession(user);
      setAuthReady(true);
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const sync = () => set(location.hash.slice(1) || "home");
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  useEffect(() => {
    let el = document.getElementById(route);
    if (el) el.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [route]);
  return (
    <>
      <Header route={route} session={session} />
      <main>
        {route === "terms" ? (
          <Terms />
        ) : route === "contact" ? (
          <Contact />
        ) : ["signin", "register", "student", "admin"].includes(route) ? (
          <Portal
            key={route}
            route={route}
            session={session}
            authReady={authReady}
          />
        ) : (
          <Home />
        )}
      </main>
      <footer>
        <Brand />
        <a href="#contact">Contact</a>
        <a href="#terms">Terms & conditions</a>
        <a href="#admin">
          {services.mode === "demo" ? "Admin demo" : "Staff portal"}
        </a>
        <span>
          {services.mode === "demo" ? "2027 · Frontend preview" : "2027 · Syntaxia"}
        </span>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
