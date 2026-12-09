import { LANGUAGES, type UiLanguage } from "@/lib/i18n";
import {
  translateReviews,
  translateWithAi,
  type ReviewTranslationAi,
} from "@/lib/review-translation";
import type { LyricLine } from "./lyrics";

// Lines are translated in blocks so the model sees enough context for slang and imagery.
const AI_BATCH = 20;
const GOOGLE_CONTEXT_LINES = 6;
const GOOGLE_CONTEXT_BUDGET = 1500;
const CACHE_MAX = 16;

const cache = new Map<string, (string | null)[]>();

const cacheKey = (to: UiLanguage, texts: string[], ai: boolean): string =>
  `${to}\u0000${ai ? "ai" : "google"}\u0000${texts.join("\n")}`;

function instructions(to: UiLanguage): string {
  const language = LANGUAGES.find((entry) => entry.code === to)?.label ?? to;
  return `You translate song lyrics into ${language}. Lyrics may be romanized: for example Hindi or Urdu (Hinglish), Korean, Japanese, Mandarin, Arabic, and other languages written in Latin letters. Infer the language from surrounding lines and interpret romanized words in that language, not as English. Preserve genuine English and other code-switched phrases according to their meaning. Do not invent meanings for ambiguous romanization. Read the entire passage before translating: resolve pronouns, idioms, and sentences that continue across multiple lines from neighboring lines, while keeping each line in its corresponding tag. Translate the entire line, including every word: never drop a part of the line or copy only the words already in ${language}. Write natural, emotionally faithful ${language} the way a native listener would read it, preserving tone, slang, imagery and the original line order. Keep artist names, song titles and place names as they are, but translate idioms and slang instead of transliterating them. Each line is wrapped in <rN>…</rN>. Return one translated line inside every tag and nothing outside the tags.`;
}

async function run(
  lines: LyricLine[],
  to: UiLanguage,
  ai: ReviewTranslationAi | null,
): Promise<(string | null)[]> {
  const texts = lines.map((line) => line.text);
  const result: (string | null)[] = texts.map(() => null);

  if (ai?.key.trim()) {
    for (let start = 0; start < texts.length; start += AI_BATCH) {
      const batch = texts.slice(start, start + AI_BATCH);
      const translated = await translateWithAi(batch, ai, instructions(to)).catch(() => []);
      translated.forEach((text, index) => (result[start + index] = text));
    }
  }

  const missing = texts
    .map((_, index) => index)
    .filter((index) => result[index] == null && texts[index]!.trim());
  if (missing.length) {
    // Send contiguous phrases together so Google sees their surrounding context.
    // Only trust a multiline answer when it preserves every line boundary.
    // Never shift a translated line into a different timestamp.
    const groups: number[][] = [];
    for (const index of missing) {
      const group = groups.at(-1);
      const joined =
        group
          ?.map((i) => texts[i]!)
          .concat(texts[index]!)
          .join("\n") ?? "";
      if (
        group &&
        index === group.at(-1)! + 1 &&
        group.length < GOOGLE_CONTEXT_LINES &&
        joined.length <= GOOGLE_CONTEXT_BUDGET / 3 &&
        encodeURIComponent(
          joined.replace(
            /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
            "\uFFFD",
          ),
        ).length <= GOOGLE_CONTEXT_BUDGET
      )
        group.push(index);
      else groups.push([index]);
    }
    const blocks = groups.filter((group) => group.length > 1);
    if (blocks.length) {
      const contextual = await translateReviews(
        blocks.map((group) => group.map((index) => texts[index]!).join("\n")),
        to,
        null,
      ).catch(() => []);
      blocks.forEach((group, i) => {
        const translated = contextual[i]?.split(/\r?\n/).map((line) => line.trim());
        if (translated?.length !== group.length || translated.some((line) => !line)) return;
        group.forEach((index, j) => {
          result[index] = translated[j]!;
        });
      });
    }
    const remaining = missing.filter((index) => result[index] == null);
    if (remaining.length) {
      const google = await translateReviews(
        remaining.map((index) => texts[index]!),
        to,
        null,
      );
      google.forEach((text, index) => (result[remaining[index]!] = text));
    }
  }
  return result;
}

/** Translated lyric text for each line, in order; null where translation failed. */
export function translateLyrics(
  lines: LyricLine[],
  to: UiLanguage,
  ai: ReviewTranslationAi | null,
): Promise<(string | null)[]> {
  const texts = lines.map((line) => line.text);
  const key = cacheKey(to, texts, !!ai?.key.trim());
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return Promise.resolve(hit);
  }
  return run(lines, to, ai).then((result) => {
    // Never cache a failed or partial attempt; "Try again" must actually retry.
    const complete = lines.every((line, index) => !line.text.trim() || result[index] != null);
    if (complete) {
      cache.set(key, result);
      while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    }
    return result;
  });
}
