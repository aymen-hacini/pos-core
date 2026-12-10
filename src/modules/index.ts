import { createRegistry } from "../core/modules";
import { appointmentsModule } from "./appointments";
import { barcodeModule } from "./barcode";
import { inventoryModule } from "./inventory";
import { queueModule } from "./queue";
import { servicesModule } from "./services";
import { tablesModule } from "./tables";
import { tabsModule } from "./tabs";
import { taxesModule } from "./taxes";

/**
 * Every module compiled into this build. Phase 1 shipped "services", phase 2
 * "inventory" and "taxes", phase 3 adds "barcode", "tabs" (several open carts)
 * "tables", "queue" and "appointments". Suppliers register here the same way.
 */
export const registry = createRegistry([
  servicesModule, inventoryModule, taxesModule, barcodeModule, tabsModule, tablesModule, queueModule, appointmentsModule,
]);
