import { readFileSync } from "node:fs";
import path from "node:path";
import { all, B, customers, day, extra, F, history, PEOPLE, row, shop, stock } from "../seeds.mjs";

const picture = (name) => readFileSync(path.join(import.meta.dirname, `../assets/${name}.png`));

/** Real-looking barcodes (Algerian prefix 613) on the starter products. */
const barcodes = (names) => extra(async ({ ctx, load }, names) => {
  const { gs1CheckDigit } = await load("modules/barcode/index.ts");
  let n = 10;
  for (const fr of names) {
    const body = `6130001000${n++}`;
    await ctx.db.execute("UPDATE item SET barcode = ? WHERE name_fr = ?", [body + gs1CheckDigit(body), fr]);
  }
}, names);

/** The butcher sells by the kilo: meats with a price per kg and a number on the scale. */
const meats = extra(async ({ ctx, me, load }) => {
  const { listCategories, saveItem } = await load("core/catalog.ts");
  const { setWeighed } = await load("core/weight.ts");
  const inv = await load("modules/inventory/index.ts");
  const cats = await listCategories(ctx);
  const list = [["لحم الغنم", "كتف خروف", "Épaule d'agneau", 2600], ["لحم الغنم", "ضلوع خروف", "Côtelettes", 2900], ["لحم البقر", "لحم بقري بلا عظم", "Bœuf sans os", 2400], ["لحم البقر", "كبدة", "Foie", 3200], ["دجاج", "دجاج كامل", "Poulet entier", 420], ["دجاج", "صدر دجاج", "Escalope", 950], ["مفروم ونقانق", "لحم مفروم", "Viande hachée", 1900], ["مفروم ونقانق", "مرقاز", "Merguez", 1500]];
  let plu = 1;
  for (const [c, ar, fr, price] of list) {
    const id = await saveItem(ctx, me, { name_ar: ar, name_fr: fr, kind: "product", price, category_id: cats.find((x) => x.name_ar === c).id, cost: null, barcode: null, color: null, active: true });
    await setWeighed(ctx, me, id, { weighed: true, plu: String(plu++) });
    await inv.setStockSettings(ctx, me, id, { track: true, minQty: 3000 });
    await inv.restock(ctx, me, { itemId: id, qty: 25000, unitCost: Math.round(price * 0.8) });
  }
});

const suppliers = (o = {}) => extra(async ({ ctx, me, load }, { late, soon, first, big, only }) => {
  const s = await load("modules/suppliers/index.ts");
  const { listItems } = await load("core/catalog.ts");
  const { models } = await (await load("core/variants.ts")).variantIndex(ctx);
  const items = (await listItems(ctx)).filter((i) => i.kind === "product" && !models.has(i.id) && (!only || only.includes(i.name_fr)));
  const a = await s.saveSupplier(ctx, me, { name: "مؤسسة الهدى للتوزيع", phone: "0550 20 30 40", termsDays: 15 });
  const b = await s.saveSupplier(ctx, me, { name: "مؤسسة الصومام", phone: "0661 45 67 89", termsDays: 7 });
  const c = await s.saveSupplier(ctx, me, { name: "شركة النور", phone: "0770 90 80 70", termsDays: 30 });
  const who = [a, b, c], due = [late, soon, null];
  for (let k = 0; k < 3; k++) {
    const lines = items.filter((_, i) => i % 3 === k).slice(0, 4).map((i) => ({ itemId: i.id, qty: big ?? 20, unitCost: Math.max(5, Math.round((i.price * 0.75) / 5) * 5) }));
    const total = lines.reduce((n, l) => n + l.qty * l.unitCost, 0);
    await s.receivePurchase(ctx, me, { supplierId: who[k], lines, reference: `FA-${first + k}`, dueOn: due[k] ?? undefined, ...(k === 1 ? {} : { payment: { amount: Math.round(total * [0.4, 0, 1][k]), method: "transfer" } }) });
  }
}, { first: 204, late: day(-3), soon: day(4), ...o });

export default (c) => [
  {
    id: "10-catalogue", edition: c.ed, title: "زيد السلعة بالتصويرة", sub: "الكتالوج والفئات",
    seed: all(c.shop(), stock(c.stock)),
    steps: [
      { say: "باش تبيع سلعة، لازم تكون في الكتالوج. شوف كيفاش تزيدها، حتى بالتصويرة." },
      { say: "هنا كل السلعة تاعك، مقسمة على الفئات.", do: async (s) => { await s.nav("catalog"); await s.spot("@categories", 700); await s.spot("@items-table", 400); } },
      { say: "كليكي على «جديد»، واكتب الاسم بالعربية ولا بالفرونسي.", do: async (s) => { await s.click("@item-add"); await s.type(F("الاسم (بالعربية)"), c.newItem.name); } },
      { say: "اختار النوع «منتج»، وحط سومة البيع وسومة الشراء.", do: async (s) => { await s.select(F("النوع", "select"), "product"); await s.type(F("السعر"), c.newItem.price, { clear: true }); await s.type(F("التكلفة"), c.newItem.cost, { clear: true }); } },
      { say: "اختار الفئة، باش تلقاها بالزربة في شاشة البيع.", do: async (s) => { await s.select(F("الفئة", "select"), { index: 1 }); } },
      { say: "زيد تصويرة من الحاسوب، باش حتى واحد ما يغلط.", do: async (s) => { await s.point("@photo-picker >> button >> nth=0"); await s.app.locator("[data-tour=photo-picker] input[type=file]").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: picture(c.newItem.photo) }); await s.wait(700); } },
      { say: "سجل، وتلقاها واجدة في شاشة البيع.", do: async (s) => { await s.click(B("حفظ"), { after: 600 }); await s.nav("checkout"); await s.point(c.t(c.newItem.name)); } },
    ],
  },
  {
    id: "11-barcode", edition: c.ed, title: "الباركود", sub: "امسح وبيع",
    seed: all(c.shop(), stock(c.stock), barcodes([c.fr.a, c.fr.b, c.fr.d])),
    steps: [
      { say: "عندك قارئ الباركود؟ غير ركبو في الحاسوب، وراك واجد." },
      { say: "في شاشة البيع، امسح السلعة، تدخل وحدها للسلة.", do: async (s) => { await s.scan("6130001000106"); await s.wait(300); await s.scan("6130001000113"); } },
      { say: "وإذا مسحتها مرتين، الكمية تزيد.", do: async (s) => { await s.scan("6130001000106"); await s.point("@line-qty"); } },
      { say: "سلعة ما يعرفهاش البرنامج؟ يقترح عليك تزيدها في البلاصة، بلا ما توقف البيع.", do: async (s) => { await s.scan("6130009000016"); await s.type(F("الاسم"), c.scanned.name); await s.type(F("السعر"), c.scanned.price, { clear: true }); await s.click(B("إنشاء وإضافة")); } },
      { say: "وفي الكتالوج، «امسح للإضافة» تدخل بيها السلعة الجديدة وحدة بوحدة.", do: async (s) => { await s.nav("catalog"); await s.click("@scan-add"); await s.spot("@scan-box", 500); await s.close(); } },
      { say: "سلعة بلا باركود؟ كليكي «توليد»، والبرنامج يعطيها رمز.", do: async (s) => { await s.click("@item-add"); await s.select(F("النوع", "select"), "product"); await s.click(B("توليد")); await s.spot("@barcode-field", 300); } },
      { say: "هاكا تخدم بالزربة، وبلا غلط في السومة.", do: async (s) => { await s.clear(); } },
    ],
  },
  {
    id: "12-starter-list", edition: c.ed, title: "آلاف المنتجات الواجدة", sub: "قائمة المنتجات الجزائرية",
    seed: all(c.shop()),
    steps: [
      { say: "ما تضيعش الوقت تكتب السلعة وحدة بوحدة. عندنا قائمة واجدة، فيها آلاف المنتجات الجزائرية." },
      { say: "روح للكتالوج، وكليكي «قائمة المنتجات الجاهزة».", do: async (s) => { await s.nav("catalog"); await s.click("@starter-open", { after: 900 }); } },
      { say: "اختار الرفوف اللي تبيع منها، وكليكي «تحميل المنتجات».", do: async (s) => { await s.click("[role=dialog] .grid button >> nth=2"); await s.click("[role=dialog] .grid button >> nth=2"); await s.click(B("تحميل المنتجات")); await s.app.getByText(/المنتجات المضافة/).first().waitFor({ timeout: 90000 }); await s.wait(500); } },
      { say: "كل منتج يجي بالباركود، وبالاسم بالعربية وبالفرونسي. غير السومة تبقى فارغة.", do: async (s) => { if (await s.app.locator("[role=dialog]").count()) await s.close(); await s.spot("@items-table", 600); } },
      { say: "أول مرة تبيع المنتج، البرنامج يسقسيك على السومة، ويحفظها.", do: async (s) => { await s.nav("checkout"); await s.type("@search >> input", "شوكولا"); await s.wait(300); await s.click("@tile-0"); await s.type(F("السعر"), "120", { clear: true }); await s.click(B("تأكيد")); } },
      { say: "وفي الكتالوج، تقدر تشوف غير اللي مازال بلا سومة، وتكملهم بالعقل.", do: async (s) => { await s.nav("catalog"); await s.click("label:has-text('عرضها وحدها')"); await s.spot("@items-table", 300); } },
    ],
  },
  {
    id: "13-weight", edition: "butcher", title: "البيع بالميزان", sub: "بالكيلو ولا بالمبلغ",
    seed: all(shop("butcher", "قصابة الواحة"), meats),
    steps: [
      { say: "تبيع بالكيلو؟ اللحم، الخضرة، ولا المكسرات: البرنامج يحسب السومة وحدو." },
      { say: "كليكي على السلعة، واكتب الوزن، ولا اختار نص كيلو ولا كيلو.", do: async (s) => { await s.click("text=كتف خروف"); await s.type("[role=dialog] input", "1,250"); await s.click(B("إضافة")); } },
      { say: "الزبون حاب بمبلغ معين؟ كليكي «المبلغ»، ويقولك شحال من غرام.", do: async (s) => { await s.click("text=لحم مفروم"); await s.click(B("المبلغ")); await s.type("[role=dialog] input", "1000"); await s.point("[role=dialog] .bg-ink"); await s.click(B("إضافة")); } },
      { say: "ميزانك يخرج تيكيات؟ امسح التيكي، والوزن يدخل وحدو.", do: async (s) => { const code = await s.run(async ({ load }) => { const w = await load("core/weight.ts"); return w.makeScaleBarcode("21", "6", 780, w.DEFAULT_SCALE); }); await s.scan(code); await s.spot("@cart", 300); } },
      { say: "باش تدير سلعة بالوزن: افتحها في الكتالوج، فعل «يباع بالوزن»، واكتب نمرتها في الميزان.", do: async (s) => { await s.nav("catalog"); await s.click(row("صدر دجاج")); await s.spot("@weighed-field", 600); await s.close(); } },
      { say: "وميزان التيكيات يتسقم مرة وحدة، في الإعدادات.", do: async (s) => { await s.nav("settings"); await s.spot("@settings-scale", 400); } },
    ],
  },
  {
    id: "14-options", edition: "restaurant", title: "الخيارات والإضافات", sub: "صوص، فرماج، بلا بصل",
    seed: all(shop("restaurant", "مطعم الياسمين")),
    steps: [
      { say: "صوص، فرماج، بلا بصل: كل زبون وواش يحب. شوف كيفاش تسجلها." },
      { say: "كليكي على الساندويتش، والبرنامج يسقسيك على الخيارات.", do: async (s) => { await s.click("text=طاكوس"); await s.spot("@options-dialog", 400); } },
      { say: "اختار الصوص والإضافات. واللي عندو سومة، يتزاد وحدو في الحساب.", do: async (s) => { await s.click(B("هريسة")); await s.click(B("جبن")); await s.click(B("بدون بصل")); } },
      { say: "كليكي «إضافة». كل شيء يبان في السلة، وفي تيكي الكوزينة.", do: async (s) => { await s.click("[role=dialog] button:has-text('إضافة ·')"); await s.spot("@cart", 500); } },
      { say: "باش تبدل الخيارات، روح للكتالوج وكليكي «الخيارات».", do: async (s) => { await s.nav("catalog"); await s.click("@options-open"); await s.spot("@option-groups", 300); } },
      { say: "زيد مجموعة جديدة، وقرر: خيار واحد ولا بزاف، باطل ولا بالدراهم.", do: async (s) => { await s.click(B("مجموعة خيارات جديدة")); await s.type(F("الاسم (بالعربية)"), "المشروب"); await s.point("[role=dialog] >> text=كم خيارًا يُختار؟"); await s.wait(400); await s.close(); } },
      { say: "ومن بعد، في بطاقة السلعة، كليكي على المجموعات اللي لازم يسقسي عليها الصندوق.", do: async (s) => { while (await s.app.locator("[role=dialog]").count()) await s.close(); await s.click(row("بيتزا مارغريتا")); await s.spot("@item-options", 500); } },
    ],
  },
  {
    id: "15-sizes-colours", edition: "clothing", title: "المقاسات والألوان", sub: "كل مقاس والمخزون تاعو",
    seed: all(shop("clothing", "بوتيك الأناقة"), extra(async ({ ctx, me, load }) => {
      const { listItems } = await load("core/catalog.ts");
      const { variantIndex } = await load("core/variants.ts");
      const inv = await load("modules/inventory/index.ts");
      const { children } = await variantIndex(ctx);
      let n = 0;
      for (const i of await listItems(ctx)) if (children.has(i.id)) { await inv.setStockSettings(ctx, me, i.id, { track: true, minQty: 2 }); const q = [6, 3, 1, 8, 4, 0, 5, 2][n++ % 8]; if (q) await inv.restock(ctx, me, { itemId: i.id, qty: q, unitCost: Math.round(i.price * 0.6) }); }
    })),
    steps: [
      { say: "نفس القميص، بزاف مقاسات وألوان؟ كل واحد والمخزون تاعو." },
      { say: "كليكي على السلعة، واختار المقاس واللون.", do: async (s) => { await s.click("text=قميص قطني"); await s.click("@variant-picker >> tbody button >> nth=1"); } },
      { say: "والنمرة الصغيرة تقولك شحال بقا من كل مقاس، بلا ما تحوس في الديبو.", do: async (s) => { await s.click("text=حذاء رياضي"); await s.spot("@variant-picker", 900); await s.close(); } },
      { say: "باش تزيد مقاسات: افتح السلعة في الكتالوج، وروح للمقاسات والألوان.", do: async (s) => { await s.nav("catalog"); await s.click(row("فستان")); await s.click("@variants-field >> button"); } },
      { say: "اختار مقاسات واجدة، ولا اكتبهم. وزيد الألوان، بيناتهم فاصلة.", do: async (s) => { await s.click(B("من XS إلى XXL")); await s.type(F("الألوان"), "أسود، أحمر", { clear: true }); await s.wait(300); } },
      { say: "كل واحد عندو سومتو، والباركود تاعو، والمخزون تاعو. سجل، وصافي.", do: async (s) => { await s.click(B("حفظ"), { after: 700 }); } },
    ],
  },
  {
    id: "16-warranty", edition: "phone", title: "نمرة السيري والضمان", sub: "شكون شرى، وقتاش، ومازالو مضمون؟",
    seed: all(shop("phone", "فون سنتر"), stock(), customers(PEOPLE)),
    steps: [
      { say: "تبيع التيليفونات؟ سجل نمرة السيري، وتهنى من مشاكل الضمان." },
      { say: "كليكي على التيليفون، وامسح النمرة من البواطة، ولا اكتبها.", do: async (s) => { await s.click("text=هاتف ذكي"); await s.type("@serial-dialog >> input", "356938035643809", { delay: 40 }); await s.click(B("إضافة")); } },
      { say: "خلص البيعة عادي. النمرة ونهاية الضمان يخرجو في التيكي.", do: async (s) => { await s.click("@pay"); await s.click("@confirm-pay", { after: 1300 }); } },
      { say: "رجع الزبون من بعد شهور؟ في المبيعات، كليكي «التحقق من الضمان».", do: async (s) => { await s.close(); await s.nav("sales"); await s.click("@warranty-open"); } },
      { say: "اكتب النمرة، ولا غير شوية منها: يقولك وقتاش تباع، وإذا مازالو مضمون.", do: async (s) => { await s.type("@warranty-check >> input", "643809"); await s.click(B("بحث")); await s.wait(700); await s.close(); } },
      { say: "باش تفعلها على سلعة: في الكتالوج، اختار «يباع برقم تسلسلي»، واكتب شحال من شهر ضمان.", do: async (s) => { await s.nav("catalog"); await s.click(row("هاتف بسيط")); await s.spot("@serial-field", 700); } },
    ],
  },
  {
    id: "17-stock", edition: c.ed, title: "المخزون", sub: "شحال بقا، وشحال يسوى",
    seed: all(c.shop(), stock({ ...c.stock, low: [c.fr.a, c.fr.b], out: [c.fr.d] })),
    steps: [
      { say: "شحال بقا من كل سلعة؟ البرنامج يحسبلك، وكل بيعة تنقص وحدها." },
      { say: "في المخزون، تشوف الكمية تاع كل سلعة، وشحال تسوى السلعة كامل.", do: async (s) => { await s.nav("inventory"); await s.wait(500); } },
      { say: "كليكي «للطلب»، تشوف غير اللي راه يخلص.", do: async (s) => { await s.click("button:text-is('للطلب')"); await s.wait(700); } },
      { say: "جاتك السلعة؟ كليكي «إدخال»، اكتب الكمية وسومة الشراء.", do: async (s) => { await s.click(`${row(c.d)} >> button:has-text("إدخال")`); await s.type(F("الكمية المستلمة"), "50"); await s.type(F("سعر شراء الوحدة"), c.costD, { clear: true }); await s.click(B("حفظ")); } },
      { say: "ومرة في الشهر، دير «جرد»: احسب واش كاين في الرف، والبرنامج يسجل الفرق.", do: async (s) => { await s.click("button:text-is('المتابَعة')"); await s.click(`${row(c.e)} >> button:has-text("جرد")`); await s.type(F("المعدود"), "40"); await s.click(B("حفظ")); } },
      { say: "تكسرت حاجة ولا خسرت؟ كليكي «تعديل»، واختار السبب.", do: async (s) => { await s.click(`${row(c.a)} >> button:has-text("تعديل")`); await s.type(F("الكمية"), "2"); await s.click(B("مكسور")); await s.click(B("حفظ")); } },
      { say: "وفي السجل، تلقى كل حركة: وقتاش، وعلاش.", do: async (s) => { await s.click(`${row(c.a)} >> button[title="السجل"]`); await s.wait(900); } },
    ],
  },
  {
    id: "18-expiry", edition: c.ed, title: "تاريخ نهاية الصلاحية", sub: "البرنامج ينبهك قبل",
    seed: all(c.shop(), stock(c.stock), extra(async ({ ctx, me, load }, d) => {
      const { listItems } = await load("core/catalog.ts");
      const e = await load("modules/expiry/index.ts");
      const items = await listItems(ctx);
      for (const [fr, qty, on, code] of d) {
        const it = items.find((i) => i.name_fr === fr);
        await e.receiveLot(ctx, me, { itemId: it.id, qty, expiresOn: on, code, unitCost: Math.round(it.price * 0.8) });
      }
    }, [[c.fr.b, 12, day(5), "L118"], [c.fr.e, 9, day(-2), "F07"], [c.fr.a, 14, day(24), "J33"], [c.fr.d, 20, day(80), "A9"]])),
    steps: [
      { say: "السلعة اللي تفوتلها المدة خسارة. البرنامج ينبهك قبل ما يفوت الوقت." },
      { say: "كي تدخل السلعة، اكتب تاريخ نهاية الصلاحية.", do: async (s) => { await s.nav("inventory"); await s.click(`${row(c.b)} >> button:has-text("إدخال")`); await s.type(F("الكمية المستلمة"), "24"); await s.fill("@expiry-fields >> input[type=date]", day(30)); await s.click(B("حفظ")); } },
      { say: "كليكي «الصلاحية»: تشوف واش راح يخلص في سبع أيام، ولا في شهر.", do: async (s) => { await s.click("@expiry-tab"); await s.spot("@expiry-list", 500); await s.click("@expiry-list >> button:text-is('7 أيام')"); await s.wait(500); await s.click("@expiry-list >> button:text-is('30 يومًا')"); } },
      { say: "إذا الزبون دى سلعة فايتة، البرنامج ينبهك في السلة قبل ما تبيعها.", do: async (s) => { await s.nav("checkout"); await s.click(c.t(c.e)); await s.point("@expired-line"); await s.wait(700); } },
      { say: "سلعة فاتلها الوقت؟ كليكي «سحب»: تخرج من المخزون وتتحسب في الخسائر.", do: async (s) => { await s.nav("inventory"); await s.click("@expiry-tab"); await s.click(`${row(c.e)} >> button:has-text("سحب")`); await s.click("[role=dialog] button:has-text('سحب')", { after: 700 }); } },
      { say: "والسلعة اللي تخلص المدة تاعها هي الأولى، تتحسب هي الأولى في البيع.", do: async (s) => { await s.clear(); } },
    ],
  },
  {
    id: "19-suppliers", edition: c.ed, title: "الموردين والديون", sub: "شكون لازم تخلصو، وشحال",
    seed: all(c.shop(), stock(c.stock), suppliers(c.stock)),
    steps: [
      { say: "إينا مورد لازم تخلصو، شحال، ووقتاش؟ كل شيء هنا." },
      { say: "الفواتير القريبة تبان من فوق، والمتأخرة بالأحمر.", do: async (s) => { await s.nav("suppliers"); await s.spot("@debts", 900); } },
      { say: "جات السلعة؟ كليكي «توريد»، وزيد المنتجات: الكمية وسومة الشراء.", do: async (s) => { await s.click(`[data-tour=suppliers-table] ${row("شركة النور")} >> button:has-text("توريد")`); await s.type(F("إضافة منتج"), c.buy ?? c.find); await s.page.keyboard.press("Enter"); await s.wait(400); await s.type("[role=dialog] tbody input >> nth=0", "30", { clear: true }); } },
      { say: "اكتب شحال خلصت دروك. الباقي يتسجل عليك وحدو.", do: async (s) => { await s.type(F("المدفوع الآن"), "1000"); await s.click(B("تسجيل التوريد"), { after: 800 }); } },
      { say: "المخزون زاد، والدين تسجل، بضربة وحدة.", do: async (s) => { if (await s.app.locator("[role=dialog]").count()) await s.close(); await s.spot("@suppliers-table", 500); } },
      { say: "كي تخلصو، كليكي على اسمو، ومن بعد «دفع»، واكتب المبلغ.", do: async (s) => { await s.click(`[data-tour=suppliers-table] ${row("مؤسسة الصومام")}`); await s.click(B("دفع")); await s.type(F("المبلغ"), "2000"); await s.select(F("طريقة الدفع", "select"), "transfer"); await s.click(B("تأكيد"), { after: 700 }); } },
      { say: "وابعثلو الحساب في واتساب، باش ما يكون حتى خلاف.", do: async (s) => { await s.point("@supplier-whatsapp"); await s.wait(500); } },
    ],
  },
  {
    id: "20-reorder", edition: c.ed, title: "واش تشري، وشحال؟", sub: "الطلبية في واتساب بكليكة",
    seed: all(c.shop({ shift: false }), suppliers({ ...c.stock, big: 45 }), history({ days: 14, perDay: 14, today: 4, lines: 4, quiet: true }), extra(async ({ ctx, me, load }) => {
      const inv = await load("modules/inventory/index.ts");
      for (const r of await inv.listStock(ctx)) if (r.track_stock && (r.qty > 12 || r.qty < 1)) await inv.countStock(ctx, me, { itemId: r.item_id, counted: 3 + (Math.abs(r.qty) % 9) });
    })),
    steps: [
      { say: "واش لازم تشري، وشحال؟ البرنامج يشوف واش تبيع، ويقترح عليك." },
      { say: "في المخزون، كليكي «طلب سلع».", do: async (s) => { await s.nav("inventory"); await s.click("@reorder", { after: 700 }); } },
      { say: "اختار لشحال من يوم لازم تكفيك السلعة.", do: async (s) => { await s.click(B("14")); await s.wait(500); } },
      { say: "تلقى السلعة مقسمة على كل مورد، والكمية مقترحة. بدلها إذا حبيت.", do: async (s) => { await s.spot("[data-tour=reorder-group] >> nth=0", 800); } },
      { say: "كليكي «إرسال»، والطلبية تروحلو في واتساب، مكتوبة وواجدة.", do: async (s) => { await s.click("[role=dialog] [data-tour=reorder-group]:has-text('مؤسسة الهدى') button:has-text('إرسال')", { after: 900 }); } },
      { say: "وكي توصل السلعة، استرجع الطلبية في التوريد، بلا ما تعاود تكتب.", do: async (s) => { await s.close(); await s.nav("suppliers"); await s.click(`[data-tour=suppliers-table] ${row("مؤسسة الهدى")} >> button:has-text("توريد")`); await s.click(B("استرجاع الطلبية")).catch(() => {}); await s.wait(500); } },
    ],
  },
];
