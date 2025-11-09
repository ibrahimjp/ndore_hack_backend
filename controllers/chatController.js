import {
  appendMessageToSession,
  createSessionForUser,
  ensureSessionForUser,
  generateSupportiveReply,
  getSessionForUser,
  listSessionsForUser,
  mapSessionDetail,
  mapSessionSummary,
  normalizeLanguage,
  updateSessionStatus,
  updateSessionSummaryFromMessages,
} from "../services/chatSessionService.js";

const createSession = async (req, res) => {
  try {
    const { userId } = req.user;
    const { language, title } = req.body;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed.",
      });
    }

    const session = await createSessionForUser(userId, {
      language: normalizeLanguage(language),
      title,
    });

    res.status(201).json({
      success: true,
      sessionId: session._id.toString(),
      createdAt: session.createdAt,
      language: session.language,
      status: session.status,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const listSessions = async (req, res) => {
  try {
    const { userId } = req.user;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed.",
      });
    }

    const sessions = await listSessionsForUser(userId);

    res.status(200).json({
      success: true,
      sessions,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const getSession = async (req, res) => {
  try {
    const { userId } = req.user;
    const { sessionId } = req.params;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed.",
      });
    }

    const sessionDoc = await getSessionForUser(sessionId, userId);

    if (!sessionDoc) {
      return res.status(404).json({
        success: false,
        message: "Session not found.",
      });
    }

    res.status(200).json({
      success: true,
      session: mapSessionDetail(sessionDoc),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export {
  appendMessageToSession,
  createSession,
  ensureSessionForUser,
  generateSupportiveReply,
  getSession,
  getSessionForUser,
  listSessions,
  mapSessionDetail,
  mapSessionSummary,
  normalizeLanguage,
  updateSessionStatus,
  updateSessionSummaryFromMessages,
};

