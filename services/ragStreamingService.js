import { TextDecoder } from "util";

const RAG_STREAM_URL =
  process.env.RAG_STREAM_URL;

const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const toChatHistoryPayload = (history) =>
  Array.isArray(history)
    ? history
        .filter(
          (item) =>
            item &&
            typeof item === "object" &&
            (item.type === "human" || item.type === "ai") &&
            typeof item.content === "string"
        )
        .map((item) => ({
          type: item.type,
          content: item.content,
        }))
    : [];

const parseSseEvent = (rawEvent) => {
  if (!rawEvent) return null;

  const lines = rawEvent
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (!lines.length) {
    return null;
  }

  const dataPayload = lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trim())
    .join("");

  if (!dataPayload) {
    return null;
  }

  try {
    return JSON.parse(dataPayload);
  } catch (error) {
    console.warn("Unable to parse RAG SSE payload:", dataPayload, error);
    return null;
  }
};

export const streamRagResponse = async ({
  question,
  chatHistory,
  language = "en",
  signal,
  onToken,
  onRetrieval,
  onMetadata,
}) => {
  if (!question || typeof question !== "string") {
    throw new Error("RAG question is required.");
  }

  const payload = {
    question,
    chat_history: toChatHistoryPayload(chatHistory),
    language,
  };

  const response = await fetch(RAG_STREAM_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok || !response.body) {
    const errorBody = await response.text().catch(() => null);
    throw new Error(
      `RAG streaming service responded with ${response.status}${
        errorBody ? `: ${errorBody}` : ""
      }`
    );
  }

  const decoder = new TextDecoder();
  const reader = response.body.getReader();
  let buffer = "";
  let fullText = "";
  let retrievals = [];

  const flushBuffer = (force = false) => {
    let eventBoundary = buffer.indexOf("\n\n");

    while (eventBoundary !== -1) {
      const rawEvent = buffer.slice(0, eventBoundary);
      buffer = buffer.slice(eventBoundary + 2);

      const parsed = parseSseEvent(rawEvent);
      if (parsed) {
        if (parsed.type === "retrieval" && Array.isArray(parsed.documents)) {
          retrievals = parsed.documents;
          if (onRetrieval) {
            onRetrieval(parsed.documents);
          }
        } else if (parsed.type === "content" && typeof parsed.content === "string") {
          fullText += parsed.content;
          if (onToken) {
            onToken(parsed.content);
          }
        } else if (parsed.type === "metadata") {
          if (onMetadata && isObject(parsed)) {
            onMetadata(parsed);
          }
        } else if (parsed.type === "complete") {
          if (typeof parsed.full_response === "string") {
            fullText = parsed.full_response;
          }
          if (Array.isArray(parsed.retrievals)) {
            retrievals = parsed.retrievals;
          }
          if (onMetadata && isObject(parsed)) {
            onMetadata(parsed);
          }
        } else if (parsed.type === "error") {
          throw new Error(parsed.error || "RAG streaming error.");
        } else if (isObject(parsed) && onMetadata) {
          onMetadata(parsed);
        }
      }

      eventBoundary = buffer.indexOf("\n\n");
    }

    if (force && buffer.trim()) {
      const parsed = parseSseEvent(buffer);
      buffer = "";
      if (parsed) {
        if (parsed.type === "retrieval" && Array.isArray(parsed.documents)) {
          retrievals = parsed.documents;
          if (onRetrieval) {
            onRetrieval(parsed.documents);
          }
        } else if (parsed.type === "content" && typeof parsed.content === "string") {
          fullText += parsed.content;
          if (onToken) {
            onToken(parsed.content);
          }
        } else if (parsed.type === "metadata") {
          if (onMetadata && isObject(parsed)) {
            onMetadata(parsed);
          }
        } else if (parsed.type === "complete") {
          if (typeof parsed.full_response === "string") {
            fullText = parsed.full_response;
          }
          if (Array.isArray(parsed.retrievals)) {
            retrievals = parsed.retrievals;
          }
          if (onMetadata && isObject(parsed)) {
            onMetadata(parsed);
          }
        } else if (parsed.type === "error") {
          throw new Error(parsed.error || "RAG streaming error.");
        } else if (isObject(parsed) && onMetadata) {
          onMetadata(parsed);
        }
      }
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        break;
      }

      buffer += decoder.decode(value, { stream: true });
      flushBuffer();
    }

    buffer += decoder.decode();
    flushBuffer(true);
  } catch (error) {
    if (error.name === "AbortError" || error.code === "ABORT_ERR") {
      const abortError = new Error("RAG stream aborted");
      abortError.name = "AbortError";
      throw abortError;
    }
    throw error;
  }

  return {
    text: fullText.trim(),
    retrievals,
  };
};


