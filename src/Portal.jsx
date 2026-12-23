import React, { useCallback, useEffect, useState } from "react";
import { createEmptyEntry, services, toServiceError } from "./services";

import { EntryArtwork, EntryProgress } from "./EntryArtwork";
import "./entry.css";
import { DemoNotice, Download, Summary } from "./EntrySummary";
import { ReviewDesk } from "./ReviewDesk";
import { PaperPlane, RuleSheet } from "./InfoArtwork";
import "./info.css";
function ConfigBlocked() {
  return (
    <div role="alert" className="note">
      <strong>Service unavailable</strong>
      <p>{services.configError}</p>
    </div>
  );
}

function Login({ route }) {
  const [address, setAddress] = useState("");
  const [otp, setOtp] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isStaff = route === "admin";
  const registering = route === "register";

  async function send() {
    setBusy(true);
    setError("");
    try {
      const challenge = await services.auth.requestOtp(address);
      setOtp(challenge);
    } catch (err) {
      setError(
        toServiceError(err, "Could not send verification code.").message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="entry-layout">
      <EntryArtwork
        mode={otp ? "verify" : registering ? "register" : "signin"}
      />
      <form
        className="entry-form login-form"
        aria-busy={busy}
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
        <div className="entry-heading" key={otp ? "verify" : "email"}>
          <small>
            {isStaff
              ? "Staff access"
              : registering
                ? "Team registration"
                : "Student access"}{" "}
            · {otp ? "02" : "01"} / 02
          </small>
          <h2>
            {otp
              ? "Verify email"
              : isStaff
                ? "Staff sign in"
                : route === "register"
                  ? "Register your team"
                  : "Student sign in"}
          </h2>
          <p>
            {otp
              ? otp.demoPin
                ? "Use the demo code below to continue."
                : "Enter the six-digit code we sent to your email."
              : isStaff
                ? "Enter your work email to access the review desk."
                : registering
                  ? "Start with the team lead’s email. You can enter solo or with up to three teammates."
                  : "Use the team lead’s email to continue a draft or check your entry."}
          </p>
        </div>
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
            autoComplete="email"
            placeholder="name@example.com"
            required
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            readOnly={!!otp}
          />
        </label>
        {otp && (
          <>
            {otp.demoPin ? (
              <p className="code-hint" role="status">
                No email sent. Demo code <b>{otp.demoPin}</b> · Valid for 5
                minutes
              </p>
            ) : null}
            <label>
              Six-digit code
              <input
                key={otp.demoPin || otp.expiresAt}
                name="code"
                autoComplete="one-time-code"
                autoFocus
                placeholder="000000"
                inputMode="numeric"
                maxLength="6"
                required
              />
            </label>
            <div className="code-options">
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
            </div>
          </>
        )}
        <p role="alert">{error}</p>
        <button className="btn" disabled={busy}>
          {busy
            ? "Please wait…"
            : otp
              ? "Verify & continue"
              : services.mode === "demo"
                ? "Get demo code"
                : "Send verification code"}
        </button>
        {!isStaff && !otp && (
          <p className="entry-switch">
            {registering ? "Already registered? " : "New to Syntaxia? "}
            <a href={registering ? "#signin" : "#register"}>
              {registering ? "Sign in" : "Register your team"} ↗
            </a>
          </p>
        )}
        <DemoNotice />
      </form>
    </div>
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
          onBlur={(e) => {
            const trimmed = e.target.value.trim();
            if (trimmed !== e.target.value) {
              setD((old) => ({ ...old, [k]: trimmed }));
            }
          }}
        />
      </label>
    );
  }
  return (
    <div className="entry-layout student-layout">
      <EntryArtwork
        mode={d && d.status !== "Draft" ? "complete" : "draft"}
        step={step}
      />
      <div className="entry-form student-form">
        <div className="spread account-line">
          <span>{user}</span>{" "}
          <button
            disabled={busy}
            onClick={async () => {
              wait(true);
              try {
                await services.auth.signOut();
                location.hash = "home";
              } catch (err) {
                setActionError(
                  toServiceError(err, "Could not sign out.").message,
                );
              } finally {
                wait(false);
              }
            }}
          >
            Sign out
          </button>
        </div>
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
            <h2 className="entry-result">{d.status}</h2>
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
                      toServiceError(err, "Could not confirm attendance.")
                        .message,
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
            key={step}
            aria-busy={busy}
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
            <EntryProgress step={step} />{" "}
            <h2>{["Your team", "Your idea", "Review entry"][step]}</h2>
            {step === 0 ? (
              <div className="team-fields">
                {" "}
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
                {field("city", "City")}
                {field("institution", "Institution")}
                {field(
                  "members",
                  "Other members · optional, up to 3 names separated by commas",
                  "text",
                  false,
                )}
              </div>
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
                    disabled={busy}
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
            {actionError && actionError !== msg && (
              <p role="alert">{actionError}</p>
            )}
            <div className="actions">
              {step > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    go(step - 1);
                    window.scrollTo(0, 0);
                  }}
                >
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
            <p role="status">{msg}</p>
          </form>
        )}
        <DemoNotice />
      </div>
    </div>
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
    if (
      services.mode === "demo" ||
      (authReady && ["organiser", "juror"].includes(session?.role))
    ) {
      return (
        <ReviewDesk
          key={
            services.mode === "demo"
              ? "demo"
              : [session.userId || session.email, session.role].join(":")
          }
          session={session}
        />
      );
    }
    return (
      <section className={authReady && !session ? "panel entry-page" : "panel"}>
        {!authReady ? (
          <p role="status">Checking session...</p>
        ) : !session ? (
          <Login route="admin" />
        ) : (
          <AccessDenied session={session} />
        )}
      </section>
    );
  }
  return (
    <section className="panel entry-page">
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

  return (
    <section className="panel entry-page info-page">
      <div className="entry-layout">
        <EntryArtwork mode="contact">
          <PaperPlane sent={sent} />
        </EntryArtwork>
        <div className="entry-form contact-form">
          <div className="entry-heading">
            <small>Syntaxia · Organisers</small>
            <h2>Contact us</h2>
            <p>
              Have a question about registration, your pitch deck or the finale?
              Ask the organising team.
            </p>
          </div>
          {services.configError ? (
            <ConfigBlocked />
          ) : (
            <>
              <DemoNotice />
              <form
                aria-busy={busy}
                onInput={() => {
                  setSent(false);
                  setError("");
                }}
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
                      toServiceError(
                        err,
                        "Could not save your enquiry. Try again.",
                      ).message,
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Email
                  <input
                    type="email"
                    name="email"
                    autoComplete="email"
                    placeholder="name@example.com"
                    readOnly={busy}
                    required
                  />
                </label>
                <label>
                  Message
                  <textarea
                    name="message"
                    rows="5"
                    placeholder="What would you like to know?"
                    readOnly={busy}
                    required
                  />
                </label>
                <button className="btn" disabled={busy}>
                  {busy
                    ? "Please wait…"
                    : services.mode === "demo"
                      ? "Save to demo inbox"
                      : "Send message"}
                </button>
                {error && <p role="alert">{error}</p>}
                {sent && (
                  <p className="contact-success" role="status">
                    {services.mode === "demo"
                      ? "Saved locally. No message was sent."
                      : "Message sent to the organisers."}
                  </p>
                )}
              </form>
              <p className="info-links">
                <a href="#faqs">Browse FAQs ↗</a>
                <a href="#terms">Terms &amp; conditions ↗</a>
              </p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
const rules = [
  [
    "Teams and permissions",
    "One original entry per team of one to four school or college students in India. Obtain permission from your guardian if under 18 and from each contributor before including their work.",
  ],
  [
    "Ownership and privacy",
    "Only share work you have permission to present. Leave personal and confidential information out of decks. Teams keep ownership and permit organisers to review the entry for judging.",
  ],
  [
    "Submission and judging",
    "Submit before the published deadline. Final entries are locked. The jury reviews clarity, originality, feasibility and impact. Shortlisted teams must confirm attendance in Gurgaon.",
  ],
  [
    "Dates and demo data",
    "All dates and profiles are illustrative. Clear site data to remove local demo entries and files.",
  ],
];
export function Terms() {
  return (
    <section className="panel entry-page info-page">
      <div className="entry-layout terms-layout">
        <EntryArtwork mode="terms">
          <RuleSheet />
        </EntryArtwork>
        <div className="entry-form terms-copy">
          <div className="entry-heading">
            <small>Sample competition rules</small>
            <h2>Terms &amp; conditions</h2>
          </div>
          <DemoNotice />
          <ol>
            {rules.map(([title, body], i) => (
              <li key={title} style={{ animationDelay: 0.09 * i + "s" }}>
                <span aria-hidden="true" className="index">
                  0{i + 1}
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="info-links">
            <a className="btn" href="#contact">
              Contact the organisers ↗
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
