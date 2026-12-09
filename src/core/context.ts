import type { Db } from "./db/types";
import type { ModuleRegistry } from "./modules";
import type { Clock } from "./util";

export interface PosContext {
  db: Db;
  registry: ModuleRegistry;
  clock: Clock;
}
