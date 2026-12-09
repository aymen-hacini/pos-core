import { createRegistry } from "../core/modules";
import { servicesModule } from "./services";

/**
 * Every module compiled into this build. Phase 1 ships "services"; queue,
 * appointments, inventory, barcode, suppliers and tables arrive in later phases
 * and register here the same way.
 */
export const registry = createRegistry([servicesModule]);
