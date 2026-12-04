"use client";

import React, { useEffect, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { motion, AnimatePresence } from "motion/react";
import { NewRelicErrorsCard } from "./components/NewRelicErrorsCard";
import { NewRelicMetricsCard } from "./components/NewRelicMetricsCard";
import { QUICK_PROMPTS } from "./utils/constants";
import { MarkdownMessage } from "./components/MarkdownMessage";

function getRetrySecondsFromError(err: Error | undefined): number {
  if (!err?.message) return 0;
  const match = err.message.match(/"retryAfterSec"\s*:\s*(\d+)/);
  if (match) return Math.max(0, Number(match[1]));
  if (err.message.includes("429")) return 60;
  return 0;
}

export default function ChatPage() {
  const [input, setInput] = useState("");
  const [retryAfterSec, setRetryAfterSec] = useState(0);
  const { messages, sendMessage, status, stop, error } = useChat();

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const blockedUntilRef = useRef<number>(0);
  const lastErrorRef = useRef<Error | undefined>(undefined);

  const isLoading = status === "submitted" || status === "streaming";
  const isRateLimited = retryAfterSec > 0;

  const scrollToBottom = (behavior: ScrollBehavior = "auto") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
  };

  const handleScroll = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 120;
  };

  useEffect(() => {
    const contentEl = contentRef.current;
    if (!contentEl) return;

    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current) {
        scrollToBottom(isLoading ? "auto" : "smooth");
      }
    });

    observer.observe(contentEl);
    return () => observer.disconnect();
  }, [isLoading]);

  useEffect(() => {
    if (!error || error === lastErrorRef.current) return;
    lastErrorRef.current = error;

    const sec = getRetrySecondsFromError(error);
    if (sec <= 0) return;

    const timeoutId = window.setTimeout(() => {
      blockedUntilRef.current = Date.now() + sec * 1000;
      setRetryAfterSec(sec);
    }, 0);

    return () => window.clearTimeout(timeoutId);
  }, [error]);

  useEffect(() => {
    if (retryAfterSec <= 0) return;

    const intervalId = window.setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil((blockedUntilRef.current - Date.now()) / 1000),
      );
      setRetryAfterSec(remaining);
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [retryAfterSec]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading || isRateLimited) return;
    isNearBottomRef.current = true;
    sendMessage({ text: input });
    setInput("");
    requestAnimationFrame(() => scrollToBottom("smooth"));
  };

  return (
    <main className="mx-auto flex h-screen max-w-2xl flex-col p-6">
      <header className="mb-4 border-b pb-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-xl font-semibold">
            AI Ops & Analytics Assistant
          </h1>
          <a
            href="https://github.com/Mary321Mary/ai-agent-demo"
            target="_blank"
            rel="noreferrer"
          >
            GitHub Link
          </a>
        </div>

        <span className="font-mono text-[11px] text-gray-400">
          Next.js · AI SDK · New Relic EU · Gemini / Groq
        </span>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-500">Try:</span>
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              disabled={isLoading || isRateLimited}
              onClick={() => {
                if (isLoading || isRateLimited) return;
                isNearBottomRef.current = true;
                sendMessage({ text: item.prompt });
                requestAnimationFrame(() => scrollToBottom("smooth"));
              }}
              className="rounded-full border border-gray-200 bg-gray-50 px-3 py-1 text-xs font-medium text-gray-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 space-y-4 overflow-y-auto pr-2"
      >
        <div ref={contentRef} className="space-y-4">
          <AnimatePresence initial={false}>
            {messages.map((message) => {
              const hasVisibleParts = message.parts.some(
                (part) =>
                  (part.type === "text" && part.text.trim().length > 0) ||
                  part.type === "tool-getNewRelicMetrics" ||
                  part.type === "tool-getNewRelicErrorsAndSlowPages" ||
                  part.type === "tool-fallbackAssistant",
              );

              if (message.role === "assistant" && !hasVisibleParts) {
                return null;
              }

              return (
                <motion.div
                  key={message.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ type: "spring", stiffness: 350, damping: 30 }}
                  className={`flex flex-col ${
                    message.role === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                      message.role === "user"
                        ? "bg-blue-600 text-white"
                        : "bg-gray-100 text-gray-900"
                    }`}
                  >
                    {message.parts.map((part, idx) => {
                      if (part.type === "text") {
                        if (!part.text.trim()) return null;
                        return message.role === "assistant" ? (
                          <MarkdownMessage key={idx} content={part.text} />
                        ) : (
                          <p
                            key={idx}
                            className="whitespace-pre-wrap leading-relaxed"
                          >
                            {part.text}
                          </p>
                        );
                      }

                      if (part.type === "tool-fallbackAssistant") {
                        if (part.state !== "output-available") {
                          return (
                            <p key={idx} className="text-xs text-gray-500">
                              Checking available diagnostics &amp; boundaries...
                            </p>
                          );
                        }

                        const fallbackData = part.output as {
                          topic?: string;
                          supportedMetrics?: string[];
                          suggestions?: string[];
                        };

                        return (
                          <div
                            key={idx}
                            className="space-y-1.5 text-xs text-gray-700"
                          >
                            {fallbackData.topic && (
                              <div className="font-medium text-gray-900">
                                Topic: {fallbackData.topic}
                              </div>
                            )}
                            {fallbackData.suggestions &&
                              fallbackData.suggestions.length > 0 && (
                                <ul className="list-disc space-y-1 pl-4">
                                  {fallbackData.suggestions.map(
                                    (item, sIdx) => (
                                      <li key={sIdx}>{item}</li>
                                    ),
                                  )}
                                </ul>
                              )}
                          </div>
                        );
                      }

                      if (part.type === "tool-getNewRelicMetrics") {
                        return (
                          <NewRelicMetricsCard
                            key={idx}
                            state={part.state}
                            output={part.output}
                          />
                        );
                      }

                      if (part.type === "tool-getNewRelicErrorsAndSlowPages") {
                        return (
                          <NewRelicErrorsCard
                            key={idx}
                            state={part.state}
                            output={part.output}
                          />
                        );
                      }

                      return null;
                    })}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className={`mt-3 flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
            isRateLimited
              ? "border-amber-200 bg-amber-50 text-amber-800"
              : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          <span className="min-w-0 flex-1 break-words">
            {isRateLimited
              ? `Too many requests. Please wait ${retryAfterSec}s before sending another message.`
              : error.message || "Failed to get response from AI assistant."}
          </span>
          <button
            type="button"
            disabled={isRateLimited || isLoading}
            onClick={() => {
              if (isRateLimited || isLoading) return;
              const lastUserMessage = [...messages]
                .reverse()
                .find((m) => m.role === "user");
              const textPart = lastUserMessage?.parts.find(
                (p) => p.type === "text",
              );
              if (textPart && "text" in textPart && textPart.text.trim()) {
                isNearBottomRef.current = true;
                sendMessage({ text: textPart.text });
              }
            }}
            className="shrink-0 rounded-lg border border-red-300 bg-white px-2.5 py-1 font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRateLimited ? `${retryAfterSec}s` : "Retry"}
          </button>
        </div>
      )}
      <form onSubmit={handleSubmit} className="mt-4 flex gap-2">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={isRateLimited}
          placeholder={
            isRateLimited
              ? `Rate limited — wait ${retryAfterSec}s...`
              : "Ask about service metrics..."
          }
          className="flex-1 rounded-xl border border-gray-300 px-4 py-2.5 text-sm focus:border-blue-500 focus:outline-none disabled:bg-gray-100 disabled:text-gray-400"
        />
        {isLoading ? (
          <button
            type="button"
            onClick={() => stop()}
            className="rounded-xl bg-red-500 px-4 py-2.5 text-sm font-medium text-white"
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() || isRateLimited}
            className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isRateLimited ? `${retryAfterSec}s` : "Send"}
          </button>
        )}
      </form>
    </main>
  );
}
