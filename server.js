import express from "express";
import path from "path";
import { fileURLToPath } from "url";

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

app.use(express.json({ limit: "2mb" }));
app.use(express.static(__dirname));

function getApiKey() {
  return process.env.GEMINI_API_KEY;
}

async function askGemini(prompt) {
  const key = getApiKey();
  if (!key) {
    const error = new Error("لم يتم إعداد مفتاح Gemini على الخادم بعد.");
    error.status = 503;
    throw error;
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": key
    },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.35 }
    })
  });

  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data?.error?.message || "تعذر الاتصال بخدمة الذكاء الاصطناعي.");
    error.status = response.status;
    throw error;
  }

  return (data.candidates?.[0]?.content?.parts || [])
    .map(part => part.text || "")
    .join("\n")
    .trim();
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "sahel-ai" });
});

app.post("/api/explain", async (req, res) => {
  try {
    const { text, style = "شرح تفصيلي من الصفر" } = req.body || {};
    if (typeof text !== "string" || text.trim().length < 20) {
      return res.status(400).json({ error: "أرسلي نصاً من الكتاب لا يقل عن 20 حرفاً." });
    }
    if (text.length > 30000) {
      return res.status(413).json({ error: "النص طويل جداً. قسّمي الدرس إلى أجزاء أصغر." });
    }

    const prompt = `أنت مساعد تعليمي عربي دقيق. اشرح النص التالي اعتماداً عليه فقط، ولا تخترع معلومات أو تنسب للكتاب ما ليس فيه.
أسلوب الشرح: ${style}
اكتبي بالعربية الواضحة وبترتيب منظم:
1) الفكرة العامة
2) شرح تفصيلي لكل فكرة ومعلومة مهمة
3) المصطلحات والتعريفات
4) أمثلة توضيحية، مع تمييز المثال الإضافي عن نص الكتاب
5) ملاحظات وأخطاء شائعة
6) خلاصة للمراجعة وأسئلة تحقق قصيرة.
إذا كان النص ناقصاً أو غير واضح، صرّحي بذلك. حافظي على كل المعلومات المهمة ولا تختصري اختصاراً يخل بالمادة.

نص الكتاب:
${text.trim()}`;

    const answer = await askGemini(prompt);
    res.json({ result: answer });
  } catch (error) {
    console.error("Explain API error:", error.message);
    res.status(error.status || 500).json({ error: error.message || "حدث خطأ أثناء إنشاء الشرح." });
  }
});

app.post("/api/quiz", async (req, res) => {
  try {
    const { text, count = 10, level = "متنوع" } = req.body || {};
    if (typeof text !== "string" || text.trim().length < 20) {
      return res.status(400).json({ error: "أرسلي نصاً من الكتاب لا يقل عن 20 حرفاً." });
    }
    if (text.length > 30000) {
      return res.status(413).json({ error: "النص طويل جداً. قسّمي الدرس إلى أجزاء أصغر." });
    }

    const safeCount = Math.min(30, Math.max(3, Number(count) || 10));
    const prompt = `أنشئي اختباراً تعليمياً باللغة العربية اعتماداً حصراً على النص المرفق.
عدد الأسئلة: ${safeCount}. المستوى: ${level}.
أعيدي JSON صالحاً فقط دون Markdown أو أي نص خارجه، بهذا الشكل:
{"questions":[{"q":"نص السؤال","opts":["الخيار أ","الخيار ب","الخيار ج","الخيار د"],"correct":0,"explanation":"سبب صحة الإجابة"}]}
اجعلي الأسئلة متنوعة وتغطي أهم المعلومات، ولا تكرري السؤال. correct رقم من 0 إلى 3. يجب أن تكون إجابة واحدة صحيحة فقط لكل سؤال. لا تضيفي معلومات غير موجودة في النص.

نص الكتاب:
${text.trim()}`;

    const raw = await askGemini(prompt);
    const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    const parsed = JSON.parse(cleaned);
    if (!Array.isArray(parsed.questions) || !parsed.questions.length) {
      throw new Error("لم يرجع النموذج أسئلة بالصيغة المطلوبة. أعيدي المحاولة.");
    }
    const questions = parsed.questions.slice(0, safeCount).map(item => {
      if (
        typeof item.q !== "string" ||
        !Array.isArray(item.opts) ||
        item.opts.length !== 4 ||
        !Number.isInteger(item.correct) ||
        item.correct < 0 || item.correct > 3
      ) throw new Error("تنسيق أحد الأسئلة غير صحيح.");
      return {
        q: item.q,
        opts: item.opts.map(String),
        correct: item.correct,
        explanation: String(item.explanation || "")
      };
    });
    res.json({ questions });
  } catch (error) {
    console.error("Quiz API error:", error.message);
    res.status(error.status || 500).json({ error: error.message || "حدث خطأ أثناء إنشاء الاختبار." });
  }
});

app.get("*", (req, res, next) => {
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, () => {
  console.log(`Sahel server listening on ${PORT}`);
});
