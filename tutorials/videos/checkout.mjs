import { all, B, customers, extra, F, history, PEOPLE, shop, stock } from "../seeds.mjs";

const grocery = (o) => shop("grocery", "سوبيرات البركة", o);

export default [
  {
    id: "03-sale", edition: "grocery", title: "كيفاش تبيع", sub: "من السلعة حتى للتيكي",
    seed: all(grocery(), stock()),
    steps: [
      { say: "السلام عليكم! في هاد الفيديو نوريولك كيفاش تدير بيعة، من الأول حتى للتيكي." },
      { say: "هادي هي شاشة البيع: السلعة من هنا، والسلة تاع الكليان من الجهة الأخرى.", do: async (s) => { await s.spot(".grid.auto-rows-min", 1000); await s.spot("@cart", 600); } },
      { say: "كليكي على السلعة اللي حابها، تدخل وحدها للسلة.", do: async (s) => { await s.click("@tile-0"); await s.click("@tile-1"); } },
      { say: "ما لقيتهاش قدامك؟ اكتب اسمها في البحث.", do: async (s) => { await s.type("@search >> input", "قهوة"); await s.click("@tile-0"); await s.click("button:text-is('الكل')"); } },
      { say: "الكليان حاب زوج؟ زيد في الكمية من هنا.", do: async (s) => { await s.click("@line-qty >> button >> nth=1", { after: 500 }); } },
      { say: "كي تكمل، كليكي على الدفع.", do: async (s) => { await s.click("@pay"); } },
      { say: "هنا يبان شحال لازم يخلص. اختار الورقة اللي مدهالك، ولا اكتب المبلغ بيدك.", do: async (s) => { await s.spot("@pay-due", 500); await s.spot("@quick-cash", 300); await s.type("@given >> input", "2000", { clear: true }); } },
      { say: "الباقي اللي ترجعو للكليان يتحسب وحدو. دروك أكد البيع.", do: async (s) => { await s.point("[role=dialog] >> text=الباقي"); await s.wait(900); await s.click("@confirm-pay", { after: 700 }); } },
      { say: "التيكي يخرج من الطابعة، والدرج ينحل وحدو.", do: async (s) => { await s.wait(1500); } },
      { say: "وهاك الباقي بالخط الكبير. البيعة تسجلت، وراك واجد للكليان اللي من بعد!", do: async (s) => { await s.close(); await s.spot("@cart", 300); } },
    ],
  },
  {
    id: "04-discount", edition: "clothing", title: "التخفيض وتبديل السومة", sub: "على سلعة وحدة ولا على السلة كامل",
    seed: all(shop("clothing", "بوتيك الأناقة")),
    steps: [
      { say: "الكليان راه يشاحح معاك في السومة؟ شوف كيفاش تديرلو تخفيض." },
      { say: "حط السلعة في السلة، ومن بعد كليكي عليها.", do: async (s) => { await s.click("@tile-0"); await s.click("@tile-1"); await s.click("@line-edit"); } },
      { say: "هنا تقدر تبدل السومة، غير لهاد البيعة. السومة الأصلية ما تتبدلش.", do: async (s) => { await s.point("@line-price"); } },
      { say: "ولا دير تخفيض على هاد السلعة برك، وسجل.", do: async (s) => { await s.type("@line-discount >> input", "200", { clear: true }); await s.click(B("حفظ")); } },
      { say: "حاب تخفض على السلة كامل؟ كليكي على «تخفيض».", do: async (s) => { await s.click("@cart-discount"); } },
      { say: "اكتب المبلغ بالدينار، ولا اختار نسبة، وأكد.", do: async (s) => { await s.spot("[role=dialog]", 500); await s.click(B("10")); await s.click(B("حفظ")).catch(() => {}); } },
      { say: "التخفيض يبان في السلة، ويخرج حتى في التيكي.", do: async (s) => { await s.spot("@cart", 600); } },
      { say: "ونتا مول المحل، تقدر تختار شكون من العمال عندو الحق يدير التخفيض.", do: async (s) => { await s.clear(); } },
    ],
  },
  {
    id: "05-payments", edition: "grocery", title: "الخلاص بزوج طرق", sub: "كاش، بريدي موب، ولا نص بنص",
    seed: all(grocery(), stock()),
    steps: [
      { say: "الكليان يخلص شوية كاش وشوية بريدي موب؟ ساهلة، شوف معايا." },
      { say: "عمر السلة، وكليكي على الدفع.", do: async (s) => { await s.click("text=زيت 5 ل"); await s.click("text=قهوة 250 غ"); await s.click("@pay"); } },
      { say: "هنا تختار طريقة الخلاص: نقدا، تحويل ولا بريدي موب، ولا كريدي.", do: async (s) => { await s.spot("@pay-methods", 700); } },
      { say: "اكتب شحال مدلك كاش، وأكد.", do: async (s) => { await s.type("@given >> input", "500", { clear: true }); await s.click("@confirm-pay"); } },
      { say: "يبقالك غير الباقي اللي مازال ما تخلصش. اختار بريدي موب.", do: async (s) => { await s.spot("@pay-due", 500); await s.click("@pay-methods >> button >> nth=1"); } },
      { say: "تقدر تكتب رقم العملية باش تلقاها من بعد، وأكد البيع.", do: async (s) => { await s.type(F("المرجع"), "45871236"); await s.click("@confirm-pay", { after: 900 }); } },
      { say: "كل طريقة خلاص تبان وحدها في التيكي، وفي تقرير آخر النهار.", do: async (s) => { await s.wait(600); } },
    ],
  },
  {
    id: "06-credit", edition: "grocery", title: "الكريدي", sub: "شكون يسالك وشحال",
    seed: all(grocery(), stock(), customers(PEOPLE)),
    steps: [
      { say: "ودع الكناش! الكريدي تاع الكليان راه محفوظ هنا، بالدينار." },
      { say: "حط السلعة في السلة، ومن بعد اختار الكليان.", do: async (s) => { await s.click("text=زيت 5 ل"); await s.click("text=جبن"); await s.click("@customer"); } },
      { say: "حوس عليه بالاسم ولا بنمرة التيليفون. وإذا جديد، زيدو من هنا.", do: async (s) => { await s.type("@customer-search >> input", "أمين"); await s.point("@customer-new"); await s.click("[role=dialog] li >> text=أمين بوزيد"); } },
      { say: "في الدفع، اختار «كريدي» وأكد. صافي، تسجل عليه.", do: async (s) => { await s.click("@pay"); await s.click("@pay-methods >> button >> nth=2"); await s.click("@confirm-pay", { after: 900 }); await s.close(); } },
      { say: "في شاشة الزبائن، تشوف شكون يسالك وشحال.", do: async (s) => { await s.nav("customers"); await s.click("@debt-filter >> input"); await s.spot("@customers-table", 500); } },
      { say: "كي يجي يخلصك، كليكي على اسمو، و«تسجيل تسديد».", do: async (s) => { await s.click("text=سمير حداد"); await s.click(B("تسجيل تسديد")); } },
      { say: "اكتب شحال خلص، حتى إذا غير شوية، وسجل.", do: async (s) => { await s.type(F("المبلغ"), "2000", { clear: true }); await s.click(B("حفظ")); } },
      { say: "وإذا نسى روحو، ابعثلو تذكير في واتساب، ولا اطبعلو كشف الحساب.", do: async (s) => { if (await s.app.locator("[role=dialog]").count() === 0) await s.click("text=سمير حداد"); await s.point(B("تذكير عبر واتساب")); await s.wait(700); await s.point(B("كشف الحساب")); } },
    ],
  },
  {
    id: "07-several-customers", edition: "grocery", title: "بزاف كليان في دقة وحدة", sub: "السلال المفتوحة والتعليق",
    seed: all(grocery(), stock()),
    steps: [
      { say: "الكليان نسى حاجة ورجع يجيبها، واللي موراه راه يستنى؟ ما كان حتى مشكل." },
      { say: "هاد الكليان بدا السلة تاعو.", do: async (s) => { await s.click("@tile-0"); await s.click("text=ياغورت"); } },
      { say: "كليكي على زائد، تنحل سلة جديدة للكليان الثاني.", do: async (s) => { await s.click("@cart-tab-new"); await s.click("text=سكر 1 كغ"); await s.click("text=عصير 1 ل"); } },
      { say: "وارجع للأول غير بكليك. كل واحد والسلة تاعو.", do: async (s) => { await s.spot("@cart-tabs", 300); await s.click("@cart-tab-0"); await s.wait(400); await s.click("@cart-tab-1"); } },
      { say: "خلص الثاني عادي، وسلة الأول تبقى تستنى.", do: async (s) => { await s.click("@pay"); await s.click("@quick-cash >> button >> nth=0", { after: 800 }); await s.close(); await s.click("@cart-tab-0"); } },
      { say: "وإذا الكليان راح يطول، دير «تعليق». السلة تتخبى.", do: async (s) => { await s.click("@hold", { after: 700 }); } },
      { say: "وكي يرجع، تلقاها في «معلقة». كليكي عليها وكمل البيع.", do: async (s) => { await s.click("@held"); await s.click("[role=dialog] li button"); await s.spot("@cart", 300); } },
      { say: "حتى إذا طفى الضو، السلال تاعك ما يروحوش.", do: async (s) => { await s.clear(); } },
    ],
  },
  {
    id: "08-refund", edition: "clothing", title: "ترجيع السلعة وإلغاء البيع", sub: "صحح الغلطة وكل شيء يبقى مسجل",
    seed: all(shop("clothing", "بوتيك الأناقة"), customers(PEOPLE), history({ today: 7, lines: 3 })),
    steps: [
      { say: "كليان رجع سلعة، ولا غلطت في بيعة؟ شوف كيفاش تصححها." },
      { say: "روح للمبيعات. هنا تلقى كل بيعات اليوم، وتقدر تبدل التاريخ.", do: async (s) => { await s.nav("sales"); await s.spot("@sales-table", 500); await s.point("@sales-dates"); } },
      { say: "كليكي على البيعة، تشوف التفاصيل تاعها كامل.", do: async (s) => { await s.click("@sale-row-0"); } },
      { say: "باش ترجع سلعة، كليكي «استرجاع» واختار شحال رجع.", do: async (s) => { await s.click(B("استرجاع")); await s.click(B("الكل")); } },
      { say: "أكتب علاش، وأكد. الدراهم تخرج من الدرج، والسلعة ترجع للمخزون.", do: async (s) => { await s.type(F("السبب"), "المقاس صغير"); await s.click("[role=dialog] >> .justify-end button >> nth=-1", { after: 900 }); } },
      { say: "وإذا غلطت في البيعة كامل، دير «إلغاء البيع». يمشي غير قبل ما تغلق الصندوق.", do: async (s) => { for (let i = 0; i < 3 && await s.app.locator("@modal-close".replace(/@([\w-]+)/, "[data-tour=$1]")).count(); i++) await s.close(); await s.click("@sales-table >> tbody tr >> nth=3"); await s.point(B("إلغاء البيع")); await s.wait(500); } },
      { say: "ما كاش بيعة تتمسح: كل شيء يبقى في السجل، بالاسم والساعة.", do: async (s) => { await s.close(); await s.spot("@sales-table", 300); } },
    ],
  },
  {
    id: "09-drawer", edition: "grocery", title: "صندوق اليوم", sub: "الفتح، الخروج، والغلق في الليل",
    seed: all(grocery({ shift: false }), stock(), history({ days: 3, perDay: 5, today: 0 }), extra(async ({ store, ctx, me, load }) => {
      const sh = await load("core/shifts.ts");
      const open = await sh.getOpenShift(ctx);
      // The film opens today's drawer itself: undo the empty one the history left open.
      await ctx.db.execute("DROP TRIGGER IF EXISTS shift_no_delete");
      await ctx.db.execute("DELETE FROM shift WHERE id = ?", [open.id]);
      await store.usePos.getState().refreshShift();
    })),
    steps: [
      { say: "كل صباح تفتح الصندوق، وكل ليلة تغلقو. هاكا تعرف دراهمك بالدينار." },
      { say: "في الصباح، احسب الصرف اللي في الدرج، اكتبو هنا، وافتح.", do: async (s) => { await s.nav("shift"); await s.type("@open-shift >> input", "5000", { clear: true }); await s.click("@open-shift >> button:has-text('فتح')", { after: 700 }); } },
      { say: "خرجت دراهم من الدرج؟ سجلها، باش ما يخصكش في الليل.", do: async (s) => { await s.click("button:has-text('إخراج نقود')"); await s.type(F("المبلغ"), "300"); await s.type(F("السبب"), "قهوة للعمال"); await s.click(B("حفظ")); await s.spot("@cash-moves", 200); } },
      { say: "في الليل، كليكي «إغلاق الصندوق».", do: async (s) => { await s.click("@close-shift"); } },
      { say: "احسب شحال من ورقة عندك من كل نوع. البرنامج يجمع وحدو.", do: async (s) => { await s.type("[role=dialog] .num.w-20.text-center >> nth=0", "2"); await s.type("[role=dialog] .num.w-20.text-center >> nth=2", "1"); await s.type("[role=dialog] .num.w-20.text-center >> nth=3", "1"); } },
      { say: "ويقولك إذا راك مطابق، ولا زايد، ولا خاصك.", do: async (s) => { await s.point("[role=dialog] >> text=الفرق"); await s.wait(700); await s.click("[role=dialog] button:has-text('إغلاق الصندوق')", { after: 900 }); } },
      { say: "يخرج التقرير تاع النهار: المبيعات، الكاش، والكريدي.", do: async (s) => { await s.wait(1200); await s.close(); } },
      { say: "وكل الأيام اللي فاتو تبقى هنا، تشوفهم وقت ما تحب.", do: async (s) => { if (await s.app.locator("[role=dialog]").count()) await s.close(); await s.spot("@shift-history", 500); } },
    ],
  },
];
