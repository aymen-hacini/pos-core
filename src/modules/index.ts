import { createRegistry } from "../core/modules";
import { inventoryModule } from "./inventory";
import { servicesModule } from "./services";
import { taxesModule } from "./taxes";

/**
 * Every module compiled into this build. Phase 1 shipped "services", phase 2 adds
 * "inventory"; queue, appointments, barcode, suppliers and tables arrive in later phases
 * and register here the same way.
 */
export const registry = createRegistry([servicesModule, inventoryModule, taxesModule]);
