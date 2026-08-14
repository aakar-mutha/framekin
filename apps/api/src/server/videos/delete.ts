import { deleteObjectStrict } from "@framekin/shared/r2";

import { scheduleRematch } from "../worker/run-scheduler";
import { deleteVideo, purgeDeletedVideo } from "./queries";

export async function deleteVideoWithStorage(
  videoId: string,
): Promise<{ deleted: string; rematchRunId: string } | null> {
  const deleted = await deleteVideo(videoId);
  if (!deleted) {
    return null;
  }

  await deleteObjectStrict(deleted.video.blobPathname);
  await Promise.all(
    deleted.framePathnames.map((framePath) => deleteObjectStrict(framePath)),
  );
  const purged = await purgeDeletedVideo(videoId);
  if (!purged) {
    throw new Error(`failed to purge video row ${videoId}`);
  }

  const rematch = await scheduleRematch({ dense: true });
  return { deleted: videoId, rematchRunId: rematch.runId };
}
