import { XMLParser, XMLValidator } from "fast-xml-parser";
import {
  blankDoc, normalizeDoc, normalizeGradient, type Doc, type DocGradient, type DocLayer, type DocPath, type GroupNode,
} from "./doc";
import {
  identityMatrix, multiplyMatrix, rotateMatrix, scaleMatrix, translateMatrix, type AffineMatrix,
} from "./geometry";
import { ellipseD, lineD, rectD } from "./path-edit";
import { isValidPathData, parsePath, segsToPath } from "./svg";
import { transformPathD } from "./path-edit";

export interface SvgImportWarning { code: string; message: string }
export interface ImportedSvg { doc: Doc; warnings: SvgImportWarning[] }

interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[] }
interface ImportStyle {
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  opacity: number;
  fillRule?: "nonzero" | "evenodd";
  strokeLinecap?: "butt" | "round" | "square";
  strokeLinejoin?: "miter" | "round" | "bevel";
  strokeDasharray?: string;
  strokeDashoffset?: number;
  strokeMiterlimit?: number;
  blendMode?: string;
  visible: boolean;
}

const localName = (name: string) => name.includes(":") ? name.slice(name.lastIndexOf(":") + 1) : name;
const num = (value: string | undefined, fallback = 0): number => {
  if (value === undefined) return fallback;
  const match = value.trim().match(/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i);
  const result = match ? Number(match[0]) : fallback;
  return Number.isFinite(result) ? result : fallback;
};
const length = (value: string | undefined, fallback: number): number => {
  if (!value) return fallback;
  const match = value.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(px|in|mm|cm|pt)?$/i);
  if (!match) return fallback;
  const n = Number(match[1]);
  const unit = (match[2] ?? "px").toLowerCase();
  const factor = unit === "in" ? 96 : unit === "mm" ? 96 / 25.4 : unit === "cm" ? 96 / 2.54 : unit === "pt" ? 96 / 72 : 1;
  return Number.isFinite(n) ? n * factor : fallback;
};

const NAMED_COLORS: Record<string, string> = {
  black: "#000000", white: "#FFFFFF", red: "#FF0000", green: "#008000", blue: "#0000FF",
  yellow: "#FFFF00", cyan: "#00FFFF", aqua: "#00FFFF", magenta: "#FF00FF", fuchsia: "#FF00FF",
  gray: "#808080", grey: "#808080", transparent: "none", none: "none",
};

function importColor(value: string | undefined, fallback: string, warnings: SvgImportWarning[], paintServers: ReadonlySet<string> = new Set()): string {
  if (!value) return fallback;
  const color = value.trim();
  const reject = (code: string, message: string) => {
    warnings.push({ code, message });
    return fallback;
  };
  const paintReference = color.match(/^url\(\s*['"]?#([A-Za-z0-9_-]+)['"]?\s*\)$/i);
  if (paintReference) {
    if (paintServers.has(paintReference[1])) return `url(#${paintReference[1]})`;
    return reject("paint-server", `Paint server ${color} was replaced with the inherited color; only validated internal gradients are imported.`);
  }
  if (/^url\(/i.test(color)) {
    return reject("paint-server", `Paint server ${color} was replaced with the inherited color; only validated internal gradients are imported.`);
  }
  if (/^none$/i.test(color)) return "none";
  const hex = color.match(/^#([0-9a-f]+)$/i);
  if (hex) {
    const digits = hex[1];
    if (digits.length === 3 || digits.length === 6) return `#${digits}`.toUpperCase();
    if (digits.length === 4 || digits.length === 8) {
      const alpha = digits.length === 4 ? digits[3] : digits.slice(6);
      if (alpha.toLowerCase() === (digits.length === 4 ? "f" : "ff")) return `#${digits.slice(0, digits.length === 4 ? 3 : 6)}`.toUpperCase();
      return reject("alpha-color", `Alpha color ${color} was replaced with the inherited color instead of losing its alpha channel.`);
    }
    return reject("color", `Unsupported paint “${color}” was replaced with the inherited color.`);
  }
  const fn = color.match(/^(rgba?)\((.*)\)$/i);
  if (fn) {
    const body = fn[2].trim();
    const isRgba = fn[1].toLowerCase() === "rgba";
    let channels: string[] = [];
    let alphaToken: string | undefined;
    const invalid = () => reject("color", `Malformed paint “${color}” was replaced with the inherited color.`);
    if (body.includes("/")) {
      const parts = body.split("/");
      if (parts.length !== 2) return invalid();
      channels = parts[0].trim().split(/[\s,]+/).filter(Boolean);
      alphaToken = parts[1].trim();
      if (!alphaToken || /[\s,]/.test(alphaToken)) return invalid();
    } else if (body.includes(",")) {
      channels = body.split(",").map((part) => part.trim());
      if (channels.some((part) => !part)) return invalid();
      if (channels.length === 4) alphaToken = channels.pop();
      else if (channels.length !== 3) return invalid();
    } else {
      channels = body.split(/\s+/).filter(Boolean);
      if (channels.length === 4) alphaToken = channels.pop();
      else if (channels.length !== 3) return invalid();
    }
    if (channels.length !== 3 || (isRgba && alphaToken === undefined)) return invalid();
    const number = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%)?$/i;
    const channel = (token: string): number | null => {
      const match = token.match(number);
      if (!match) return null;
      const n = Number(match[1]);
      const scaled = match[2] ? n * 255 / 100 : n;
      return Number.isFinite(scaled) && scaled >= 0 && scaled <= 255 ? Math.round(scaled) : null;
    };
    const rgb = channels.map(channel);
    if (rgb.some((channel) => channel === null)) return invalid();
    let alpha = 1;
    if (alphaToken !== undefined) {
      const match = alphaToken.match(number);
      if (!match) return invalid();
      const n = Number(match[1]);
      alpha = match[2] ? n / 100 : n;
      if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) return invalid();
    }
    if (alpha < 1) return reject("alpha-color", `Translucent color ${color} was replaced with the inherited color.`);
    return `#${rgb.map((channel) => channel!.toString(16).padStart(2, "0")).join("")}`.toUpperCase();
  }
  const named = NAMED_COLORS[color.toLowerCase()];
  if (named) return named;
  return reject("color", `Unsupported paint “${color}” was replaced with the inherited color.`);
}

function parseStyle(node: XmlNode, parent: ImportStyle, warnings: SvgImportWarning[], paintServers: ReadonlySet<string>): ImportStyle {
  const attrs: Record<string, string> = { ...node.attrs };
  const inline = attrs.style;
  if (inline) {
    for (const declaration of inline.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const key = declaration.slice(0, colon).trim().toLowerCase();
      const value = declaration.slice(colon + 1).trim();
      if (!/^[a-z-]+$/.test(key)) continue;
      attrs[key] = value;
    }
  }
  const get = (...keys: string[]) => {
    for (const key of keys) if (attrs[key] !== undefined) return attrs[key];
    return undefined;
  };
  const fillValue = get("fill");
  const strokeValue = get("stroke");
  const opacityValue = get("opacity");
  const fillOpacity = get("fill-opacity");
  const next: ImportStyle = {
    ...parent,
    fill: importColor(fillValue, parent.fill, warnings, paintServers),
    stroke: strokeValue === undefined ? parent.stroke : importColor(strokeValue, "none", warnings, paintServers),
    opacity: Math.max(0, Math.min(1, parent.opacity * num(opacityValue, 1) * num(fillOpacity, 1))),
    visible: parent.visible && get("display")?.toLowerCase() !== "none" && get("visibility")?.toLowerCase() !== "hidden",
  };
  const width = get("stroke-width");
  if (width !== undefined) next.strokeWidth = Math.max(0, num(width, parent.strokeWidth ?? 1));
  const rule = get("fill-rule");
  if (rule === "evenodd" || rule === "nonzero") next.fillRule = rule;
  const cap = get("stroke-linecap");
  if (cap === "butt" || cap === "round" || cap === "square") next.strokeLinecap = cap;
  const join = get("stroke-linejoin");
  if (join === "miter" || join === "round" || join === "bevel") next.strokeLinejoin = join;
  const dash = get("stroke-dasharray");
  if (dash && dash !== "none" && /^[\d.\s,-]+$/.test(dash)) next.strokeDasharray = dash;
  const dashOffset = get("stroke-dashoffset");
  if (dashOffset !== undefined) next.strokeDashoffset = num(dashOffset, parent.strokeDashoffset ?? 0);
  const miter = get("stroke-miterlimit");
  if (miter !== undefined) next.strokeMiterlimit = Math.max(1, num(miter, parent.strokeMiterlimit ?? 4));
  const blend = get("mix-blend-mode");
  if (blend && /^[a-z-]+$/i.test(blend)) next.blendMode = blend;
  for (const key of ["filter", "clip-path", "mask"]) {
    if (attrs[key]) warnings.push({ code: "effect", message: `${key} on <${node.name}> was not imported.` });
  }
  return next;
}

function parseTransform(value: string | undefined): AffineMatrix {
  if (!value?.trim()) return identityMatrix();
  const numberAt = /[+-]?(?:(?:\d+(?:\.\d*)?)|(?:\.\d+))(?:e[+-]?\d+)?/iy;
  const readArgs = (text: string): number[] => {
    const args: number[] = [];
    let i = 0;
    while (i < text.length) {
      if (/\s/.test(text[i]) || text[i] === ",") { i++; continue; }
      numberAt.lastIndex = i;
      const match = numberAt.exec(text);
      if (!match) throw new Error("Malformed SVG transform arguments.");
      const arg = Number(match[0]);
      if (!Number.isFinite(arg)) throw new Error("Invalid transform arguments.");
      args.push(arg);
      i = numberAt.lastIndex;
    }
    return args;
  };
  let result = identityMatrix();
  let i = 0;
  let count = 0;
  while (i < value.length) {
    while (i < value.length && (/\s/.test(value[i]) || value[i] === ",")) i++;
    if (i >= value.length) break;
    const nameMatch = value.slice(i).match(/^[A-Za-z]+/);
    if (!nameMatch) throw new Error("Malformed SVG transform.");
    const name = nameMatch[0];
    i += name.length;
    while (i < value.length && /\s/.test(value[i])) i++;
    if (value[i] !== "(") throw new Error(`Malformed SVG ${name}() transform.`);
    const close = value.indexOf(")", i + 1);
    if (close < 0) throw new Error(`Unclosed SVG ${name}() transform.`);
    const args = readArgs(value.slice(i + 1, close));
    i = close + 1;
    count++;
    let next = identityMatrix();
    switch (name.toLowerCase()) {
      case "matrix":
        if (args.length !== 6) throw new Error("SVG matrix() requires six numbers.");
        next = { a: args[0], b: args[1], c: args[2], d: args[3], e: args[4], f: args[5] };
        break;
      case "translate":
        if (args.length < 1 || args.length > 2) throw new Error("translate() requires one or two numbers.");
        next = translateMatrix(args[0], args[1] ?? 0); break;
      case "scale":
        if (args.length < 1 || args.length > 2) throw new Error("scale() requires one or two numbers.");
        next = scaleMatrix(args[0], args[1] ?? args[0]); break;
      case "rotate":
        if (![1, 3].includes(args.length)) throw new Error("rotate() requires one or three numbers.");
        next = rotateMatrix(args[0], args[1] ?? 0, args[2] ?? 0); break;
      case "skewx":
      case "skewy": {
        if (args.length !== 1) throw new Error(`${name}() requires one number.`);
        const tangent = Math.tan(args[0] * Math.PI / 180);
        next = name.toLowerCase() === "skewx" ? { ...identityMatrix(), c: tangent } : { ...identityMatrix(), b: tangent };
        break;
      }
      default: throw new Error(`Unsupported SVG transform ${name}().`);
    }
    result = multiplyMatrix(result, next);
  }
  if (!count) throw new Error("Malformed SVG transform.");
  return result;
}

function points(value: string | undefined): { x: number; y: number }[] {
  if (!value) return [];
  const values = value.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) ?? [];
  const result: { x: number; y: number }[] = [];
  for (let i = 0; i + 1 < values.length; i += 2) result.push({ x: values[i], y: values[i + 1] });
  return result;
}

function shapeD(node: XmlNode): string | null {
  const a = node.attrs;
  switch (node.name) {
    case "path": return a.d ?? null;
    case "rect": return rectD(num(a.x), num(a.y), Math.max(0, num(a.width)), Math.max(0, num(a.height)), Math.max(0, num(a.rx ?? a.ry)));
    case "circle": return ellipseD(num(a.cx), num(a.cy), Math.max(0, num(a.r)), Math.max(0, num(a.r)));
    case "ellipse": return ellipseD(num(a.cx), num(a.cy), Math.max(0, num(a.rx)), Math.max(0, num(a.ry)));
    case "line": return lineD({ x: num(a.x1), y: num(a.y1) }, { x: num(a.x2), y: num(a.y2) });
    case "polyline":
    case "polygon": {
      const pts = points(a.points);
      if (pts.length < 2) return null;
      return `M${pts.map((p) => `${p.x},${p.y}`).join("L")}${node.name === "polygon" ? "Z" : ""}`;
    }
    default: return null;
  }
}

function safePathD(d: string): boolean {
  return isValidPathData(d);
}

function xmlTree(xml: string): XmlNode {
  const validation = XMLValidator.validate(xml);
  if (validation !== true) throw new Error(`Invalid SVG XML: ${validation.err.msg}`);
  const parser = new XMLParser({
    ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text",
    parseTagValue: false, parseAttributeValue: false, trimValues: true, processEntities: false,
  });
  const parsed = parser.parse(xml) as Record<string, unknown>;
  let count = 0;
  const convert = (name: string, value: unknown): XmlNode[] => {
    if (++count > 50000) throw new Error("SVG has too many XML nodes (50,000 limit).");
    if (name.startsWith("?") || name.startsWith("!") || name === "#text" || name === "#comment") return [];
    if (name === "__proto__" || name === "constructor" || name === "prototype") throw new Error("Unsafe XML node name.");
    const values = Array.isArray(value) ? value : [value];
    return values.flatMap((entry) => {
      if (entry === null || entry === undefined) return [];
      if (typeof entry !== "object") return [{ name: localName(name), attrs: {}, children: [] }];
      const object = entry as Record<string, unknown>;
      const attrs: Record<string, string> = {};
      const children: XmlNode[] = [];
      for (const [key, child] of Object.entries(object)) {
        if (key.startsWith("@_")) attrs[key.slice(2)] = String(child);
        else children.push(...convert(key, child));
      }
      return [{ name: localName(name), attrs, children }];
    });
  };
  const roots = Object.entries(parsed).flatMap(([name, value]) => convert(name, value));
  if (roots.length !== 1 || roots[0].name.toLowerCase() !== "svg") throw new Error("The XML root must be an <svg> element.");
  return roots[0];
}

function assertSafeTree(root: XmlNode) {
  const blocked = new Set(["script", "foreignobject", "style", "animate", "animatetransform", "set", "handler", "image", "use"]);
  const visit = (node: XmlNode) => {
    const name = node.name.toLowerCase();
    if (blocked.has(name)) throw new Error(`Unsafe or unsupported <${node.name}> element was rejected.`);
    for (const [key, value] of Object.entries(node.attrs)) {
      if (/^on/i.test(key)) throw new Error(`Event handler attribute ${key} was rejected.`);
      if ((key === "href" || key.endsWith("href") || key === "src") && value && !value.startsWith("#")) {
        throw new Error("External SVG references are not allowed.");
      }
      if (/javascript\s*:|data\s*:\s*text\/html/i.test(value)) throw new Error("Active SVG content was rejected.");
      if (/url\(\s*['"]?\s*(?!#)/i.test(value) && !/^xmlns/i.test(key)) throw new Error("External SVG URL references are not allowed.");
    }
    node.children.forEach(visit);
  };
  visit(root);
}

/** Collect only safe, internal gradient definitions. Other paint servers and
 *  masks remain warnings rather than being copied into the document. */
function collectGradients(root: XmlNode, warnings: SvgImportWarning[], width: number, height: number): DocGradient[] {
  const gradients: DocGradient[] = [];
  const ids = new Set<string>();
  const number = (raw: string | undefined, fallback: number, percentBase = 1): number => {
    if (raw === undefined) return fallback;
    const match = raw.trim().match(/^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%)?$/i);
    if (!match) return fallback;
    const value = Number(match[1]);
    if (!Number.isFinite(value)) return fallback;
    return match[2] ? value / 100 * percentBase : value;
  };
  const visit = (node: XmlNode) => {
    const name = node.name.toLowerCase();
    if (name === "lineargradient" || name === "radialgradient") {
      const id = node.attrs.id ?? "";
      const units = node.attrs.gradientUnits === "userSpaceOnUse" ? "userSpaceOnUse" : "objectBoundingBox";
      const baseX = units === "userSpaceOnUse" ? width : 1;
      const baseY = units === "userSpaceOnUse" ? height : 1;
      const stops = node.children.filter((child) => child.name.toLowerCase() === "stop").map((stop) => ({
        offset: number(stop.attrs.offset, Number.NaN),
        color: importColor(stop.attrs["stop-color"], "#000000", warnings),
        ...(stop.attrs["stop-opacity"] !== undefined ? { opacity: number(stop.attrs["stop-opacity"], 1) } : {}),
      }));
      const geometry = name === "lineargradient" ? {
        x1: number(node.attrs.x1, 0, baseX), y1: number(node.attrs.y1, 0, baseY),
        x2: number(node.attrs.x2, 1, baseX), y2: number(node.attrs.y2, 0, baseY),
      } : {
        cx: number(node.attrs.cx, 0.5, baseX), cy: number(node.attrs.cy, 0.5, baseY),
        r: number(node.attrs.r, 0.5, baseX),
      };
      const gradient = normalizeGradient({ id, name: id || "Gradient", type: name === "lineargradient" ? "linear" : "radial", stops, gradientUnits: units, ...geometry });
      if (!gradient || ids.has(id)) {
        warnings.push({ code: "gradient", message: `Gradient ${id || "(missing ID)"} was invalid or duplicated and was not imported.` });
      } else {
        ids.add(id); gradients.push(gradient);
      }
    }
    node.children.forEach(visit);
  };
  visit(root);
  return gradients;
}

/** Import a sanitized, standards-based subset of SVG into the native Doc model. */
export function importSvgDocument(xml: string, title: string, id = `svg-${Date.now().toString(36)}`): ImportedSvg {
  if (xml.length > 20 * 1024 * 1024) throw new Error("SVG is larger than the 20 MB import limit.");
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("DOCTYPE and entity declarations are not allowed in SVG imports.");
  const root = xmlTree(xml);
  assertSafeTree(root);
  const warnings: SvgImportWarning[] = [];
  const viewBox = (root.attrs.viewBox ?? root.attrs.viewbox)?.trim().split(/[\s,]+/).map(Number);
  const vb = viewBox?.length === 4 && viewBox.every(Number.isFinite) ? viewBox : null;
  const width = vb?.[2] ?? length(root.attrs.width, 800);
  const height = vb?.[3] ?? length(root.attrs.height, 600);
  if (!(width > 0 && height > 0)) throw new Error("SVG has invalid dimensions.");
  const doc = blankDoc(id, title, width, height);
  doc.artboards[0] = { ...doc.artboards[0], x: vb?.[0] ?? 0, y: vb?.[1] ?? 0, w: width, h: height };
  const gradients = collectGradients(root, warnings, width, height);
  const paintServers = new Set(gradients.map((gradient) => gradient.id));
  doc.gradients = gradients;
  const groupTree: GroupNode[] = [];
  const imported: { path: DocPath; fill: string }[] = [];
  const defaultStyle: ImportStyle = {
    fill: "#000000", opacity: 1, visible: true,
  };
  let sequence = 0;
  const walk = (node: XmlNode, parentGroup: string | null, parentMatrix: AffineMatrix, parentStyle: ImportStyle, parentNode?: GroupNode) => {
    const name = node.name.toLowerCase();
    if (name === "defs" || name === "title" || name === "desc" || name === "metadata") return;
    const style = parseStyle(node, parentStyle, warnings, paintServers);
    const matrix = multiplyMatrix(parentMatrix, parseTransform(node.attrs.transform));
    let group = parentGroup;
    let groupNode = parentNode;
    if (name === "g") {
      const groupId = `g${++sequence}`;
      groupNode = { id: groupId, name: node.attrs.id || node.attrs["data-name"] || `Group ${groupTree.length + 1}`, parentId: parentGroup, children: [] };
      groupTree.push(groupNode); group = groupId;
      if (parentNode && !parentNode.children.includes(groupId)) parentNode.children.push(groupId);
    }
    const d = shapeD(node);
    if (d !== null) {
      if (!safePathD(d)) { warnings.push({ code: "path", message: `Invalid path data on <${node.name}> was skipped.` }); return; }
      const pathId = `p${++sequence}`;
      const transformed = transformPathD(segsToPath(parsePath(d)), matrix);
      const fill = style.fill;
      const path: DocPath = {
        id: pathId, d: transformed, group,
        visible: style.visible ? undefined : false,
        fill: fill === "none" || !/^#[0-9A-F]{6}$/i.test(fill) ? fill : undefined,
        stroke: style.stroke && style.stroke !== "none" ? style.stroke : undefined,
        strokeWidth: style.strokeWidth, opacity: style.opacity !== 1 ? style.opacity : undefined,
        fillRule: style.fillRule, strokeLinecap: style.strokeLinecap, strokeLinejoin: style.strokeLinejoin,
        strokeDasharray: style.strokeDasharray, strokeDashoffset: style.strokeDashoffset,
        strokeMiterlimit: style.strokeMiterlimit, blendMode: style.blendMode,
        artboardIds: [doc.artboards[0].id],
      };
      imported.push({ path, fill });
      if (groupNode && !groupNode.children.includes(pathId)) groupNode.children.push(pathId);
      return;
    }
    if (["rect", "circle", "ellipse", "line", "polyline", "polygon", "path"].includes(name)) return;
    if (name !== "svg" && name !== "g") warnings.push({ code: "element", message: `<${node.name}> was skipped.` });
    for (const child of node.children) walk(child, group, matrix, style, groupNode);
  };
  for (const child of root.children) walk(child, null, identityMatrix(), defaultStyle);

  const layers = new Map<string, DocLayer>();
  for (const { path, fill } of imported) {
    const layerColor = /^#[0-9A-F]{6}$/i.test(fill) ? fill.toUpperCase() : "#000000";
    let layer = layers.get(layerColor);
    if (!layer) {
      layer = { id: `l${layers.size + 1}`, color: layerColor, visible: true, paths: [] };
      layers.set(layerColor, layer);
    }
    layer.paths.push(path);
  }
  doc.layers = [...layers.values()];
  doc.groups = Object.fromEntries(groupTree.map((node) => [node.id, node.name]));
  doc.groupTree = groupTree;
  doc.seq = sequence;
  const allIds = doc.layers.flatMap((layer) => layer.paths.map((path) => path.id));
  doc.artboards[0].pathIds = allIds;
  const normalized = normalizeDoc(doc);
  if (!normalized) throw new Error("Imported SVG could not be validated.");
  return { doc: normalized, warnings };
}
