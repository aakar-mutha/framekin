import { deleteObjectStrict } from "@framekin/shared/r2";

import { log, logError } from "../logging";
import { listStuckDeletingVideos, purgeDeletedVideo } from "./queries";

const DELETING_STALE_MS = 2 * 60_000;

/** Purge videos left in `deleting` after a crashed delete. */
export async function reapStuckDeletingVideos(): Promise<number> {
  const staleBefore = new Date(Date.now() - DELETING_STALE_MS);
  const stuck = await listStuckDeletingVideos(staleBefore);
  let purged = 0;

  for (const video of stuck) {
    try {
      await deleteObjectStrict(video.blobPathname);
      await Promise.all(
        video.framePathnames.map((framePath) => deleteObjectStrict(framePath)),
      );
      const ok = await purgeDeletedVideo(video.id);
      if (ok) {
        purged += 1;
        log("delete", "reaped stuck deleting video", { videoId: video.id });
      }
    } catch (error) {
      logError("delete", "reap stuck deleting failed", error, {
        videoId: video.id,
      });
    }
  }

  return purged;
}
