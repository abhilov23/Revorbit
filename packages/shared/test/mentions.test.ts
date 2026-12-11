import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  extractRevorbitMention,
  isBotSender,
  parsePrMentionCommand,
} from "../src/utils.js";

describe("extractRevorbitMention", () => {
  it("detects @revorbit at the start of a comment and extracts the instruction", () => {
    const result = extractRevorbitMention(
      "@revorbit why is this commit failing?",
    );
    assert.equal(result.mentioned, true);
    assert.equal(result.instruction, "why is this commit failing?");
  });

  it("detects @revorbit[bot] anywhere in the comment case-insensitively", () => {
    const result = extractRevorbitMention(
      "Hey @Revorbit[bot], please explain the issue in this commit.",
    );
    assert.equal(result.mentioned, true);
    assert.equal(
      result.instruction,
      "Hey, please explain the issue in this commit.",
    );
  });

  it("handles a bare mention with trailing period", () => {
    const result = extractRevorbitMention("Please check this @revorbit.");
    assert.equal(result.mentioned, true);
    assert.equal(result.instruction, "Please check this.");
  });

  it("ignores normal comments and email addresses", () => {
    assert.equal(extractRevorbitMention("Looks good to me").mentioned, false);
    assert.equal(
      extractRevorbitMention("Contact support@revorbit.dev for help").mentioned,
      false,
    );
    assert.equal(extractRevorbitMention("").mentioned, false);
    assert.equal(extractRevorbitMention(null).mentioned, false);
  });
});

describe("parsePrMentionCommand", () => {
  it("recognizes explicit @revorbit fix commands", () => {
    const bare = parsePrMentionCommand("@revorbit fix");
    assert.equal(bare.mentioned, true);
    assert.equal(bare.wantsFix, true);

    const detailed = parsePrMentionCommand(
      "@revorbit, fix the missing null check in auth.ts",
    );
    assert.equal(detailed.mentioned, true);
    assert.equal(detailed.wantsFix, true);
  });

  it("treats questions mentioning the word fix as replies rather than commits", () => {
    const question = parsePrMentionCommand(
      "@revorbit why did you suggest to fix this line?",
    );
    assert.equal(question.mentioned, true);
    assert.equal(question.wantsFix, false);
  });
});

describe("isBotSender", () => {
  it("identifies Bot type and [bot] login suffixes", () => {
    assert.equal(isBotSender({ type: "Bot", login: "revorbit" }), true);
    assert.equal(isBotSender({ type: "User", login: "revorbit[bot]" }), true);
    assert.equal(isBotSender({ type: "User", login: "abhilov23" }), false);
    assert.equal(isBotSender(undefined), false);
  });
});
