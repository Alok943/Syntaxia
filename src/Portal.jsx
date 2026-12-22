import React, { useState } from "react";
const read = (key, fallback = []) =>
  JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));
const email = () => localStorage.getItem("session");
const note = (
  <p className="note">
    Local demo · Use fictional details only. Data and files stay in this
    browser. Anyone using it can access the demo admin.
  </p>
);
function deck(key, file) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("syntaxia", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      let db = request.result,
        tx = db.transaction("files", file ? "readwrite" : "readonly"),
        store = tx.objectStore("files"),
        op = file ? store.put(file, key) : store.get(key);
      tx.oncomplete = () => {
        resolve(op.result);
        db.close();
      };
      tx.onabort = () => reject(tx.error);
    };
  });
}
function Download({ entry }) {
  return (
    <button
      type="button"
      onClick={async () => {
        const file = await deck(entry.fileId).catch(() => null);
        if (!file) return alert("Deck unavailable in this browser.");
        let a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      }}
    >
      ↓ {entry.file}
    </button>
  );
}
function Login({ route }) {
  let [address, set] = useState(""),
    [otp, issue] = useState(null),
    [error, fail] = useState("");
  function send() {
    issue({
      pin: String(Math.floor(100000 + Math.random() * 900000)),
      until: Date.now() + 300000,
    });
    fail("");
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!otp) return send();
        if (Date.now() > otp.until || e.target.code.value !== otp.pin)
          return fail(
            "Invalid or expired code. Try again or request a new one.",
          );
        localStorage.setItem("session", address.trim().toLowerCase());
        location.hash = "student";
      }}
    >
      <h2>
        {otp
          ? "Verify email"
          : route === "register"
            ? "Register your team"
            : "Student sign in"}
      </h2>
      {note}
      <label>
        Team lead email
        <input
          type="email"
          required
          value={address}
          onChange={(e) => set(e.target.value)}
          readOnly={!!otp}
        />
      </label>
      {otp && (
        <>
          <p>
            No email sent. Demo code <b>{otp.pin}</b> · Valid for 5 minutes
          </p>
          <label>
            Six-digit code
            <input
              key={otp.pin}
              name="code"
              inputMode="numeric"
              maxLength="6"
              required
            />
          </label>
          <button type="button" onClick={send}>
            Resend
          </button>{" "}
          <button type="button" onClick={() => issue(null)}>
            Change email
          </button>
        </>
      )}
      <p role="alert">{error}</p>
      <button className="btn">
        {otp ? "Verify & continue" : "Get demo code"}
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
function Student() {
  const user = email();
  let [d, set] = useState(
      () =>
        read("entries").find((x) => x.email === user) || {
          email: user,
          status: "Draft",
          category: "School",
          id: "SX-" + crypto.randomUUID().slice(0, 8).toUpperCase(),
        },
    ),
    [step, go] = useState(0),
    [msg, say] = useState(""),
    [busy, wait] = useState(false);
  function edit(k, v) {
    set({ ...d, [k]: v });
    say("");
  }
  function persist(next = d) {
    save("entries", [next, ...read("entries").filter((x) => x.email !== user)]);
    set(next);
    say("Saved on this device.");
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
          onClick={() => {
            localStorage.removeItem("session");
            location.hash = "home";
          }}
        >
          Sign out
        </button>
      </div>
      {note}
      {d.status !== "Draft" ? (
        <>
          <h2>{d.status}</h2>
          <Summary entry={d} />
          {d.status === "Shortlisted" && (
            <button
              onClick={() => persist({ ...d, status: "Attendance confirmed" })}
            >
              Confirm attendance in Gurgaon
            </button>
          )}
          {d.status === "Submitted" && (
            <p>Your entry is locked. Check back here for the shortlist.</p>
          )}
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (
              step === 0 &&
              d.members?.split(",").filter((x) => x.trim()).length > 3
            )
              return say("Add up to three teammates.");
            if (step === 1 && !d.file) return say("Select a deck first.");
            if (step === 2) {
              if (read("closed", false)) return say("Submissions have closed.");
              persist({
                ...d,
                status: "Submitted",
                submitted: new Date().toISOString(),
              });
            } else {
              persist();
              go(step + 1);
              say("");
              window.scrollTo(0, 0);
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
                    let file = e.target.files[0];
                    e.target.value = "";
                    if (!file) return;
                    if (
                      !/\.(pdf|pptx)$/i.test(file.name) ||
                      !file.size ||
                      file.size > 20 * 1024 * 1024
                    )
                      return say("Choose a non-empty PDF or PPTX up to 20 MB.");
                    wait(true);
                    try {
                      let id = crypto.randomUUID();
                      await deck(id, file);
                      set((old) => ({ ...old, fileId: id, file: file.name }));
                      say("Deck ready. Save your draft or continue.");
                    } catch {
                      say("Could not store the file. Check browser storage.");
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
          <div className="actions">
            {step > 0 && (
              <button type="button" onClick={() => go(step - 1)}>
                Back
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => persist()}>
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
function Admin() {
  let [list, set] = useState(() => read("entries")),
    [q, search] = useState(""),
    [closed, toggle] = useState(() => read("closed", false));
  const entries = list.filter((x) => x.status !== "Draft");
  function update(item, patch) {
    let next = list.map((x) => (x.id === item.id ? { ...item, ...patch } : x));
    save("entries", next);
    set(next);
  }
  return (
    <>
      <h2>Review desk</h2>
      {note}
      <div className="spread">
        <strong>
          {entries.length} entries ·{" "}
          {
            entries.filter((x) =>
              ["Shortlisted", "Attendance confirmed"].includes(x.status),
            ).length
          }{" "}
          finalists
        </strong>
        <button
          onClick={() => {
            save("closed", !closed);
            toggle(!closed);
          }}
        >
          {closed ? "Open" : "Close"} submissions
        </button>
      </div>
      <label>
        Find a team
        <input
          type="search"
          placeholder="Search team, project or ID"
          onChange={(e) => search(e.target.value.toLowerCase())}
        />
      </label>
      {!entries.length && (
        <p>
          No submissions yet. <a href="#register">Create a test entry ↗</a>
        </p>
      )}
      {entries
        .filter((d) =>
          [d.team, d.title, d.id].join(" ").toLowerCase().includes(q),
        )
        .map((d) => (
          <details key={d.id}>
            <summary>
              {d.team} · {d.status} · {d.score ?? "—"}/100
            </summary>
            <Summary entry={d} />
            {d.status === "Submitted" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = Object.fromEntries(new FormData(e.target));
                  update(d, {
                    review: data,
                    score: limits.reduce((n, [k]) => n + Number(data[k]), 0),
                  });
                }}
              >
                <div className="grid">
                  {limits.map(([k, n]) => (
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
                <button>Save score</button>
                {d.score != null && (
                  <div className="actions">
                    {["Shortlisted", "Not selected"].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          if (
                            s === "Shortlisted" &&
                            entries.filter((x) =>
                              ["Shortlisted", "Attendance confirmed"].includes(
                                x.status,
                              ),
                            ).length >= 100
                          )
                            return alert("100 finalist places filled.");
                          if (
                            confirm("Publish “" + s + "” for " + d.team + "?")
                          )
                            update(d, { status: s });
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
        ))}
      <h3>Contact inbox</h3>
      {read("messages").map((m, i) => (
        <p key={i}>
          {m.email} — {m.message}
        </p>
      ))}
    </>
  );
}
const limits = [
  ["Clarity", 20],
  ["Originality", 25],
  ["Feasibility", 25],
  ["Impact", 30],
];
export function Portal({ route }) {
  return (
    <section className="panel">
      {route === "admin" ? (
        <Admin />
      ) : route === "student" && email() ? (
        <Student />
      ) : (
        <Login route={route} />
      )}
    </section>
  );
}
export function Contact() {
  const [sent, set] = useState(false);
  return (
    <section className="panel">
      <h2>Contact us</h2>
      {note}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save("messages", [
            ...read("messages"),
            Object.fromEntries(new FormData(e.target)),
          ]);
          e.target.reset();
          set(true);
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
        <button>Save to demo inbox</button>
        {sent && <p role="status">Saved locally. No message was sent.</p>}
      </form>
    </section>
  );
}
export function Terms() {
  return (
    <section className="panel">
      <h2>Terms & conditions</h2>
      {note}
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
