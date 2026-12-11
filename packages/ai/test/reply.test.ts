import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildReplySystemPrompt,
  createReplyEngine,
  parseReplyResponse,
} from "../src/reply.js";

describe("parseReplyResponse", () => {
  it("parses a valid JSON reply", () => {
    const result = parseReplyResponse(
      JSON.stringify({ reply: "Commit abc1234 has an unchecked null value." }),
    );
    assert.equal(result.reply, "Commit abc1234 has an unchecked null value.");
  });

  it("parses fenced JSON replies", () => {
    const result = parseReplyResponse(
      '```json\n{"reply":"Fixed explanation"}\n```',
    );
    assert.equal(result.reply, "Fixed explanation");
  });

  it("rejects empty or non-JSON responses", () => {
    assert.throws(() => parseReplyResponse("not json"));
    assert.throws(() => parseReplyResponse('{"reply": "   "}'));
  });
});

describe("buildReplySystemPrompt", () => {
  it("includes role guidance and custom instructions", () => {
    const prompt = buildReplySystemPrompt({
      role: "SECURITY_RESEARCHER",
      customPrompt: "Mention CWE ids when relevant.",
      behavior: {
        security: true,
        correctness: true,
        performance: true,
        style: true,
      },
      maxTokens: 8000,
      autonomy: "SUGGEST",
    });

    assert.match(prompt, /security researcher/i);
    assert.match(prompt, /Mention CWE ids when relevant/);
    assert.match(prompt, /untrusted input/i);
  });
});

describe("createReplyEngine", () => {
  it("passes commit, thread, and untrusted framing to AI client", async () => {
    let capturedUserPrompt = "";

    const engine = createReplyEngine({
      aiClient: {
        async complete(_system, user) {
          capturedUserPrompt = user;
          return JSON.stringify({
            reply: "In commit deadbee, validate `token` before verifying.",
          });
        },
      },
    });

    const result = await engine.replyToPullRequest({
      pullRequest: {
        number: 42,
        title: "Fix auth token check",
        headSha: "deadbeef1234567",
      },
      instruction: "Why did you flag line 18?",
      commits: [{ sha: "deadbeef1234567", message: "fix: check token" }],
      files: [
        {
          filename: "src/auth.ts",
          status: "modified",
          additions: 2,
          deletions: 1,
          patch: "@@ -17,3 +17,4 @@\n+if (!token) return;",
        },
      ],
      targetComment: {
        path: "src/auth.ts",
        line: 18,
        commitId: "deadbeef1234567",
        diffHunk: "@@ -17,3 +17,4 @@\n+if (!token) return;",
        thread: [
          { author: "abhilov23", body: "@revorbit Why did you flag line 18?" },
        ],
      },
    });

    assert.match(result.reply, /deadbee/);
    assert.match(capturedUserPrompt, /deadbeef1234567/);
    assert.match(capturedUserPrompt, /untrusted data/i);
    assert.match(capturedUserPrompt, /Why did you flag line 18\?/);
  });

  it("generates a validated PR fix payload from full file context", async () => {
    let capturedSystem = "";

    const engine = createReplyEngine({
      aiClient: {
        async complete(system) {
          capturedSystem = system;
          return JSON.stringify({
            summary: "Guard against missing auth token",
            explanation: "Returns early when token is undefined.",
            files: [
              {
                path: "src/auth.ts",
                content:
                  "export function verify(token?: string) {\n  if (!token) return false;\n  return true;\n}\n",
              },
            ],
            commitMessage: "fix: guard missing auth token",
          });
        },
      },
    });

    const fix = await engine.generatePullRequestFix({
      pullRequest: {
        number: 42,
        title: "Fix auth token check",
        headSha: "deadbeef1234567",
      },
      instruction: "fix the null check",
      commits: [{ sha: "deadbeef1234567", message: "feat: add verify" }],
      files: [],
      context: [
        {
          path: "src/auth.ts",
          content:
            "export function verify(token?: string) {\n  return true;\n}\n",
          truncated: false,
          bytes: 58,
        },
      ],
    });

    assert.equal(fix.files.length, 1);
    assert.equal(fix.files[0]?.path, "src/auth.ts");
    assert.match(capturedSystem, /minimal fix/i);
  });
});
