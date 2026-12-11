export function formatReviewSummary(
  summary: string,
  commentCount: number,
): string {
  const header = `## AI Code Review`;
  const stats = `**${commentCount} comment${commentCount === 1 ? "" : "s"}**`;

  return `${header}\n\n${stats}\n\n${summary}`;
}

const MENTION_PATTERN =
  /(^|[\s(,:;>])@revorbit(?:\[bot\])?(?=$|[\s,:;!?)\]]|\.(?:\s|$))/gi;

export interface MentionMatch {
  mentioned: boolean;
  /** Comment text with `@revorbit` tags removed and whitespace normalized. */
  instruction: string;
}

export interface PrMentionCommand extends MentionMatch {
  /** True when the tagged comment explicitly asks Revorbit to commit a fix (`@revorbit fix ...`). */
  wantsFix: boolean;
}

/**
 * Checks whether a GitHub comment explicitly tags Revorbit (`@revorbit`).
 *
 * Ignoring emails like `team@revorbit.dev` prevents accidental triggers while
 * ensuring Revorbit only replies in PR threads when explicitly asked.
 */
export function extractRevorbitMention(
  body: string | null | undefined,
): MentionMatch {
  if (!body) {
    return { mentioned: false, instruction: "" };
  }

  MENTION_PATTERN.lastIndex = 0;
  if (!MENTION_PATTERN.test(body)) {
    return { mentioned: false, instruction: "" };
  }

  MENTION_PATTERN.lastIndex = 0;
  const instruction = body
    .replace(MENTION_PATTERN, "$1")
    .replace(/[ \t]+([.,:;!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return {
    mentioned: true,
    instruction,
  };
}

/**
 * Parses a `@revorbit` mention on a pull request into a conversational reply or
 * an explicit `@revorbit fix` commit request.
 */
export function parsePrMentionCommand(
  body: string | null | undefined,
): PrMentionCommand {
  const mention = extractRevorbitMention(body);
  if (!mention.mentioned) {
    return { ...mention, wantsFix: false };
  }

  const normalized = mention.instruction.replace(/^[,:\s-]+/, "");
  const wantsFix = /^fix\b/i.test(normalized);

  return {
    ...mention,
    wantsFix,
  };
}

/** True when a webhook or comment actor is a GitHub bot/app account. */
export function isBotSender(
  sender?: { type?: string | null; login?: string | null } | null,
): boolean {
  if (!sender) {
    return false;
  }

  if (sender.type?.toLowerCase() === "bot") {
    return true;
  }

  return Boolean(sender.login?.toLowerCase().endsWith("[bot]"));
}
