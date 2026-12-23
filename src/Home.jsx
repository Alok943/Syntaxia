import React, { useState, useRef, useEffect, useLayoutEffect } from "react";
import { faq, timeline } from "./programme";
import { ChallengeArt } from "./ChallengeArt";
import { Jury } from "./Jury";
import { formatSubmittedIST, services } from "./services";

const clamp = (x) => Math.max(0, Math.min(1, x));
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let played = false;

function Title({ number, children }) {
  return (
    <h2>
      <span className="index">{number}</span>
      {children}
    </h2>
  );
}
function Sparks() {
  return (
    <div aria-hidden="true" className="sparks">
      {Array.from({ length: 38 }, (_, i) => (
        <i
          key={i}
          style={{
            left: (i % 2 ? 74 : 0) + ((i * 17) % 26) + "%",
            top: ((i * 33) % 107) + "%",
            animationDelay: -i * 0.37 + "s",
          }}
        />
      ))}
    </div>
  );
}
function Register() {
  function magnet(e) {
    const button = e.currentTarget;
    if (e.pointerType !== "mouse" || button.closest(".quiet")) return;
    const rect = button.getBoundingClientRect();
    button.style.translate = `${(e.clientX - rect.left - rect.width / 2) * 0.06}px ${(e.clientY - rect.top - rect.height / 2) * 0.12}px`;
  }
  return (
    <a
      className="btn"
      href="#register"
      onPointerMove={magnet}
      onPointerLeave={(e) => (e.currentTarget.style.translate = "")}
    >
      Register your team <span>↗</span>
    </a>
  );
}
function Hero({ quiet, setQuiet }) {
  const [intro, setIntro] = useState(() =>
    !played && !quiet && ["", "#home"].includes(location.hash) ? 1 : 0,
  );
  const [word, setWord] = useState("possible.");
  useEffect(() => {
    played = true;
  }, []);
  useEffect(() => {
    if (!intro || quiet) {
      setWord("possible.");
      return;
    }
    let tick = 0,
      interval;
    const timer = setTimeout(() => {
      interval = setInterval(() => {
        const final = "possible.";
        setWord(
          [...final]
            .map((c, i) => (i < tick ? c : "01<>+{}"[(i + tick) % 7]))
            .join(""),
        );
        if (tick++ >= final.length) clearInterval(interval);
      }, 60);
    }, 980);
    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
  }, [quiet, intro]);
  return (
    <>
      {intro > 0 && !quiet && (
        <div
          key={intro}
          className="intro"
          aria-hidden="true"
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) e.target.hidden = true;
          }}
        >
          <svg viewBox="0 0 48 30" width="114">
            <path
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              d="M4 3h10l30 24H34zM44 3H34L4 27h10z"
            />
          </svg>
        </div>
      )}
      <div className={intro ? "hero entering" : "hero"} key={"hero" + intro}>
        <Sparks />
        <div className="copy">
          <div className="label">Student innovation challenge</div>
          <h1 aria-label="Rewrite what’s possible.">
            <span>
              <b>Rewrite what’s</b>
            </span>
            <span>
              <em>{word}</em>
            </span>
          </h1>
          <p>For school and college students across India.</p>
          <Register />
        </div>
        <div className="motion-controls">
          <button
            onClick={() => {
              setQuiet(false);
              setIntro((v) => v + 1);
            }}
          >
            ↻ Replay intro
          </button>
          <button onClick={() => setQuiet(!quiet)}>
            {quiet ? "▷ Play motion" : "Ⅱ Pause motion"}
          </button>
        </div>
      </div>
      <div className="ribbon">
        <div className="ticker">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} aria-hidden={i !== 0}>
              <span>
                <strong>₹1,80,000</strong> Prize pool
              </span>
              <b>✸</b>
              <span>
                <strong>100</strong> Finalist teams
              </span>
              <b>✸</b>
              <span>
                <strong>2 days</strong> in Gurgaon
              </span>
              <b>✸</b>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

const stages = [
  [
    "Stage 01 / Online",
    "Start with a problem.",
    "What would you change about your school, street or city? Show who it affects, how your idea works and why it could make a difference. You have two months to submit your deck.",
  ],
  [
    "Stage 02 / In person",
    "Take it to Gurgaon.",
    "Up to 100 teams will pitch to the jury and run their own expo stalls at the two-day grand finale.",
  ],
];
function Panel({ label, title, body, open, onClick }) {
  return (
    <div className="fold">
      <button onClick={onClick} aria-expanded={open}>
        <span>
          {label && <small>{label}</small>}
          {title}
        </span>
        <span aria-hidden="true" className="plus">
          +
        </span>
      </button>
      <div className="answer" aria-hidden={!open}>
        <div>
          <p>{body}</p>
        </div>
      </div>
    </div>
  );
}

function Challenge({ quiet }) {
  const root = useRef(null),
    pin = useRef(null);
  const [active, setActive] = useState(0);
  const [fits, setFits] = useState(false);
  const sticky = fits && !quiet;
  useLayoutEffect(() => {
    const measure = () => {
      const card = pin.current;
      // Reserve room for the longer answer so switching stages never changes the pinning mode.
      const buttons = Array.from(card.querySelectorAll(".fold button"));
      const answers = Array.from(card.querySelectorAll(".answer p"));
      const textHeight =
        buttons.reduce((sum, b) => sum + b.offsetHeight, 0) +
        Math.max(
          ...answers.map(
            (p) =>
              p.offsetHeight + parseFloat(getComputedStyle(p).marginBottom),
          ),
        ) +
        5;
      card.querySelector(".stages > div").style.minHeight = textHeight + "px";
      setFits(
        card.scrollHeight <=
          innerHeight - document.querySelector("header").offsetHeight + 1,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pin.current);
    pin.current
      .querySelectorAll(".answer p")
      .forEach((p) => observer.observe(p));
    window.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);
  useEffect(() => {
    const el = root.current,
      card = pin.current,
      deck = el.querySelectorAll(".art1 .part"),
      cup = el.querySelectorAll(".art2 .part");
    function draw() {
      const distance = el.offsetHeight - card.offsetHeight;
      const dy =
        parseFloat(getComputedStyle(card).top) - el.getBoundingClientRect().top;
      const p = sticky && distance > 0 ? clamp(dy / distance) : active;
      if (sticky) setActive(p >= 0.52 ? 1 : 0);
      const transition = clamp((p - 0.4) / 0.24);
      el.style.setProperty("--progress", p);
      el.style.setProperty(
        "--shade",
        sticky ? clamp((dy - distance - 50) / card.offsetHeight) : 0,
      );
      deck.forEach((part, i) => {
        const enter = sticky ? clamp((dy + 375 - i * 55) / 205) : 1;
        const f = enter * (1 - clamp(transition * 2.1 - (3 - i) * 0.13));
        part.style.opacity = f;
        part.style.transform =
          "translate(" +
          (1 - f) * (-40 + i * 18) +
          "px," +
          (1 - f) * -100 +
          "px) rotate(" +
          (1 - f) * -10 +
          "deg)";
      });
      cup.forEach((part, i) => {
        const f = clamp(transition * 2.3 - 0.9 - i * 0.13);
        part.style.opacity = f;
        part.style.transform = "translateY(" + (1 - f) * 70 + "px)";
      });
    }
    draw();
    if (!sticky) return;
    window.addEventListener("scroll", draw, { passive: true });
    window.addEventListener("resize", draw);
    return () => {
      window.removeEventListener("scroll", draw);
      window.removeEventListener("resize", draw);
    };
  }, [sticky, active]);
  function select(i) {
    const next = i === active ? 1 - i : i;
    if (!sticky) {
      setActive(next);
      return;
    }
    const el = root.current,
      card = pin.current;
    window.scrollBy({
      top:
        el.getBoundingClientRect().top -
        parseFloat(getComputedStyle(card).top) +
        (el.offsetHeight - card.offsetHeight) * (next ? 0.84 : 0.22),
      behavior: "smooth",
    });
  }
  return (
    <section id="challenge" ref={root} className={sticky ? "pinned" : ""}>
      <div ref={pin} className="challenge-inner">
        <Title number="01">The challenge</Title>
        <div className="stages">
          <div>
            {stages.map(([label, title, body], i) => (
              <Panel
                key={title}
                {...{ label, title, body }}
                open={active === i}
                onClick={() => select(i)}
              />
            ))}
          </div>
          <div className={"poster stage-" + active}>
            <ChallengeArt />
            <small>
              {active ? "Fig. 02 / Grand finale" : "Fig. 01 / Pitch deck"}
            </small>
          </div>
        </div>
        <div className="stage-bar" />
      </div>
    </section>
  );
}

function Timeline({ quiet, settings }) {
  const ref = useRef(null),
    manual = useRef(false);
  const [active, setActive] = useState(0);
  const items = timeline.map((row, idx) => {
    if (idx === 0 && settings?.opensAt && settings?.closesAt) {
      const openLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }).format(new Date(settings.opensAt));
      const closeLabel = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short" }).format(new Date(settings.closesAt));
      return [`${openLabel} – ${closeLabel}`, row[1], row[2]];
    }
    return row;
  });
  useEffect(() => {
    if (quiet) return;
    function draw() {
      const el = ref.current,
        { top, bottom } = el.getBoundingClientRect();
      if (bottom < 0 || top > innerHeight) manual.current = false;
      if (manual.current) return;
      const p = clamp((innerHeight * 0.7 - top) / (innerHeight * 0.55));
      el.style.setProperty("--line", p);
      setActive(Math.floor(p * 3));
    }
    draw();
    window.addEventListener("scroll", draw, { passive: true });
    return () => window.removeEventListener("scroll", draw);
  }, [quiet]);
  return (
    <section id="timeline" ref={ref} className="dark">
      <div className="spread">
        <Title number="02">Timeline</Title>
        <small>
          {settings?.effectiveStatus === "closed"
            ? "Submissions closed · IST"
            : settings?.opensAt
              ? `Live dates · ${formatSubmittedIST(settings.opensAt)}`
              : "Provisional dates · 2027 · IST"}
        </small>
      </div>
      <div className="dates">
        {items.map(([date, title], i) => (
          <button
            key={title}
            className={i < active ? "past" : ""}
            aria-pressed={active === i}
            onClick={() => {
              manual.current = true;
              ref.current.style.setProperty("--line", i / 3);
              setActive(i);
            }}
          >
            <small>{date}</small>
            {title}
          </button>
        ))}
      </div>
      <p key={active}>{items[active][2]}</p>
    </section>
  );
}

function Prizes({ quiet, winners }) {
  const ref = useRef(null),
    [show, setShow] = useState(false),
    [fraction, setFraction] = useState(1);
  useEffect(() => {
    if (quiet) {
      setShow(true);
      setFraction(1);
      return;
    }
    if (show) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShow(true);
          setFraction(0);
        }
      },
      { threshold: 0.16 },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [quiet, show]);
  useEffect(() => {
    if (!show || quiet) return;
    let frame;
    const start = performance.now();
    function tick(t) {
      let p = clamp((t - start) / 1200);
      setFraction(1 - (1 - p) ** 3);
      if (p < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [show, quiet]);
  return (
    <section id="prizes" ref={ref}>
      <Title number="03">₹1,80,000 in prizes</Title>
      <div className={"podium" + (show ? " show" : "")}>
        {[
          ["2nd", 50000],
          ["1st", 100000],
          ["3rd", 30000],
        ].map(([place, amount]) => (
          <div key={place}>
            <b>{place}</b>
            <strong>
              ₹{Math.round(amount * fraction).toLocaleString("en-IN")}
            </strong>
          </div>
        ))}
      </div>
      {winners?.released && winners.winners?.length > 0 && (
        <div className="public-winners" aria-label="Released competition winners">
          <h3>Official winners</h3>
          <div className="grid">
            {winners.winners.map((w) => (
              <article key={w.rank}>
                <small>#{w.rank} · {w.prize} · {w.category}</small>
                <h3>{w.team}</h3>
                <p>{w.title}</p>
                <p>{[w.institution, w.city].filter(Boolean).join(" · ")}</p>
              </article>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

function Questions() {
  const [open, setOpen] = useState(null);
  return (
    <section id="faqs">
      <Title number="05">FAQs</Title>
      {faq.map(([title, body], i) => (
        <Panel
          key={title}
          label={"0" + (i + 1)}
          {...{ title, body }}
          open={open === i}
          onClick={() => setOpen(i === open ? null : i)}
        />
      ))}
    </section>
  );
}
function Closing({ quiet }) {
  function distort(e) {
    if (quiet || e.pointerType === "touch") return;
    const el = e.currentTarget;
    for (const letter of el.children) {
      const box = letter.getBoundingClientRect();
      const d = clamp(
        1 -
          Math.abs(e.clientX - box.left - box.width / 2) /
            (el.clientWidth * 0.22),
      );
      letter.style.transform =
        "translateY(" + -d * 12 + "%) scaleY(" + (1 + d * 0.19) + ")";
    }
  }
  return (
    <div className="closing">
      <Sparks />
      <div className="spread">
        <h2>What will you change?</h2>
        <Register />
      </div>
      <div
        className="word"
        aria-label="Syntaxia"
        onPointerMove={distort}
        onPointerLeave={(e) => {
          for (const letter of e.currentTarget.children)
            letter.style.transform = "";
        }}
      >
        {[..."SYNTAXIA"].map((c, i) => (
          <span key={i}>{c}</span>
        ))}
      </div>
      <a href="#home">Back to top ↑</a>
    </div>
  );
}
export default function Home() {
  const [quiet, setQuiet] = useState(reducedMotion.matches);
  const [settings, setSettings] = useState(null);
  const [winners, setWinners] = useState(null);
  useEffect(() => {
    let active = true;
    if (services.mode === "live") {
      services.settings.getSettings().then((s) => active && setSettings(s)).catch(() => {});
      services.entries.getPublicWinners?.().then((w) => active && setWinners(w)).catch(() => {});
    }
    const sync = () => setQuiet(reducedMotion.matches);
    function progress() {
      document.documentElement.style.setProperty(
        "--read",
        clamp(
          scrollY /
            Math.max(1, document.documentElement.scrollHeight - innerHeight),
        ),
      );
    }
    reducedMotion.addEventListener("change", sync);
    window.addEventListener("scroll", progress, { passive: true });
    progress();
    return () => {
      active = false;
      reducedMotion.removeEventListener("change", sync);
      window.removeEventListener("scroll", progress);
    };
  }, []);
  return (
    <div id="home" className={quiet ? "landing quiet" : "landing"}>
      <Hero {...{ quiet, setQuiet }} />
      <Challenge quiet={quiet} />
      <Timeline quiet={quiet} settings={settings} />
      <Prizes quiet={quiet} winners={winners} />
      <Jury quiet={quiet}>
        <Title number="04">Meet the jury</Title>
      </Jury>
      <Questions />
      <Closing quiet={quiet} />
    </div>
  );
}
