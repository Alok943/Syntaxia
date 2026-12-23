import React, { useCallback, useEffect, useState } from "react";
import {
  DEMO_EMAIL,
  PRIZE_AMOUNTS,
  createEmptyEntry,
  formatSubmittedIST,
  projectSummary,
  toServiceError,
} from "./services";
import { useServices } from "./services/context";
import { EntryArtwork, EntryProgress } from "./EntryArtwork";
import "./entry.css";
import "./info.css";
import { DemoNotice, Download, Summary } from "./EntrySummary";
import { ReviewDesk } from "./ReviewDesk";

function ConfigBlocked() {
  const services = useServices();
  return (
    <div role="alert" className="note">
      <strong>Service unavailable</strong>
      <p>{services.configError}</p>
    </div>
  );
}

function Login({ route }) {
  const services = useServices();
  const [address, setAddress] = useState("");
  const [otp, setOtp] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const isStaff = route === "admin";
  const registering = route === "register";

  useEffect(() => {
    if (!otp?.resendAvailableAt || services.mode === "demo") {
      setCooldown(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((otp.resendAvailableAt - Date.now()) / 1000));
      setCooldown(remaining);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [otp, services]);

  async function send() {
    if (address.trim().toLowerCase() === DEMO_EMAIL) {
      location.hash = "demo";
      return;
    }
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
            administrator. Just looking? <a href="#demo">Explore demo</a> with
            sample data.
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
                aria-describedby={otp.demoPin ? undefined : "otp-help"}
                autoComplete="one-time-code"
                autoFocus
                placeholder="000000"
                inputMode="numeric"
                maxLength="6"
                required
              />
            </label>
            {!otp.demoPin && (
              <p id="otp-help" className="code-hint">
                Didn’t receive your code? Check your spam or junk folder.
              </p>
            )}
            <div className="code-options">
              <button type="button" disabled={busy || cooldown > 0} onClick={send}>
                {cooldown > 0 ? `Resend in ${cooldown}s` : "Resend"}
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

function TeamInvitations({ disabled }) {
  const services = useServices();
  const [invites, setInvites] = useState({ sent: [], received: [] });
  const [inviteEmail, setInviteEmail] = useState("");
  const [tokenInput, setTokenInput] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!services.entries.listInvitations) return;
    try {
      setInvites(await services.entries.listInvitations());
    } catch {
      // Non-blocking secondary panel
    }
  }, [services]);

  useEffect(() => {
    load();
  }, [load]);

  if (!services.entries.createInvitation) return null;

  return (
    <details className="invite-panel">
      <summary>
        Verified team invitations ({invites.sent.length} sent · {invites.received.length} received)
      </summary>
      <p>
        Invite teammates by verified email (up to 4 total including the lead).
        Each accepted student can belong to only one team per edition.
      </p>
      {!disabled && (
        <div className="actions">
          <input
            type="email"
            aria-label="Teammate email"
            placeholder="teammate@example.org"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !inviteEmail.trim()}
            onClick={async () => {
              setBusy(true);
              setError("");
              setStatus("");
              try {
                const created = await services.entries.createInvitation(inviteEmail);
                setInviteEmail("");
                setStatus(
                  created.demoToken
                    ? `Invite created (demo token: ${created.demoToken})`
                    : `Invitation sent to ${created.invitedEmail}.`,
                );
                await load();
              } catch (err) {
                setError(toServiceError(err, "Could not create invitation.").message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Send invite
          </button>
        </div>
      )}
      {invites.sent.length > 0 && (
        <ul>
          {invites.sent.map((i) => (
            <li key={i.id}>
              {i.invitedEmail} · <strong>{i.status}</strong>
              {i.demoToken && i.status === "pending" ? ` (${i.demoToken})` : ""}
              {i.status === "pending" && !disabled && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await services.entries.revokeInvitation(i.id);
                      await load();
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Revoke
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {invites.received.some((i) => i.status === "pending") && (
        <div className="actions">
          <input
            type="text"
            aria-label="Invitation token"
            placeholder="Paste invitation token"
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !tokenInput.trim()}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await services.entries.respondInvitation(tokenInput, true);
                setTokenInput("");
                setStatus("Invitation accepted.");
                await load();
              } catch (err) {
                setError(toServiceError(err, "Could not accept invitation.").message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Accept
          </button>
          <button
            type="button"
            disabled={busy || !tokenInput.trim()}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await services.entries.respondInvitation(tokenInput, false);
                setTokenInput("");
                setStatus("Invitation declined.");
                await load();
              } catch (err) {
                setError(toServiceError(err, "Could not decline invitation.").message);
              } finally {
                setBusy(false);
              }
            }}
          >
            Decline
          </button>
        </div>
      )}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </details>
  );
}

export function Student({ session }) {
  const services = useServices();
  const user = session.email;
  const [d, setD] = useState(null);
  const [compSettings, setCompSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [step, go] = useState(0);
  const [msg, say] = useState("");
  const [actionError, setActionError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, wait] = useState(false);
  const [submitKey, setSubmitKey] = useState(() => crypto.randomUUID());

  const loadEntry = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    setConflict(false);
    setActionError("");
    try {
      const [existing, cfg] = await Promise.all([
        services.entries.getMyEntry(),
        services.settings.getSettings().catch(() => null),
      ]);
      setD(existing || createEmptyEntry(user));
      setCompSettings(cfg);
      setDirty(false);
    } catch (err) {
      setLoadError(toServiceError(err, "Could not load your entry.").message);
    } finally {
      setLoading(false);
    }
  }, [user, services]);

  useEffect(() => {
    loadEntry();
  }, [loadEntry]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function edit(k, v) {
    setD((old) => ({ ...old, [k]: v }));
    setDirty(true);
    say("");
    setActionError("");
    setConflict(false);
    setSubmitKey(crypto.randomUUID());
  }

  function editSummary(text) {
    edit("problem", text);
    edit("solution", text);
  }

  async function persist(next = d) {
    wait(true);
    say("");
    setActionError("");
    setConflict(false);
    try {
      const saved = await services.entries.saveDraft({
        ...next,
        expectedVersion: next.version ?? 0,
      });
      setD(saved);
      setDirty(false);
      say(services.mode === "demo" ? "Saved on this device." : "Draft saved.");
      return true;
    } catch (err) {
      const serviceErr = toServiceError(err, "Could not save draft.");
      if (
        serviceErr.code === "VERSION_CONFLICT" ||
        serviceErr.code === "ENTRY_LOCKED"
      ) {
        setConflict(true);
      }
      setActionError(serviceErr.message);
      return false;
    } finally {
      wait(false);
    }
  }

  async function handleAttendance(action) {
    wait(true);
    setActionError("");
    try {
      const updated = services.entries.respondAttendance
        ? await services.entries.respondAttendance(action)
        : await services.entries.confirmAttendance();
      setD(updated);
    } catch (err) {
      setActionError(
        toServiceError(err, "Could not update attendance response.").message,
      );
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

  const submittedIST = formatSubmittedIST(d?.submitted);
  const lastSavedIST = formatSubmittedIST(d?.updatedAt);
  const windowLabel = compSettings?.effectiveStatus === "closed"
    ? "Submissions closed"
    : compSettings?.effectiveStatus === "not_open"
      ? "Not open yet"
      : "Accepting entries";

  return (
    <div className="entry-layout student-layout">
      <EntryArtwork
        mode={d && d.status !== "Draft" ? "complete" : "draft"}
        step={step}
      />
      <div className="entry-form student-form">
        <div className="spread account-line">
          <span>{user}</span>
          {services.mode !== "walkthrough" && <button
            disabled={busy}
            onClick={async () => {
              if (dirty && !confirm("You have unsaved changes. Sign out anyway?")) return;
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
          </button>}
        </div>
        {compSettings && (
          <p className="window-meta">
            <strong>{windowLabel}</strong>
            {compSettings.opensAt && compSettings.closesAt
              ? ` · ${formatSubmittedIST(compSettings.opensAt)} to ${formatSubmittedIST(compSettings.closesAt)}`
              : ""}
          </p>
        )}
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
            {submittedIST && (
              <p className="note">
                Receipt ID <strong>{d.id}</strong> · Submitted {submittedIST}
              </p>
            )}
            {(d.stallCode || d.pitchSlot || d.prizeRank) && (
              <p className="note">
                {d.stallCode ? `Stall ${d.stallCode}` : ""}
                {d.stallCode && d.pitchSlot ? " · " : ""}
                {d.pitchSlot ? `Pitch slot ${d.pitchSlot}` : ""}
                {d.prizeRank ? ` · Prize #${d.prizeRank} (${PRIZE_AMOUNTS[d.prizeRank] || ""})` : ""}
              </p>
            )}
            <Summary entry={d} />
            {d.status === "Shortlisted" && (
              <div className="actions">
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => handleAttendance("confirm")}
                >
                  Confirm attendance in Gurgaon
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    if (confirm("Decline your finalist place in Gurgaon?")) {
                      handleAttendance("decline");
                    }
                  }}
                >
                  Decline place
                </button>
              </div>
            )}
            {d.status === "Submitted" && (
              <p>Your entry is locked. Check back here for the shortlist.</p>
            )}
            {d.status === "Attendance declined" && (
              <p>You declined this finalist place. Contact organisers if this was an error.</p>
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
              setConflict(false);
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
                  const submitted = await services.entries.submitEntry({
                    ...d,
                    expectedVersion: d.version ?? 0,
                    idempotencyKey: submitKey,
                    termsAccepted: true,
                    termsVersion: "2027-v1",
                    guardianConsent: true,
                  });
                  setD(submitted);
                  setDirty(false);
                  say("Submitted.");
                } catch (err) {
                  const serviceErr = toServiceError(
                    err,
                    "Could not submit your entry.",
                  );
                  if (
                    serviceErr.code === "VERSION_CONFLICT" ||
                    serviceErr.code === "ENTRY_LOCKED"
                  ) {
                    setConflict(true);
                  }
                  say(serviceErr.message);
                  setActionError(serviceErr.message);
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
            <EntryProgress step={step} />
            <h2>{["Your team", "Your idea", "Review entry"][step]}</h2>
            {lastSavedIST && (
              <small>Last saved {lastSavedIST}{dirty ? " · Unsaved changes" : ""}</small>
            )}
            {step === 0 ? (
              <>
                <div className="team-fields">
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
                {d.unresolvedMembersCount > 0 && services.mode === "live" && (
                  <p className="note">
                    {d.unresolvedMembersCount} listed teammate(s) are not yet
                    verified via email invitation.
                  </p>
                )}
                <TeamInvitations disabled={false} />
              </>
            ) : step === 1 ? (
              <>
                {field("title", "Project title")}
                <label>
                  Give a summary of your project/work
                  <textarea
                    required
                    maxLength={3000}
                    value={projectSummary(d)}
                    onChange={(e) => editSummary(e.target.value)}
                    onBlur={(e) => {
                      const trimmed = e.target.value.trim();
                      if (trimmed !== e.target.value) editSummary(trimmed);
                    }}
                  />
                </label>
                {field("link", "Prototype URL · optional", "url", false)}
                <label>
                  Presentation · PDF or PPTX up to 20 MB
                  <input
                    type="file"
                    accept=".pdf,.pptx"
                    disabled={busy}
                    onChange={async (e) => {
                      const file = e.target.files[0];
                      e.target.value = "";
                      if (!file) return;
                      setActionError("");
                      setConflict(false);
                      try {
                        services.decks.validateFile(file, compSettings?.maxDeckBytes);
                      } catch (err) {
                        return say(
                          toServiceError(
                            err,
                            "Choose a non-empty PDF or PPTX up to 20 MB.",
                          ).message,
                        );
                      }
                      wait(true);
                      say("Uploading presentation...");
                      try {
                        const uploaded = await services.decks.uploadDeck(
                          file,
                          (statusText) => {
                            say(statusText);
                          },
                        );
                        setD((old) => ({
                          ...old,
                          fileId: uploaded.fileId,
                          file: uploaded.fileName,
                        }));
                        setDirty(true);
                        setSubmitKey(crypto.randomUUID());
                        say("Deck ready. Save your draft or continue.");
                      } catch (err) {
                        const message = toServiceError(
                          err,
                          "Could not upload the file. Your previous deck was kept.",
                        ).message;
                        say("");
                        setActionError(message);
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
              <div role="alert" className="note">
                <p>{actionError}</p>
                {conflict && (
                  <button type="button" disabled={busy} onClick={loadEntry}>
                    Reload latest draft
                  </button>
                )}
              </div>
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
  const services = useServices();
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
  const services = useServices();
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
  const services = useServices();
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (services.configError) {
    return (
      <section className="panel info-page">
        <h2>Contact us</h2>
        <ConfigBlocked />
      </section>
    );
  }

  return (
    <section className="panel entry-page info-page">
      <div className="entry-layout">
        <EntryArtwork mode="signin" />
        <form
          className="entry-form contact-form"
          aria-busy={busy}
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.target;
            const payload = Object.fromEntries(new FormData(form));
            setBusy(true);
            setSent(false);
            setError("");
            try {
              const ack = await services.enquiries.submitEnquiry({
                email: String(payload.email || ""),
                message: String(payload.message || ""),
              });
              if (ack?.ok) {
                form.reset();
                setSent(true);
              }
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
          <div className="entry-heading">
            <small>Support</small>
            <h2>Contact us</h2>
            <p>Questions about eligibility, teams, decks or judging? Send a message.</p>
          </div>
          <label>
            Email
            <input type="email" name="email" required />
          </label>
          <label>
            Message
            <textarea name="message" required />
          </label>
          <button className="btn" disabled={busy}>
            {services.mode === "demo" ? "Save to demo inbox" : "Send message"}
          </button>
          {error && <p role="alert">{error}</p>}
          {sent && (
            <p className="contact-success" role="status">
              {services.mode === "demo"
                ? "Saved locally. No message was sent."
                : "Message sent to the organisers."}
            </p>
          )}
          <div className="info-links">
            <a href="#terms">Terms & conditions ↗</a>
            <a href="#home">Back home</a>
          </div>
          <DemoNotice />
        </form>
      </div>
    </section>
  );
}

const sampleRules = [
  [
    "01",
    "Eligibility & teams",
    "One original entry per team of one to four school or college students in India. Obtain permission from your guardian if under 18 and from each contributor before including their work.",
  ],
  [
    "02",
    "Ownership & privacy",
    "Only share work you have permission to present. Leave personal and confidential information out of decks. Teams keep ownership and permit organisers to review the entry for judging.",
  ],
  [
    "03",
    "Submissions & judging",
    "Submit before the published deadline. Final entries are locked. The jury reviews clarity, originality, feasibility and impact. Shortlisted teams must confirm attendance in Gurgaon.",
  ],
  [
    "04",
    "Preview notice",
    "All dates and profiles are illustrative. Clear site data to remove local demo entries and files.",
  ],
];

export function Terms() {
  return (
    <section className="panel entry-page info-page">
      <div className="entry-layout terms-layout">
        <EntryArtwork mode="complete" />
        <div className="entry-form terms-copy">
          <div className="entry-heading">
            <small>Sample competition rules</small>
            <h2>Terms & conditions</h2>
            <p>Read these guidelines before submitting your entry.</p>
          </div>
          <ol>
            {sampleRules.map(([index, title, body]) => (
              <li key={index}>
                <span className="index">{index}</span>
                <div>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="info-links">
            <a href="#contact">Contact the organisers ↗</a>
            <a className="btn" href="#register">
              Register your team
            </a>
          </div>
          <DemoNotice />
        </div>
      </div>
    </section>
  );
}
