"use client";
// AI tutor. Each learner brings their own Anthropic API key, stored only in
// their browser, so the site itself has no AI running cost.

export const SETTINGS_KEY = "eda.tutor.v1";

export const MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (best explanations)" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (balanced)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (cheapest)" },
];

export interface TutorSettings {
  apiKey: string;
  model: string;
}

export function loadSettings(): TutorSettings {
  if (typeof window === "undefined") return { apiKey: "", model: MODELS[0].id };
  try {
    return { apiKey: "", model: MODELS[0].id, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") };
  } catch {
    return { apiKey: "", model: MODELS[0].id };
  }
}

export function saveSettings(s: TutorSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

const SYSTEM = `You are the tutor inside Embedded Dev AI, a site that teaches embedded firmware on the STM32F767ZI (NUCLEO-F767ZI board).
Learners often know STM32 HAL and want to understand the register-level, bare-metal steps behind it.
Teach the steps, not just the answer: name the register, the bits and why. Point to the RM0410 reference manual section by name when useful.
When the learner's code is wrong, give a hint first and the fix only if they ask or are clearly stuck.
The code runs in a browser simulator that models RCC clock gates, GPIO, SYSCFG EXTI routing, EXTI, NVIC enables and USART3 at a 16 MHz HSI clock, plus delay_ms() and a subset of HAL.
Keep answers short and concrete, with small C snippets.`;

export async function askTutor(opts: {
  settings: TutorSettings;
  history: ChatTurn[];
  context: string;
  onText: (t: string) => void;
}): Promise<void> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const client = new Anthropic({ apiKey: opts.settings.apiKey, dangerouslyAllowBrowser: true });
  const messages = opts.history.map((m, i) =>
    i === opts.history.length - 1 && m.role === "user"
      ? { role: m.role, content: `${opts.context}\n\nQuestion: ${m.content}` }
      : m,
  );
  const useFallbacks = opts.settings.model !== "claude-haiku-5-5";
  const stream = client.beta.messages.stream({
    model: opts.settings.model,
    max_tokens: 4000,
    system: SYSTEM,
    messages,
    ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  });
  stream.on("text", (t) => opts.onText(t));
  const final = await stream.finalMessage();
  if (final.stop_reason === "refusal") opts.onText("\n\n(The model declined to answer this one. Try rephrasing the question.)");
}
