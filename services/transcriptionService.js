import { createReadStream } from "fs";
import { promises as fs } from "fs";
import Groq from "groq-sdk";
import { tmpdir } from "os";
import { join } from "path";
import { randomUUID } from "crypto";

const GROQ_API_KEY = process.env.GROQ_API_KEY || process.env.GROQ_APIKEY || null;
const GROQ_WHISPER_MODEL =
  process.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo";
const GROQ_TEMPERATURE =
  Number.isFinite(Number(process.env.GROQ_WHISPER_TEMPERATURE))
    ? Number(process.env.GROQ_WHISPER_TEMPERATURE)
    : 0;

let groqClient = null;

const getGroqClient = () => {
  if (groqClient) {
    return groqClient;
  }

  if (!GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY environment variable is not set.");
  }

  groqClient = new Groq({
    apiKey: GROQ_API_KEY,
  });

  return groqClient;
};

const createTempFilePath = () =>
  join(tmpdir(), `sympai-audio-${randomUUID()}.webm`);

const transcribeAudioBuffer = async ({ audioBuffer, language }) => {
  if (!audioBuffer || !audioBuffer.length) {
    throw new Error("Audio buffer is empty.");
  }

  const client = getGroqClient();
  const tempFilePath = createTempFilePath();

  try {
    await fs.writeFile(tempFilePath, audioBuffer);

    const transcription = await client.audio.transcriptions.create({
      file: createReadStream(tempFilePath),
      model: GROQ_WHISPER_MODEL,
      temperature: GROQ_TEMPERATURE,
      response_format: "verbose_json",
      ...(language && language !== "auto" ? { language } : {}),
    });

    const text = transcription?.text;

    if (!text || typeof text !== "string") {
      throw new Error("Groq transcription response missing text field.");
    }

    return text.trim();
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error("Temporary audio file could not be created.");
    }

    if (error?.error?.message) {
      throw new Error(`Groq transcription failed: ${error.error.message}`);
    }

    throw error;
  } finally {
    try {
      await fs.unlink(tempFilePath);
    } catch (cleanupError) {
      if (cleanupError?.code !== "ENOENT") {
        console.warn(
          "Failed to remove temporary audio file:",
          cleanupError.message || cleanupError
        );
      }
    }
  }
};

export default transcribeAudioBuffer;


