import { createRegistry } from "../core/modules";
import { barcodeModule } from "./barcode";
import { inventoryModule } from "./inventory";
import { servicesModule } from "./services";
import { tablesModule } from "./tables";
import { tabsModule } from "./tabs";
import { taxesModule } from "./taxes";

/**
 * Every module compiled into this build. Phase 1 shipped "services", phase 2
 * "inventory" and "taxes", phase 3 adds "barcode", "tabs" (several open carts)
 * and "tables". Queue, appointments and suppliers register here the same way.
 */
export const registry = createRegistry([servicesModule, inventoryModule, taxesModule, barcodeModule, tabsModule, tablesModule]);
