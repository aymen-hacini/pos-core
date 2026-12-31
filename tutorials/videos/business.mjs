import { all, B, customers, day, extra, F, history, PEOPLE, row, shop, stock } from "../seeds.mjs";

const tab = (name) => `@marketing-tabs >> button:text-is('${name}')`;
const card = (title) => `section:has(h3:text-is("${title}"))`;
/** Click a product; dishes that ask for options are added as they are. */
const add = async (s, c, name) => { await s.click(c.t(name)); const ok = s.app.locator("[role=dialog] button:has-text('إضافة ·')"); if (await ok.count()) await s.click(ok); };
const closeAll = async (s) => { while (await s.app.locator("[role=dialog]").count()) await s.close(); };
const pick = async (s, name) => { await s.click("@customer"); await s.type("@customer-search >> input", name.split(" ")[0]); await s.click(`[role=dialog] li >> text=${name}`); };

const installed = () => (cmd) => cmd === "plugin:app|version" ? "0.2.0"
  : cmd === "net_status" ? { role: "standalone", port: 47800, host: null, device_id: null, sharing: false, error: null, addresses: [], peers: [], version: "0.2.0" } : null;

/** The installed app's own calls (network, updates, version), answered here: the browser has no desktop side. */
const desktop = (reply) => extra(async (_, src) => {
  const answer = (0, eval)(`(${src})`)();
  const cb = {};
  let id = 0;
  window.__TAURI_INTERNALS__ = {
    transformCallback: (f) => { cb[++id] = f; return id; },
    unregisterCallback: (n) => { delete cb[n]; },
    invoke: async (cmd, args) => answer(cmd, args, (ch, i, message) => cb[ch.id]?.({ index: i, message })) ?? null,
  };
}, String(reply));

const cloudMock = async (page) => {
  await page.route("https://demo.supabase.co/**", (r) => {
    const p = new URL(r.request().url()).pathname;
    const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: h });
    const body = p.endsWith("/token") ? { access_token: "demo", refresh_token: "demo", expires_in: 86400 }
      : p.endsWith("pos_register_device") ? "A"
      : p.endsWith("pos_licence_status") ? [{ plan: "sync", expires_at: "2027-11-18T00:00:00Z", max_devices: 3, devices: 1 }]
      : p.endsWith("pos_pull") ? [] : null;
    return new Promise((ok) => setTimeout(ok, 500)).then(() => r.fulfill({ status: 200, headers: h, contentType: "application/json", body: JSON.stringify(body) }));
  });
};

export default (c) => [
  {
    id: "28-loyalty", edition: c.ed, title: "برنامج الولاء", sub: "نقاط وهدايا للزبائن الأوفياء",
    seed: all(c.shop(), stock(c.stock), customers([["ليلى منصوري", "0662 70 80 90", 0, 240], ...PEOPLE.slice(0, 4)])),
    steps: [
      { say: "الزبون اللي يرجع ديما، يستاهل هدية. البرنامج يحسبلو النقاط وحدو." },
      { say: "في التسويق، كليكي «الولاء»، وقرر كيفاش يربح النقاط: بالمبلغ، ولا بالزيارات.", do: async (s) => { await s.nav("marketing"); await s.click(tab("الولاء")); await s.spot("@loyalty-settings", 600); } },
      { say: "اكتب شحال من نقطة لازمة، وشحال تسوى الهدية، وسجل.", do: async (s) => { await s.type("label:has-text('قيمة التخفيض') >> input", "250", { clear: true }); await s.click("@loyalty-settings >> button:has-text('حفظ')"); } },
      { say: "في البيع، اختار الزبون، والنقاط تاعو يبانو في السلة.", do: async (s) => { await s.nav("checkout"); await s.click(c.t(c.big)); await pick(s, "ليلى منصوري"); await s.point("@rewards"); } },
      { say: "كليكي «استخدام النقاط»، والتخفيض يتنحى وحدو من الحساب.", do: async (s) => { await s.click("@rewards >> button:has-text('استخدام')"); await s.wait(300); await s.spot("@cart", 400); } },
      { say: "وفي بطاقة الزبون، تشوف كل النقاط: اللي ربحهم، واللي استعملهم.", do: async (s) => { await s.nav("customers"); await s.click("text=ليلى منصوري"); await s.click("[role=dialog] summary").catch(() => {}); await s.wait(600); } },
    ],
  },
  {
    id: "29-promotions", edition: c.ed, title: "العروض والتخفيضات", sub: "البرنامج يحسبها وحدو",
    seed: all(c.shop(), stock(c.stock)),
    steps: [
      { say: "حاب تجيب زبائن أكثر؟ دير عرض، والبرنامج يحسبو وحدو في الكاسة." },
      { say: "في التسويق، تلقى أفكار واجدة، على حساب النشاط تاعك.", do: async (s) => { await s.nav("marketing"); await s.spot("@promo-ideas", 700); } },
      { say: "كليكي على وحدة، تتحل واجدة: النوع، السلعة، والوقت.", do: async (s) => { await s.click(`@promo-ideas >> button:has-text("${c.promo.idea}")`); await s.wait(500); } },
      { say: "بدل اللي تحب: الأيام، الساعة، ولا السلعة، وسجل.", do: async (s) => { await s.point("[role=dialog] button:text-is('الجمعة')"); await s.wait(300); await s.click("[role=dialog] button:text-is('حفظ')", { after: 600 }); } },
      { say: "دروك جرب: زيد السلعة، والتخفيض يبان وحدو في السلة.", do: async (s) => { await s.nav("checkout"); for (const n of c.promo.add) await add(s, c, n); await s.point("@promo-line"); } },
      { say: "حاب توقف العرض؟ طفيه من هنا، وعاود شعلو وقت ما تحب.", do: async (s) => { await s.nav("marketing"); await s.click("@promo-list >> input[type=checkbox]"); } },
    ],
  },
  {
    id: "30-whatsapp", edition: c.ed, title: "الرسائل في واتساب", sub: "حملات، تذكير، وتيكي بلا ورق",
    seed: all(c.shop({ shift: false }), stock(c.stock), customers(PEOPLE), history({ days: 5, perDay: 6, today: 2 })),
    steps: [
      { say: "زبائنك كامل في واتساب. ابعثلهم من البرنامج، باطل، وبلا اشتراك." },
      { say: "في التسويق، روح للحملات، واختار لشكون تبعث: الأوفياء، الغايبين، ولا اللي عليهم كريدي.", do: async (s) => { await s.nav("marketing"); await s.click(tab("الحملات")); await s.point("@campaign-setup >> button:has-text('الغائبون')"); await s.click("@campaign-setup >> button:has-text('الأوفياء')"); } },
      { say: "الرسالة مكتوبة من قبل، وفيها اسم كل واحد. بدلها كيما تحب.", do: async (s) => { await s.point("@campaign-setup >> textarea"); await s.wait(500); } },
      { say: "كليكي «إرسال»: يتحل واتساب والرسالة واجدة، وتبعثها برك.", do: async (s) => { await s.click("@campaign-list >> button:has-text('إرسال') >> nth=0", { after: 700 }); } },
      { say: "واللي بعثتلو يتعلم وحدو، باش ما تعاودلوش.", do: async (s) => { await s.spot("@campaign-list", 700); } },
      { say: "وبعد كل بيعة، تقدر تبعث التيكي في واتساب، في بلاصة الورق.", do: async (s) => { await s.nav("checkout"); await s.click(c.t(c.a)); await s.click("@pay"); await s.click("@confirm-pay", { after: 900 }); await closeAll(s); await s.click("@wa-receipt"); await s.type("[role=dialog] input", "0551 23 45 67", { clear: true, delay: 30 }); } },
    ],
  },
  {
    id: "31-customer-screen", edition: c.ed, title: "شاشة الزبون", sub: "السلعة والسومة قدامو",
    seed: all(c.shop(), stock(c.stock)),
    steps: [
      { say: "شاشة ثانية قدام الزبون: يشوف السلعة والسومة، بلا ما يسقسيك." },
      { say: "ركب الشاشة في الحاسوب، وفي التسويق، كليكي «فتح شاشة الزبون».", do: async (s) => { await s.nav("marketing"); await s.click(tab("شاشة الزبون")); await s.click("@display-open >> button", { after: 500 }); } },
      { say: "هاكا تبان للزبون، ودايما الاسم تاع المحل.", do: async (s) => { await s.second(true); await s.wait(600); } },
      { say: "كل سلعة تزيدها، تبان عندو في نفس الوقت، مع المجموع.", do: async (s) => { await s.nav("checkout"); await s.click(c.t(c.a)); await s.click(c.t(c.b)); await s.click(c.t(c.e)); await s.wait(400); } },
      { say: "وكي يخلص، يشوف شحال لازم ترجعلو.", do: async (s) => { await s.click("@pay"); await s.type("@given >> input", c.given, { clear: true }); await s.click("@confirm-pay", { after: 1200 }); } },
      { say: "وبين زبون وزبون، تبان العروض والتصاور تاعك. زيدهم من هنا.", do: async (s) => { await s.second(false); await closeAll(s); await s.nav("marketing"); await s.click(tab("شاشة الزبون")); await s.click("button:has-text('إضافة')"); await s.type(F("النص بالعربية", "textarea"), "جديد عندنا! سقسونا على العروض"); await s.click(B("حفظ"), { after: 600 }); } },
    ],
  },
  {
    id: "32-reports", edition: c.ed, title: "التقارير", sub: "شحال بعت، وواش يمشي",
    seed: all(c.shop({ shift: false }), stock({ ...c.stock, qty: 900 }), customers(PEOPLE), history({ days: 9, perDay: 9, today: 6 })),
    steps: [
      { say: "شحال بعت اليوم؟ وواش هي السلعة اللي تمشي؟ كل شيء في التقارير." },
      { say: "اختار اليوم، ولا سبع أيام، ولا الشهر كامل.", do: async (s) => { await s.nav("reports"); await s.spot("@report-range", 400); await s.click("@report-range >> button:text-is('7 أيام')", { after: 600 }); } },
      { say: "من الفوق: الدراهم اللي دخلت، عدد البيعات، والكريدي اللي مازال.", do: async (s) => { await s.spot("@report-stats", 900); } },
      { say: "وهنا كل نهار وحدو، باش تعرف وقتاش تخدم مليح.", do: async (s) => { await s.spot(card("حسب اليوم"), 700); } },
      { say: "أهبط لتحت: السلعة اللي تتباع أكثر، وكل واحد شحال باع.", do: async (s) => { await s.scroll(card("حسب اليوم"), 520); await s.wait(500); } },
      { say: "وتخرج التقرير في إكسال ولا بي دي آف، باش تعطيه للمحاسب.", cap: "وتخرج التقرير في Excel ولا PDF، باش تعطيه للمحاسب.", do: async (s) => { await s.scroll(card("حسب الصنف"), -700, 500); await s.point("@report-export"); await s.wait(500); } },
    ],
  },
  {
    id: "33-profit", edition: c.ed, title: "الأرباح", sub: "شحال ربحت بصح",
    seed: all(c.shop({ shift: false }), stock({ ...c.stock, only: undefined, qty: 900, ratio: 0.7 }), history({ days: 9, perDay: 9, today: 6 })),
    steps: [
      { say: "البيع حاجة، والربح حاجة أخرى. هنا تعرف شحال ربحت بصح." },
      { say: "في التقارير، كليكي «الأرباح»، واختار المدة.", do: async (s) => { await s.nav("reports"); await s.click("@report-view >> button:text-is('الأرباح')"); await s.click("@report-range >> button:text-is('7 أيام')", { after: 600 }); } },
      { say: "البرنامج ينحي سومة الشراء من سومة البيع، ويعطيك الربح والنسبة.", do: async (s) => { await s.spot("@profit-stats", 900); } },
      { say: "وهنا كل سلعة، وشحال تربحك. رتبهم كيما تحب.", do: async (s) => { await s.click(`${card("الهامش حسب المنتج")} button:text-is('%')`); await s.spot(card("الهامش حسب المنتج"), 500); } },
      { say: "لازم برك تكتب سومة الشراء لكل سلعة، باش يكون الحساب صحيح.", do: async (s) => { await s.clear(); } },
    ],
  },
  {
    id: "34-staff", edition: c.ed, title: "العمال والصلاحيات", sub: "كل واحد وواش يقدر يدير",
    seed: all(c.shop({ cashier: "سارة" })),
    steps: [
      { say: "عندك عمال؟ كل واحد بالرمز السري تاعو، وإنتا تقرر واش يقدر يدير." },
      { say: "في «الفريق»، كليكي «عضو جديد»، واكتب الاسم.", do: async (s) => { await s.nav("staff"); await s.click("@staff-add"); await s.type(F("الاسم"), "يوسف"); } },
      { say: "اختار الدور تاعو: مسير، ولا أمين الصندوق. ودير رمز سري.", do: async (s) => { await s.select(F("الدور", "select"), "cashier"); await s.type(F("الرمز السري"), "2468"); await s.click(B("حفظ"), { after: 600 }); } },
      { say: "في الصلاحيات، قرر شكون يدير التخفيض، ولا يبدل السومة، ولا يشوف التقارير.", do: async (s) => { await s.scroll("@staff-table", 400); await s.spot("@permissions", 500); await s.click("@permissions >> tbody tr >> nth=0 >> input >> nth=1"); } },
      { say: "وكي يبدل العامل، كليكي على اسمك من التحت، والآخر يدخل بالرمز تاعو.", do: async (s) => { await s.click("button[title='قفل']", { after: 900 }); } },
      { say: "هاكا تعرف شكون باع، وشكون دار التخفيض." },
    ],
  },
  {
    id: "41-commissions", edition: "barbershop", title: "العمولات", sub: "حق كل عامل يتحسب وحدو",
    seed: all(shop("barbershop", "صالون ياسين", { staff: ["ياسين", "وليد"], shift: false }), extra(async ({ ctx, me, load }) => {
      await (await load("modules/services/index.ts")).saveRule(ctx, me, { staff_id: null, item_id: null, category_id: null, type: "percent", value: 50 });
    }), history({ days: 6, perDay: 8, today: 3 })),
    steps: [
      { say: "العمال يخدمو بالنسبة؟ البرنامج يحسب حق كل واحد وحدو." },
      { say: "في «الفريق»، روح للعمولات، وكليكي «قاعدة جديدة».", do: async (s) => { await s.nav("staff"); await s.click("@commissions >> button:has-text('قاعدة جديدة')"); } },
      { say: "اختار العامل، والخدمة، وشحال: نسبة، ولا مبلغ ثابت.", do: async (s) => { await s.select(F("الموظف", "select"), { label: "وليد" }); await s.type(F("القيمة"), "60", { clear: true }); await s.click(B("حفظ"), { after: 600 }); } },
      { say: "في البيع، اختار شكون دار الخدمة.", do: async (s) => { await s.nav("checkout"); await s.click("button:has-text('وليد')"); await s.click("[data-tile] >> nth=0"); await s.wait(300); } },
      { say: "وفي التقارير، تلقى كل عامل: شحال من خدمة، وشحال عندو.", do: async (s) => { await s.nav("reports"); await s.click("@report-range >> button:text-is('7 أيام')", { after: 600 }); await s.spot("section:has(th:text-is('العمولة'))", 900); } },
    ],
  },
  {
    id: "35-taxes", edition: c.ed, title: "الضرائب والاشتراكات", sub: "شحال تخبي، ووقتاش تخلص",
    seed: all(c.shop({ shift: false }), history({ days: 20, perDay: 12, today: 3 })),
    steps: [
      { say: "الضرائب والكازنوس: البرنامج يقدرلك شحال لازم تخلص، ووقتاش." },
      { say: "رد بالك، هادو تقديرات برك. أكد ديما مع المحاسب ولا مع قباضة الضرائب.", do: async (s) => { await s.nav("taxes"); await s.spot("[role=note]", 900); } },
      { say: "هنا رقم الأعمال تاعك، وشحال تخبي كل شهر باش ما تتفاجأش.", do: async (s) => { await s.point("text=المبلغ الواجب ادخاره شهريًا"); await s.wait(700); } },
      { say: "اختار النظام تاعك، وقول إذا عندك عمال مصرح بيهم.", do: async (s) => { await s.scroll("[role=note]", 330); await s.spot(card("الملف الجبائي"), 700); } },
      { say: "وهادي هي الرزنامة: كل استمارة، وآخر أجل تاعها.", do: async (s) => { await s.scroll(card("الملف الجبائي"), 620); await s.spot(card("رزنامة الاستحقاقات"), 700); } },
      { say: "كي تخلص، كليكي «تسجيل الدفع»، واكتب رقم الوصل.", do: async (s) => { await s.click("button:text-is('تسجيل الدفع') >> nth=0"); await s.type(F("رقم الوصل"), "2026/1187"); await s.click(B("حفظ"), { after: 600 }); } },
    ],
  },
  {
    id: "36-settings", edition: c.ed, title: "الإعدادات", sub: "المحل، الطابعة، والنسخ الاحتياطي",
    seed: all(c.shop(), desktop(installed)),
    steps: [
      { say: "هنا تسقم البرنامج على حساب المحل تاعك." },
      { say: "الاسم، العنوان، والتيليفون: هادو يخرجو في التيكي.", do: async (s) => { await s.nav("settings"); await s.spot("@settings-shop", 800); } },
      { say: "الطابعة: اختار كيفاش راهي مركبة، وشحال عرض الورق.", do: async (s) => { await s.spot("@settings-printer", 800); } },
      { say: "ومن بعد جربها بـ «طباعة تجريبية».", do: async (s) => { await s.click("@test-print", { after: 1500 }); await closeAll(s); } },
      { say: "الوحدات: طفي الحوايج اللي ما تستعملهمش، تبقى الشاشة خفيفة.", do: async (s) => { await s.spot(card("الوحدات"), 900); } },
      { say: "وأهم حاجة، النسخ الاحتياطي. ركب مفتاح يو آس بي، ودير نسخة كل ليلة.", cap: "وأهم حاجة، النسخ الاحتياطي. ركب مفتاح USB، ودير نسخة كل ليلة.", do: async (s) => { await s.spot("@settings-backup", 500); await s.point("@settings-backup >> button:has-text('نسخ احتياطي الآن')"); await s.wait(500); } },
    ],
  },
  {
    id: "37-several-tills", edition: c.ed, title: "زوج كاسات ولا أكثر", sub: "نفس السلعة، ونفس الزبائن، بلا إنترنت",
    seed: all(c.shop(), stock(c.stock), desktop(() => {
      let sharing = false;
      return (cmd, a) => cmd === "net_status" ? { role: "standalone", port: 47800, host: null, device_id: null, sharing, error: null, addresses: ["192.168.1.20"], peers: [], version: "0.2.0" }
        : cmd === "net_share" ? void (sharing = a.on) : cmd === "net_code" ? "482915" : cmd === "plugin:app|version" ? "0.2.0" : null;
    })),
    steps: [
      { say: "عندك زوج كاسات ولا أكثر؟ يخدمو مع بعض: نفس السلعة، ونفس الزبائن، بلا إنترنت." },
      { say: "لازم يكونو في نفس الشبكة. وفي الكاسة الأولى، روح للإعدادات، وكليكي «مشاركة هذا الصندوق».", do: async (s) => { await s.nav("settings"); await s.spot("@settings-network", 400); await s.click("@settings-network >> button:has-text('مشاركة هذا')", { after: 700 }); } },
      { say: "كليكي «إضافة صندوق»: يعطيك العنوان، ورمز يمشي عشر دقايق.", do: async (s) => { await s.click("@settings-network >> button:has-text('إضافة صندوق')", { after: 600 }); await s.spot("[role=dialog]", 900); } },
      { say: "دروك، روح للكاسة الثانية.", do: async (s) => { await s.card("الكاسة الثانية", "في الحاسوب الآخر", 900); await closeAll(s); await s.click("@settings-network >> button:has-text('إيقاف المشاركة')", { after: 300 }); await s.uncard(); } },
      { say: "في الإعدادات تاعها، كليكي «الاتصال بالصندوق الرئيسي»، واكتب العنوان والرمز.", do: async (s) => { await s.click("@settings-network >> button:has-text('الاتصال بالصندوق')"); await s.type(F("عنوان الصندوق"), "192.168.1.20", { delay: 40 }); await s.type(F("الرمز (6"), "482915", { delay: 60 }); } },
      { say: "سميها، وكليكي «اتصال». صافي: كل كاسة والدرج تاعها، والمخزون واحد.", do: async (s) => { await s.type(F("اسم هذا الصندوق"), "الصندوق 2", { clear: true }); await s.point("[role=dialog] button:text-is('اتصال')"); await s.wait(800); } },
    ],
  },
  {
    id: "38-cloud", edition: c.ed, title: "المزامنة السحابية", sub: "المحل تاعك محفوظ في الإنترنت", mock: cloudMock,
    seed: all(c.shop(), stock(c.stock), extra(async ({ ctx, load }) => { await (await load("core/sync/cloud.ts")).setCloudServer(ctx, { url: "https://demo.supabase.co", anonKey: "demo-public-key-for-the-film-only" }); }), desktop(installed)),
    steps: [
      { say: "الحاسوب خسر ولا تسرق؟ بالمزامنة، المحل تاعك يبقى محفوظ في الإنترنت." },
      { say: "البرنامج يخدم عادي بلا إنترنت. المزامنة وحدها اللي لازملها ترخيص.", do: async (s) => { await s.nav("settings"); await s.spot("@settings-cloud", 900); } },
      { say: "اكتب الإيميل وكلمة السر. أول مرة؟ كليكي «إنشاء حساب».", do: async (s) => { await s.type("@settings-cloud >> input[type=email]", "karim@example.com", { delay: 40 }); await s.type("@settings-cloud >> input[type=password]", "motdepasse", { delay: 40 }); await s.point("@settings-cloud >> button:text-is('إنشاء حساب')"); await s.click("@cloud-signin", { after: 900 }); } },
      { say: "ومن بعد، «رفع هذا المحل إلى السحابة». أول مرة تطول شوية.", do: async (s) => { await s.click("@cloud-connect", { after: 600 }); await s.app.locator("[data-tour=cloud-sync]").waitFor({ timeout: 60000 }); await s.wait(700); } },
      { say: "دروك كل شيء يتبعث وحدو. وإذا مزروب، كليكي «مزامنة الآن».", do: async (s) => { await s.click("@cloud-sync", { after: 900 }); } },
      { say: "بدلت الحاسوب؟ ادخل بنفس الحساب، ويرجعلك المحل كامل.", do: async (s) => { await s.spot("@settings-cloud", 500); } },
    ],
  },
  {
    id: "39-updates", edition: c.ed, title: "التحديثات", sub: "النسخة الجديدة في دقيقة",
    seed: all(c.shop(), desktop(() => (cmd, a, send) => {
      if (cmd === "plugin:app|version") return "0.2.0";
      if (cmd === "net_status") return { role: "standalone", port: 47800, host: null, device_id: null, sharing: false, error: null, addresses: [], peers: [], version: "0.2.0" };
      if (cmd === "plugin:updater|check") return new Promise((ok) => setTimeout(() => ok({ rid: 1, currentVersion: "0.2.0", version: "0.3.0", body: "الأرقام مكتوبة مليح بالعربية\nالشاشة أخف وأسرع", rawJson: {} }), 700));
      if (cmd === "plugin:updater|download_and_install") return new Promise((ok) => {
        let i = 0;
        send(a.onEvent, i++, { event: "Started", data: { contentLength: 100 } });
        const id = setInterval(() => { send(a.onEvent, i++, { event: "Progress", data: { chunkLength: 5 } }); if (i > 20) { clearInterval(id); ok(null); } }, 130);
      });
      if (cmd === "plugin:process|restart") return new Promise(() => {});
    })),
    steps: [
      { say: "البرنامج ديما يتحسن. شوف كيفاش تجيب النسخة الجديدة." },
      { say: "لازم إنترنت. في الإعدادات، كليكي «البحث عن تحديث».", do: async (s) => { await s.nav("settings"); await s.click("@settings-updates >> button:has-text('البحث عن تحديث')", { after: 1000 }); } },
      { say: "إذا كاين جديد، يقولك واش تبدل.", do: async (s) => { await s.spot("@settings-updates", 800); } },
      { say: "كليكي «التثبيت وإعادة التشغيل»، وما ديرهاش في وقت الخدمة: تطول دقيقة.", do: async (s) => { await s.click("@settings-updates >> button:has-text('التثبيت')", { after: 2600 }); } },
      { say: "السلعة والبيعات تاعك ما يروحو وين: كل شيء يبقى كيما كان." },
    ],
  },
  {
    id: "40-audit", edition: c.ed, title: "السجل", sub: "شكون دار واش، ووقتاش",
    seed: all(c.shop({ cashier: "سارة" }), stock({ ...c.stock }), customers(PEOPLE), history({ today: 5 }), extra(async ({ ctx, me, load }) => {
      const { listItems, saveItem } = await load("core/catalog.ts");
      const it = (await listItems(ctx)).find((i) => i.kind === "product" && i.price > 100);
      await saveItem(ctx, me, { ...it, price: it.price + 50, active: true });
    })),
    steps: [
      { say: "شكون بدل السومة؟ شكون لغى البيعة؟ السجل ما ينسى والو." },
      { say: "كل حاجة مكتوبة: الوقت، الاسم، وواش دار.", do: async (s) => { await s.nav("audit"); await s.spot("table", 900); } },
      { say: "وتشوف حتى السومة القديمة والجديدة.", do: async (s) => { await s.point("tbody tr >> nth=0"); await s.wait(700); } },
      { say: "وما يقدر يمسحو حتى واحد، حتى مول المحل. طل عليه مرة في السيمانة، وتهنى.", do: async (s) => { await s.clear(); } },
    ],
  },
];
