import { useState } from "react";
import type { Board, Seed } from "./App";
import { boardRegions } from "./boardRegions";
import { download, makeExport } from "./exportGarden";
import "./Studio.css";
type Positions = Record<string, { x: number; y: number }>;
export type Details = {
  types?: Record<string, string>;
  annotations?: Record<string, string>;
  names?: Record<string, string>;
  layouts?: Record<string, Positions>;
  links?: { from: string; to: string; board: string; kind: string }[];
};
type Props = {
  visible: () => string[];
  board: Board;
  update: (b: Board) => void;
  paid: boolean;
  user: string;
  boards: { id: string; name: string }[];
  api: (p: string, o?: RequestInit) => Promise<any>;
  saveStatus: string;
  focus: (s: Seed) => void;
};
export function Studio({
  visible,
  board: b,
  update,
  paid,
  user,
  boards,
  api,
  saveStatus,
  focus,
}: Props) {
  const [open, show] = useState(false),
    [query, search] = useState(""),
    [results, list] = useState<(Seed & { board: string; title: string })[]>([]),
    [note, msg] = useState(""),
    [sel, pick] = useState<string[]>([]),
    [media, images] = useState(true),
    [organized, grid] = useState(false),
    [lines, connect] = useState(true),
    [colors, tint] = useState(true),
    [rendered, setPreview] = useState<Awaited<ReturnType<typeof makeExport>>>(),
    [kind, setKind] = useState("Supports"),
    [versions, setVersions] = useState(b.versions || []),
    [relation, target] = useState("");
  const signature = JSON.stringify([
    sel,
    media,
    organized,
    lines,
    colors,
    b.seeds,
    b.details,
  ]);
  const [last, setLast] = useState("");
  const preview = last === signature ? rendered : undefined;
  const d = b.details || {},
    region = boardRegions(b.seeds),
    seeds = sel.length
      ? sel.flatMap((id) => b.seeds.filter((s) => id === s.id))
      : b.seeds;
  const change = (x: Details) => update({ ...b, details: { ...d, ...x } });
  const post = (body: unknown) =>
    api("boards/" + b.id, { method: "POST", body: JSON.stringify(body) });
  const run = async (fn: () => Promise<void>) => {
    msg("");
    try {
      await fn();
    } catch (e) {
      msg(String(e));
    }
  };
  const selected = b.seeds.find((s) => s.id === sel[0]);
  return (
    <>
      <button onClick={() => show(true)}>Search & tools</button>
      {open && (
        <div className="overlay">
          <div className="modal gardenStudio">
            <button
              className="close"
              onClick={() => {
                show(false);
                setPreview(undefined);
              }}
            >
              ×
            </button>
            <h2>Garden tools</h2>
            <input
              placeholder="Find a thought"
              value={query}
              onChange={(e) => {
                search(e.target.value);
                list([]);
              }}
            />
            {paid && (
              <button
                onClick={() =>
                  run(async () => {
                    const out = [];
                    for (const row of boards) {
                      if (row.id === b.id) continue;
                      const other: Board = await api("boards/" + row.id);
                      out.push(
                        ...other.seeds
                          .filter((s) =>
                            s.text.toLowerCase().includes(query.toLowerCase()),
                          )
                          .map((s) => ({
                            ...s,
                            board: row.id,
                            title: row.name,
                          })),
                      );
                    }
                    list(out);
                  })
                }
              >
                Search all gardens
              </button>
            )}
            {results.map((s) => (
              <p key={s.id}>
                <a href={"/boards/" + s.board + "?seed=" + s.id}>
                  {s.title} · {s.text.slice(0, 70)}
                </a>{" "}
                {selected && (
                  <button onClick={() => target(s.board + "/" + s.id)}>
                    Link here
                  </button>
                )}
              </p>
            ))}
            <details open>
              <summary>
                Choose seeds in outline order · {sel.length || "All"}
              </summary>
              <button onClick={() => pick([])}>Clear selection</button>
              <button
                onClick={() => {
                  const v = visible();
                  if (v.length) pick(v);
                  else msg("No visible seeds");
                }}
              >
                Visible area
              </button>
              {b.seeds
                .filter((s) =>
                  s.text.toLowerCase().includes(query.toLowerCase()),
                )
                .map((s) => (
                  <div key={s.id}>
                    <button
                      aria-pressed={sel.includes(s.id)}
                      onClick={() =>
                        pick(
                          sel.includes(s.id)
                            ? sel.filter((i) => i !== s.id)
                            : [...sel, s.id],
                        )
                      }
                    >
                      {sel.includes(s.id) ? sel.indexOf(s.id) + 1 + " · " : ""}
                      {s.text.slice(0, 65)}
                    </button>
                    <button
                      onClick={() => {
                        focus(s);
                        show(false);
                      }}
                    >
                      Locate
                    </button>
                  </div>
                ))}
            </details>
            {paid && (
              <>
                <details>
                  <summary>Regions, sources & relationships</summary>
                  {region.map((r, i) => (
                    <div key={r.id}>
                      <button onClick={() => pick(r.members)}>
                        {d.names?.[r.id] || "Region " + (i + 1)}
                      </button>
                      <button
                        onClick={() => {
                          const name = prompt("Region name");
                          if (name)
                            change({ names: { ...d.names, [r.id]: name } });
                        }}
                      >
                        Rename
                      </button>
                    </div>
                  ))}
                  {selected ? (
                    <>
                      <p>First selected · {selected.text.slice(0, 60)}</p>
                      <select
                        aria-label="Seed type"
                        value={d.types?.[selected.id] || "Thought"}
                        onChange={(e) =>
                          change({
                            types: {
                              ...d.types,
                              [selected.id]: e.target.value,
                            },
                          })
                        }
                      >
                        {[
                          "Thought",
                          "Question",
                          "Hypothesis",
                          "Evidence",
                          "Counterargument",
                          "Reference",
                          "Observation",
                          "Task",
                          "Conclusion",
                        ].map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                      <textarea
                        key={selected.id}
                        placeholder="Author · Year · Source · DOI · Page · Quotation · Interpretation"
                        defaultValue={d.annotations?.[selected.id]}
                        onBlur={(e) =>
                          change({
                            annotations: {
                              ...d.annotations,
                              [selected.id]: e.target.value,
                            },
                          })
                        }
                      />
                      <select
                        value={kind}
                        onChange={(e) => setKind(e.target.value)}
                      >
                        {[
                          "Supports",
                          "Contradicts",
                          "Explains",
                          "References",
                          "Depends on",
                          "Precedes",
                        ].map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                      <button
                        disabled={!relation && !sel[1]}
                        onClick={() => {
                          const [board, to] = relation
                            ? relation.split("/")
                            : [b.id, sel[1]];
                          change({
                            links: [
                              ...(d.links || []),
                              { board, to, from: selected.id, kind },
                            ],
                          });
                          target("");
                        }}
                      >
                        Connect to{" "}
                        {relation ? "other garden" : "second selection"}
                      </button>
                    </>
                  ) : (
                    <p>Select a seed to annotate it or two to link them.</p>
                  )}
                  {d.links?.map((l, i) => (
                    <p key={i}>
                      {b.seeds.find((s) => s.id === l.from)?.text.slice(0, 28)}{" "}
                      ·{" "}
                      <a href={"/boards/" + l.board + "?seed=" + l.to}>
                        {l.kind} ↗
                      </a>
                      <button
                        onClick={() =>
                          change({ links: d.links?.filter((x) => x !== l) })
                        }
                      >
                        Remove
                      </button>
                    </p>
                  ))}
                </details>
                <details>
                  <summary>Arrangements & history</summary>
                  <button
                    onClick={() => {
                      const name = prompt("Name this arrangement");
                      if (name)
                        change({
                          layouts: {
                            ...d.layouts,
                            [name]: Object.fromEntries(
                              b.seeds.map((s) => [s.id, { x: s.x, y: s.y }]),
                            ),
                          },
                        });
                    }}
                  >
                    Save positions
                  </button>
                  {Object.entries(d.layouts || {}).map(([k, v]) => (
                    <button
                      key={k}
                      onClick={() =>
                        update({
                          ...b,
                          seeds: b.seeds.map((s) => ({ ...s, ...v[s.id] })),
                        })
                      }
                    >
                      {k}
                    </button>
                  ))}
                  <button
                    disabled={saveStatus !== "Saved"}
                    onClick={() =>
                      run(async () => {
                        const label = prompt("Snapshot name");
                        if (label) {
                          const { id } = await post({ label });
                          setVersions([
                            { id, label, stamp: Date.now() },
                            ...versions,
                          ]);
                        }
                      })
                    }
                  >
                    Save snapshot
                  </button>
                  {versions.map((v) => (
                    <p key={v.id}>
                      {new Date(v.stamp).toLocaleString()} · {v.label}
                      <button
                        onClick={() =>
                          run(async () => {
                            const old = await post({ version: v.id });
                            if (
                              confirm(
                                "Restore " +
                                  old.seeds.length +
                                  " seeds? Current work will be backed up.",
                              )
                            ) {
                              if (saveStatus !== "Saved")
                                throw Error("Wait for save");
                              const { id } = await post({
                                label: "Before restore",
                              });
                              setVersions([
                                {
                                  id,
                                  label: "Before restore",
                                  stamp: Date.now(),
                                },
                                ...versions,
                              ]);
                              update({ ...b, ...old });
                            }
                          })
                        }
                      >
                        Restore
                      </button>
                    </p>
                  ))}
                </details>
                <button
                  disabled={saveStatus !== "Saved"}
                  onClick={() =>
                    run(async () => {
                      if (
                        confirm(
                          "Share a read-only map of all saved text and seed positions for seven days? Images and private annotations are excluded.",
                        )
                      ) {
                        const pass=prompt("Optional passphrase (8–128 characters). Leave blank for link access.");
                        if(pass===null)return;
                        const { id } = await post({ share: true, pass });
                        msg(location.origin + "/?garden=" + id);
                      }
                    })
                  }
                >
                  Share read-only map
                </button>
                <button onClick={()=>run(async()=>{if(confirm("Disable every shared link for this board?")){await post({revoke:true});msg("All links disabled.")}})}>Revoke all links</button>
              </>
            )}
            {user && (
              <details>
                <summary>Export · {seeds.length} seeds</summary>
                {paid && (
                  <>
                    {[
                      ["Images", media, images],
                      ["Organised grid", organized, grid],
                      ["Connections", lines, connect],
                      ["Regions in original layout", colors, tint],
                    ].map(([label, on, toggle]) => (
                      <label key={String(label)}>
                        <input
                          type="checkbox"
                          checked={Boolean(on)}
                          onChange={(e) =>
                            (toggle as (x: boolean) => void)(e.target.checked)
                          }
                        />
                        {String(label)}
                      </label>
                    ))}
                  </>
                )}
                <p>
                  Preview includes only selected seeds. PDF opens a print
                  window. Choose Save as PDF. ZIP includes a Markdown file with
                  its images.
                </p>
                <button
                  onClick={() =>
                    run(async () => {
                      const data = await makeExport(
                        b,
                        seeds,
                        paid && media,
                        organized,
                        lines,
                        colors,
                      );
                      setLast(signature);
                      setPreview(data);
                    })
                  }
                >
                  Prepare preview
                </button>
                {preview && (
                  <>
                    <img
                      style={{ width: "100%" }}
                      alt="Export preview"
                      src={
                        "data:image/svg+xml;charset=utf-8," +
                        encodeURIComponent(preview.svg)
                      }
                    />
                    <button
                      onClick={() =>
                        download(new Blob([preview.md]), "board.md")
                      }
                    >
                      Markdown
                    </button>
                    {paid && (
                      <>
                        <button
                          onClick={() =>
                            download(
                              new Blob([preview.svg], {
                                type: "image/svg+xml",
                              }),
                              "board.svg",
                            )
                          }
                        >
                          SVG
                        </button>
                        <button
                          onClick={() => download(preview.zip(), "garden.zip")}
                        >
                          ZIP + images
                        </button>
                        {["Map", "Tiles", "Atlas", "Document"].map((mode) => (
                          <button
                            key={mode}
                            onClick={() => run(async () => preview.print(mode))}
                          >
                            PDF · {mode}
                          </button>
                        ))}
                      </>
                    )}
                  </>
                )}
              </details>
            )}
            {user && (
              <a
                href={
                  "https://jothable.online/neu?board=" +
                  encodeURIComponent(b.id) +
                  "#" +
                  sel.join(",")
                }
                target="_blank"
                rel="noreferrer"
              >
                Send {seeds.length} seeds to Jothable ↗
              </a>
            )}
            <p role="status">{note}</p>
          </div>
        </div>
      )}
    </>
  );
}
