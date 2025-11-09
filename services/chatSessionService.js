import mongoose from "mongoose";
import chatSessionModel from "../models/chatSessionModel.js";

const MAX_MESSAGES_PER_SESSION = 1000;

const normalizeLanguage = (language) => {
  if (typeof language !== "string") {
    return "en";
  }

  const normalized = language.trim().toLowerCase();
  return normalized || "en";
};

const inferTitle = (titleCandidate, createdAt) => {
  if (typeof titleCandidate === "string" && titleCandidate.trim()) {
    return titleCandidate.trim();
  }

  const timestamp = new Date(createdAt).toLocaleString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    month: "short",
    day: "numeric",
  });

  return `SympAI check-in • ${timestamp}`;
};

const mapMessage = (messageDoc) => ({
  messageId:
    typeof messageDoc._id === "string"
      ? messageDoc._id
      : messageDoc._id?.toString?.(),
  role: messageDoc.role,
  type: messageDoc.type,
  text: messageDoc.text,
  payload: messageDoc.payload,
  createdAt: messageDoc.createdAt,
});

const mapSessionSummary = (sessionDoc) => {
  const lastMessage = sessionDoc.messages?.at(-1);
  const preview = lastMessage?.text || sessionDoc.summary || "No messages yet";

  return {
    sessionId:
      typeof sessionDoc._id === "string"
        ? sessionDoc._id
        : sessionDoc._id.toString(),
    language: sessionDoc.language,
    status: sessionDoc.status,
    title: inferTitle(sessionDoc.title, sessionDoc.createdAt),
    preview,
    updatedAt: sessionDoc.updatedAt,
    createdAt: sessionDoc.createdAt,
    messageCount: sessionDoc.messages?.length || 0,
    hasReport: Boolean(sessionDoc.reportId),
  };
};

const mapSessionDetail = (sessionDoc) => ({
  sessionId:
    typeof sessionDoc._id === "string"
      ? sessionDoc._id
      : sessionDoc._id.toString(),
  userId:
    typeof sessionDoc.userId === "string"
      ? sessionDoc.userId
      : sessionDoc.userId?.toString?.(),
  language: sessionDoc.language,
  status: sessionDoc.status,
  title: inferTitle(sessionDoc.title, sessionDoc.createdAt),
  summary: sessionDoc.summary,
  reportId:
    typeof sessionDoc.reportId === "string"
      ? sessionDoc.reportId
      : sessionDoc.reportId?.toString?.() || null,
  createdAt: sessionDoc.createdAt,
  updatedAt: sessionDoc.updatedAt,
  messageCount: sessionDoc.messages?.length || 0,
  messages: sessionDoc.messages.map(mapMessage),
});

const validateObjectId = (value) => mongoose.Types.ObjectId.isValid(value);

const getSessionById = async (sessionId) => {
  if (!validateObjectId(sessionId)) {
    return null;
  }

  return chatSessionModel.findById(sessionId);
};

const createSessionForUser = async (userId, { language, title } = {}) => {
  const resolvedUserId =
    typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;

  const session = new chatSessionModel({
    userId: resolvedUserId,
    language: normalizeLanguage(language),
    title: typeof title === "string" ? title.trim() : "",
    status: "ACTIVE",
    messages: [],
  });

  await session.save();

  return session;
};

const getSessionForUser = async (sessionId, userId) => {
  if (!validateObjectId(sessionId)) {
    return null;
  }

  const filter = { _id: sessionId };

  if (userId) {
    filter.userId =
      typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;
  }

  return chatSessionModel.findOne(filter);
};

const ensureSessionForUser = async (
  sessionId,
  userId,
  { language, title } = {}
) => {
  if (!validateObjectId(sessionId)) {
    return createSessionForUser(userId, { language, title });
  }

  const session = await getSessionForUser(sessionId, userId);
  if (session) {
    return session;
  }

  return createSessionForUser(userId, { language, title });
};

const listSessionsForUser = async (userId) => {
  const resolvedUserId =
    typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;

  const sessions = await chatSessionModel
    .find({ userId: resolvedUserId })
    .sort({ updatedAt: -1 });

  return sessions.map(mapSessionSummary);
};

const appendMessageToSession = async (sessionId, userId, messagePayload) => {
  if (!validateObjectId(sessionId)) {
    throw new Error("Invalid session id.");
  }

  const { role, type = "text", text = "", payload = null } = messagePayload;

  if (!role || !["user", "assistant", "system"].includes(role)) {
    throw new Error("Invalid message role.");
  }

  const update = {
    $push: {
      messages: {
        role,
        type,
        text,
        payload,
      },
    },
    $set: {
      updatedAt: new Date(),
    },
  };

  const resolvedUserId =
    typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;

  const session = await chatSessionModel.findOneAndUpdate(
    {
      _id: sessionId,
      userId: resolvedUserId,
      $expr: {
        $lt: [{ $size: "$messages" }, MAX_MESSAGES_PER_SESSION],
      },
    },
    update,
    { new: true }
  );

  if (!session) {
    throw new Error("Session not found or message limit reached.");
  }

  const message = session.messages.at(-1);
  return {
    session,
    message: mapMessage(message),
  };
};

const updateSessionStatus = async (sessionId, userId, status) => {
  if (!validateObjectId(sessionId)) {
    throw new Error("Invalid session id.");
  }

  const resolvedUserId =
    typeof userId === "string" ? new mongoose.Types.ObjectId(userId) : userId;

  const session = await chatSessionModel.findOneAndUpdate(
    { _id: sessionId, userId: resolvedUserId },
    { status, updatedAt: new Date() },
    { new: true }
  );

  if (!session) {
    throw new Error("Session not found.");
  }

  return mapSessionDetail(session);
};

const updateSessionSummaryFromMessages = async (session) => {
  if (!session) return null;

  const lastAssistantMessage = [...session.messages]
    .reverse()
    .find((message) => message.role === "assistant");

  if (lastAssistantMessage?.text) {
    session.summary = lastAssistantMessage.text;
  } else if (session.summary && session.summary.length > 140) {
    session.summary = `${session.summary.slice(0, 140)}…`;
  }

  await session.save();
  return mapSessionDetail(session);
};

const attachReportToSession = async (sessionId, reportId) => {
  if (!validateObjectId(sessionId)) {
    throw new Error("Invalid session id.");
  }

  const update = {
    $set: {
      reportId: reportId ? new mongoose.Types.ObjectId(reportId) : null,
      updatedAt: new Date(),
    },
  };

  const session = await chatSessionModel.findByIdAndUpdate(
    sessionId,
    update,
    { new: true }
  );

  if (!session) {
    throw new Error("Session not found.");
  }

  return mapSessionDetail(session);
};

const generateSupportiveReply = (content, language = "en") => {
  const trimmed = (content || "").trim().toLowerCase();

  const localized = {
    en: {
      stress:
        "It sounds like a lot is on your mind. Let’s pause for two slow breaths together—four counts in, six counts out. I’m right here.",
      sleep:
        "Sleep struggles can ripple through the day. How about we log tonight’s wind-down ideas and revisit in the morning?",
      focus:
        "When focus slips, mini breaks can help. Shall I set gentle stretch reminders or a hydration nudge for this afternoon?",
      generic:
        "Thanks for trusting me with that. I’m noting your reflection and ready with grounding or breathing routines whenever you’d like.",
    },
    es: {
      stress:
        "Siento que llevas mucho encima. Hagamos dos respiraciones lentas: inhala contando cuatro, exhala en seis. Estoy contigo.",
      sleep:
        "Cuando dormir cuesta, todo el día se resiente. ¿Quieres que guardemos ideas para relajarte esta noche y repasarlas mañana?",
      focus:
        "Cuando la atención falla, pequeñas pausas ayudan. ¿Te preparo recordatorios suaves para estirarte o hidratarte esta tarde?",
      generic:
        "Gracias por compartirlo conmigo. Voy registrando tu reflexión y te propongo ejercicios de calma cuando lo necesites.",
    },
    fr: {
      stress:
        "Je ressens cette pression. On essaie deux respirations lentes ensemble ? Inspire sur quatre temps, expire sur six. Je suis là.",
      sleep:
        "Le sommeil influence tout. On note quelques idées pour ce soir et on fait le point demain ?",
      focus:
        "Quand la concentration baisse, les micro-pauses aident. Je programme un rappel étirements ou hydratation pour cet après-midi ?",
      generic:
        "Merci pour ta confiance. Je garde ta réflexion en tête et je reste disponible pour un exercice de recentrage quand tu veux.",
    },
    hi: {
      stress:
        "लगता है मन पर बोझ ज़्यादा है। चलिए साथ में दो गहरी साँसें लेते हैं — चार गिनती में साँस लें, छह गिनती में छोड़ें। मैं यहीं हूँ।",
      sleep:
        "नींद की दिक्कत दिनभर असर डालती है। क्या आज रात आराम के कुछ तरीकों को नोट कर लें और सुबह दोबारा देखें?",
      focus:
        "जब ध्यान भटकता है, छोटी-छोटी ब्रेक मदद करती हैं। क्या मैं आपके लिए खिंचाव या पानी पीने का हल्का रिमाइंडर सेट कर दूँ?",
      generic:
        "ये बात साझा करने के लिए धन्यवाद। मैं आपकी बात दर्ज कर रहा हूँ और जब चाहें, शांत अभ्यास करवाने के लिए तैयार हूँ।",
    },
  };

  const catalog = localized[language] || localized.en;

  if (trimmed.includes("stress") || trimmed.includes("anxious")) {
    return catalog.stress;
  }

  if (trimmed.includes("sleep")) {
    return catalog.sleep;
  }

  if (trimmed.includes("focus") || trimmed.includes("concentrat")) {
    return catalog.focus;
  }

  return catalog.generic;
};

export {
  appendMessageToSession,
  attachReportToSession,
  createSessionForUser,
  ensureSessionForUser,
  generateSupportiveReply,
  getSessionById,
  getSessionForUser,
  listSessionsForUser,
  mapSessionDetail,
  mapSessionSummary,
  normalizeLanguage,
  updateSessionStatus,
  updateSessionSummaryFromMessages,
};

