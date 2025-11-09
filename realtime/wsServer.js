import { WebSocketServer, WebSocket } from "ws";
import url from "url";
import jwt from "jsonwebtoken";
import { randomUUID } from "crypto";
import {
  appendMessageToSession,
  ensureSessionForUser,
  mapSessionDetail,
  normalizeLanguage,
  updateSessionStatus,
  updateSessionSummaryFromMessages,
} from "../controllers/chatController.js";
import transcribeAudioBuffer from "../services/transcriptionService.js";
import { streamRagResponse } from "../services/ragStreamingService.js";
import { streamTextToSpeech } from "../services/elevenLabsService.js";
import { generateCaseReportForSession } from "../services/caseReportService.js";

const clientsBySession = new Map();
const assistantStreamsBySession = new Map();
const MAX_RAG_HISTORY_MESSAGES =
  Number.parseInt(process.env.RAG_HISTORY_LIMIT, 10) || 12;
const SENTENCE_END_REGEX = /[.!?]\s*$/;
const MAX_PENDING_TTS_CHARS =
  Number.parseInt(process.env.TTS_PENDING_CHAR_LIMIT, 10) || 280;
const MIN_AUDIO_BYTES = 4096;

const stopAssistantStream = (sessionId, { broadcast = false } = {}) => {
  const active = assistantStreamsBySession.get(sessionId);
  if (!active) {
    return null;
  }

  assistantStreamsBySession.delete(sessionId);
  active.pendingText = "";

  try {
    active.abortController.abort();
  } catch (error) {
    console.warn("Failed to abort assistant stream:", error);
  }

  if (broadcast) {
    broadcastToSession(sessionId, {
      type: "assistant_stream_cancelled",
      sessionId,
      messageId: active.streamId,
    });
  }

  return active;
};

const registerClient = (sessionId, ws) => {
  if (!clientsBySession.has(sessionId)) {
    clientsBySession.set(sessionId, new Set());
  }

  clientsBySession.get(sessionId).add(ws);
};

const unregisterClient = (sessionId, ws) => {
  const clients = clientsBySession.get(sessionId);
  if (!clients) return;

  clients.delete(ws);
  if (clients.size === 0) {
    clientsBySession.delete(sessionId);
    stopAssistantStream(sessionId);
  }
};

const broadcastToSession = (sessionId, payload) => {
  const clients = clientsBySession.get(sessionId);
  if (!clients) return;

  const serialized = JSON.stringify(payload);
  clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(serialized);
    }
  });
};

const broadcastBinaryToSession = (sessionId, buffer) => {
  const clients = clientsBySession.get(sessionId);
  if (!clients || !buffer) return;

  clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(buffer, { binary: true });
      } catch (error) {
        console.warn("Failed to send binary payload:", error);
      }
    }
  });
};

const serializeCaseReport = (reportDoc) => {
  if (!reportDoc) {
    return null;
  }

  const doc = reportDoc.toObject ? reportDoc.toObject({ virtuals: false }) : reportDoc;

  return {
    reportId: doc._id?.toString?.() || null,
    sessionId: doc.sessionId?.toString?.() || null,
    userId: doc.userId?.toString?.() || null,
    title: doc.title || null,
    summaryText: doc.summaryText || "",
    patientDetails: doc.patientDetails || null,
    consultationSummary: doc.consultationSummary || {},
    diagnosedIssues: doc.diagnosedIssues || [],
    prescription: doc.prescription || [],
    additionalNotes: doc.additionalNotes || [],
    doctorRecommendation: doc.doctorRecommendation || null,
    aiGenerated: doc.aiGenerated !== false,
    generatedAt: doc.generatedAt,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
};

const finalizeConsultation = async ({
  sessionId,
  userId,
  originSocket,
}) => {
  try {
    const sessionDetail = await updateSessionStatus(
      sessionId,
      userId,
      "ENDED"
    );

    broadcastToSession(sessionId, {
      type: "consultation_status",
      sessionId,
      status: sessionDetail.status,
    });

    const report = await generateCaseReportForSession(sessionId);
    const payload = serializeCaseReport(report);

    if (payload) {
      broadcastToSession(sessionId, {
        type: "report_ready",
        sessionId,
        report: payload,
      });
    }
  } catch (error) {
    console.error("Failed to finalize consultation:", error);
    if (originSocket) {
      sendError(
        originSocket,
        error.message || "Unable to finalize consultation at this time."
      );
    }
  }
};

const queueTtsForSession = (sessionId, text) => {
  const state = assistantStreamsBySession.get(sessionId);
  if (!state) return;

  const trimmed = (text || "").trim();
  if (!trimmed) {
    return;
  }

  const previousQueue = state.ttsQueue || Promise.resolve();
  state.ttsQueue = previousQueue
    .catch(() => {})
    .then(async () => {
      if (state.abortController.signal.aborted) {
        return;
      }

      try {
        const audioChunks = [];
        await streamTextToSpeech({
          text: trimmed,
          signal: state.abortController.signal,
          onChunk: (chunk) => {
            if (!chunk) return;
            if (Buffer.isBuffer(chunk)) {
              audioChunks.push(chunk);
              return;
            }

            if (chunk instanceof Uint8Array) {
              audioChunks.push(Buffer.from(chunk));
              return;
            }

            audioChunks.push(Buffer.from(chunk));
          },
        });

        if (state.abortController.signal.aborted) {
          return;
        }

        if (audioChunks.length) {
          const merged = Buffer.concat(audioChunks);
          broadcastBinaryToSession(sessionId, merged);
        }
      } catch (error) {
        if (error?.name === "AbortError") {
          return;
        }

        console.error("ElevenLabs TTS failed:", error);
        broadcastToSession(sessionId, {
          type: "assistant_audio_error",
          sessionId,
          messageId: state.streamId,
          error: error.message || "Unable to synthesize assistant audio.",
        });
      }
    });
};

const flushPendingSpeech = (sessionId, { force = false } = {}) => {
  const state = assistantStreamsBySession.get(sessionId);
  if (!state) return;

  const text = (state.pendingText || "").trim();
  if (!text) {
    state.pendingText = "";
    return;
  }

  if (!force && !SENTENCE_END_REGEX.test(text)) {
    if (text.length >= MAX_PENDING_TTS_CHARS) {
      state.pendingText = "";
      queueTtsForSession(sessionId, text);
    }
    return;
  }

  state.pendingText = "";
  queueTtsForSession(sessionId, text);
};

const handleAssistantTtsDelta = (sessionId, delta) => {
  if (!delta) return;

  const state = assistantStreamsBySession.get(sessionId);
  if (!state) return;

  state.pendingText = `${state.pendingText || ""}${delta}`;
  state.lastChunkAt = Date.now();

  const normalized = state.pendingText.trim();

  if (
    normalized.length >= MAX_PENDING_TTS_CHARS ||
    SENTENCE_END_REGEX.test(normalized)
  ) {
    flushPendingSpeech(sessionId, { force: true });
  }
};

const finalizeAssistantTts = async (sessionId) => {
  const state = assistantStreamsBySession.get(sessionId);
  if (!state) return;

  flushPendingSpeech(sessionId, { force: true });

  try {
    if (state.ttsQueue) {
      await state.ttsQueue;
    }
  } catch (error) {
    if (error?.name === "AbortError") {
      return;
    }
    console.error("ElevenLabs TTS queue error:", error);
  }
};

const buildChatHistoryForRag = (sessionSource) => {
  if (!sessionSource) {
    return [];
  }

  let messages = [];

  if (Array.isArray(sessionSource.messages)) {
    messages = sessionSource.messages;
  } else {
    try {
      const sessionDetail = mapSessionDetail(sessionSource);
      messages = Array.isArray(sessionDetail.messages)
        ? sessionDetail.messages
        : [];
    } catch (error) {
      console.warn("Failed to map session detail for RAG history:", error);
      messages = [];
    }
  }

  if (!messages.length) {
    return [];
  }

  try {
    const trimmed = messages.slice(-MAX_RAG_HISTORY_MESSAGES);

    return trimmed
      .filter(
        (message) =>
          message &&
          (message.role === "user" || message.role === "assistant") &&
          typeof message.text === "string"
      )
      .map((message) => ({
        type: message.role === "user" ? "human" : "ai",
        content: message.text,
      }));
  } catch (error) {
    console.warn("Failed to prepare RAG chat history:", error);
    return [];
  }
};

const parseAuthToken = (token) => {
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded?.id || null;
  } catch (error) {
    return null;
  }
};

const sendError = (ws, message) => {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(
      JSON.stringify({
        type: "error",
        message,
      })
    );
  }
};

const startAssistantStream = async ({
  sessionId,
  userId,
  sessionDoc,
  prompt,
  originSocket,
}) => {
  const previous = stopAssistantStream(sessionId);
  if (previous) {
    broadcastToSession(sessionId, {
      type: "assistant_stream_cancelled",
      sessionId,
      messageId: previous.streamId,
    });
  }

  const streamId = randomUUID();
  const abortController = new AbortController();

  assistantStreamsBySession.set(sessionId, {
    streamId,
    abortController,
    pendingText: "",
    ttsQueue: Promise.resolve(),
    lastChunkAt: Date.now(),
  });

  let sessionDetail;
  try {
    sessionDetail = mapSessionDetail(sessionDoc);
  } catch (error) {
    console.warn("Failed to map session detail for assistant stream:", error);
    sessionDetail = {
      language: sessionDoc?.language || "en",
      messages: [],
    };
  }

  const language = sessionDetail.language || "en";
  const chatHistory = buildChatHistoryForRag(sessionDetail);

  broadcastToSession(sessionId, {
    type: "assistant_stream_start",
    sessionId,
    messageId: streamId,
    language,
  });

  try {
    const result = await streamRagResponse({
      question: prompt,
      chatHistory,
      language,
      signal: abortController.signal,
      onRetrieval: (documents) => {
        broadcastToSession(sessionId, {
          type: "assistant_stream_retrieval",
          sessionId,
          messageId: streamId,
          documents,
        });
      },
      onToken: (delta) => {
        if (!delta) return;

        broadcastToSession(sessionId, {
          type: "assistant_stream_delta",
          sessionId,
          messageId: streamId,
          delta,
        });

        handleAssistantTtsDelta(sessionId, delta);
      },
    });

    const assistantText = (result?.text || "").trim();
    const retrievals = Array.isArray(result?.retrievals)
      ? result.retrievals
      : [];

    if (!assistantText) {
      throw new Error("Assistant response was empty.");
    }

    const {
      session: sessionAfterAi,
      message: assistantMessage,
    } = await appendMessageToSession(sessionId, userId, {
      role: "assistant",
      type: "text",
      text: assistantText,
      payload: {
        streamId,
        retrievals,
      },
    });

    broadcastToSession(sessionId, {
      type: "assistant_stream_complete",
      sessionId,
      messageId: streamId,
      text: assistantText,
      retrievals,
    });

    broadcastToSession(sessionId, {
      type: "chat_message",
      sessionId,
      message: assistantMessage,
    });

    await updateSessionSummaryFromMessages(sessionAfterAi);

    const normalizedAssistantText = assistantText.toUpperCase();
    const shouldAutoFinalize =
      normalizedAssistantText.startsWith("CONSULTATION_ENDED") ||
      normalizedAssistantText.includes("\nCONSULTATION_ENDED");

    if (shouldAutoFinalize) {
      await finalizeConsultation({
        sessionId,
        userId,
        originSocket,
      });
    }
  } catch (error) {
    if (error.name === "AbortError") {
      broadcastToSession(sessionId, {
        type: "assistant_stream_cancelled",
        sessionId,
        messageId: streamId,
      });
      return;
    }

    console.error("Assistant stream failed:", error);

    broadcastToSession(sessionId, {
      type: "assistant_stream_error",
      sessionId,
      messageId: streamId,
      error: error.message || "Unable to generate assistant response.",
    });

    if (originSocket) {
      sendError(
        originSocket,
        error.message || "Assistant failed to generate a response."
      );
    }
  } finally {
    try {
      await finalizeAssistantTts(sessionId);
    } catch (finalizeError) {
      if (finalizeError?.name !== "AbortError") {
        console.error("Failed to finalize assistant TTS:", finalizeError);
      }
    }

    assistantStreamsBySession.delete(sessionId);
  }
};

const createWebSocketServer = (server) => {
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const { pathname } = url.parse(request.url, true);

    if (pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request);
    });
  });

  wss.on("connection", async (ws, request) => {
    const { query } = url.parse(request.url, true);
    const token = query.token;
    const sessionIdParam = query.sessionId;
    const languageParam = normalizeLanguage(query.language);
    const titleParam = query.title;

    const userId = parseAuthToken(token);

    if (!userId) {
      sendError(ws, "Authentication failed.");
      ws.close(4401, "Unauthorized");
      return;
    }

    try {
      const sessionDoc = await ensureSessionForUser(sessionIdParam, userId, {
        language: languageParam,
        title: titleParam,
      });

      const session = mapSessionDetail(sessionDoc);
      const sessionId = session.sessionId;

      ws.sessionContext = { sessionId, userId, language: session.language };
      registerClient(sessionId, ws);

      ws.send(
        JSON.stringify({
          type: "session_snapshot",
          session,
        })
      );

      ws.on("message", async (rawPayload, isBinary) => {
        if (isBinary) {
          const context = ws.sessionContext;
          if (!context?.audioStreaming) {
            return;
          }

          if (!context.audioChunks) {
            context.audioChunks = [];
          }

          context.audioChunks.push(Buffer.from(rawPayload));
          return;
        }

        try {
          const payload = JSON.parse(rawPayload.toString());
          const context = ws.sessionContext;

          if (!context) {
            sendError(ws, "Session context missing.");
            return;
          }

          const { sessionId: activeSessionId, userId: activeUserId } = context;

          switch (payload.type) {
            case "ping": {
              ws.send(JSON.stringify({ type: "pong", ts: Date.now() }));
              break;
            }
            case "user_audio_chunk_start": {
              context.audioStreaming = true;
              context.audioChunks = [];
              break;
            }
            case "user_audio_chunk_end": {
              if (!context.audioStreaming || !context.audioChunks?.length) {
                sendError(
                  ws,
                  "No audio data received before chunk end. Please retry."
                );
                context.audioStreaming = false;
                context.audioChunks = [];
                break;
              }

              context.audioStreaming = false;

              const audioBuffer = Buffer.concat(context.audioChunks);
              context.audioChunks = [];

              if (audioBuffer.length < MIN_AUDIO_BYTES) {
                console.warn(
                  "Skipping audio chunk: payload too small to transcribe.",
                  audioBuffer.length
                );
                break;
              }

              try {
                const transcript = await transcribeAudioBuffer({
                  audioBuffer,
                  language: context.language,
                });

                if (!transcript) {
                  sendError(ws, "Transcription returned empty text.");
                  break;
                }

                const { session: updatedSession, message: userMessage } =
                  await appendMessageToSession(
                    activeSessionId,
                    activeUserId,
                    {
                      role: "user",
                      type: "text",
                      text: transcript,
                    }
                  );

                broadcastToSession(activeSessionId, {
                  type: "chat_message",
                  sessionId: activeSessionId,
                  message: userMessage,
                });

                startAssistantStream({
                  sessionId: activeSessionId,
                  userId: activeUserId,
                  sessionDoc: updatedSession,
                  prompt: transcript,
                  originSocket: ws,
                }).catch((error) => {
                  console.error(
                    "Assistant stream launch failed (audio):",
                    error
                  );
                  sendError(
                    ws,
                    "Assistant failed to start a response. Please try again."
                  );
                });
              } catch (transcriptionError) {
                console.error("Audio transcription failed:", transcriptionError);
                sendError(
                  ws,
                  transcriptionError.message ||
                    "Unable to transcribe audio chunk."
                );
              }

              break;
            }
            case "user_text": {
              if (!payload.text || !payload.text.trim()) {
                sendError(ws, "Message text is required.");
                return;
              }

              const { session: updatedSession, message: userMessage } =
                await appendMessageToSession(activeSessionId, activeUserId, {
                  role: "user",
                  type: "text",
                  text: payload.text.trim(),
                });

              broadcastToSession(activeSessionId, {
                type: "chat_message",
                sessionId: activeSessionId,
                message: userMessage,
              });

              startAssistantStream({
                sessionId: activeSessionId,
                userId: activeUserId,
                sessionDoc: updatedSession,
                prompt: payload.text.trim(),
                originSocket: ws,
              }).catch((error) => {
                console.error(
                  "Assistant stream launch failed (text):",
                  error
                );
                sendError(
                  ws,
                  "Assistant failed to start a response. Please try again."
                );
              });
              break;
            }
            case "end_consultation": {
              stopAssistantStream(activeSessionId, { broadcast: true });

              try {
                await finalizeConsultation({
                  sessionId: activeSessionId,
                  userId: activeUserId,
                  originSocket: ws,
                });
              } catch (reportError) {
                console.error("Failed to finalize consultation:", reportError);
              }
              break;
            }
            default: {
              sendError(ws, `Unsupported event type: ${payload.type}`);
            }
          }
        } catch (error) {
          console.error("WebSocket message error:", error);
          sendError(ws, error.message || "Unknown error.");
        }
      });

      ws.on("close", () => {
        const context = ws.sessionContext;
        if (context?.sessionId) {
          unregisterClient(context.sessionId, ws);
        }
      });

      ws.on("error", (error) => {
        console.error("WebSocket error:", error);
      });
    } catch (error) {
      console.error("WebSocket connection error:", error);
      sendError(ws, error.message || "Unable to establish session.");
      ws.close(1011, "Internal server error");
    }
  });

  return wss;
};

export default createWebSocketServer;

