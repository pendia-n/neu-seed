import type { Board, Seed } from "./App";
import { boardRegions } from "./boardRegions";
import { zipSync, strToU8 } from "fflate";
const esc = (x: string) =>
  x
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
export function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export async function makeExport(
  b: Board,
  seeds: Seed[],
  media: boolean,
  organized: boolean,
  lines: boolean,
  colors: boolean,
) {
  if (!seeds.length) throw Error("Choose at least one seed");
  const files: Record<string, Uint8Array> = {},
    pics: Record<string, string> = {};
  const nodes = seeds.map((s, i) => ({
    ...s,
    x: organized ? (i % 4) * 230 : s.x,
    y: organized ? Math.floor(i / 4) * 205 : s.y,
  }));
  const left = Math.min(...nodes.map((n) => n.x)) - 28,
    top = Math.min(...nodes.map((n) => n.y)) - 36;
  const w = Math.max(...nodes.map((n) => n.x)) - left + 220,
    h = Math.max(...nodes.map((n) => n.y)) - top + 204;
  const regions = boardRegions(seeds);
  let svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    [left, top, w, h].join(" ") +
    '" width="' +
    w +
    '" height="' +
    h +
    '"><rect x="' +
    left +
    '" y="' +
    top +
    '" width="' +
    w +
    '" height="' +
    h +
    '" fill="#f3f5ec"/>';
  const palette: Record<string, string> = {
    sage: "#85ac6c",
    blue: "#578fc9",
    violet: "#a17bd1",
    rose: "#c87591",
    amber: "#d99c36",
    teal: "#268376",
  };
  if (colors && !organized)
    for (const r of regions)
      svg +=
        '<polygon points="' +
        r.points +
        '" fill="' +
        palette[r.color] +
        '" opacity=".32"/>';
  const edges: { from: number; to: number; band: string }[] = [];
  seeds.forEach((s, i) =>
    seeds.slice(i + 1).forEach((t, k) => {
      const j = k + i + 1,
        d = Math.hypot(s.x - t.x, s.y - t.y);
      if (d >= 400) return;
      const band = d < 220 ? "near" : d < 310 ? "medium" : "far";
      if (lines) {
        edges.push({ from: i + 1, to: j + 1, band });
        svg +=
          '<line x1="' +
          (nodes[i].x + 80) +
          '" y1="' +
          (nodes[i].y + 45) +
          '" x2="' +
          (nodes[j].x + 80) +
          '" y2="' +
          (nodes[j].y + 45) +
          '" stroke="#487658" stroke-width="2" stroke-dasharray="' +
          (d < 220 ? "none" : d < 310 ? "10 6" : "2 5") +
          '"/>';
      }
    }),
  );
  let md = "# " + b.name + "\n\n",
    doc = "";
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.font = "14px sans-serif";
  const archive: (Seed & {meta:string})[] = [];
  for (const [i, s] of nodes.entries()) {
    let path = "",
      pic = "";
    if (media && s.image) {
      const res = await fetch("/api/images/" + encodeURIComponent(s.image));
      if (!res.ok)
        throw Error(
          "Missing image at seed " + (i + 1) + ". Retry or exclude images.",
        );
      const blob = await res.blob();
      if (!/^image\/(png|jpeg|webp)$/.test(blob.type))
        throw Error("Unsupported image");
      path = "images/" + (i + 1) + "." + blob.type.split("/")[1];
      files[path] = new Uint8Array(await blob.arrayBuffer());
      pic = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      pics[s.id] = pic;
    }
    const meta = [b.details?.types?.[s.id], b.details?.annotations?.[s.id]]
      .filter(Boolean)
      .join(" · ");
    archive.push({
      id: s.id,
      text: s.text,
      x: seeds[i].x,
      y: seeds[i].y,
      image: path,
      meta,
    });
    const rows = [""];
    for (const c of s.text) {
      let k = rows.length - 1;
      if (c === "\n" || ctx.measureText(rows[k] + c).width > 139)
        rows.push(c === "\n" ? "" : c);
      else rows[k] += c;
      if (rows.length > 3) break;
    }
    if (rows.length > 3) rows[2] = rows[2].slice(0, -2) + "…";
    svg +=
      '<g transform="translate(' +
      s.x +
      " " +
      s.y +
      ')" font-family="sans-serif"><rect width="160" height="' +
      (pic ? 162 : 94) +
      '" rx="14" fill="#fffdf7" stroke="#aec4a8"/><text x="10" y="19" font-size="11" fill="#467256">✳ ' +
      (i + 1) +
      "</text>" +
      (pic
        ? '<image x="10" y="23" width="140" height="70" href="' + pic + '"/>'
        : "") +
      rows
        .slice(0, 3)
        .map(
          (t, j) =>
            '<text x="80" text-anchor="middle" y="' +
            ((pic ? 111 : 40) + j * 18) +
            '" font-size="14" fill="#213f30">' +
            esc(t) +
            "</text>",
        )
        .join("") +
      "</g>";
    md +=
      "## Seed " +
      (i + 1) +
      "\n\n" +
      s.text +
      "\n\n" +
      meta +
      "\n" +
      (pic ? "![](" + path + ")\n" : "") +
      "\n";
    doc +=
      "<section><b>Seed " +
      (i + 1) +
      "</b>" +
      (pic ? '<br><img width="220" src="' + pic + '">' : "") +
      "<p>" +
      esc(s.text) +
      "</p><small>" +
      esc(meta) +
      "</small></section>";
  }
  md +=
    "\n## Connections\n" +
    edges
      .map((e) => "- " + e.from + " ↔ " + e.to + " (" + e.band + ")")
      .join("\n");
  svg += "</svg>";
  const links = (b.details?.links || []).filter(
    (l) =>
      l.board === b.id &&
      archive.some((s) => s.id === l.from) &&
      archive.some((s) => s.id === l.to),
  );
  for (const link of links)
    md +=
      "- " +
      (archive.findIndex((s) => s.id === link.from) + 1) +
      " " +
      link.kind +
      " " +
      (archive.findIndex((s) => s.id === link.to) + 1) +
      "\n";
  files["board.md"] = strToU8(md);
  files["board.svg"] = strToU8(svg);
  files["board.json"] = strToU8(
    JSON.stringify({
      name: b.name,
      seeds: archive,
      edges,
      links,
      regions: colors ? regions : [],
    }),
  );
  const page = (title: string, body: string) =>
    "<article><h2>" + esc(title) + "</h2>" + body + "</article>";
  function view(x: number, y: number, width: number, height: number) {
    return svg.replace(
      /viewBox="[^"]+" width="[^"]+" height="[^"]+"/,
      'viewBox="' +
        [x, y, width, height].join(" ") +
        '" width="100%" height="auto"',
    );
  }
  return {
    svg,
    md,
    zip: () => new Blob([new Uint8Array(zipSync(files))]),
    print(mode: string) {
      const win = window.open("", "_blank");
      if (!win) throw Error("Allow the print preview window");
      let pages = page(b.name, view(left, top, w, h));
      if (mode === "Tiles") {
        if (Math.ceil(w / 850) * Math.ceil(h / 540) > 150) {
          win.close();
          throw Error("Map too large for 150 sheets. Select a smaller area.");
        }
        for (let y = top; y < top + h; y += 540)
          for (let x = left; x < left + w; x += 850)
            pages += page(
              "Tile " +
                (1 + Math.round((x - left) / 850)) +
                " · " +
                (1 + Math.round((y - top) / 540)),
              view(x, y, 900, 590),
            );
      }
      if (mode === "Atlas")
        for (const [i, r] of regions.entries()) {
          const group = nodes.filter((n) => r.members.includes(n.id)),
            xs = group.map((n) => n.x),
            ys = group.map((n) => n.y);
          pages += page(
            b.details?.names?.[r.id] || "Region " + (i + 1),
            view(
              Math.min(...xs) - 20,
              Math.min(...ys) - 20,
              Math.max(...xs) - Math.min(...xs) + 200,
              Math.max(...ys) - Math.min(...ys) + 210,
            ) + group.map((n) => "<p>" + esc(n.text) + "</p>").join(""),
          );
        }
      if (mode !== "Map") pages += page("Full notes", doc);
      win.document.write(
        '<!doctype html><meta charset="utf-8"><title>Garden print preview</title><style>@page{size:landscape;margin:12mm}body{font:16px Georgia;color:#204233}article{break-after:page}svg{max-height:75vh}section{break-inside:avoid;margin:20px}p{white-space:pre-wrap;overflow-wrap:anywhere}@media print{button{display:none}}</style><button onclick="print()">Print / Save PDF</button>' +
          pages,
      );
      win.document.close();
    },
  };
}
