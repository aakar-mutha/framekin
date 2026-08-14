import type { GroupVideo, MatchEdge } from "../../src/groups";

import { describe, expect, it } from "vitest";

import {
  buildCreativeGroups,
  electGroupLeaders,
  listNonReadyVideos,
  selectPairsForScoring,
  POTENTIAL_SIMILAR_MIN,
} from "../../src/groups";

function video(
  id: string,
  bucket: GroupVideo["ratioBucket"],
  status: GroupVideo["status"] = "ready",
): GroupVideo {
  return {
    id,
    filename: `${id}.mp4`,
    ratioBucket: bucket,
    status,
    width: 100,
    height: 100,
    aspectRatio: bucket,
    error: null,
  };
}

describe("buildCreativeGroups", () => {
  it("merges matched cross-bucket videos into one group with confidences", () => {
    const videos = [
      video("a", "9:16"),
      video("b", "1:1"),
      video("c", "4:5"),
      video("d", "16:9"),
    ];
    const edges: MatchEdge[] = [
      {
        videoAId: "a",
        videoBId: "b",
        visualScore: 0.93,
        confidence: 0.93,
        matched: true,
      },
      {
        videoAId: "b",
        videoBId: "c",
        visualScore: 0.95,
        confidence: 0.95,
        matched: true,
      },
    ];
    const groups = buildCreativeGroups(videos, edges);
    const multi = groups.filter((g) => g.members.length > 1);
    expect(multi).toHaveLength(1);
    expect(
      multi[0].members.map((m) => m.id).sort((a, b) => a.localeCompare(b)),
    ).toEqual(["a", "b", "c"]);
    expect(multi[0].groupConfidence).toBeCloseTo(0.93);
    expect(multi[0].buckets.slice().sort((a, b) => a.localeCompare(b))).toEqual(
      ["1:1", "4:5", "9:16"],
    );
    expect(multi[0].members.find((m) => m.id === "a")?.confidence).toBe(0.93);
  });

  it("merges matched same-bucket videos into one group", () => {
    const videos = [video("a", "9:16"), video("b", "9:16")];
    const edges: MatchEdge[] = [
      {
        videoAId: "a",
        videoBId: "b",
        visualScore: 0.94,
        confidence: 0.94,
        matched: true,
      },
    ];
    const groups = buildCreativeGroups(videos, edges);
    const multi = groups.filter((g) => g.members.length > 1);
    expect(multi).toHaveLength(1);
    expect(
      multi[0].members.map((m) => m.id).sort((a, b) => a.localeCompare(b)),
    ).toEqual(["a", "b"]);
    expect(multi[0].buckets).toEqual(["9:16"]);
    expect(multi[0].groupConfidence).toBeCloseTo(0.94);
  });

  it("attaches near-misses as potentiallySimilar", () => {
    const videos = [video("a", "16:9"), video("b", "4:5"), video("c", "9:16")];
    const edges: MatchEdge[] = [
      {
        videoAId: "a",
        videoBId: "b",
        visualScore: 0.78,
        confidence: 0,
        matched: false,
      },
    ];
    const groups = buildCreativeGroups(videos, edges);
    const groupA = groups.find((g) => g.members.some((m) => m.id === "a"));
    if (!groupA) {
      throw new Error("expected a group containing video a");
    }
    expect(groupA.potentiallySimilar).toHaveLength(1);
    expect(groupA.potentiallySimilar[0].videoId).toBe("b");
    expect(groupA.potentiallySimilar[0].visualScore).toBe(0.78);
    expect(groupA.potentiallySimilar[0].visualScore).toBeGreaterThanOrEqual(
      POTENTIAL_SIMILAR_MIN,
    );
  });

  it("does not attach videos already in another matched group", () => {
    const videos = [
      video("a", "16:9"),
      video("b", "4:5"),
      video("c", "9:16"),
      video("d", "1:1"),
    ];
    const edges: MatchEdge[] = [
      {
        videoAId: "b",
        videoBId: "c",
        visualScore: 0.95,
        confidence: 0.95,
        matched: true,
      },
      {
        videoAId: "a",
        videoBId: "b",
        visualScore: 0.7,
        confidence: 0,
        matched: false,
      },
    ];
    const groups = buildCreativeGroups(videos, edges);
    const groupA = groups.find((g) => g.members.some((m) => m.id === "a"));
    if (!groupA) {
      throw new Error("expected a group containing video a");
    }
    expect(groupA.potentiallySimilar).toHaveLength(0);
  });
});

describe("electGroupLeaders", () => {
  it("prefers 16:9 and 9:16 over derived mid ratios", () => {
    const videos = [
      video("tall", "9:16"),
      video("square", "1:1"),
      video("portrait", "4:5"),
      video("wide", "16:9"),
    ];
    const edges: MatchEdge[] = [
      {
        videoAId: "tall",
        videoBId: "square",
        visualScore: 0.9,
        confidence: 0.9,
        matched: true,
      },
      {
        videoAId: "square",
        videoBId: "portrait",
        visualScore: 0.99,
        confidence: 0.99,
        matched: true,
      },
      {
        videoAId: "portrait",
        videoBId: "wide",
        visualScore: 0.91,
        confidence: 0.91,
        matched: true,
      },
    ];
    const election = electGroupLeaders(videos, edges);
    expect([...election.leaders].sort((a, b) => a.localeCompare(b))).toEqual([
      "tall",
      "wide",
    ]);
    expect(election.multiMemberIds.size).toBe(4);
    expect(election.groupCount).toBe(1);
  });

  it("picks highest-confidence source when duplicates share a bucket", () => {
    const videos = [video("a", "9:16"), video("b", "9:16"), video("c", "1:1")];
    const edges: MatchEdge[] = [
      {
        videoAId: "a",
        videoBId: "c",
        visualScore: 0.8,
        confidence: 0.8,
        matched: true,
      },
      {
        videoAId: "b",
        videoBId: "c",
        visualScore: 0.95,
        confidence: 0.95,
        matched: true,
      },
    ];
    const election = electGroupLeaders(videos, edges);
    expect([...election.leaders]).toEqual(["b"]);
  });

  it("falls back to best derived member when no source bucket exists", () => {
    const videos = [video("sq", "1:1"), video("p", "4:5")];
    const edges: MatchEdge[] = [
      {
        videoAId: "p",
        videoBId: "sq",
        visualScore: 0.88,
        confidence: 0.88,
        matched: true,
      },
    ];
    const election = electGroupLeaders(videos, edges);
    expect([...election.leaders]).toEqual(["p"]);
  });

  it("breaks confidence ties with lexicographically smaller id", () => {
    const videos = [video("z", "9:16"), video("a", "9:16"), video("m", "1:1")];
    const edges: MatchEdge[] = [
      {
        videoAId: "a",
        videoBId: "m",
        visualScore: 0.9,
        confidence: 0.9,
        matched: true,
      },
      {
        videoAId: "m",
        videoBId: "z",
        visualScore: 0.9,
        confidence: 0.9,
        matched: true,
      },
    ];
    const election = electGroupLeaders(videos, edges);
    expect([...election.leaders]).toEqual(["a"]);
  });

  it("leaves singletons out of leaders and multiMemberIds", () => {
    const election = electGroupLeaders(
      [video("solo", "16:9"), video("other", "9:16")],
      [],
    );
    expect(election.leaders.size).toBe(0);
    expect(election.multiMemberIds.size).toBe(0);
    expect(election.groupCount).toBe(0);
  });
});

describe("selectPairsForScoring filter policy", () => {
  const election = {
    leaders: new Set(["tall", "wide"]),
    multiMemberIds: new Set(["tall", "square", "wide"]),
    groupCount: 1,
    leaderCount: 2,
  };

  it("drops pairs involving multi-member non-leaders", () => {
    const pairs = [
      [{ id: "new" }, { id: "tall" }],
      [{ id: "new" }, { id: "square" }],
      [{ id: "new" }, { id: "solo" }],
    ] as Array<[{ id: string }, { id: string }]>;
    const filtered = selectPairsForScoring(pairs, election);
    expect(filtered.skippedNonLeader).toBe(1);
    expect(filtered.pairs.map(([a, b]) => `${a.id}:${b.id}`)).toEqual([
      "new:tall",
      "new:solo",
    ]);
  });

  it("keeps seed↔seed pairs in ingest mode", () => {
    const pairs = [[{ id: "seed-a" }, { id: "square" }]] as Array<
      [{ id: string }, { id: string }]
    >;
    const filtered = selectPairsForScoring(pairs, election, {
      seedIds: new Set(["seed-a", "square"]),
    });
    expect(filtered.skippedNonLeader).toBe(0);
    expect(filtered.pairs).toHaveLength(1);
  });
});

describe("selectPairsForScoring", () => {
  const election = {
    leaders: new Set(["tall", "wide"]),
    multiMemberIds: new Set(["tall", "square", "wide"]),
    groupCount: 1,
    leaderCount: 2,
  };

  it("restores a non-leader fallback when a seed only co-bands with non-leaders", () => {
    const pairs = [[{ id: "seed-a" }, { id: "square" }]] as Array<
      [{ id: string }, { id: string }]
    >;
    const selected = selectPairsForScoring(pairs, election, {
      seedIds: new Set(["seed-a"]),
      mode: "leader",
    });
    expect(selected.skippedNonLeader).toBe(1);
    expect(selected.fallbackPairs).toBe(1);
    expect(selected.pairs).toEqual([[{ id: "seed-a" }, { id: "square" }]]);
  });

  it("skips leader collapse in dense mode", () => {
    const pairs = [[{ id: "seed-a" }, { id: "square" }]] as Array<
      [{ id: string }, { id: string }]
    >;
    const selected = selectPairsForScoring(pairs, election, {
      seedIds: new Set(["seed-a"]),
      mode: "dense",
    });
    expect(selected.skippedNonLeader).toBe(0);
    expect(selected.fallbackPairs).toBe(0);
    expect(selected.pairs).toHaveLength(1);
  });
});

describe("listNonReadyVideos", () => {
  it("returns processing, other, and failed", () => {
    const videos = [
      video("a", "9:16", "ready"),
      video("b", "Other", "other"),
      video("c", "1:1", "processing"),
      video("d", "16:9", "failed"),
    ];
    expect(
      listNonReadyVideos(videos)
        .map((v) => v.id)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual(["b", "c", "d"]);
  });
});
