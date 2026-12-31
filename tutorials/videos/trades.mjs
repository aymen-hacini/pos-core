import { all, B, customers, day, extra, F, history, PEOPLE, row, shop, stock } from "../seeds.mjs";

const resto = (o) => shop("restaurant", "مطعم الياسمين", o);
const barber = (o) => shop("barbershop", "صالون ياسين", { staff: ["ياسين", "وليد"], ...o });

/** Money keys: the exact amount, then confirm. */
const payExact = async (s) => { await s.click("@pay"); await s.click("@confirm-pay", { after: 1000 }); };

const tables = extra(async ({ ctx, me, load }) => {
  const t = await load("modules/tables/index.ts");
  for (let i = 1; i <= 8; i++) await t.saveTable(ctx, me, { name: String(i), seats: i % 3 ? 4 : 2, area: "" });
  for (const n of ["9", "10", "11"]) await t.saveTable(ctx, me, { name: n, seats: 4, area: "التيراس" });
  const list = await t.listTables(ctx);
  await t.seatTable(ctx, me, list.find((x) => x.name === "2").id);
  await t.reserveTable(ctx, me, list.find((x) => x.name === "7").id, { name: "عائلة زروقي", phone: "0555 44 33 22", at: "13:00" });
});

const kitchenOrders = extra(async ({ ctx, me, load }) => {
  const k = await load("modules/kitchen/index.ts");
  const { listItems } = await load("core/catalog.ts");
  const items = await listItems(ctx);
  const line = (fr, qty = 1) => ({ itemId: items.find((i) => i.name_fr === fr).id, qty });
  const live = ctx.clock;
  const at = async (min, label, lines, to) => {
    ctx.clock = { now: () => new Date(Date.now() - min * 60000) };
    const { id } = await k.sendToKitchen(ctx, me, { label, lines: lines.map((l) => { const i = items.find((x) => x.id === l.itemId); return { ...l, name_fr: i.name_fr, name_ar: i.name_ar }; }) });
    for (const s of to) await k.setKitchenStatus(ctx, me, id, s);
  };
  try {
    await at(24, "طاولة 4", [line("Pizza margherita", 2)], ["preparing"]);
    await at(12, "طاولة 1", [line("Sandwich chawarma"), line("Tacos")], []);
  } finally { ctx.clock = live; }
});

const barberDay = (what) => extra(async ({ ctx, me, load }, { what, today, tomorrow }) => {
  const { listItems } = await load("core/catalog.ts");
  const { listStaff } = await load("core/staff.ts");
  const items = await listItems(ctx), team = await listStaff(ctx);
  const it = (fr) => items.find((i) => i.name_fr === fr).id, st = (n) => team.find((s) => s.name === n).id;
  if (what.queue) {
    const q = await load("modules/queue/index.ts");
    const live = ctx.clock, at = (m) => { ctx.clock = { now: () => new Date(Date.now() - m * 60000) }; };
    try {
      at(32); const a = await q.addToQueue(ctx, me, { customerName: "سمير", itemIds: [it("Coupe homme")] });
      at(20); await q.addToQueue(ctx, me, { customerName: "مراد", itemIds: [it("Coupe + barbe")] });
      at(12); await q.startServing(ctx, me, a.id, st("ياسين"));
    } finally { ctx.clock = live; }
  }
  if (what.book) {
    const b = await load("modules/appointments/index.ts");
    const add = (d, h, name, who, svc, min) => b.bookAppointment(ctx, me, { customerName: name, phone: "0551 23 45 67", staffId: st(who), startAt: `${d}T${h}`, durationMin: min, itemIds: [it(svc)] });
    await add(today, "10:30", "أمين", "ياسين", "Coupe + barbe", 45);
    await add(today, "11:30", "رضا", "وليد", "Coupe homme", 30);
    await add(today, "12:00", "كمال", "ياسين", "Taille barbe", 30);
    await add(tomorrow, "10:00", "نبيل", "وليد", "Coupe homme", 30);
  }
}, { what, today: day(0), tomorrow: day(1) });

const repairs = extra(async ({ ctx, me, load }, d) => {
  const r = await load("modules/repairs/index.ts");
  const { listItems } = await load("core/catalog.ts");
  const items = await listItems(ctx);
  const mk = async (name, phone, device, problem, promised, to, svc) => {
    const { id } = await r.createRepair(ctx, me, { customerName: name, customerPhone: phone, device, problem, promisedOn: promised, estimate: 3000 });
    if (svc) { const i = items.find((x) => x.name_fr === svc); await r.setRepairLines(ctx, me, id, [{ itemId: i.id, qty: 1, price: i.price }]); }
    for (const s of to) await r.setRepairStatus(ctx, me, id, s);
  };
  await mk("نادية قاسي", "0770112233", "Samsung A14", "الشاشة مكسورة", d[1], ["diagnosing", "waiting_parts"]);
  await mk("مراد زروقي", "0555443322", "iPhone 11", "البطارية تفرغ بسرعة", d[0], ["in_progress"], "Changement de batterie");
  await mk("سمير حداد", "0661987654", "Oppo A17", "لا يشتغل", d[2], ["diagnosing"]);
}, [day(0), day(2), day(3)]);

const preorders = extra(async ({ ctx, me, load }, d) => {
  const p = await load("modules/preorders/index.ts");
  const { listItems } = await load("core/catalog.ts");
  const items = await listItems(ctx);
  const l = (fr, qty) => { const i = items.find((x) => x.name_fr === fr); return { itemId: i.id, qty, unitPrice: i.price }; };
  await p.createPreorder(ctx, me, { customerName: "ليلى منصوري", customerPhone: "0662708090", pickupOn: d[1], pickupTime: "16:00", note: "مبروك التخرج", lines: [l("Gâteau d'anniversaire", 1), l("Mini-pizza", 40)], deposit: 1500 });
  await p.createPreorder(ctx, me, { customerName: "أمين بوزيد", customerPhone: "0551234567", pickupOn: d[1], pickupTime: "17:30", lines: [l("Mini-pizza", 30), l("Makrout", 50)] });
}, [day(0), day(1)]);

export default (c) => [
  {
    id: "21-tables", edition: "restaurant", title: "الطاولات", sub: "كل طاولة والحساب تاعها",
    seed: all(resto(), tables),
    steps: [
      { say: "في القهوة ولا في المطعم، كل طاولة والحساب تاعها." },
      { say: "هنا تشوف في نظرة وحدة: الفارغة، المشغولة، والمحجوزة.", do: async (s) => { await s.nav("tables"); await s.spot("@table-counts", 800); } },
      { say: "جاو الزبائن؟ كليكي على الطاولة، ومن بعد «إجلاس زبائن»، وابدا الطلب.", do: async (s) => { await s.click("@table-grid >> button >> nth=4"); await s.click(B("إجلاس زبائن"), { after: 700 }); if (!(await s.app.locator("[data-tile]").count())) { await s.click("@table-grid >> button >> nth=4"); await s.click(B("فتح الطلب"), { after: 600 }); } await s.click("text=صحن مشاوي"); await s.click("text=مشروب غازي"); } },
      { say: "حابين يزيدو حاجة؟ ارجع للطاولة، وكليكي «فتح الطلب».", do: async (s) => { await s.nav("tables"); await s.click("@table-grid >> button >> nth=4"); await s.click(B("فتح الطلب"), { after: 600 }); await s.click("text=ماء معدني"); } },
      { say: "كي يخلصو، الطاولة ترجع فارغة وحدها.", do: async (s) => { await payExact(s); while (await s.app.locator("[role=dialog]").count()) await s.close(); await s.nav("tables"); await s.point("@table-grid >> button >> nth=4"); } },
      { say: "كاين اللي حاب يحجز؟ كليكي «حجز»، واكتب الاسم والساعة.", do: async (s) => { await s.click("@table-grid >> button >> nth=2"); await s.click(B("حجز")); await s.type(F("باسم"), "سي أحمد"); await s.fill(F("الساعة"), "19:30"); await s.click("[role=dialog] button:text-is('حجز')", { after: 600 }); } },
      { say: "وتزيد الطاولات من هنا، وتفرقهم: الصالة، التيراس، كيما تحب.", do: async (s) => { await s.point("@table-add"); await s.wait(500); await s.point("h2:has-text('التيراس')"); } },
    ],
  },
  {
    id: "22-kitchen", edition: "restaurant", title: "تيكي الكوزينة", sub: "الطلب يوصل للطباخ وحدو",
    seed: all(resto(), kitchenOrders),
    steps: [
      { say: "الطلب يروح للكوزينة بكليكة وحدة، بلا عياط." },
      { say: "سجل الطلب، وكليكي «إرسال إلى المطبخ».", do: async (s) => { await s.click("text=صحن مشاوي"); await s.click("text=مشروب غازي"); await s.click("@send-kitchen", { after: 900 }); } },
      { say: "التيكي يخرج في طابعة الكوزينة، ويبان ثاني في شاشة المطبخ.", do: async (s) => { await s.wait(500); if (await s.app.locator("[role=dialog]").count()) await s.close(); await s.nav("kitchen"); await s.spot("@kitchen-board", 500); } },
      { say: "الطباخ يكليكي «بدء التحضير»، وكي يكمل، «جاهز».", do: async (s) => { await s.click("@kitchen-board >> button:text-is('بدء التحضير')", { after: 700 }); await s.click("@kitchen-board >> button:text-is('جاهز')", { after: 700 }); } },
      { say: "وإذا طول الطلب، الوقت يولي بالأحمر باش تتفكرو.", do: async (s) => { await s.point("@kitchen-board >> .ring-rose-400"); await s.wait(500); } },
      { say: "الزبون زاد حاجة؟ عاود ابعث: يروح للكوزينة غير الجديد.", do: async (s) => { await s.nav("checkout"); await s.click("text=سندويتش كباب"); await s.click("[role=dialog] button:has-text('إضافة ·')"); await s.point("@send-kitchen"); } },
      { say: "وتختار واش يروح للكوزينة، وواش يبقى في الكونطوار، كيما المشروبات.", do: async (s) => { await s.nav("kitchen"); await s.click("@kitchen-setup"); await s.wait(900); } },
    ],
  },
  {
    id: "23-queue", edition: "barbershop", title: "الطابور", sub: "كل زبون والدالة تاعو",
    seed: all(barber(), barberDay({ queue: true })),
    steps: [
      { say: "عند الحلاق، كل زبون يدي نمرة، وما كاش دعاوي على الدالة." },
      { say: "هنا تشوف شكون راه يخدم، وشكون فارغ.", do: async (s) => { await s.nav("queue"); await s.spot("@queue-staff", 700); } },
      { say: "دخل زبون؟ كليكي «زبون جديد»، اختار الخدمة، و«إعطاء رقم».", do: async (s) => { await s.click("@queue-add"); await s.type(F("الاسم"), "يوسف"); await s.click(B("حلاقة رجالية")); await s.click(B("إعطاء رقم"), { after: 700 }); } },
      { say: "والبرنامج يقول لكل واحد شحال يستنى تقريبا.", do: async (s) => { await s.spot("@queue-waiting", 800); } },
      { say: "الحلاق راه فارغ؟ كليكي «نداء التالي»، ويجي اللي عندو الدالة.", do: async (s) => { await s.click("button:text-is('نداء التالي')", { after: 800 }); } },
      { say: "كي يكمل، كليكي «الدفع»: تلقى الخدمة واجدة في السلة.", do: async (s) => { await s.click("@queue-staff >> button:text-is('الدفع') >> nth=0", { after: 900 }); await s.spot("@cart", 300); } },
      { say: "وكل حلاق، الحق تاعو يتحسب وحدو.", do: async (s) => { await payExact(s); } },
    ],
  },
  {
    id: "24-appointments", edition: "barbershop", title: "المواعيد", sub: "احجز، بدل، وما تنسا حتى واحد",
    seed: all(barber(), barberDay({ book: true })),
    steps: [
      { say: "الزبون يعيط باش يحجز؟ سجل الموعد في ثانية." },
      { say: "كل حلاق والعمود تاعو، والنهار كامل قدامك.", do: async (s) => { await s.nav("appointments"); await s.spot("@appt-grid", 800); } },
      { say: "كليكي «موعد جديد»، واكتب الاسم والنمرة.", do: async (s) => { await s.click("@appt-add"); await s.type(F("الاسم"), "بلال"); await s.type(F("الهاتف"), "0661 22 33 44", { delay: 40 }); } },
      { say: "اختار الساعة، الحلاق، والخدمة. المدة تتحسب وحدها. وسجل.", do: async (s) => { await s.fill(F("الساعة"), "13:00"); await s.select(F("مع", "select"), { label: "وليد" }); await s.click(B("حلاقة رجالية")); await s.click(B("حفظ"), { after: 700 }); } },
      { say: "وما تقدرش تحجز زوج في نفس الوقت عند نفس الحلاق: البرنامج ينبهك.", do: async (s) => { await s.point("@appt-grid >> button:has-text('بلال')"); await s.wait(500); } },
      { say: "كي يوصل الزبون، كليكي على الموعد، و«وصل الزبون»: يدخل للطابور وحدو.", do: async (s) => { await s.click("@appt-grid >> button:has-text('أمين')"); await s.click(B("وصل الزبون"), { after: 700 }); } },
      { say: "ما جاش؟ كليكي «لم يحضر»، وكمل خدمتك.", do: async (s) => { await s.click("@appt-grid >> button:has-text('رضا')"); await s.click(B("لم يحضر"), { after: 600 }); } },
    ],
  },
  {
    id: "25-repairs", edition: "phone", title: "التصليحات", sub: "من الوصل حتى للتسليم",
    seed: all(shop("phone", "فون سنتر"), repairs),
    steps: [
      { say: "جاك تيليفون للتصليح؟ من الوصل حتى للتسليم، كل شيء متبوع." },
      { say: "كليكي «تصليح جديد»، واكتب نمرة الزبون، الجهاز، والعطل.", do: async (s) => { await s.nav("repairs"); await s.click("@repair-add"); await s.type(F("الهاتف"), "0551 23 45 67", { delay: 30 }); await s.type(F("الزبون"), "أمين بوزيد", { delay: 40 }); await s.type(F("الجهاز"), "Redmi Note 12", { delay: 30 }); await s.type(F("العطل", "textarea"), "الشاشة مكسورة", { delay: 40 }); } },
      { say: "خلا عربون؟ سجلو، ومن بعد ينقص وحدو من الحساب.", do: async (s) => { await s.type(F("التكلفة التقديرية"), "3000"); await s.type(F("العربون"), "1000"); } },
      { say: "يخرج وصل للزبون، ونسخة للورشة.", do: async (s) => { await s.click(B("إنشاء وطباعة"), { after: 1400 }); } },
      { say: "زيد الخدمة والقطع، وبدل المرحلة كل ما تتقدم.", do: async (s) => { await s.close(); await s.type("@repair-lines >> input[placeholder^='أضف خدمة']", "شاشة"); await s.click("@repair-lines >> li button:has-text('تغيير الشاشة')"); await s.click(B("حفظ"), { after: 500 }); await s.click("@repair-stages >> button:text-is('جاهز')"); } },
      { say: "وفي اللوحة، تشوف كل جهاز وين راه: تشخيص، يستنى قطعة، ولا جاهز.", do: async (s) => { await s.close(); await s.spot("@repair-board", 900); } },
      { say: "كي يجي الزبون، كليكي «التحصيل»: يخلص غير اللي بقا.", do: async (s) => { await s.click("@repair-board >> button:has-text('Redmi')"); await s.click("@repair-charge", { after: 900 }); await s.spot("@cart", 300); } },
    ],
  },
  {
    id: "26-quotes", edition: "hardware", title: "عرض السعر والفاتورة الأولية", sub: "ورقة نقية في دقيقة",
    seed: all(shop("hardware", "خردوات الأمل"), stock()),
    steps: [
      { say: "الزبون حاب عرض سعر، ولا فاتورة أولية؟ في دقيقة تخرجلو ورقة نقية." },
      { say: "حط السلعة في السلة، وكليكي «عرض سعر».", do: async (s) => { await s.click("text=مثقب كهربائي"); await s.click("text=علبة براغي"); await s.click("text=دهان 5 كغ"); await s.click("@save-quote"); } },
      { say: "اختار النوع، واكتب اسم الزبون، وشحال تبقى السومة صالحة.", do: async (s) => { await s.click(B("فاتورة أولية")); await s.type(F("الزبون"), "مقاولة البناء الحديث"); await s.point(F("مدة الصلاحية", "select")); } },
      { say: "احفظ واطبع. الورقة فيها المجموع بالأرقام وبالحروف، وبلاصة الختم.", do: async (s) => { await s.click(B("حفظ وطباعة"), { after: 900 }); } },
      { say: "كي يرجع الزبون، روح لعروض الأسعار، وافتح تاعو.", do: async (s) => { if (await s.app.locator("[role=dialog]").count()) await s.close(); await s.nav("quotes"); await s.click(`[data-tour=quote-list] ${row("مقاولة")}`); await s.wait(500); } },
      { say: "كليكي «تحميل في الصندوق»: كل شيء يرجع للسلة، وتخلص عادي.", do: async (s) => { await s.click("@quote-load", { after: 900 }); await s.spot("@cart", 400); } },
    ],
  },
  {
    id: "27-preorders", edition: "bakery", title: "الطلبيات", sub: "طورطات، حلويات، وعربون",
    seed: all(shop("bakery", "مخبزة السنابل"), preorders),
    steps: [
      { say: "طورطة لعيد ميلاد؟ سجل الطلبية، وما تنسا والو." },
      { say: "كليكي «طلبية جديدة»: النمرة، الاسم، والنهار والساعة.", do: async (s) => { await s.nav("preorders"); await s.click("@preorder-add"); await s.type(F("الهاتف"), "0770 11 22 33", { delay: 30 }); await s.type(F("الزبون"), "نادية قاسي", { delay: 40 }); await s.fill(F("تُستلم يوم"), day(1)); await s.fill(F("الساعة"), "18:00"); } },
      { say: "زيد السلعة، واكتب واش لازم يتكتب فوق الطورطة.", do: async (s) => { await s.type("@preorder-form >> input[placeholder^='أضف']", "كعكة"); await s.click("@preorder-form >> li button:has-text('كعكة')"); await s.type(F("الكتابة"), "عيد ميلاد سعيد لينا", { delay: 40 }); } },
      { say: "سجل العربون، ويخرج الوصل للزبون.", do: async (s) => { await s.type(F("العربون"), "1000"); await s.click(B("حفظ وطباعة"), { after: 1400 }); while (await s.app.locator("[role=dialog]").count()) await s.close(); } },
      { say: "وهنا تلقى شحال لازم تحضر من كل حاجة، من كل الطلبيات.", do: async (s) => { await s.spot("@production", 900); } },
      { say: "كي توجد، كليكي «تحديد كجاهزة». وكي يجي الزبون، «التحصيل».", do: async (s) => { await s.click("@preorder-list >> button:has-text('ليلى')"); await s.click(B("تحديد كجاهزة"), { after: 700 }); await s.point("@preorder-charge"); } },
    ],
  },
];
