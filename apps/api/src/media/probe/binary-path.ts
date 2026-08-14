import ffprobeInstaller from "@ffprobe-installer/ffprobe";
import { InfraError } from "@framekin/matching";
import ffmpegStatic from "ffmpeg-static";

export function resolveFfmpegPath(): string {
  if (!ffmpegStatic) {
    throw new InfraError(
      "ffmpeg-static binary is unavailable for this platform",
    );
  }
  return ffmpegStatic;
}

export function resolveFfprobePath(): string {
  const path = ffprobeInstaller.path;
  if (!path) {
    throw new InfraError(
      "@ffprobe-installer/ffprobe binary is unavailable for this platform",
    );
  }
  return path;
}
