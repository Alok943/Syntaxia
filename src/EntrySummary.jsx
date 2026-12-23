import React, { useState } from "react";
import { services, toServiceError } from "./services";
export function DemoNotice() {
  if (services.mode !== "demo") return null;
  return (
    <p className="note">
      Local demo · Use fictional details only. Data and files stay in this
      browser. Anyone using it can access the demo admin.
    </p>
  );
}

export function Download({ entry }) {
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
            setError(
              toServiceError(err, "Deck unavailable in this browser.").message,
            );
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

export function Summary({ entry: d }) {
  return (
    <article>
      <small>
        {d.id} · {d.status}
      </small>
      <h3>
        {d.team} / {d.title}
      </h3>
      <p>
        {[d.lead, d.category, d.institution, d.city]
          .filter(Boolean)
          .join(" · ")}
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
