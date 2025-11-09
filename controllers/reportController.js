import {
  generateCaseReportForSession,
  getCaseReportById,
  getCaseReportForSession,
  listCaseReportsForUser,
  presentCaseReport,
} from "../services/caseReportService.js";
import {
  getSessionForUser,
  mapSessionDetail,
} from "../services/chatSessionService.js";

const listReports = async (req, res) => {
  try {
    const { userId } = req.user;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed.",
      });
    }

    const reports = await listCaseReportsForUser(userId);

    res.status(200).json({
      success: true,
      reports,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const getReport = async (req, res) => {
  try {
    const { userId } = req.user;
    const { reportId } = req.params;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User authentication failed.",
      });
    }

    const result = await getCaseReportById(reportId, userId);

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Report not found.",
      });
    }

    const payload = presentCaseReport(result.report, result.session);

    res.status(200).json({
      success: true,
      report: payload,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

const getReportForSessionController = async (req, res) => {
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

    let report = await getCaseReportForSession(sessionId);

    if (!report) {
      report = await generateCaseReportForSession(sessionId);
    }

    const payload = presentCaseReport(report, sessionDoc);

    res.status(200).json({
      success: true,
      report: payload,
      session: mapSessionDetail(sessionDoc),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
};

export { listReports, getReport, getReportForSessionController };


