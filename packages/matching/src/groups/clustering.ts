import type { ClusterVideo, MatchEdge } from "./types";

export type MatchedClusters = {
  byId: Map<string, ClusterVideo>;
  clusters: string[][];
  matchedEdges: MatchEdge[];
};

export type MemberEdgeStats = {
  maxByMember: Map<string, number>;
  minEdge: number | null;
};

function findRoot(parent: Map<string, string>, id: string): string {
  const p = parent.get(id);
  if (p === undefined || p === id) {
    return id;
  }
  const root = findRoot(parent, p);
  parent.set(id, root);
  return root;
}

function union(parent: Map<string, string>, a: string, b: string): void {
  const ra = findRoot(parent, a);
  const rb = findRoot(parent, b);
  if (ra !== rb) {
    parent.set(rb, ra);
  }
}

export function buildMatchedClusters(
  videos: ClusterVideo[],
  edges: MatchEdge[],
): MatchedClusters {
  const byId = new Map(videos.map((v) => [v.id, v]));
  const readyIds = videos
    .filter((v) => v.status === "ready" && v.ratioBucket !== "Other")
    .map((v) => v.id);

  const parent = new Map<string, string>();
  for (const id of readyIds) {
    parent.set(id, id);
  }

  const matchedEdges = edges.filter((e) => e.matched);
  for (const edge of matchedEdges) {
    if (!parent.has(edge.videoAId) || !parent.has(edge.videoBId)) {
      continue;
    }
    union(parent, edge.videoAId, edge.videoBId);
  }

  const clustersByRoot = new Map<string, string[]>();
  for (const id of readyIds) {
    const root = findRoot(parent, id);
    const list = clustersByRoot.get(root) ?? [];
    list.push(id);
    clustersByRoot.set(root, list);
  }

  return {
    byId,
    clusters: [...clustersByRoot.values()],
    matchedEdges,
  };
}

export function memberEdgeStats(
  memberIds: ReadonlySet<string>,
  matchedEdges: MatchEdge[],
): MemberEdgeStats {
  const maxByMember = new Map<string, number>();
  let minEdge: number | null = null;

  for (const edge of matchedEdges) {
    if (!memberIds.has(edge.videoAId) || !memberIds.has(edge.videoBId)) {
      continue;
    }
    const conf = edge.confidence;
    minEdge = minEdge === null ? conf : Math.min(minEdge, conf);
    maxByMember.set(
      edge.videoAId,
      Math.max(maxByMember.get(edge.videoAId) ?? 0, conf),
    );
    maxByMember.set(
      edge.videoBId,
      Math.max(maxByMember.get(edge.videoBId) ?? 0, conf),
    );
  }

  return { maxByMember, minEdge };
}
