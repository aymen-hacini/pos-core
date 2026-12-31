/** Voice clips are kept by their sentence: films that say the same thing share one clip. */
import { createHash } from "node:crypto";
import path from "node:path";

export const clipOf = (dir, say) => path.join(dir, `${createHash("sha1").update(say).digest("hex").slice(0, 12)}.wav`);
