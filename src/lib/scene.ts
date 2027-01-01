import {
  cloneDoc, docToView, type Doc, type DocArtboard, type DocPath, type DocumentTransform,
  type GroupNode,
} from "./doc";
import {
  identityMatrix, multiplyMatrix, type AffineMatrix,
} from "./geometry";
import { transformPathD } from "./path-edit";
import type { ColorLayer, PathMeta } from "./types";

const asMatrix = (m: DocumentTransform | AffineMatrix): AffineMatrix => ({
  a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f,
});

/** Apply a live transform while retaining original path geometry. */
export function transformPaths(doc: Doc, ids: Set<string>, matrix: AffineMatrix): Doc {
  const out = cloneDoc(doc);
  for (const layer of out.layers) {
    if (layer.locked) continue;
    layer.paths = layer.paths.map((path) => {
      if (!ids.has(path.id) || path.locked) return path;
      const original = path.originalD ?? path.d;
      const previous = path.transform ? asMatrix(path.transform) : identityMatrix();
      const cumulative = multiplyMatrix(matrix, previous);
      return { ...path, originalD: original, transform: cumulative, d: transformPathD(original, cumulative) };
    });
  }
  return out;
}

export function resetPathTransforms(doc: Doc, ids: Set<string>): Doc {
  const out = cloneDoc(doc);
  for (const layer of out.layers) layer.paths = layer.paths.map((path) =>
    ids.has(path.id) && path.originalD
      ? { ...path, d: path.originalD, originalD: undefined, transform: undefined }
      : path,
  );
  return out;
}

/** Return all path IDs belonging to a group or any nested group. */
export function descendantPathIds(doc: Doc, groupId: string): Set<string> {
  const ids = new Set<string>();
  const nodes = new Map((doc.groupTree ?? []).map((node) => [node.id, node]));
  const visited = new Set<string>();
  const visit = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    for (const layer of doc.layers) {
      for (const path of layer.paths) {
        if (path.id === id || path.group === id) ids.add(path.id);
      }
    }
    for (const child of nodes.get(id)?.children ?? []) {
      if (nodes.has(child)) visit(child);
      else ids.add(child);
    }
  };
  visit(groupId);
  return ids;
}

export function transformGroup(doc: Doc, groupId: string, matrix: AffineMatrix): Doc {
  return transformPaths(doc, descendantPathIds(doc, groupId), matrix);
}

function nextGroupId(doc: Doc): string {
  const used = new Set([
    ...Object.keys(doc.groups),
    ...(doc.groupTree ?? []).map((node) => node.id),
  ]);
  let n = doc.seq;
  do { n += 1; } while (used.has(`g${n}`));
  doc.seq = n;
  return `g${n}`;
}

function removePathReferences(doc: Doc, pathIds: Set<string>) {
  for (const node of doc.groupTree ?? []) {
    node.children = node.children.filter((id) => !pathIds.has(id));
  }
  for (const artboard of doc.artboards) {
    if (artboard.pathIds) artboard.pathIds = artboard.pathIds.filter((id) => !pathIds.has(id));
  }
}

/** Create a real group node and assign stable path IDs to it. */
export function groupPaths(doc: Doc, ids: Set<string>, name = "Group"): { doc: Doc; groupId: string } {
  if (!ids.size) return { doc, groupId: "" };
  const out = cloneDoc(doc);
  const existing = new Set<string>();
  for (const layer of out.layers) {
    for (const path of layer.paths) if (ids.has(path.id) && path.group) existing.add(path.group);
  }
  const parentId = existing.size === 1 ? [...existing][0] : null;
  const groupId = nextGroupId(out);
  const node: GroupNode = { id: groupId, name, parentId, children: [...ids] };
  out.groupTree = [...(out.groupTree ?? []).filter((g) => g.id !== groupId), node];
  out.groups = { ...out.groups, [groupId]: name };
  if (parentId) {
    const parent = out.groupTree.find((g) => g.id === parentId);
    if (parent && !parent.children.includes(groupId)) parent.children.push(groupId);
  }
  // A path has one canonical direct parent. Remove stale child references
  // from former groups before assigning the new one.
  for (const old of existing) {
    const oldNode = out.groupTree.find((g) => g.id === old);
    if (oldNode && oldNode.id !== groupId) oldNode.children = oldNode.children.filter((id) => !ids.has(id));
  }
  for (const layer of out.layers) {
    layer.paths = layer.paths.map((path) => ids.has(path.id) ? { ...path, group: groupId } : path);
  }
  return { doc: out, groupId };
}

export function ungroupPaths(doc: Doc, ids: Set<string>): Doc {
  const out = cloneDoc(doc);
  const groupIds = new Set<string>();
  for (const layer of out.layers) {
    for (const path of layer.paths) if (ids.has(path.id) && path.group) groupIds.add(path.group);
  }
  if (!groupIds.size) return out;
  const nodes = new Map((out.groupTree ?? []).map((node) => [node.id, node]));
  for (const layer of out.layers) {
    layer.paths = layer.paths.map((path) => ids.has(path.id) ? { ...path, group: null } : path);
  }
  for (const id of groupIds) {
    const node = nodes.get(id);
    if (!node) continue;
    const parent = node.parentId ? nodes.get(node.parentId) : undefined;
    if (parent) {
      const index = parent.children.indexOf(id);
      parent.children.splice(index >= 0 ? index : parent.children.length, index >= 0 ? 1 : 0, ...node.children);
    }
    nodes.delete(id);
    delete out.groups[id];
  }
  out.groupTree = [...nodes.values()].map((node) => ({
    ...node,
    children: node.children.filter((id) => !groupIds.has(id) && !ids.has(id)),
  }));
  return out;
}

export function renameGroup(doc: Doc, groupId: string, name: string): Doc {
  const out = cloneDoc(doc);
  const node = out.groupTree?.find((g) => g.id === groupId);
  if (node) node.name = name;
  out.groups = { ...out.groups, [groupId]: name };
  return out;
}

export function setGroupVisible(doc: Doc, groupId: string, visible: boolean): Doc {
  const out = cloneDoc(doc);
  const ids = descendantPathIds(doc, groupId);
  const node = out.groupTree?.find((g) => g.id === groupId);
  if (node) node.visible = visible;
  for (const layer of out.layers) {
    for (const path of layer.paths) if (ids.has(path.id)) path.visible = visible;
  }
  return out;
}

export function pathOnArtboard(doc: Doc, path: DocPath, artboard: DocArtboard): boolean {
  if (path.artboardIds) return path.artboardIds.includes(artboard.id);
  if (artboard.pathIds) return artboard.pathIds.includes(path.id);
  return true; // legacy documents had shared content
}

export function assignPathArtboard(doc: Doc, pathId: string, artboardId: string): Doc {
  if (!doc.artboards.some((artboard) => artboard.id === artboardId)) return doc;
  const out = cloneDoc(doc);
  for (const layer of out.layers) {
    for (const path of layer.paths) if (path.id === pathId) path.artboardIds = [artboardId];
  }
  for (const artboard of out.artboards) {
    if (!artboard.pathIds) continue;
    artboard.pathIds = artboard.pathIds.filter((id) => id !== pathId);
    if (artboard.id === artboardId) artboard.pathIds.push(pathId);
  }
  const target = out.artboards.find((artboard) => artboard.id === artboardId);
  if (target && !target.pathIds) target.pathIds = [pathId];
  return out;
}

export interface ArtboardView {
  layers: ColorLayer[];
  pathMeta: PathMeta[][];
  groupNames: Record<string, string>;
  ids: string[][];
}

/** Derive a renderer/exporter view with visibility and artboard filtering. */
export function viewForArtboard(doc: Doc, artboardId?: string): ArtboardView {
  const artboard = artboardId ? doc.artboards.find((a) => a.id === artboardId) : undefined;
  const groupNames = { ...doc.groups };
  for (const node of doc.groupTree ?? []) groupNames[node.id] = node.name;
  const sourceView = docToView(doc);
  const layers: ColorLayer[] = [], pathMeta: PathMeta[][] = [], ids: string[][] = [];
  doc.layers.forEach((layer, li) => {
    const nextPaths: string[] = [], nextMeta: PathMeta[] = [], nextIds: string[] = [];
    layer.paths.forEach((path, pi) => {
      if (path.visible === false) return;
      if (artboard && !pathOnArtboard(doc, path, artboard)) return;
      nextPaths.push(path.d);
      nextMeta.push(sourceView.pathMeta[li][pi]);
      nextIds.push(path.id);
    });
    layers.push({ ...layer, paths: nextPaths });
    pathMeta.push(nextMeta);
    ids.push(nextIds);
  });
  return { layers, pathMeta, groupNames, ids };
}

export function duplicateArtboardContent(doc: Doc, sourceId: string, targetId: string): Doc {
  const out = cloneDoc(doc);
  const source = out.artboards.find((artboard) => artboard.id === sourceId);
  const target = out.artboards.find((artboard) => artboard.id === targetId);
  if (!source || !target || sourceId === targetId) return out;
  // Snapshot the current views before making ownership explicit. The new
  // target starts empty; all other artboards retain their existing content.
  const membership = new Map<string, string[]>();
  for (const layer of out.layers) for (const path of layer.paths) {
    membership.set(path.id, out.artboards.filter((artboard) => artboard.id !== targetId && pathOnArtboard(out, path, artboard)).map((artboard) => artboard.id));
  }
  for (const layer of out.layers) for (const path of layer.paths) path.artboardIds = [...(membership.get(path.id) ?? [])];
  for (const artboard of out.artboards) {
    artboard.pathIds = out.layers.flatMap((layer) => layer.paths.filter((path) => path.artboardIds?.includes(artboard.id)).map((path) => path.id));
  }
  for (const layer of out.layers) {
    const copies = layer.paths.filter((path) => path.artboardIds?.includes(sourceId)).map((path) => ({
      ...structuredClone(path),
      id: `p${++out.seq}`,
      artboardIds: [targetId],
      originalD: path.originalD ?? path.d,
      transform: path.transform ? { ...path.transform } : undefined,
    }));
    layer.paths.push(...copies);
  }
  target.pathIds = out.layers.flatMap((layer) => layer.paths.filter((path) => path.artboardIds?.includes(targetId)).map((path) => path.id));
  return out;
}
