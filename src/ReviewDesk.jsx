import React, { useEffect, useState } from "react";
import { RUBRIC_LIMITS, services, toServiceError } from "./services";
import { DemoNotice, Summary } from "./EntrySummary";
import "./review.css";

const demo = services.mode === "demo";
const isFinalist = (entry) =>
  ["Shortlisted", "Attendance confirmed"].includes(entry.status);
const filters = [
  ["All entries", () => true],
  [
    "Awaiting score",
    (entry) => entry.status === "Submitted" && entry.score == null,
  ],
  ["Scored", (entry) => entry.score != null],
  ["Finalists", isFinalist],
];

function DeskHeader({ session, manager, setPreview, busy, onSignOut }) {
  return (
    <div className="desk-banner">
      <div className="desk-width">
        <div>
          <div className="desk-tag">
            {demo ? "Local demo" : manager ? "Organiser" : "Juror"} · Syntaxia
            2027
          </div>
          <h2 key={String(manager)}>
            {manager ? "Admin" : "Review"}{" "}
            <em>{manager ? "dashboard." : "desk."}</em>
          </h2>
        </div>
        {demo ? (
          <div className="desk-switch" role="group" aria-label="Demo view">
            <button
              aria-pressed={manager}
              disabled={busy}
              onClick={() => setPreview(false)}
            >
              Organiser
            </button>
            <button
              aria-pressed={!manager}
              disabled={busy}
              onClick={() => setPreview(true)}
            >
              Juror
            </button>
          </div>
        ) : (
          <div className="desk-account">
            <span>{session.email}</span>
            <button disabled={busy} onClick={onSignOut}>
              Sign out
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Overview({ entries, filter, setFilter, cap, manager }) {
  return (
    <div className="desk-stats" role="group" aria-label="Filter submissions">
      {filters.map(([label, match], i) => {
        const count = entries.filter(match).length;
        return (
          <button
            key={label}
            aria-pressed={filter === i}
            onClick={() => setFilter(filter === i ? 0 : i)}
          >
            <span>{label}</span>
            <strong key={count}>
              {count}
              {i === 3 && manager && <span> / {cap}</span>}
            </strong>
            <svg
              viewBox="0 0 48 48"
              fill="none"
              aria-hidden="true"
              stroke="currentColor"
              strokeWidth="2.6"
              strokeLinejoin="round"
              strokeLinecap="round"
            >
              {
                [
                  <path
                    key="stack"
                    d="m4 17 20-11 20 11-20 11zM4 24l20 11 20-11M4 31l20 11 20-11"
                  />,
                  <g key="time">
                    <circle cx="24" cy="24" r="18" />
                    <path d="M24 13v12l8 5" />
                  </g>,
                  <path
                    key="check"
                    d="m24 3 6 5 8 1 1 8 6 7-6 7-1 8-8 1-6 5-6-5-8-1-1-8-6-7 6-7 1-8 8-1zM15 24l6 6 12-13"
                  />,
                  <path
                    key="cup"
                    d="M13 6h22c0 30-22 30-22 0ZM13 10H5q0 13 12 13M35 10h8q0 13-12 13M24 29v9m-9 4h18m-14-4h10"
                  />,
                ][i]
              }
            </svg>
          </button>
        );
      })}
    </div>
  );
}

function Scorecard({ entry, manager, busy, save, publish }) {
  const initial = Object.fromEntries(
    RUBRIC_LIMITS.map(([key]) => [key, entry.review?.[key] ?? ""]),
  );
  const [scores, setScores] = useState(initial);
  const [notes, setNotes] = useState(entry.review?.notes ?? "");
  const [saved, setSaved] = useState(false);
  const total = RUBRIC_LIMITS.reduce(
    (sum, [key]) => sum + Number(scores[key]),
    0,
  );
  const dirty =
    notes !== (entry.review?.notes ?? "") ||
    RUBRIC_LIMITS.some(([key]) => {
      if (scores[key] === "" || initial[key] === "")
        return scores[key] !== initial[key];
      return Number(scores[key]) !== Number(initial[key]);
    });
  async function submit(event) {
    event.preventDefault();
    const review = { notes };
    for (const [key] of RUBRIC_LIMITS) review[key] = Number(scores[key]);
    setSaved(await save(review));
  }
  return (
    <form className="scorecard" onSubmit={submit}>
      <div className="score-heading">
        <h3>Scorecard</h3>
        <output aria-label="Scorecard total">
          {total} <span>/ 100</span>
        </output>
      </div>
      <div className="score-track" aria-hidden="true">
        <div
          style={{
            transform: `scaleX(${Math.min(100, Math.max(0, total)) / 100})`,
          }}
        />
      </div>
      <div className="rubric">
        {RUBRIC_LIMITS.map(([key, max]) => (
          <label key={key}>
            {key} <span>/ {max}</span>
            <input
              type="number"
              inputMode="numeric"
              name={key}
              min="0"
              max={max}
              required
              disabled={busy}
              value={scores[key]}
              onChange={(e) => {
                setScores({ ...scores, [key]: e.target.value });
                setSaved(false);
              }}
            />
          </label>
        ))}
      </div>
      <label>
        Private notes
        <textarea
          name="notes"
          value={notes}
          disabled={busy}
          onChange={(e) => {
            setNotes(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <div className="score-actions">
        <button className="btn" disabled={busy}>
          Save score
        </button>
        <span role="status">
          {saved ? "Score saved" : dirty ? "Unsaved changes" : ""}
        </span>
      </div>
      {manager && entry.score != null && (
        <div className="decisions">
          {dirty && <p>Save your changes before publishing.</p>}
          {["Shortlisted", "Not selected"].map((status) => (
            <button
              type="button"
              key={status}
              disabled={busy || dirty}
              onClick={() => publish(status)}
            >
              Publish · {status}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}

function ReviewRow({ entry, manager, busy, hidden, update, full, cap }) {
  const [error, setError] = useState("");
  const [opened, setOpened] = useState(false);
  async function change(request, fallback) {
    setError("");
    try {
      await update(request);
      return true;
    } catch (err) {
      setError(toServiceError(err, fallback).message);
      return false;
    }
  }
  function publish(status) {
    if (status === "Shortlisted" && full) {
      setError(`All ${cap} finalist places are filled.`);
      return;
    }
    if (!confirm(`Publish “${status}” for ${entry.team}?`)) return;
    return change(
      () => services.entries.publishDecision(entry.id, status),
      "Could not publish decision.",
    );
  }
  return (
    <details
      className="review-row"
      hidden={hidden}
      onToggle={(e) => {
        if (e.currentTarget.open) setOpened(true);
      }}
    >
      <summary>
        <span className="team-info">
          <strong>{entry.team}</strong>
          <span>
            {entry.title} · {entry.id}{" "}
          </span>
        </span>
        <span
          className={"entry-status" + (isFinalist(entry) ? " finalist" : "")}
        >
          {entry.status}
        </span>
        <span className="entry-score">
          {entry.score ?? "—"} <span> / 100</span>
        </span>
        <span aria-hidden="true" className="row-plus">
          <span>+</span>
        </span>
      </summary>
      {opened && (
        <div className="review-content">
          <Summary entry={entry} />
          {entry.status === "Submitted" && (
            <Scorecard
              entry={entry}
              manager={manager}
              busy={busy}
              save={(review) =>
                change(
                  () => services.entries.saveReview(entry.id, review),
                  "Could not save review.",
                )
              }
              publish={publish}
            />
          )}
          {error && <p role="alert">{error}</p>}
        </div>
      )}
    </details>
  );
}

export function ReviewDesk({ session }) {
  const [entries, setEntries] = useState([]);
  const [messages, setMessages] = useState([]);
  const [settings, setSettings] = useState(null);
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(0);
  const [attempt, retry] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canManage = demo || session?.role === "organiser";
  const manager = canManage && !preview;

  useEffect(() => {
    let active = true;
    async function load() {
      setLoadError("");
      try {
        const [rows, config, inbox] = await Promise.all([
          services.entries.listReviewEntries(),
          services.settings.getSettings(),
          canManage ? services.enquiries.listEnquiries() : Promise.resolve([]),
        ]);
        if (active) {
          setEntries(rows);
          setSettings(config);
          setMessages(inbox);
        }
      } catch (err) {
        if (active)
          setLoadError(
            toServiceError(err, "Could not load review desk.").message,
          );
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [canManage, attempt]);
  async function update(request) {
    setBusy(true);
    try {
      const updated = await request();
      setEntries((rows) =>
        rows.map((row) => (row.id === updated.id ? updated : row)),
      );
    } finally {
      setBusy(false);
    }
  }
  async function toggleWindow() {
    setBusy(true);
    setError("");
    try {
      setSettings(
        await services.settings.setSubmissionsClosed(!settings.closed),
      );
    } catch (err) {
      setError(
        toServiceError(err, "Could not update submission window.").message,
      );
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    setBusy(true);
    setError("");
    try {
      await services.auth.signOut();
      location.hash = "home";
    } catch (err) {
      setError(toServiceError(err, "Could not sign out.").message);
    } finally {
      setBusy(false);
    }
  }

  const query = search.trim().toLowerCase();
  const visible = new Set(
    entries
      .filter(
        (row) =>
          filters[filter][1](row) &&
          [row.team, row.title, row.id].join(" ").toLowerCase().includes(query),
      )
      .map((row) => row.id),
  );
  const full = entries.filter(isFinalist).length >= settings?.finalistCap;

  return (
    <section className="desk">
      <DeskHeader
        {...{ session, manager, setPreview, busy }}
        onSignOut={signOut}
      />
      <div className="desk-width desk-body">
        <DemoNotice />
        {error && <p role="alert">{error}</p>}
        {loadError ? (
          <div role="alert">
            <p>{loadError}</p>
            <button onClick={() => retry((n) => n + 1)}>Retry</button>
          </div>
        ) : !settings ? (
          <p role="status">Loading review desk…</p>
        ) : (
          <>
            <Overview
              {...{ entries, filter, setFilter, manager }}
              cap={settings.finalistCap}
            />
            <div className="queue-heading">
              <h3>{manager ? "Submissions" : "Assigned entries"}</h3>
              {manager && (
                <div className="window-controls">
                  <span
                    role="status"
                    className={settings.closed ? "closed" : ""}
                  >
                    {settings.closed
                      ? "Submissions closed"
                      : "Accepting entries"}
                  </span>
                  <button disabled={busy} onClick={toggleWindow}>
                    {settings.closed ? "Open" : "Close"} submissions
                  </button>
                </div>
              )}
            </div>
            <div className="desk-search">
              <label>
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="10" cy="10" r="7" />
                  <path d="m15 15 6 6" />
                </svg>
                <input
                  type="search"
                  aria-label="Find a team"
                  placeholder="Search team, project or ID"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                  }}
                />
              </label>

              <span role="status">
                {visible.size} of {entries.length} entries
              </span>
              {(search || filter !== 0) && (
                <button
                  onClick={() => {
                    setFilter(0);
                    setSearch("");
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
            {visible.size === 0 && (
              <div className="desk-empty">
                <span aria-hidden="true">✸</span>
                {!entries.length ? (
                  <p>
                    {demo
                      ? "No submissions yet."
                      : "No submissions assigned or available yet."}
                  </p>
                ) : (
                  <p>No matching submissions found.</p>
                )}
                {!entries.length && demo && (
                  <a href="#register">Create a test entry ↗</a>
                )}
              </div>
            )}
            {entries.map((entry) => (
              <ReviewRow
                key={entry.id}
                {...{ entry, manager, busy, update, full }}
                hidden={!visible.has(entry.id)}
                cap={settings.finalistCap}
              />
            ))}

            {manager && (
              <div className="desk-inbox">
                <h3>
                  Contact inbox <span>{messages.length}</span>
                </h3>
                {!messages.length ? (
                  <p>No messages yet.</p>
                ) : (
                  messages.map((m) => (
                    <article key={m.id}>
                      <strong>{m.email}</strong>
                      <p>{m.message}</p>
                    </article>
                  ))
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
