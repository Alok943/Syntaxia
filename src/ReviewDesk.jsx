import React, { useCallback, useEffect, useState } from "react";
import {
  PRIZE_AMOUNTS,
  RUBRIC_LIMITS,
  formatSubmittedIST,
  isoToIstInput,
  istInputToIso,
  toServiceError,
} from "./services";
import { useServices } from "./services/context";
import { DemoNotice, Summary } from "./EntrySummary";
import "./review.css";

const PAGE_SIZE = 15;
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

function triggerCsvDownload(csv, fileName) {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 15000);
}

function DeskHeader({ session, manager, setPreview, busy, onSignOut }) {
  const services = useServices();
  const demo = services.mode === "demo";
  const sample = services.mode === "walkthrough";
  return (
    <div className="desk-banner">
      <div className="desk-width">
        <div>
          <div className="desk-tag">
            {demo ? "Local demo" : (sample ? "Sample " : "") + (manager ? "organiser" : "juror")} · Syntaxia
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
            {!sample && (
              <button disabled={busy} onClick={onSignOut}>
                Sign out
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Overview({ entries, filter, setFilter, cap, manager, counts }) {
  return (
    <>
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
      {manager && counts && (
        <div className="desk-metrics" aria-label="Full competition metrics">
          {[
            ["Registered teams", counts.registeredTeams],
            ["Drafts", counts.drafts],
            ["Submitted", counts.submitted],
            ["Unassigned", counts.unassigned],
            ["Incomplete", counts.incomplete],
            ["Fully scored", counts.fullyScored],
            ["Selected", counts.selected],
            ["Declined", counts.declined],
            ["Confirmed", counts.confirmed],
          ].map(([label, val]) => (
            <div key={label} className="metric-pill">
              <span>{label}</span>
              <strong>{val}</strong>
            </div>
          ))}
        </div>
      )}
    </>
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
      {manager && entry.meanScore != null && entry.review == null && (
        <p className="note">
          You have not submitted your own review yet. Displayed team mean:{" "}
          <strong>{entry.meanScore.toFixed(2)}</strong> ({entry.reviewsCount}/
          {entry.assignedCount || entry.reviewsCount} reviews).
        </p>
      )}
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

function AssignmentBox({ entry, jurors, busy, onAssign }) {
  const services = useServices();
  const [selected, setSelected] = useState(entry.assignedJurorIds || []);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setSelected(entry.assignedJurorIds || []);
  }, [entry.assignedJurorIds]);

  if (!jurors.length || !services.entries.assignJurors) return null;

  return (
    <div className="assignment-box">
      <strong>Assigned jurors ({entry.reviewsCount || 0}/{selected.length} scored)</strong>
      <div className="actions">
        {jurors.map((j) => {
          const checked = selected.includes(j.id);
          return (
            <label key={j.id} className="inline-check">
              <input
                type="checkbox"
                checked={checked}
                disabled={busy}
                onChange={() =>
                  setSelected((prev) =>
                    checked ? prev.filter((id) => id !== j.id) : [...prev, j.id],
                  )
                }
              />
              {j.name || j.email}
            </label>
          );
        })}
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setMsg("");
            await onAssign(selected);
            setMsg("Assignments updated");
          }}
        >
          Save assignments
        </button>
      </div>
      {msg && <small role="status">{msg}</small>}
    </div>
  );
}

function ReviewRow({ entry, manager, busy, hidden, update, full, cap, jurors }) {
  const services = useServices();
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
            {entry.title} · {entry.id} · {entry.category}
            {manager && entry.assignedCount > 0
              ? ` · ${entry.reviewsCount || 0}/${entry.assignedCount} reviews`
              : ""}
          </span>
        </span>
        <span
          className={"entry-status" + (isFinalist(entry) ? " finalist" : "")}
        >
          {entry.status}
        </span>
        <span className="entry-score">
          {entry.meanScore != null
            ? Number(entry.meanScore).toFixed(entry.meanScore % 1 === 0 ? 0 : 2)
            : entry.score ?? "—"}
          <span> / 100</span>
        </span>
        <span aria-hidden="true" className="row-plus">
          <span>+</span>
        </span>
      </summary>
      {opened && (
        <div className="review-content">
          <div>
            <Summary entry={entry} />
            {manager && (
              <AssignmentBox
                entry={entry}
                jurors={jurors}
                busy={busy}
                onAssign={(ids) =>
                  change(
                    () => services.entries.assignJurors(entry.id, ids),
                    "Could not save juror assignments.",
                  )
                }
              />
            )}
          </div>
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

function RankingsPanel({ refresh, settings }) {
  const services = useServices();
  const sample = services.mode === "walkthrough";
  const [preview, setPreview] = useState(null);
  const [tieReasons, setTieReasons] = useState({});
  const [selection, setSelection] = useState({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!services.entries.getRankingPreview) return;
    setError("");
    try {
      const data = await services.entries.getRankingPreview();
      setPreview(data);
    } catch (err) {
      setError(toServiceError(err, "Could not load ranking preview.").message);
    }
  }, [services]);

  useEffect(() => {
    load();
  }, [load]);

  if (!preview) return error ? <p role="alert">{error}</p> : <p role="status">Loading rankings…</p>;

  const chosenDecisions = Object.entries(selection)
    .filter(([, decision]) => decision)
    .map(([entryId, decision]) => ({
      entryId,
      decision,
      tieBreakReason: tieReasons[entryId] || undefined,
    }));

  return (
    <div className="desk-section">
      <h3>Rankings & publication preview</h3>
      <p>
        Rule: every assigned juror must score an entry before ranking (unassigned entries require at least one completed review). Full-precision mean scores are used.
      </p>
      <p>
        <strong>Capacity:</strong> {preview.remainingCapacity} remaining of {preview.finalistCap} ({preview.confirmedCount} confirmed · {preview.shortlistedCount} awaiting response · {preview.declinedCount} declined)
      </p>
      {preview.hasCutoffTie && (
        <p role="alert">
          Cutoff tie detected! Provide an explicit tie-break reason before publishing tied cutoff entries.
        </p>
      )}
      {preview.incompleteEntries.length > 0 && (
        <p className="note">
          Excluded (incomplete reviews): {preview.incompleteEntries.map((e) => `${e.team} (${e.reviewsCount}/${e.assignedCount})`).join(", ")}
        </p>
      )}
      {preview.zeroReviewEntries.length > 0 && (
        <p className="note">
          Excluded (zero reviews): {preview.zeroReviewEntries.map((e) => e.team).join(", ")}
        </p>
      )}
      {!preview.ranked.length ? (
        <p>No entries eligible for ranking yet.</p>
      ) : (
        <div className="desk-table-wrap">
          <table className="desk-table">
            <thead>
              <tr>
                <th>Rank</th>
                <th>Team</th>
                <th>Mean</th>
                <th>Coverage</th>
                <th>Flags</th>
                <th>Batch decision</th>
                <th>Tie-break reason</th>
              </tr>
            </thead>
            <tbody>
              {preview.ranked.map((row) => (
                <tr key={row.entryId}>
                  <td>#{row.rank}</td>
                  <td>
                    <strong>{row.team}</strong>
                    <br />
                    <small>{row.entryId} · {row.status}</small>
                  </td>
                  <td>{row.meanScore.toFixed(4)}</td>
                  <td>{row.reviewsCount}/{row.assignedCount || row.reviewsCount}</td>
                  <td>
                    {row.isCutoffTie ? "Cutoff tie" : row.isTied ? "Tied" : "—"}
                  </td>
                  <td>
                    <select
                      aria-label={`Decision for ${row.team}`}
                      value={selection[row.entryId] || ""}
                      onChange={(e) =>
                        setSelection((prev) => ({ ...prev, [row.entryId]: e.target.value }))
                      }
                    >
                      <option value="">Keep current</option>
                      <option value="Shortlisted">Shortlisted</option>
                      <option value="Not selected">Not selected</option>
                    </select>
                  </td>
                  <td>
                    <input
                      type="text"
                      aria-label={`Tie-break reason for ${row.team}`}
                      placeholder={row.isCutoffTie ? "Required for tie" : "Optional"}
                      value={tieReasons[row.entryId] ?? row.tieBreakReason ?? ""}
                      onChange={(e) =>
                        setTieReasons((prev) => ({ ...prev, [row.entryId]: e.target.value }))
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="actions">
        <button
          className="btn"
          disabled={busy || !chosenDecisions.length}
          onClick={async () => {
            const shortlisted = chosenDecisions.filter((d) => d.decision === "Shortlisted").length;
            const notSelected = chosenDecisions.filter((d) => d.decision === "Not selected").length;
            if (
              !confirm(
                `Publish batch of ${chosenDecisions.length} decisions (${shortlisted} shortlisted, ${notSelected} not selected)? ${sample ? "Simulated: no email is sent." : "Notification jobs will be queued without sending immediately."}`,
              )
            ) {
              return;
            }
            setBusy(true);
            setError("");
            setMsg("");
            try {
              const res = await services.entries.publishShortlistBatch({
                idempotencyKey: crypto.randomUUID(),
                decisions: chosenDecisions,
              });
              setMsg(`Batch published (${res.summary.shortlisted} shortlisted, ${res.summary.notSelected} not selected).`);
              setSelection({});
              await load();
              await refresh();
            } catch (err) {
              setError(toServiceError(err, "Could not publish batch.").message);
            } finally {
              setBusy(false);
            }
          }}
        >
          Publish selected batch ({chosenDecisions.length})
        </button>
        <button
          type="button"
          disabled={busy || settings?.winnersReleased}
          onClick={async () => {
            if (!confirm("Release Day-2 prize winners publicly? Ensure 1st, 2nd, and 3rd ranks are confirmed.")) {
              return;
            }
            setBusy(true);
            setError("");
            setMsg("");
            try {
              await services.entries.releaseWinners(crypto.randomUUID());
              setMsg(sample ? "Simulated: winners released in this tab only." : "Winners released publicly.");
              await refresh();
            } catch (err) {
              setError(toServiceError(err, "Could not release winners.").message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {settings?.winnersReleased ? "Winners released ✓" : "Release Day-2 winners"}
        </button>
      </div>
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function FinalistsPanel({ entries, refresh }) {
  const services = useServices();
  const finalists = entries.filter((e) =>
    ["Shortlisted", "Attendance confirmed", "Attendance declined"].includes(e.status),
  );
  const [edits, setEdits] = useState({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="desk-section">
      <h3>Finalist management & Gurgaon schedule</h3>
      <p>
        Day 1: Pitch & expo stalls · Day 2: Cultural programme & awards — 1st {PRIZE_AMOUNTS[1]} · 2nd {PRIZE_AMOUNTS[2]} · 3rd {PRIZE_AMOUNTS[3]}.
      </p>
      {!finalists.length ? (
        <p>No finalists published yet.</p>
      ) : (
        <div className="desk-table-wrap">
          <table className="desk-table">
            <thead>
              <tr>
                <th>Team</th>
                <th>Status</th>
                <th>Stall</th>
                <th>Pitch slot</th>
                <th>Prize rank</th>
                <th>Save</th>
              </tr>
            </thead>
            <tbody>
              {finalists.map((f) => {
                const draft = edits[f.id] || {
                  stallCode: f.stallCode || "",
                  pitchSlot: f.pitchSlot || "",
                  prizeRank: f.prizeRank ?? "",
                };
                return (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.team}</strong>
                      <br />
                      <small>{f.id}</small>
                    </td>
                    <td>{f.status}</td>
                    <td>
                      <input
                        type="text"
                        aria-label={`Stall for ${f.team}`}
                        value={draft.stallCode}
                        placeholder="A-01"
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [f.id]: { ...draft, stallCode: e.target.value },
                          }))
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        aria-label={`Pitch slot for ${f.team}`}
                        value={draft.pitchSlot}
                        placeholder="Day 1 · 10:00 IST"
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [f.id]: { ...draft, pitchSlot: e.target.value },
                          }))
                        }
                      />
                    </td>
                    <td>
                      <select
                        aria-label={`Prize rank for ${f.team}`}
                        disabled={f.status !== "Attendance confirmed"}
                        value={draft.prizeRank}
                        onChange={(e) =>
                          setEdits((prev) => ({
                            ...prev,
                            [f.id]: {
                              ...draft,
                              prizeRank: e.target.value ? Number(e.target.value) : "",
                            },
                          }))
                        }
                      >
                        <option value="">None</option>
                        <option value="1">1st · {PRIZE_AMOUNTS[1]}</option>
                        <option value="2">2nd · {PRIZE_AMOUNTS[2]}</option>
                        <option value="3">3rd · {PRIZE_AMOUNTS[3]}</option>
                      </select>
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setMsg("");
                          setError("");
                          try {
                            await services.entries.updateFinalist(f.id, {
                              stallCode: draft.stallCode || null,
                              pitchSlot: draft.pitchSlot || null,
                              prizeRank: draft.prizeRank ? Number(draft.prizeRank) : null,
                            });
                            setMsg(`Updated ${f.team}.`);
                            await refresh();
                          } catch (err) {
                            setError(toServiceError(err, "Could not update finalist.").message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Save
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function TeamsDirectoryPanel({ refresh }) {
  const services = useServices();
  const [teams, setTeams] = useState([]);
  const [editing, setEditing] = useState(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!services.entries.listTeams) return;
    try {
      setTeams(await services.entries.listTeams());
    } catch (err) {
      setError(toServiceError(err, "Could not load teams directory.").message);
    }
  }, [services]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="desk-section">
      <h3>Teams & students directory</h3>
      {!teams.length ? (
        <p>No teams registered yet.</p>
      ) : (
        <div className="desk-table-wrap">
          <table className="desk-table">
            <thead>
              <tr>
                <th>Team</th>
                <th>Lead</th>
                <th>Level / Institution</th>
                <th>Roster</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {teams.map((t) => (
                <tr key={t.teamId}>
                  <td><strong>{t.teamName || "(Unnamed)"}</strong></td>
                  <td>{t.leadName || "—"}<br /><small>{t.leadEmail}</small></td>
                  <td>{t.category} · {t.institution || "—"} · {t.city || "—"}</td>
                  <td>
                    {t.verifiedMembersCount} verified
                    {t.pendingInvitesCount > 0 ? ` · ${t.pendingInvitesCount} pending` : ""}
                    {t.unresolvedMembersCount > 0 ? ` · ${t.unresolvedMembersCount} listed` : ""}
                  </td>
                  <td>{t.status}</td>
                  <td>
                    <button
                      type="button"
                      onClick={() => {
                        setEditing({ ...t });
                        setReason("");
                      }}
                    >
                      Edit metadata
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <form
          className="scorecard"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            setMsg("");
            try {
              await services.entries.updateTeamMetadata(editing.teamId, {
                teamName: editing.teamName,
                category: editing.category,
                institution: editing.institution,
                city: editing.city,
                reason,
              });
              setMsg(`Updated ${editing.teamName} (audited).`);
              setEditing(null);
              await load();
              await refresh();
            } catch (err) {
              setError(toServiceError(err, "Could not update metadata.").message);
            }
          }}
        >
          <h4>Correct metadata (locked work remains protected)</h4>
          <label>
            Team name
            <input
              value={editing.teamName}
              onChange={(e) => setEditing({ ...editing, teamName: e.target.value })}
            />
          </label>
          <label>
            Institution
            <input
              value={editing.institution}
              onChange={(e) => setEditing({ ...editing, institution: e.target.value })}
            />
          </label>
          <label>
            City
            <input
              value={editing.city}
              onChange={(e) => setEditing({ ...editing, city: e.target.value })}
            />
          </label>
          <label>
            Audit reason (required)
            <input required value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="actions">
            <button className="btn">Save correction</button>
            <button type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

function SettingsPanel({ settings, onSaved }) {
  const services = useServices();
  const [form, setForm] = useState({
    opensAt: isoToIstInput(settings.opensAt),
    closesAt: isoToIstInput(settings.closesAt),
    reviewEnd: isoToIstInput(settings.reviewEnd),
    finaleStart: isoToIstInput(settings.finaleStart),
    finaleEnd: isoToIstInput(settings.finaleEnd),
    finalistCap: settings.finalistCap,
    maxDeckMb: Math.round(settings.maxDeckBytes / (1024 * 1024)),
    closed: settings.closed,
  });
  const [rubric, setRubric] = useState(
    settings.rubric || RUBRIC_LIMITS.map(([key, max]) => ({ key, max })),
  );
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="scorecard"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!services.settings.updateSettings) return;
        setBusy(true);
        setMsg("");
        setError("");
        try {
          const updated = await services.settings.updateSettings({
            opensAt: form.opensAt ? istInputToIso(form.opensAt) : undefined,
            closesAt: form.closesAt ? istInputToIso(form.closesAt) : undefined,
            reviewEnd: form.reviewEnd ? istInputToIso(form.reviewEnd) : undefined,
            finaleStart: form.finaleStart ? istInputToIso(form.finaleStart) : undefined,
            finaleEnd: form.finaleEnd ? istInputToIso(form.finaleEnd) : undefined,
            finalistCap: Number(form.finalistCap),
            maxDeckBytes: Number(form.maxDeckMb) * 1024 * 1024,
            closed: Boolean(form.closed),
            rubric,
          });
          onSaved(updated);
          setMsg("Competition settings saved.");
        } catch (err) {
          setError(toServiceError(err, "Could not save settings.").message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Competition settings (IST)</h3>
      <div className="rubric">
        <label>
          Opens (IST)
          <input type="datetime-local" value={form.opensAt} onChange={(e) => setForm({ ...form, opensAt: e.target.value })} />
        </label>
        <label>
          Closes (IST)
          <input type="datetime-local" value={form.closesAt} onChange={(e) => setForm({ ...form, closesAt: e.target.value })} />
        </label>
        <label>
          Review ends (IST)
          <input type="datetime-local" value={form.reviewEnd} onChange={(e) => setForm({ ...form, reviewEnd: e.target.value })} />
        </label>
        <label>
          Finale starts (IST)
          <input type="datetime-local" value={form.finaleStart} onChange={(e) => setForm({ ...form, finaleStart: e.target.value })} />
        </label>
        <label>
          Finale ends (IST)
          <input type="datetime-local" value={form.finaleEnd} onChange={(e) => setForm({ ...form, finaleEnd: e.target.value })} />
        </label>
        <label>
          Finalist cap
          <input type="number" min="1" max="1000" value={form.finalistCap} onChange={(e) => setForm({ ...form, finalistCap: e.target.value })} />
        </label>
        <label>
          Max deck size (MiB)
          <input type="number" min="1" max="20" value={form.maxDeckMb} onChange={(e) => setForm({ ...form, maxDeckMb: e.target.value })} />
        </label>
        <label className="inline-check">
          <input type="checkbox" checked={form.closed} onChange={(e) => setForm({ ...form, closed: e.target.checked })} />
          Manual close override
        </label>
      </div>
      <h4>Rubric weights (sum must equal 100)</h4>
      <div className="rubric">
        {rubric.map((r, i) => (
          <label key={r.key}>
            {r.key}
            <input
              type="number"
              min="1"
              max="100"
              value={r.max}
              onChange={(e) =>
                setRubric((prev) =>
                  prev.map((item, idx) =>
                    idx === i ? { ...item, max: Number(e.target.value) } : item,
                  ),
                )
              }
            />
          </label>
        ))}
      </div>
      <div className="actions">
        <button className="btn" disabled={busy}>Save settings</button>
      </div>
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  );
}

export function ReviewDesk({ session }) {
  const services = useServices();
  const demo = services.mode === "demo";
  const [entries, setEntries] = useState([]);
  const [messages, setMessages] = useState([]);
  const [settings, setSettings] = useState(null);
  const [counts, setCounts] = useState(null);
  const [jurors, setJurors] = useState([]);
  const [tab, setTab] = useState("queue");
  const [preview, setPreview] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(0);
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [assignmentFilter, setAssignmentFilter] = useState("all");
  const [completenessFilter, setCompletenessFilter] = useState("all");
  const [sortBy, setSortBy] = useState("newest");
  const [page, setPage] = useState(1);
  const [attempt, retry] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [exportMsg, setExportMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const canManage = demo || session?.role === "organiser";
  const manager = canManage && !preview;

  const loadAll = useCallback(async () => {
    setLoadError("");
    try {
      const [rows, config, inbox, overview, staffJurors] = await Promise.all([
        services.entries.listReviewEntries(),
        services.settings.getSettings(),
        canManage ? services.enquiries.listEnquiries() : Promise.resolve([]),
        canManage && services.entries.getOverviewCounts
          ? services.entries.getOverviewCounts().catch(() => null)
          : Promise.resolve(null),
        canManage && services.entries.listJurors
          ? services.entries.listJurors().catch(() => [])
          : Promise.resolve([]),
      ]);
      setEntries(rows);
      setSettings(config);
      setMessages(inbox);
      setCounts(overview);
      setJurors(staffJurors);
    } catch (err) {
      setLoadError(toServiceError(err, "Could not load review desk.").message);
    }
  }, [canManage, services]);

  useEffect(() => {
    loadAll();
  }, [loadAll, attempt]);

  async function update(request) {
    setBusy(true);
    try {
      const updated = await request();
      setEntries((rows) =>
        rows.map((row) => (row.id === updated.id ? updated : row)),
      );
      if (canManage && services.entries.getOverviewCounts) {
        services.entries.getOverviewCounts().then(setCounts).catch(() => {});
      }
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

  async function handleExport(kind) {
    if (!services.entries.exportCsv) return;
    setBusy(true);
    setExportMsg("");
    setError("");
    try {
      const { csv, fileName } = await services.entries.exportCsv(kind);
      triggerCsvDownload(csv, fileName);
      setExportMsg(`Exported ${fileName}.`);
    } catch (err) {
      setError(toServiceError(err, "Could not export CSV.").message);
    } finally {
      setBusy(false);
    }
  }

  const query = search.trim().toLowerCase();
  const filteredEntries = entries
    .filter((row) => {
      if (!filters[filter][1](row)) return false;
      if (categoryFilter !== "all" && row.category !== categoryFilter) return false;
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (assignmentFilter === "unassigned" && (row.assignedCount || 0) > 0) return false;
      if (assignmentFilter === "assigned" && (row.assignedCount || 0) === 0) return false;
      if (completenessFilter === "complete" && !row.eligibleForRanking) return false;
      if (completenessFilter === "incomplete" && !(row.incomplete || row.zeroReviews)) return false;
      return [row.team, row.title, row.id].join(" ").toLowerCase().includes(query);
    })
    .sort((a, b) => {
      if (sortBy === "score_desc") {
        const diff = (b.meanScore ?? b.score ?? -1) - (a.meanScore ?? a.score ?? -1);
        return Math.abs(diff) > 1e-12 ? diff : a.id.localeCompare(b.id);
      }
      if (sortBy === "team_asc") return (a.team || "").localeCompare(b.team || "") || a.id.localeCompare(b.id);
      const tDiff = Date.parse(b.submitted || 0) - Date.parse(a.submitted || 0);
      return tDiff !== 0 ? tDiff : a.id.localeCompare(b.id);
    });

  const totalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageIds = new Set(
    filteredEntries.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE).map((r) => r.id),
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
        {exportMsg && <p role="status">{exportMsg}</p>}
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
              {...{ entries, filter, setFilter, manager, counts }}
              cap={settings.finalistCap}
            />
            {manager && (
              <div className="desk-tabs" role="tablist" aria-label="Organiser sections">
                {[
                  ["queue", "Submissions"],
                  ["rankings", "Rankings & Publish"],
                  ["finalists", "Finalists"],
                  ["teams", "Teams"],
                  ["settings", "Settings"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={tab === key}
                    onClick={() => setTab(key)}
                  >
                    {label}
                  </button>
                ))}
                {demo && services.entries.loadDemoFixtures && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      await services.entries.loadDemoFixtures();
                      await loadAll();
                      setBusy(false);
                    }}
                  >
                    Load sample data
                  </button>
                )}
                {demo && entries.some((e) => e.id.startsWith("SX-DEMO")) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      await services.entries.clearDemoFixtures();
                      await loadAll();
                      setBusy(false);
                    }}
                  >
                    Clear sample data
                  </button>
                )}
              </div>
            )}

            {tab === "rankings" && manager ? (
              <RankingsPanel refresh={loadAll} settings={settings} />
            ) : tab === "finalists" && manager ? (
              <FinalistsPanel entries={entries} refresh={loadAll} />
            ) : tab === "teams" && manager ? (
              <TeamsDirectoryPanel refresh={loadAll} />
            ) : tab === "settings" && manager ? (
              <SettingsPanel
                settings={settings}
                onSaved={(updated) => setSettings(updated)}
              />
            ) : (
              <>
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
                      <button disabled={busy} onClick={() => handleExport("submissions")}>
                        Export CSV
                      </button>
                      <button disabled={busy} onClick={() => handleExport("rankings")}>
                        Rankings CSV
                      </button>
                      <button disabled={busy} onClick={() => handleExport("finalists")}>
                        Finalists CSV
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
                        setPage(1);
                      }}
                    />
                  </label>
                  <select
                    aria-label="Filter category"
                    value={categoryFilter}
                    onChange={(e) => {
                      setCategoryFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="all">All categories</option>
                    <option value="School">School</option>
                    <option value="College">College</option>
                  </select>
                  <select
                    aria-label="Filter status"
                    value={statusFilter}
                    onChange={(e) => {
                      setStatusFilter(e.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="all">All statuses</option>
                    <option value="Submitted">Submitted</option>
                    <option value="Shortlisted">Shortlisted</option>
                    <option value="Not selected">Not selected</option>
                    <option value="Attendance confirmed">Attendance confirmed</option>
                    <option value="Attendance declined">Attendance declined</option>
                  </select>
                  {manager && (
                    <>
                      <select
                        aria-label="Filter assignment"
                        value={assignmentFilter}
                        onChange={(e) => {
                          setAssignmentFilter(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="all">All assignments</option>
                        <option value="assigned">Assigned</option>
                        <option value="unassigned">Unassigned</option>
                      </select>
                      <select
                        aria-label="Filter review completeness"
                        value={completenessFilter}
                        onChange={(e) => {
                          setCompletenessFilter(e.target.value);
                          setPage(1);
                        }}
                      >
                        <option value="all">All reviews</option>
                        <option value="complete">Fully scored</option>
                        <option value="incomplete">Incomplete / 0</option>
                      </select>
                    </>
                  )}
                  <select
                    aria-label="Sort entries"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value)}
                  >
                    <option value="newest">Newest first</option>
                    <option value="score_desc">Highest score</option>
                    <option value="team_asc">Team A–Z</option>
                  </select>
                  <span role="status">
                    {filteredEntries.length} of {entries.length} entries
                  </span>
                  {(search ||
                    filter !== 0 ||
                    categoryFilter !== "all" ||
                    statusFilter !== "all" ||
                    assignmentFilter !== "all" ||
                    completenessFilter !== "all") && (
                    <button
                      onClick={() => {
                        setFilter(0);
                        setSearch("");
                        setCategoryFilter("all");
                        setStatusFilter("all");
                        setAssignmentFilter("all");
                        setCompletenessFilter("all");
                        setPage(1);
                      }}
                    >
                      Clear filters
                    </button>
                  )}
                </div>
                {filteredEntries.length === 0 && (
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
                    {...{ entry, manager, busy, update, full, jurors }}
                    hidden={!pageIds.has(entry.id)}
                    cap={settings.finalistCap}
                  />
                ))}
                {totalPages > 1 && (
                  <div className="actions desk-pagination">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage(safePage - 1)}
                    >
                      ← Prev
                    </button>
                    <span>
                      Page {safePage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage(safePage + 1)}
                    >
                      Next →
                    </button>
                  </div>
                )}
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
                          <div>
                            <strong>{m.email}</strong>
                            {m.createdAt && <small> · {formatSubmittedIST(m.createdAt)}</small>}
                            {services.enquiries.updateEnquiryStatus && (
                              <select
                                aria-label={`Status for enquiry from ${m.email}`}
                                value={m.status || "new"}
                                disabled={busy}
                                onChange={async (e) => {
                                  const nextStatus = e.target.value;
                                  setBusy(true);
                                  try {
                                    const updated = await services.enquiries.updateEnquiryStatus(
                                      m.id,
                                      nextStatus,
                                    );
                                    if (updated) {
                                      setMessages((prev) =>
                                        prev.map((row) => (row.id === m.id ? updated : row)),
                                      );
                                    }
                                  } catch (err) {
                                    setError(toServiceError(err, "Could not update enquiry status.").message);
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                              >
                                <option value="new">New</option>
                                <option value="in_progress">In progress</option>
                                <option value="resolved">Resolved</option>
                              </select>
                            )}
                          </div>
                          <p>{m.message}</p>
                        </article>
                      ))
                    )}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
}
