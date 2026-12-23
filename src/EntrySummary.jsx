import React, { useEffect, useState } from "react";
import { projectSummary, toServiceError } from "./services";
import { useServices } from "./services/context";

export function DemoNotice() {
  const services = useServices();
  if (services.mode !== "demo") return null;
  return (
    <p className="note">
      Local demo · Use fictional details only. Data and files stay in this
      browser. Anyone using it can access the demo admin.
    </p>
  );
}

export function Download({ entry }) {
  const services = useServices();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const isPdf = /\.pdf$/i.test(entry.file || "") || entry.deckMimeType === "application/pdf";
  const isPptx = /\.pptx$/i.test(entry.file || "");

  function closePreview() {
    setPreviewOpen(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl("");
    }
  }

  async function openPreview() {
    if (!entry.fileId) return;
    setBusy(true);
    setError("");
    try {
      const fn = services.decks.previewDeck
        ? services.decks.previewDeck.bind(services.decks)
        : services.decks.downloadDeck.bind(services.decks);
      const { blob } = await fn(entry.fileId, entry.file);
      const pdfBlob =
        blob.type === "application/pdf" ? blob : new Blob([blob], { type: "application/pdf" });
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(pdfBlob));
      setPreviewOpen(true);
    } catch (err) {
      setError(
        toServiceError(
          err,
          "Preview unavailable or access link expired. Try downloading again.",
        ).message,
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="deck-controls">
      <div className="actions">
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
        {isPdf && entry.fileId && (
          <button
            type="button"
            disabled={busy}
            aria-expanded={previewOpen}
            onClick={() => (previewOpen ? closePreview() : openPreview())}
          >
            {previewOpen ? "Close preview" : "Preview PDF"}
          </button>
        )}
      </div>
      {isPptx && (
        <small className="preview-fallback">
          Inline preview is available for PDF files only. Download this PPTX to view it locally.
        </small>
      )}
      {previewOpen && previewUrl && (
        <div
          className="pdf-preview-frame"
          role="region"
          aria-label={`PDF preview: ${entry.file}`}
          onKeyDown={(e) => {
            if (e.key === "Escape") closePreview();
          }}
        >
          <iframe
            title={`Preview of ${entry.file}`}
            src={previewUrl}
            style={{ width: "100%", height: "420px", border: "1px solid #c7c2b9", borderRadius: "8px", background: "#fff" }}
          />
          <button type="button" onClick={closePreview}>
            Close preview (Esc)
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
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
      <strong>Project summary</strong>
      <p style={{ whiteSpace: "pre-line" }}>{projectSummary(d)}</p>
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
