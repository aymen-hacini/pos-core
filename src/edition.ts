import { EDITIONS, editionAllows, type EditionId } from "./core/editions";

/** The edition this build is (VITE_EDITION at build time; "all" in development). */
const id = (import.meta.env.VITE_EDITION || "all") as EditionId;
export const EDITION = EDITIONS[id] ?? EDITIONS.all;
export const shipsModule = (key: string) => editionAllows(EDITION, key);
