import React, { useCallback, useEffect, useState } from "react";
import {
  RUBRIC_LIMITS,
  createEmptyEntry,
  services,
  toServiceError,
} from "./services";

function DemoNotice() {
  if (services.mode !== "demo") return null;
  return (
    <p className="note">
      Local demo · Use fictional details only. Data and files stay in this
      browser. Anyone using it can access the demo admin.
    </p>
  );
}

function ConfigBlocked() {
  return (
    <div role="alert" className="note">
      <strong>Service unavailable</strong>
      <p>{services.configError}</p>
    </div>
  );
}

function Download({ entry }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            const { blob, fileName } = await services.decks.downloadDeck(
              entry.fileId,
              entry.file,
            );
            const a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = fileName || entry.file || "deck";
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 30000);
          } catch (err) {
            setError(toServiceError(err, "Deck unavailable in this browser.").message);
          } finally {
            setBusy(false);
          }
        }}
      >
        ↓ {entry.file}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Login({ route }) {
  const [address, setAddress] = useState("");
  const [otp, setOtp] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isStaff = route === "admin";

  async function send() {
    setBusy(true);
    setError("");
    try {
      const challenge = await services.auth.requestOtp(address);
      setOtp(challenge);
    } catch (err) {
      setError(toServiceError(err, "Could not send verification code.").message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!otp) return send();
        setBusy(true);
        setError("");
        try {
          const user = await services.auth.verifyOtp(
            otp.email,
            e.target.code.value,
          );
          if (user.role === "organiser" || user.role === "juror") {
            location.hash = "admin";
          } else if (!isStaff) {
            location.hash = "student";
          }
        } catch (err) {
          setError(
            toServiceError(
              err,
              "Invalid or expired code. Try again or request a new one.",
            ).message,
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>
        {otp
          ? "Verify email"
          : isStaff
            ? "Staff sign in"
            : route === "register"
              ? "Register your team"
              : "Student sign in"}
      </h2>
      <DemoNotice />
      {isStaff && (
        <p className="note">
          Authorised reviewers and organisers only. Roles are assigned by an
          administrator.
        </p>
      )}
      <label>
        {isStaff ? "Staff email" : "Team lead email"}
        <input
          type="email"
          required
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          readOnly={!!otp}
        />
      </label>
      {otp && (
        <>
          {otp.demoPin ? (
            <p>
              No email sent. Demo code <b>{otp.demoPin}</b> · Valid for 5 minutes
            </p>
          ) : (
            <p>Enter the 6-digit verification code sent to {otp.email}.</p>
          )}
          <label>
            Six-digit code
            <input
              key={otp.demoPin || otp.expiresAt}
              name="code"
              inputMode="numeric"
              maxLength="6"
              required
            />
          </label>
          <button type="button" disabled={busy} onClick={send}>
            Resend
          </button>{" "}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setOtp(null);
              setError("");
            }}
          >
            Change email
          </button>
        </>
      )}
      <p role="alert">{error}</p>
      <button className="btn" disabled={busy}>
        {otp
          ? "Verify & continue"
          : services.mode === "demo"
            ? "Get demo code"
            : "Send verification code"}
      </button>
    </form>
  );
}

function Summary({ entry: d }) {
  return (
    <article>
      <small>
        {d.id} · {d.status}
      </small>
      <h3>
        {d.team} / {d.title}
      </h3>
      <p>
        {d.lead} · {d.category} · {d.institution} · {d.city}
      </p>
      {d.members && <p>Teammates · {d.members}</p>}
      <strong>Problem</strong>
      <p>{d.problem}</p>
      <strong>Solution</strong>
      <p>{d.solution}</p>
      {/^https?:\/\//i.test(d.link) && (
        <p>
          <a href={d.link} target="_blank" rel="noreferrer">
            View prototype ↗
          </a>
        </p>
      )}
      <Download entry={d} />
    </article>
  );
}

function Student({ session }) {
  const user = session.email;
  const [d, setD] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [step, go] = useState(0);
  const [msg, say] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, wait] = useState(false);

  const loadEntry = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const existing = await services.entries.getMyEntry();
      setD(existing || createEmptyEntry(user));
    } catch (err) {
      setLoadError(toServiceError(err, "Could not load your entry.").message);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadEntry();
  }, [loadEntry]);

  function edit(k, v) {
    setD((old) => ({ ...old, [k]: v }));
    say("");
    setActionError("");
  }

  async function persist(next = d) {
    wait(true);
    say("");
    setActionError("");
    try {
      const saved = await services.entries.saveDraft(next);
      setD(saved);
      say("Saved on this device.");
      return true;
    } catch (err) {
      setActionError(toServiceError(err, "Could not save draft.").message);
      return false;
    } finally {
      wait(false);
    }
  }

  function field(k, title, type = "text", required = true) {
    const Tag = type === "long" ? "textarea" : "input";
    return (
      <label>
        {title}
        <Tag
          required={required}
          type={type}
          maxLength={type === "long" ? 3000 : 250}
          value={d[k] || ""}
          onChange={(e) => edit(k, e.target.value)}
          onBlur={(e) => edit(k, e.target.value.trim())}
        />
      </label>
    );
  }

  return (
    <>
      <div className="spread">
        {user}
        <button
          disabled={busy}
          onClick={async () => {
            wait(true);
            try {
              await services.auth.signOut();
              location.hash = "home";
            } catch (err) {
              setActionError(toServiceError(err, "Could not sign out.").message);
            } finally {
              wait(false);
            }
          }}
        >
          Sign out
        </button>
      </div>
      <DemoNotice />
      {loading ? (
        <p role="status">Loading your entry...</p>
      ) : loadError ? (
        <div role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={loadEntry}>
            Retry
          </button>
        </div>
      ) : d.status !== "Draft" ? (
        <>
          <h2>{d.status}</h2>
          <Summary entry={d} />
          {d.status === "Shortlisted" && (
            <button
              disabled={busy}
              onClick={async () => {
                wait(true);
                setActionError("");
                try {
                  const updated = await services.entries.confirmAttendance();
                  setD(updated);
                } catch (err) {
                  setActionError(
                    toServiceError(err, "Could not confirm attendance.").message,
                  );
                } finally {
                  wait(false);
                }
              }}
            >
              Confirm attendance in Gurgaon
            </button>
          )}
          {d.status === "Submitted" && (
            <p>Your entry is locked. Check back here for the shortlist.</p>
          )}
          {actionError && <p role="alert">{actionError}</p>}
        </>
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setActionError("");
            if (
              step === 0 &&
              d.members?.split(",").filter((x) => x.trim()).length > 3
            ) {
              return say("Add up to three teammates.");
            }
            if (step === 1 && !d.file) {
              return say("Select a deck first.");
            }
            if (step === 2) {
              wait(true);
              say("");
              try {
                const submitted = await services.entries.submitEntry(d);
                setD(submitted);
                say("Submitted.");
              } catch (err) {
                const message = toServiceError(
                  err,
                  "Could not submit your entry.",
                ).message;
                say(message);
                setActionError(message);
              } finally {
                wait(false);
              }
            } else {
              const ok = await persist(d);
              if (ok) {
                go(step + 1);
                say("");
                window.scrollTo(0, 0);
              }
            }
          }}
        >
          <small>Step {step + 1} / 3</small>
          <h2>{["Your team", "Your idea", "Review entry"][step]}</h2>
          {step === 0 ? (
            <>
              {field("team", "Team name")}
              {field("lead", "Team lead name")}
              <label>
                Category
                <select
                  value={d.category}
                  onChange={(e) => edit("category", e.target.value)}
                >
                  <option>School</option>
                  <option>College</option>
                </select>
              </label>
              {field("institution", "Institution")}
              {field("city", "City")}
              {field(
                "members",
                "Other members · optional, up to 3 names separated by commas",
                "text",
                false,
              )}
            </>
          ) : step === 1 ? (
            <>
              {field("title", "Project title")}
              {field("problem", "What problem are you solving?", "long")}
              {field("solution", "How does your solution work?", "long")}
              {field("link", "Prototype URL · optional", "url", false)}
              <label>
                Presentation · PDF or PPTX up to 20 MB
                <input
                  type="file"
                  accept=".pdf,.pptx"
                  onChange={async (e) => {
                    const file = e.target.files[0];
                    e.target.value = "";
                    if (!file) return;
                    setActionError("");
                    try {
                      services.decks.validateFile(file);
                    } catch (err) {
                      return say(
                        toServiceError(
                          err,
                          "Choose a non-empty PDF or PPTX up to 20 MB.",
                        ).message,
                      );
                    }
                    wait(true);
                    try {
                      const uploaded = await services.decks.uploadDeck(file);
                      setD((old) => ({
                        ...old,
                        fileId: uploaded.fileId,
                        file: uploaded.fileName,
                      }));
                      say("Deck ready. Save your draft or continue.");
                    } catch (err) {
                      say(
                        toServiceError(
                          err,
                          "Could not store the file. Check browser storage.",
                        ).message,
                      );
                    } finally {
                      wait(false);
                    }
                  }}
                />
              </label>
              {d.file && <Download entry={d} />}
            </>
          ) : (
            <>
              <Summary entry={d} />
              <label>
                <input type="checkbox" required /> I accept the{" "}
                <a href="#terms" target="_blank">
                  terms
                </a>
                , confirm original work and have guardian permission where
                required. Submission locks this entry.
              </label>
            </>
          )}
          <p role="status">{msg}</p>
          {actionError && actionError !== msg && (
            <p role="alert">{actionError}</p>
          )}
          <div className="actions">
            {step > 0 && (
              <button type="button" disabled={busy} onClick={() => go(step - 1)}>
                Back
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => persist(d)}>
              Save draft
            </button>
            <button className="btn" disabled={busy}>
              {step === 2 ? "Submit entry" : "Continue →"}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

function Admin({ session }) {
  const [entries, setEntries] = useState([]);
  const [messages, setMessages] = useState([]);
  const [settings, setSettings] = useState({
    id: "demo-2027",
    closed: false,
    finalistCap: 100,
    maxDeckBytes: 20 * 1024 * 1024,
  });
  const [q, search] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const canManage = services.mode === "demo" || session?.role === "organiser";

  const loadDesk = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [reviewEntries, compSettings, enquiries] = await Promise.all([
        services.entries.listReviewEntries(),
        services.settings.getSettings(),
        canManage ? services.enquiries.listEnquiries() : Promise.resolve([]),
      ]);
      setEntries(reviewEntries);
      setSettings(compSettings);
      setMessages(enquiries);
    } catch (err) {
      setLoadError(toServiceError(err, "Could not load review desk.").message);
    } finally {
      setLoading(false);
    }
  }, [canManage]);

  useEffect(() => {
    loadDesk();
  }, [loadDesk]);

  const finalistsCount = entries.filter((x) =>
    ["Shortlisted", "Attendance confirmed"].includes(x.status),
  ).length;
  const filteredEntries = entries.filter((d) =>
    [d.team, d.title, d.id].join(" ").toLowerCase().includes(q),
  );

  return (
    <>
      {services.mode !== "demo" && session && (
        <div className="spread">
          <span>
            {session.email} · {session.role}
          </span>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await services.auth.signOut();
                location.hash = "home";
              } finally {
                setBusy(false);
              }
            }}
          >
            Sign out
          </button>
        </div>
      )}
      <h2>Review desk</h2>
      <DemoNotice />
      {loading ? (
        <p role="status">Loading review desk...</p>
      ) : loadError ? (
        <div role="alert">
          <p>{loadError}</p>
          <button type="button" onClick={loadDesk}>
            Retry
          </button>
        </div>
      ) : (
        <>
          <div className="spread">
            <strong>
              {entries.length} entries · {finalistsCount} finalists
            </strong>
            {canManage && (
              <button
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setActionError("");
                  try {
                    const next = await services.settings.setSubmissionsClosed(
                      !settings.closed,
                    );
                    setSettings(next);
                  } catch (err) {
                    setActionError(
                      toServiceError(err, "Could not update submission window.")
                        .message,
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {settings.closed ? "Open" : "Close"} submissions
              </button>
            )}
          </div>
          {actionError && <p role="alert">{actionError}</p>}
          <label>
            Find a team
            <input
              type="search"
              placeholder="Search team, project or ID"
              onChange={(e) => search(e.target.value.toLowerCase())}
            />
          </label>
          {!entries.length ? (
            <p>
              {services.mode === "demo" ? (
                <>
                  No submissions yet.{" "}
                  <a href="#register">Create a test entry ↗</a>
                </>
              ) : (
                "No submissions assigned or available yet."
              )}
            </p>
          ) : !filteredEntries.length ? (
            <p>No matching submissions found.</p>
          ) : (
            filteredEntries.map((d) => (
              <details key={d.id}>
                <summary>
                  {d.team} · {d.status} · {d.score ?? "—"}/100
                </summary>
                <Summary entry={d} />
                {d.status === "Submitted" && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const data = Object.fromEntries(new FormData(e.target));
                      setBusy(true);
                      setActionError("");
                      try {
                        const updated = await services.entries.saveReview(
                          d.id,
                          {
                            Clarity: Number(data.Clarity),
                            Originality: Number(data.Originality),
                            Feasibility: Number(data.Feasibility),
                            Impact: Number(data.Impact),
                            notes: String(data.notes || ""),
                          },
                        );
                        setEntries((prev) =>
                          prev.map((x) => (x.id === d.id ? updated : x)),
                        );
                      } catch (err) {
                        setActionError(
                          toServiceError(err, "Could not save review.").message,
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    <div className="grid">
                      {RUBRIC_LIMITS.map(([k, n]) => (
                        <label key={k}>
                          {k} / {n}
                          <input
                            name={k}
                            type="number"
                            min="0"
                            max={n}
                            required
                            defaultValue={d.review?.[k]}
                          />
                        </label>
                      ))}
                    </div>
                    <label>
                      Private notes
                      <textarea name="notes" defaultValue={d.review?.notes} />
                    </label>
                    <button disabled={busy}>Save score</button>
                    {canManage && d.score != null && (
                      <div className="actions">
                        {["Shortlisted", "Not selected"].map((s) => (
                          <button
                            key={s}
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              if (
                                s === "Shortlisted" &&
                                finalistsCount >= settings.finalistCap
                              ) {
                                return alert("100 finalist places filled.");
                              }
                              if (!confirm("Publish “" + s + "” for " + d.team + "?")) {
                                return;
                              }
                              setBusy(true);
                              setActionError("");
                              try {
                                const updated =
                                  await services.entries.publishDecision(
                                    d.id,
                                    /** @type {"Shortlisted" | "Not selected"} */ (s),
                                  );
                                setEntries((prev) =>
                                  prev.map((x) => (x.id === d.id ? updated : x)),
                                );
                              } catch (err) {
                                setActionError(
                                  toServiceError(
                                    err,
                                    "Could not publish decision.",
                                  ).message,
                                );
                              } finally {
                                setBusy(false);
                              }
                            }}
                          >
                            Publish · {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </form>
                )}
              </details>
            ))
          )}
          {canManage && (
            <>
              <h3>Contact inbox</h3>
              {!messages.length ? (
                <p>No messages yet.</p>
              ) : (
                messages.map((m, i) => (
                  <p key={m.id || i}>
                    {m.email} — {m.message}
                  </p>
                ))
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

function AccessDenied({ session }) {
  return (
    <div role="alert">
      <h2>Access restricted</h2>
      <p>
        Signed in as {session.email} ({session.role}). The review desk is
        restricted to authorised jurors and organisers.
      </p>
      <div className="actions">
        <a className="btn" href="#student">
          Go to My entry
        </a>
        <button
          type="button"
          onClick={async () => {
            await services.auth.signOut();
            location.hash = "admin";
          }}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}

export function Portal({ route, session, authReady }) {
  if (services.configError) {
    return (
      <section className="panel">
        <ConfigBlocked />
      </section>
    );
  }
  if (route === "admin") {
    if (services.mode === "demo") {
      return (
        <section className="panel">
          <Admin session={session} />
        </section>
      );
    }
    return (
      <section className="panel">
        {!authReady ? (
          <p role="status">Checking session...</p>
        ) : !session ? (
          <Login route="admin" />
        ) : session.role !== "organiser" && session.role !== "juror" ? (
          <AccessDenied session={session} />
        ) : (
          <Admin session={session} />
        )}
      </section>
    );
  }
  return (
    <section className="panel">
      {route === "student" && !authReady ? (
        <p role="status">Checking session...</p>
      ) : route === "student" && session ? (
        <Student session={session} />
      ) : (
        <Login route={route} />
      )}
    </section>
  );
}

export function Contact() {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (services.configError) {
    return (
      <section className="panel">
        <h2>Contact us</h2>
        <ConfigBlocked />
      </section>
    );
  }

  return (
    <section className="panel">
      <h2>Contact us</h2>
      <DemoNotice />
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.target;
          const payload = Object.fromEntries(new FormData(form));
          setBusy(true);
          setSent(false);
          setError("");
          try {
            await services.enquiries.submitEnquiry({
              email: String(payload.email || ""),
              message: String(payload.message || ""),
            });
            form.reset();
            setSent(true);
          } catch (err) {
            setError(
              toServiceError(err, "Could not save your enquiry. Try again.")
                .message,
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Email
          <input type="email" name="email" required />
        </label>
        <label>
          Message
          <textarea name="message" required />
        </label>
        <button disabled={busy}>
          {services.mode === "demo" ? "Save to demo inbox" : "Send message"}
        </button>
        {error && <p role="alert">{error}</p>}
        {sent && (
          <p role="status">
            {services.mode === "demo"
              ? "Saved locally. No message was sent."
              : "Message sent to the organisers."}
          </p>
        )}
      </form>
    </section>
  );
}

export function Terms() {
  return (
    <section className="panel">
      <h2>Terms & conditions</h2>
      <DemoNotice />
      <p>
        Sample competition rules · One original entry per team of one to four
        school or college students in India. Obtain permission from your
        guardian if under 18 and from each contributor before including their
        work.
      </p>
      <p>
        Only share work you have permission to present. Leave personal and
        confidential information out of decks. Teams keep ownership and permit
        organisers to review the entry for judging.
      </p>
      <p>
        Submit before the published deadline. Final entries are locked. The jury
        reviews clarity, originality, feasibility and impact. Shortlisted teams
        must confirm attendance in Gurgaon.
      </p>
      <p>
        All dates and profiles are illustrative. Clear site data to remove local
        demo entries and files.
      </p>
      <a href="#contact">Contact the organisers ↗</a>
    </section>
  );
}
