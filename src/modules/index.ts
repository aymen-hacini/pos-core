import { createRegistry } from "../core/modules";
import { appointmentsModule } from "./appointments";
import { barcodeModule } from "./barcode";
import { expiryModule } from "./expiry";
import { inventoryModule } from "./inventory";
import { kitchenModule } from "./kitchen";
import { loyaltyModule } from "./loyalty";
import { promotionsModule } from "./promotions";
import { preordersModule } from "./preorders";
import { queueModule } from "./queue";
import { quotesModule } from "./quotes";
import { repairsModule } from "./repairs";
import { servicesModule } from "./services";
import { suppliersModule } from "./suppliers";
import { tablesModule } from "./tables";
import { tabsModule } from "./tabs";
import { taxesModule } from "./taxes";

/**
 * Every module compiled into this build. Phase 1 shipped "services", phase 2
 * "inventory" and "taxes", phase 3 adds "barcode", "tabs" (several open carts)
 * "tables", "queue", "appointments" and "suppliers".
 */
export const registry = createRegistry([
  servicesModule, inventoryModule, taxesModule, barcodeModule, tabsModule, tablesModule, queueModule, appointmentsModule, suppliersModule, repairsModule, expiryModule, quotesModule, kitchenModule, preordersModule, promotionsModule, loyaltyModule,
]);
