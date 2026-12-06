// LLM client contract test: proves the OpenAI-compatible request payload
// is exactly what Groq (and any other OpenAI-compatible endpoint) expects.
// No real network — we mock `fetch` and assert the request.

import { describe, expect, it, vi, afterEach } from "vitest";
import { callLLM } from "../lib/agent-loop";
import type { AgentConfig } from "../lib/types";

type Captured = {
  url?: string;
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  };
};

function captureFetch(): { calls: Captured[]; impl: (input: string, init: unknown) => Promise<Response> } {
  const calls: Captured[] = [];
  const impl = async (input: string, init: unknown) => {
    calls.push({ url: input, init: init as Captured["init"] });
    return new Response(
      JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  return { calls, impl };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("callLLM — OpenAI-compatible payload (Groq-compatible)", () => {
  it("POSTs to `${baseUrl}/chat/completions` with Bearer auth", async () => {
    const { calls, impl } = captureFetch();
    vi.stubGlobal("fetch", impl);
    const config: AgentConfig = {
      llm: { baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_test", model: "llama-3.3-70b-versatile" },
      taskPrompt: "test",
    };
    await callLLM(config, [{ role: "user", content: "hi" }]);
    expect(calls[0].url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(calls[0].init?.method).toBe("POST");
    expect(calls[0].init?.headers?.["Authorization"]).toBe("Bearer gsk_test");
    expect(calls[0].init?.headers?.["Content-Type"]).toBe("application/json");
    const body = JSON.parse(calls[0].init?.body ?? "{}");
    expect(body.model).toBe("llama-3.3-70b-versatile");
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  it("uses kernel defaults (temperature 0.2, max_tokens 2048) when unset", async () => {
    const { calls, impl } = captureFetch();
    vi.stubGlobal("fetch", impl);
    const config: AgentConfig = {
      llm: { baseUrl: "https://api.groq.com/openai/v1", apiKey: "k", model: "m" },
      taskPrompt: "t",
    };
    await callLLM(config, [{ role: "user", content: "x" }]);
    const body = JSON.parse(calls[0].init?.body ?? "{}");
    expect(body.temperature).toBe(0.2);
    expect(body.max_tokens).toBe(2048);
  });

  it("honours config.llm.temperature / maxTokens (env-driven) when set", async () => {
    const { calls, impl } = captureFetch();
    vi.stubGlobal("fetch", impl);
    const config: AgentConfig = {
      llm: { baseUrl: "https://x", apiKey: "k", model: "m", temperature: 0.0, maxTokens: 4096 },
      taskPrompt: "t",
    };
    await callLLM(config, [{ role: "user", content: "x" }]);
    const body = JSON.parse(calls[0].init?.body ?? "{}");
    expect(body.temperature).toBe(0.0);
    expect(body.max_tokens).toBe(4096);
  });

  it("explicit callLLM args override config.llm values", async () => {
    const { calls, impl } = captureFetch();
    vi.stubGlobal("fetch", impl);
    const config: AgentConfig = {
      llm: { baseUrl: "https://x", apiKey: "k", model: "m", temperature: 0.1, maxTokens: 100 },
      taskPrompt: "t",
    };
    await callLLM(config, [{ role: "user", content: "x" }], 500, 0.5);
    const body = JSON.parse(calls[0].init?.body ?? "{}");
    expect(body.temperature).toBe(0.5);
    expect(body.max_tokens).toBe(500);
  });

  it("surfaces the upstream error when the endpoint rejects", async () => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response("invalid_api_key", {
          status: 401,
          headers: { "Content-Type": "text/plain" },
        }),
    );
    const config: AgentConfig = {
      llm: { baseUrl: "https://api.groq.com/openai/v1", apiKey: "bad", model: "m" },
      taskPrompt: "t",
    };
    await expect(callLLM(config, [{ role: "user", content: "x" }])).rejects.toThrow(/401/);
  });
});