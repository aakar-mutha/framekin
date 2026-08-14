/** Deliberate public surface — fingerprint internals stay on deep imports / tests. */

export type {
  RatioBucket,
  VideoStatus,
  VideoListItem,
  MatchItem,
  FrameFingerprint,
  DualHash,
  AnalyzeVideoInput,
  AnalyzeVideoResult,
  KnownVideoGeometry,
  RatioBucketVideo,
} from "./shared/types";
export {
  FINGERPRINT_VERSION,
  SAMPLE_COUNT,
  MULTIPART_MAX_FILE_BYTES,
  MULTIPART_MAX_FILES,
  parseRatioBucket,
  parseVideoStatus,
} from "./shared/types";

export {
  ClientRequestError,
  InvalidStagingPathError,
  NotMp4FileError,
  InfraError,
  TerminalMediaError,
  isClientRequestError,
  isInfraError,
  isTerminalMediaError,
} from "./shared/errors";

export {
  mapWithConcurrency,
  R2_FRAME_DOWNLOAD_CONCURRENCY,
} from "./shared/concurrency";

export {
  classifyVideoGeometry,
  normalizeRotationDegrees,
  computeDar,
  ratioBucket,
  simplifyRatio,
} from "./geometry";
export type { GeometryInput } from "./geometry";

export { generateRunId, generateVideoId, orderPairIds } from "./ingest/ids";
export {
  canonicalBlobPath,
  frameBlobPath,
  isStagingBlobPath,
} from "./ingest/paths";

export { computeMultiCropHashes } from "./fingerprint/phash";
export { isFrameInformative } from "./fingerprint/entropy";

export type { VideoRow, MatchEdgeWrite } from "./db";
export {
  toVideoRow,
  toVideoListItem,
  getMatchesForVideo,
  listCreativeGroups,
  persistAnalysisResult,
  invalidateMatchEdgesForVideo,
} from "./db";

export type {
  CreativeGroupsResponse,
  GroupVideo,
  MatchEdge,
  CreativeGroup,
  GroupMember,
  PotentialSimilar,
  LeaderVideo,
  GroupLeaderElection,
} from "./groups";
export {
  POTENTIAL_SIMILAR_MIN,
  toCreativeGroupsResponse,
  electGroupLeaders,
  selectPairsForScoring,
  buildCreativeGroups,
  listNonReadyVideos,
} from "./groups";
