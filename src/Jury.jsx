import React, { useRef, useState, useEffect } from "react";
import { portraits } from "./programme";

function Credit({ profile }) {
  const { file, author, name, license } = profile;
  const url =
    license === "CC0"
      ? "https://creativecommons.org/publicdomain/zero/1.0/"
      : license === "GODL-India"
        ? "https://data.gov.in/sites/default/files/Gazette_Notification_OGDL.pdf"
        : "https://creativecommons.org/licenses/" + license + "/";
  return (
    <li>
      <a
        href={
          "https://commons.wikimedia.org/wiki/File:" + encodeURIComponent(file)
        }
      >
        {name}
      </a>{" "}
      by {author} ·{" "}
      <a href={url}>
        {license.includes("/")
          ? "CC " + license.toUpperCase().replace("/", " ")
          : license}
      </a>
    </li>
  );
}
export function Jury({ children, quiet }) {
  const rail = useRef(null);
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(4);
  const pages = Math.ceil(portraits.length / size);
  useEffect(() => {
    const el = rail.current;
    const observer = new ResizeObserver(() => {
      setSize(
        Math.round(
          (el.clientWidth + 16) /
            (el.firstElementChild.getBoundingClientRect().width + 16),
        ),
      );
      setPage(Math.round(el.scrollLeft / (el.clientWidth + 16)));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  function move(direction) {
    const next = (page + direction + pages) % pages;
    rail.current.scrollTo({
      left: next * (rail.current.clientWidth + 16),
      behavior: quiet ? "instant" : "smooth",
    });
  }
  return (
    <section id="jury">
      <div className="spread">
        {children}
        <div className="pager">
          <button aria-label="Previous jurors" onClick={() => move(-1)}>
            ←
          </button>
          <span aria-live="polite">
            {page + 1} / {pages}
          </span>
          <button aria-label="Next jurors" onClick={() => move(1)}>
            →
          </button>
        </div>
      </div>
      <p>
        <strong>Sample lineup.</strong> These profiles illustrate the kinds of
        expertise we’d like on the jury. No participation or endorsement is
        confirmed.
      </p>
      <div
        className="rail"
        ref={rail}
        onScroll={(e) =>
          setPage(
            Math.round(
              e.currentTarget.scrollLeft / (e.currentTarget.clientWidth + 16),
            ),
          )
        }
      >
        {portraits.map(({ id, name, role, position, scale }) => (
          <article key={name}>
            <div className="portrait">
              <img
                loading="lazy"
                decoding="async"
                src={"/jury/" + id + ".jpg"}
                alt=""
                style={{
                  objectPosition: position,
                  transformOrigin: position,
                  scale,
                }}
              />
            </div>
            <h3>{name}</h3>
            {role}
          </article>
        ))}
      </div>
      <details>
        <summary>Photo credits</summary>
        <p>
          Images from Wikimedia Commons are resized, framed and displayed in
          grayscale. Each image retains its linked licence.
        </p>
        <ul>
          {portraits.map((p) => (
            <Credit key={p.id} profile={p} />
          ))}
        </ul>
      </details>
      <details>
        <summary>Finale speakers · Sample programme</summary>
        <p>Leela Anand — Designing for accessibility</p>
        <p>Om Varma — From a sketch to a working model</p>
        <p>Dia Gill — Testing ideas in the field</p>
      </details>
    </section>
  );
}
