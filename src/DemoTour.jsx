import React, { useState } from "react";
import { Student } from "./Portal";
import { ReviewDesk } from "./ReviewDesk";
import { ServicesContext } from "./services/context";
import {
  WALKTHROUGH_ENTRY_ID,
  WALKTHROUGH_USERS,
  createWalkthrough,
} from "./services/walkthrough";
import "./demo.css";

const ROLES = [
  [
    "student",
    "Student",
    "You lead team HydroSense. Preview the deck and note the receipt ID, then switch to Juror. Come back after the shortlist to confirm your place.",
  ],
  [
    "juror",
    "Juror",
    "Open HydroSense, preview the deck and score it. Try 16, 21, 20 and 25. You only see entries assigned to you.",
  ],
  [
    "organiser",
    "Organiser",
    `Find ${WALKTHROUGH_ENTRY_ID} and publish its result, then switch to Student. Rankings & Publish also shows a tie at the cutoff for this five-place sample edition.`,
  ],
];

// Module scope keeps progress while the visitor reads another page in this tab.
let current = null;
let generation = 0;

function restart() {
  current = createWalkthrough();
  generation += 1;
  return generation;
}

class DemoBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section className="panel" role="alert">
        <h2>The sample stopped working</h2>
        <p>Choose Reset demo above to start again. No real data is affected.</p>
      </section>
    );
  }
}

export default function DemoTour({ role: requested }) {
  const [version, setVersion] = useState(() => (current ? generation : restart()));
  const [status, setStatus] = useState("");
  const role = ROLES.some(([key]) => key === requested) ? requested : "student";
  const user = WALKTHROUGH_USERS[role];

  return (
    <>
      <aside className="demo-bar" aria-label="Demo controls">
        <div className="demo-bar-row">
          <strong>Sample data · Changes stay in this tab</strong>
          <nav className="demo-roles" aria-label="View demo as">
            {ROLES.map(([key, label]) => (
              <a
                key={key}
                href={`#demo/${key}`}
                aria-current={role === key ? "page" : undefined}
                onClick={() => setStatus("")}
              >
                {label}
              </a>
            ))}
          </nav>
          <div className="demo-bar-actions">
            <button
              type="button"
              onClick={() => {
                setVersion(restart());
                setStatus("Demo reset.");
              }}
            >
              Reset demo
            </button>
            <a
              href="#home"
              onClick={() => {
                current = null;
              }}
            >
              Exit demo
            </a>
          </div>
        </div>
      </aside>
      <p className="demo-guide">
        <strong>
          Viewing as {user.name}, {role}.
        </strong>{" "}
        {ROLES.find(([key]) => key === role)[2]} <span role="status">{status}</span>
      </p>
      <DemoBoundary key={`${version}:${role}`}>
        <ServicesContext.Provider value={current.services[role]}>
          {role === "student" ? (
            <section className="panel entry-page">
              <Student session={user} />
            </section>
          ) : (
            <ReviewDesk session={user} />
          )}
        </ServicesContext.Provider>
      </DemoBoundary>
    </>
  );
}
