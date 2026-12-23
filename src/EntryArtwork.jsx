import React from "react";
import { ChallengeArt } from "./ChallengeArt";

const headlines = {
  signin: ["Welcome", "back."],
  register: ["Start with", "an idea."],
  verify: ["One last", "check."],
  complete: ["Entry", "received."],
  team: ["Meet the", "team."],
  idea: ["Show your", "idea."],
  review: ["Ready to", "submit?"],
  contact: ["Let’s", "talk."],
  terms: ["Before", "you enter."],
};
const stages = ["team", "idea", "review"];

function Pass({ verify }) {
  return (
    <svg
      viewBox="0 0 400 284"
      fill="none"
      stroke="#101010"
      strokeWidth="3"
      strokeLinejoin="round"
    >
      <path
        d="M55 125 200 30l145 95v127H55z"
        fill="#3846ef"
        opacity={verify ? 1 : 0}
      />
      <g className="pass-arrival">
        <g
          transform={
            verify ? "translate(40 19) scale(.8)" : "rotate(-10 200 144)"
          }
        >
          <rect x="43" y="75" width="328" height="174" rx="15" fill="#ff620e" />
          <rect x="35" y="65" width="328" height="174" rx="15" fill="#cbbaff" />
          <path fill="#faf6ee" d="M286 65h62q15 0 15 15v144q0 15-15 15h-62" />
          <path strokeDasharray="6 6" d="M286 65v174" />
          <g transform="translate(58 88)" strokeWidth="3.5">
            <path d="M4 3h10l30 24H34zM44 3H34L4 27h10z" />
          </g>
          <g
            fill="#101010"
            stroke="none"
            fontFamily="Figtree Variable,sans-serif"
            fontWeight="900"
          >
            <text x="58" y="167" fontSize="42" letterSpacing="-2">
              SYNTAXIA
            </text>
            <text x="60" y="207" fontSize="13" letterSpacing="2">
              TEAM PASS / 2027
            </text>
          </g>
          <circle cx="249" cy="103" r="20" fill="#90f7cd" />
          <path d="m240 103 6 6 12-13" strokeWidth="4" />
          {Array.from({ length: 26 }, (_, i) => (
            <path
              key={i}
              d={`M305 ${91 + i * 4.8}h39`}
              strokeWidth={[1, 3, 2, 4, 1, 2, 1][i % 7]}
            />
          ))}
        </g>
      </g>
      {verify && (
        <g fill="#ff620e">
          <path d="M55 125 200 205 345 125v127H55z" />
          <path d="m55 252 145-84 145 84z" fill="#ff904d" />
        </g>
      )}
      <path
        className="pass-star"
        d="M289 4q2 28 27 30-25 1-27 30-2-29-27-30 25-2 27-30Z"
        fill="#90f7cd"
      />
      <path
        className="pass-star"
        d="M58 200q3 34 33 37-30 2-33 37-3-35-33-37 30-3 33-37Z"
        fill="#faf6ee"
      />
    </svg>
  );
}

export function EntryArtwork({ mode, step, children }) {
  const scene = mode === "draft" ? stages[step] : mode;
  const [line, accent] = headlines[scene];
  const ticket = ["signin", "verify", "team"].includes(scene);
  return (
    <aside className="entry-art" aria-hidden="true">
      <div key={scene} className={"entry-scene scene-" + scene}>
        <div className="entry-tag">Student innovation challenge</div>
        <div className="entry-slogan">
          <div>
            <span>{line}</span>
          </div>
          <div>
            <em>{accent}</em>
          </div>
        </div>
        <div className={ticket || children ? "entry-pass" : "entry-poster"}>
          {children ??
            (ticket ? <Pass verify={scene === "verify"} /> : <ChallengeArt />)}
        </div>
      </div>
    </aside>
  );
}

export function EntryProgress({ step }) {
  return (
    <div className="entry-progress">
      <small>Step {step + 1} / 3</small>
      <ol>
        {["Team", "Idea", "Review"].map((label, i) => (
          <li
            key={label}
            aria-current={step === i ? "step" : undefined}
            className={i <= step ? "reached" : ""}
          >
            {i < step ? "✓ " : ""}
            {label}
          </li>
        ))}
      </ol>
    </div>
  );
}
