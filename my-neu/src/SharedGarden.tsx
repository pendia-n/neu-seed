import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { boardRegions } from "./boardRegions";
import "./SharedGarden.css";
type Snapshot = {
  name: string;
  seeds: { x: number; y: number; text: string }[];
};
export function SharedGarden({ link }: { link: string }) {
  const [garden, set] = useState<Snapshot>(),
    [status, say] = useState("Opening garden…"),
    [locked, lock] = useState(false);
  const [dark, toggle] = useState(() => {
    try {
      return localStorage.getItem("myneu-theme") === "dark";
    } catch {
      return false;
    }
  });
  async function open(signal?: AbortSignal, body?: string) {
    try {
      const r = await fetch("/api/shared?id=" + encodeURIComponent(link), {
        signal,
        method: body ? "POST" : "GET",
        body,
        cache: "no-store",
      });
      if (signal?.aborted) return;
      if (r.status === 401) {
        lock(true);
        say(
          body
            ? "That passphrase didn’t match. Try again."
            : "This map requires a passphrase.",
        );
        return;
      }
      if (!r.ok) {
        lock(false);
        say("This link has expired or been revoked.");
        return;
      }
      const snapshot = await r.json();
      if (!signal?.aborted) set(snapshot);
    } catch {
      if (!signal?.aborted)
        say("Unable to load the garden. Check your connection and reload.");
    }
  }
  useEffect(() => {
    const req = new AbortController();
    void open(req.signal);
    return () => req.abort();
  }, [link]);
  return (
    <main className="app shared" data-theme={dark ? "dark" : "light"}>
      <div className="sharebar">
        <a href="/" className="brand">
          <img src="/neu.svg" width="36" alt="" />
          myneu
        </a>
        <span>Shared garden · Read only</span>
        <button className="theme-toggle" onClick={() => toggle(!dark)}>
          {dark ? "Light" : "Dark"}
        </button>
      </div>
      {garden ? (
        <MapReader garden={garden} />
      ) : (
        <section className="unlock">
          <p role="status">{status}</p>
          {locked && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const p = e.currentTarget.elements.namedItem(
                  "pass",
                ) as HTMLInputElement;
                void open(undefined, p.value);
                p.value = "";
              }}
            >
              <input
                name="pass"
                type="password"
                aria-label="Passphrase"
                placeholder="Passphrase"
                required
                maxLength={128}
              />
              <button className="primary">Open map</button>
            </form>
          )}
        </section>
      )}
    </main>
  );
}
function MapReader({ garden }: { garden: Snapshot }) {
  const [list, show] = useState(false),
    [scale, zoom] = useState(1),
    [reading, read] = useState("");
  const pane = useRef<HTMLDivElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const { nodes, w, h, regions, paths } = useMemo(() => {
    const left = Math.min(...garden.seeds.map((s) => s.x)) - 34,
      top = Math.min(...garden.seeds.map((s) => s.y)) - 34;
    const nodes = garden.seeds.map((s, i) => ({
      ...s,
      x: s.x - left,
      y: s.y - top,
      id: String(i),
      text: s.text || "Image omitted",
    }));
    const paths = ["", "", ""];
    nodes.forEach((a, i) => {
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j],
          d = Math.hypot(a.x - b.x, a.y - b.y);
        if (d < 400)
          paths[d < 220 ? 0 : d < 310 ? 1 : 2] +=
            "M" +
            (a.x + 80) +
            " " +
            (a.y + 45) +
            "L" +
            (b.x + 80) +
            " " +
            (b.y + 45);
      }
    });
    return {
      nodes,
      paths,
      regions: boardRegions(nodes),
      w: Math.max(1, ...nodes.map((n) => n.x + 194)),
      h: Math.max(1, ...nodes.map((n) => n.y + 124)),
    };
  }, [garden]);
  function fit() {
    const el = pane.current;
    if (el) zoom(Math.min(1, el.clientWidth / w, el.clientHeight / h));
  }
  useLayoutEffect(fit, [list, w, h]);
  function resize(next: number) {
    const el = pane.current;
    if (!el) return;
    const x = (el.scrollLeft + el.clientWidth / 2) / scale,
      y = (el.scrollTop + el.clientHeight / 2) / scale;
    zoom(next);
    requestAnimationFrame(() =>
      el.scrollTo(
        x * next - el.clientWidth / 2,
        y * next - el.clientHeight / 2,
      ),
    );
  }
  return (
    <>
      <div className="sharebar">
        <h1>{garden.name}</h1>
        <span>{nodes.length} seeds</span>
        <button className="secondary" onClick={() => show(!list)}>
          {list ? "Map" : "List"}
        </button>
        {!list && (
          <>
            <button className="secondary" onClick={fit}>
              Fit
            </button>
            <button
              className="secondary"
              aria-label="Zoom out"
              onClick={() => resize(Math.max(0.01, scale / 1.5))}
            >
              −
            </button>
            <button
              className="secondary"
              aria-label="Zoom in"
              onClick={() => resize(Math.min(3, scale * 1.5))}
            >
              +
            </button>
          </>
        )}
      </div>
      {!nodes.length ? (
        <p>This garden is empty.</p>
      ) : list ? (
        <section className="sharelist">
          {nodes.map((s) => (
            <p key={s.id}>{s.text}</p>
          ))}
        </section>
      ) : (
        <div
          className="sharepane"
          ref={pane}
          tabIndex={0}
          aria-label="Read-only map"
        >
          <div
            style={{
              width: w * scale,
              height: h * scale,
              overflow: "hidden",
              margin: "auto",
              flexShrink: 0,
            }}
          >
            <div
              style={{
                width: w,
                height: h,
                position: "relative",
                transformOrigin: "0 0",
                transform: "scale(" + scale + ")",
              }}
            >
              <svg
                className="connections"
                width={w}
                height={h}
                aria-hidden="true"
              >
                {regions.map((r) => (
                  <polygon
                    key={r.id}
                    points={r.points}
                    className="board-region"
                    data-color={r.color}
                  />
                ))}
                {paths.map((d, i) => (
                  <path
                    key={i}
                    className={
                      ["connection-near", "connection-mid", "connection-far"][i]
                    }
                    d={d}
                    fill="none"
                    stroke="#8da98c"
                    strokeWidth="2"
                  />
                ))}
              </svg>
              {nodes.map((s) => (
                <button
                  key={s.id}
                  aria-label={s.text}
                  className={"seed" + (scale < 0.55 ? " dot" : "")}
                  style={{
                    left: s.x + (scale < 0.55 ? 70 : 0),
                    top: s.y + (scale < 0.55 ? 35 : 0),
                  }}
                  onClick={() => {
                    read(s.text);
                    dialog.current?.showModal();
                  }}
                >
                  {scale >= 0.55 && (
                    <span className="seed-text-preview">{s.text}</span>
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
      <dialog ref={dialog} className="modal">
        <p>{reading}</p>
        <button className="primary" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </dialog>
    </>
  );
}
