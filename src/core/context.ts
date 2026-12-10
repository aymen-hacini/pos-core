import type { Db } from "./db/types";
import type { ModuleRegistry } from "./modules";
import type { Clock } from "./util";

export interface PosContext {
  db: Db;
  registry: ModuleRegistry;
  clock: Clock;
  /**
   * The till this app is running on. Unset on the main till (its row is the one
   * marked is_local). A till paired over the network shares the main till's
   * database, so it names its own row here.
   */
  deviceId?: string;
}
