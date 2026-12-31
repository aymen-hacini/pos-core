import { all, stock } from "../seeds.mjs";

export default (c) => [
  {
    id: "01-first-start", edition: c.ed, title: "أول مرة تفتح البرنامج", sub: "وجد المحل تاعك في دقيقة",
    steps: [
      { say: "السلام عليكم ومرحبا بيك! أول حاجة، نوجدو المحل تاعك. دقيقة برك." },
      { say: "اختار اللغة: عربية ولا فرونسي. تقدر تبدلها من بعد.", do: async (s) => { await s.point("button:has-text('العربية')"); } },
      { say: "اكتب اسم المحل، هو اللي يخرج في التيكي.", do: async (s) => { await s.type("label:has-text('اسم المحل') >> input", c.name); } },
      { say: "اكتب اسمك، ودير رمز سري من أربع حتى لست أرقام. عاودو مرتين.", do: async (s) => { await s.type("label:has-text('اسمك') >> input", "كريم"); await s.type("label:has-text('الرمز السري (من') >> input", "1234"); await s.type("label:has-text('تأكيد الرمز') >> input", "1234"); } },
      c.ed === "grocery"
        ? { say: "خلي السلعة الواجدة مفعلة، تلقى آلاف المنتجات الجزائرية من قبل.", do: async (s) => { await s.point("label:has(input[type=checkbox]) >> nth=1"); } }
        : { say: "خلي الكتالوج التجريبي مفعل: تلقى أمثلة واجدة، وتبدلهم كيما تحب.", do: async (s) => { await s.point("label:has(input[type=checkbox]) >> nth=0"); } },
      { say: "كليكي «ابدأ»، واستنى شوية.", do: async (s) => { await s.click("button:text-is('ابدأ')"); await s.app.getByText(/من أنت|أدخل رمزك/).first().waitFor({ timeout: 60000 }); } },
      { say: "دروك اختار اسمك، واكتب الرمز تاعك.", do: async (s) => { await s.click("button:has-text('كريم')"); for (const k of "1234") await s.click(`[dir=ltr] button:text-is('${k}')`, { after: 60, ms: 300 }); await s.wait(500); } },
      { say: "صحا! البرنامج راه واجد. بقا غير تفتح الصندوق وتبدا تبيع.", do: async (s) => { await s.click("@open-shift", { after: 600 }); await s.spot("@open-shift", 200); } },
    ],
  },
  {
    id: "02-tour", edition: c.ed, title: "دورة في البرنامج", sub: "القائمة، الاختصارات، والقفل",
    seed: all(c.shop(), stock(c.stock)),
    steps: [
      { say: "يالله نديرو دورة صغيرة في البرنامج، باش تعرف وين تلقى كل حاجة." },
      { say: "القائمة راهي في الجنب. من فوق البيع، ومن تحتو المبيعات، والصندوق، والزبائن.", do: async (s) => { await s.point("@nav-checkout"); await s.point("@nav-sales"); await s.point("@nav-shift"); await s.point("@nav-customers"); } },
      { say: "هنا السلعة تاعك، والمخزون، والموردين، والتقارير.", do: async (s) => { await s.click("@nav-catalog"); await s.click("@nav-inventory"); await s.click("@nav-reports"); } },
      { say: "إذا ضعت، روح للدليل. تلقى دروس صغار يوريولك كل بوطون.", do: async (s) => { await s.click("@nav-guide"); await s.click("@lesson-sale", { after: 1800 }); } },
      { say: "الدرس ما يسجل والو، غير يوريلك. تخرج منو وقت ما تحب.", do: async (s) => { await s.wait(1500); await s.click("button:text-is('خروج')"); } },
      { say: "حاب تخدم بالزربة؟ هادو اختصارات الكلافي، كامل في ورقة وحدة.", do: async (s) => { await s.click("@nav-shortcuts"); await s.spot("[role=dialog]", 700); await s.close(); } },
      { say: "وكي تبعد من الكاسة، كليكي على اسمك باش تقفل البرنامج.", do: async (s) => { await s.click("button[title='قفل']", { after: 900 }); } },
      { say: "ما يدخل حتى واحد بلا الرمز السري تاعو. يالله، نبداو الخدمة!" },
    ],
  },
];
