import React, { useState, useEffect } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/figtree/index.css";
import "@fontsource-variable/space-grotesk/index.css";
import "./style.css";
import { services } from "./services";
import Home from "./Home";
import "./home.css";
const Portal = React.lazy(() =>
  import("./Portal").then((m) => ({ default: m.Portal })),
);
const Contact = React.lazy(() =>
  import("./Portal").then((m) => ({ default: m.Contact })),
);
const Terms = React.lazy(() =>
  import("./Portal").then((m) => ({ default: m.Terms })),
);
const DemoTour = React.lazy(() => import("./DemoTour"));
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
      className={
        ["signin", "student", "admin", "register", "contact", "terms", "demo"].includes(
          route.split("/")[0],
        )
          ? ""
          : "home-header"
      }
      onClick={(e) => {
        if (e.target.closest("a")) set(false);
      }}
    >
      <Brand />
      <nav className={open ? "open" : ""}>
        {["Challenge", "Timeline", "Prizes", "Jury", "FAQs"].map((t) => (
          <a key={t} href={"#" + t.toLowerCase()}>
            {t}
          </a>
        ))}
      </nav>
      <div className="actions">
        {route.split("/")[0] === "demo" ? null : session ? (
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
      <div className="reading-progress" aria-hidden="true" />
    </header>
  );
}
function App() {
  let [route, set] = useState(location.hash.slice(1) || "home");
  let [session, setSession] = useState(null);
  let [authReady, setAuthReady] = useState(false);
  const inDemo = route.split("/")[0] === "demo";
  // A direct visit to the demo leaves the real account alone until the visitor exits.
  let [authStarted, startAuth] = useState(!inDemo);
  useEffect(() => {
    if (!inDemo) startAuth(true);
  }, [inDemo]);

  useEffect(() => {
    if (!authStarted) return;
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
  }, [authStarted]);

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
        <React.Suspense fallback={<section role="status">Loading…</section>}>
          {inDemo ? (
            <DemoTour role={route.split("/")[1]} />
          ) : route === "terms" ? (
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
        </React.Suspense>
      </main>
      <footer>
        <Brand />
        <a href="#contact">Contact</a>
        <a href="#terms">Terms & conditions</a>
        <a href="#admin">
          {services.mode === "demo" ? "Admin demo" : "Staff portal"}
        </a>
        <a href="#demo">Explore demo</a>
        <span>
          {services.mode === "demo"
            ? "2027 · Frontend preview"
            : "2027 · Syntaxia"}
        </span>
      </footer>
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
