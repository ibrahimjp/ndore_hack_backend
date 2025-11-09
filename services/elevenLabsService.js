const DEFAULT_VOICE_ID = "mfMM3ijQgz8QtMeKifko";
const DEFAULT_MODEL_ID = "eleven_flash_v2_5";
const DEFAULT_OUTPUT_FORMAT = "mp3_22050_32";

const ELEVEN_API_KEY =
  process.env.ELEVEN_API_KEY ||
  process.env.ELEVEN_KEY ||
  process.env.ELEVENLABS_API_KEY ||
  null;

const ELEVEN_VOICE_ID = process.env.ELEVEN_VOICE_ID || DEFAULT_VOICE_ID;
const ELEVEN_MODEL_ID = process.env.ELEVEN_MODEL_ID || DEFAULT_MODEL_ID;
const ELEVEN_OUTPUT_FORMAT =
  process.env.ELEVEN_OUTPUT_FORMAT || DEFAULT_OUTPUT_FORMAT;
const ELEVEN_BASE_URL =
  process.env.ELEVEN_BASE_URL || "https://api.elevenlabs.io";

let elevenLabsClient = null;

const loadClient = async () => {
  if (elevenLabsClient) {
    return elevenLabsClient;
  }

  const { ElevenLabsClient } = await import("@elevenlabs/elevenlabs-js");
  elevenLabsClient = new ElevenLabsClient({
    apiKey: ELEVEN_API_KEY,
    baseUrl: ELEVEN_BASE_URL,
  });

  return elevenLabsClient;
};

export const streamTextToSpeech = async ({
  text,
  signal,
  onChunk,
  voiceId = ELEVEN_VOICE_ID,
  modelId = ELEVEN_MODEL_ID,
  outputFormat = ELEVEN_OUTPUT_FORMAT,
}) => {
  if (!text || typeof text !== "string" || !text.trim()) {
    return;
  }

  if (!ELEVEN_API_KEY) {
    throw new Error("ELEVEN_API_KEY (or ELEVEN_KEY) environment variable missing.");
  }

  const client = await loadClient();
  const controller = new AbortController();

  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", () => controller.abort(), {
        once: true,
      });
    }
  }

  try {
    const response = await client.textToSpeech.stream(
      voiceId,
      {
        text,
        modelId,
        outputFormat,
        optimizeStreamingLatency: 1,
      },
      { signal: controller.signal }
    );

    const emitChunk = (chunk) => {
      if (!chunk || !onChunk) return;

      if (Buffer.isBuffer(chunk)) {
        onChunk(chunk);
        return;
      }

      if (chunk instanceof Uint8Array) {
        onChunk(Buffer.from(chunk));
        return;
      }

      if (chunk instanceof ArrayBuffer) {
        onChunk(Buffer.from(new Uint8Array(chunk)));
        return;
      }

      if (typeof chunk === "string") {
        onChunk(Buffer.from(chunk, "binary"));
      }
    };

    const abortIfNeeded = () => {
      if (controller.signal.aborted) {
        const abortErr = new Error("ElevenLabs stream aborted");
        abortErr.name = "AbortError";
        throw abortErr;
      }
    };

    if (response?.body?.getReader) {
      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        emitChunk(value);
        abortIfNeeded();
      }
      return;
    }

    if (response && typeof response[Symbol.asyncIterator] === "function") {
      for await (const value of response) {
        emitChunk(value);
        abortIfNeeded();
      }
      return;
    }

    if (response && typeof response.on === "function") {
      await new Promise((resolve, reject) => {
        const cleanup = () => {
          response.off("data", handleData);
          response.off("end", handleEnd);
          response.off("error", handleError);
          controller.signal.removeEventListener("abort", handleAbort);
        };

        const handleData = (value) => {
          try {
            abortIfNeeded();
            emitChunk(value);
          } catch (error) {
            cleanup();
            response.destroy?.();
            reject(error);
          }
        };

        const handleEnd = () => {
          cleanup();
          resolve();
        };

        const handleError = (error) => {
          cleanup();
          reject(error);
        };

        const handleAbort = () => {
          cleanup();
          response.destroy?.();
          const abortErr = new Error("ElevenLabs stream aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        };

        response.on("data", handleData);
        response.once("end", handleEnd);
        response.once("error", handleError);
        controller.signal.addEventListener("abort", handleAbort, { once: true });
      });
      return;
    }

    throw new Error("ElevenLabs response is not streamable.");
  } catch (error) {
    if (error?.name === "AbortError") {
      const abortErr = new Error("ElevenLabs request aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    throw error;
  }
};


