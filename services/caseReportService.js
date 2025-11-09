import mongoose from "mongoose";
import Groq from "groq-sdk";
import caseReportModel from "../models/caseReportModel.js";
import chatSessionModel from "../models/chatSessionModel.js";
import userModel from "../models/userModel.js";
import {
  attachReportToSession,
  getSessionById,
  updateSessionSummaryFromMessages,
} from "./chatSessionService.js";

const GROQ_API_KEY = process.env.GROQ_API_KEY || process.env.GROQ_APIKEY;
const CASE_REPORT_MODEL =
  process.env.GROQ_CASE_REPORT_MODEL || "llama-3.1-8b-instant";

let groqClient = null;

const isValidObjectId = (value) => mongoose.Types.ObjectId.isValid(value);

const inferSessionTitle = (sessionDoc) => {
  if (!sessionDoc) {
    return "SympAI consultation";
  }

  const title = sessionDoc.title;
  if (typeof title === "string" && title.trim()) {
    return title.trim();
  }

  const timestamp = sessionDoc.createdAt
    ? new Date(sessionDoc.createdAt).toLocaleString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        month: "short",
        day: "numeric",
      })
    : null;

  if (timestamp) {
    return `SympAI check-in • ${timestamp}`;
  }

  return "SympAI consultation";
};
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

const pickPatientDetails = (userDoc) => {
  if (!userDoc) {
    return null;
  }

  return {
    name: userDoc.name || "",
    gender: userDoc.gender || "",
    email: userDoc.email || "",
    phone: userDoc.phone || "",
    dob: userDoc.dob || "",
    address: userDoc.address || {},
  };
};

const buildConversationTranscript = (sessionDoc) => {
  if (!sessionDoc?.messages?.length) {
    return "No conversation history is available for this session.";
  }

  return sessionDoc.messages
    .map((message) => {
      const role = message.role?.toUpperCase?.() || "ASSISTANT";
      const text = (message.text || "").trim();
      if (!text) return null;
      return `${role}: ${text}`;
    })
    .filter(Boolean)
    .join("\n");
};

const buildCaseReportPrompt = ({ patientDetails, conversation }) => {
  const patientJson = JSON.stringify(patientDetails || {}, null, 2);

  return [
    "You are a senior clinical documentation specialist.",
    "Analyze the following doctor-patient conversation and produce a comprehensive structured case report in JSON format.",
    "Strictly follow this JSON schema:",
    JSON.stringify(
      {
        patient_details: {
          name: "string",
          age: "string",
          gender: "string",
          patient_id: "string",
          blood_group: "string",
          weight: "string",
          height: "string",
          contact: "string",
        },
        consultation_summary: {
          chief_complaint: "string",
          history: "string",
          examination_findings: "string",
        },
        diagnosed_issues: [
          {
            title: "string",
            description: "string",
          },
        ],
        prescription: [
          {
            medicine: "string",
            dosage: "string",
            frequency: "string",
            duration: "string",
            instructions: "string",
          },
        ],
        additional_notes: ["string"],
        doctor_recommendation: {
          specialty: "string",
          description: "string",
          urgency: "string",
        },
      },
      null,
      2
    ),
    "Rules:",
    "- Populate every required field. Use 'Not specified' if information is missing.",
    "- Provide at most five diagnosed issues ranked by relevance.",
    "- Prescription entries must be detailed and safe. If no prescription was given, provide an empty array.",
    "- Additional notes should be concise bullet items, max six.",
    "- Doctor recommendation must suggest one specialty and indicate urgency (e.g., 'routine', 'urgent', 'emergency').",
    "- Return ONLY valid JSON. Do not include markdown code fences.",
    "",
    `Known patient profile (may be incomplete):\n${patientJson}`,
    "",
    "Conversation transcript:",
    conversation,
  ].join("\n");
};

const parseGroqJson = (content) => {
  if (!content) {
    throw new Error("Groq response was empty.");
  }

  const trimmed = content.trim();

  if (trimmed.startsWith("```")) {
    const tripleTickIndex = trimmed.indexOf("```", 3);
    if (tripleTickIndex !== -1) {
      return JSON.parse(trimmed.slice(3, tripleTickIndex).replace(/^json\s*/i, ""));
    }
  }

  return JSON.parse(trimmed);
};

const normalizeReportData = (data = {}) => {
  const ensureString = (value) =>
    typeof value === "string" && value.trim() ? value.trim() : "Not specified";

  const ensureArray = (value) => (Array.isArray(value) ? value : []);

  const patientDetails = {
    name: ensureString(data?.patient_details?.name),
    age: ensureString(data?.patient_details?.age),
    gender: ensureString(data?.patient_details?.gender),
    patientId: ensureString(data?.patient_details?.patient_id),
    bloodGroup: ensureString(data?.patient_details?.blood_group),
    weight: ensureString(data?.patient_details?.weight),
    height: ensureString(data?.patient_details?.height),
    contact: ensureString(data?.patient_details?.contact),
  };

  const consultationSummary = {
    chiefComplaint: ensureString(
      data?.consultation_summary?.chief_complaint
    ),
    history: ensureString(data?.consultation_summary?.history),
    examinationFindings: ensureString(
      data?.consultation_summary?.examination_findings
    ),
  };

  const diagnosedIssues = ensureArray(data?.diagnosed_issues).map((item) => ({
    title: ensureString(item?.title),
    description: ensureString(item?.description),
  }));

  const prescription = ensureArray(data?.prescription).map((entry) => ({
    medicine: ensureString(entry?.medicine),
    dosage: ensureString(entry?.dosage),
    frequency: ensureString(entry?.frequency),
    duration: ensureString(entry?.duration),
    instructions: ensureString(entry?.instructions),
  }));

  const additionalNotes = ensureArray(data?.additional_notes).map(ensureString);

  const doctorRecommendation = {
    specialty: ensureString(data?.doctor_recommendation?.specialty),
    description: ensureString(data?.doctor_recommendation?.description),
    urgency: ensureString(data?.doctor_recommendation?.urgency),
  };

  const summaryPieces = [
    consultationSummary.chiefComplaint,
    consultationSummary.history,
    consultationSummary.examinationFindings,
  ].filter((item) => item && item !== "Not specified");

  const primaryIssue =
    diagnosedIssues.find((issue) => issue.title && issue.title !== "Not specified") ||
    null;

  const title =
    ensureString(primaryIssue?.title) !== "Not specified"
      ? ensureString(primaryIssue?.title)
      : ensureString(consultationSummary.chiefComplaint);

  return {
    title: title === "Not specified" ? "Clinical Consultation Summary" : title,
    summaryText: summaryPieces.join(" "),
    patientDetails,
    consultationSummary,
    diagnosedIssues,
    prescription,
    additionalNotes,
    doctorRecommendation,
    rawReport: data,
  };
};

const saveCaseReport = async ({
  sessionId,
  userId,
  reportData,
  patientProfile,
}) => {
  const mergedPatientDetails = { ...reportData.patientDetails };

  if (patientProfile) {
    if (
      mergedPatientDetails.contact === "Not specified" ||
      !mergedPatientDetails.contact
    ) {
      mergedPatientDetails.contact =
        patientProfile.phone || "Not specified";
    }

    if (
      mergedPatientDetails.gender === "Not specified" ||
      !mergedPatientDetails.gender
    ) {
      mergedPatientDetails.gender =
        patientProfile.gender || "Not specified";
    }

    if (
      mergedPatientDetails.name === "Not specified" ||
      !mergedPatientDetails.name
    ) {
      mergedPatientDetails.name = patientProfile.name || "Not specified";
    }
  }

  const update = {
    userId,
    title: reportData.title,
    summaryText: reportData.summaryText || "",
    patientDetails: mergedPatientDetails,
    consultationSummary: reportData.consultationSummary,
    diagnosedIssues: reportData.diagnosedIssues,
    prescription: reportData.prescription,
    additionalNotes: reportData.additionalNotes,
    rawReport: reportData.rawReport,
    doctorRecommendation: reportData.doctorRecommendation,
    generatedAt: new Date(),
  };

  const report = await caseReportModel.findOneAndUpdate(
    { sessionId },
    update,
    {
      upsert: true,
      new: true,
      setDefaultsOnInsert: true,
    }
  );

  await attachReportToSession(sessionId, report._id);

  return report;
};

export const generateCaseReportForSession = async (sessionId) => {
  const session = await getSessionById(sessionId);

  if (!session) {
    throw new Error("Session not found.");
  }

  const user = await userModel.findById(session.userId);
  const patientProfile = pickPatientDetails(user);
  const conversation = buildConversationTranscript(session);
  const prompt = buildCaseReportPrompt({
    patientDetails: patientProfile,
    conversation,
  });

  const client = getGroqClient();

  const completion = await client.chat.completions.create({
    model: CASE_REPORT_MODEL,
    temperature: 0.3,
    response_format: { type: "json_object" },
    messages: [
      {
        role: "system",
        content:
          "You are a medical expert who generates structured case reports. Respond with valid JSON matching the requested schema.",
      },
      {
        role: "user",
        content: prompt,
      },
    ],
  });

  const content =
    completion?.choices?.[0]?.message?.content ||
    completion?.choices?.[0]?.message?.tool_calls?.[0]?.function?.arguments;

  const parsed = parseGroqJson(content);
  const normalized = normalizeReportData(parsed);

  const report = await saveCaseReport({
    sessionId,
    userId: session.userId,
    reportData: normalized,
    patientProfile,
  });

  await updateSessionSummaryFromMessages(session);

  return report;
};

export const getCaseReportForSession = async (sessionId) => {
  if (!sessionId) return null;

  return caseReportModel.findOne({ sessionId });
};

export const getCaseReportById = async (reportId, userId) => {
  if (!isValidObjectId(reportId) || !isValidObjectId(userId)) {
    return null;
  }

  const report = await caseReportModel.findOne({
    _id: reportId,
    userId,
  });

  if (!report) {
    return null;
  }

  const session = await chatSessionModel.findById(report.sessionId);
  return { report, session };
};

const mapReportSummary = (reportDoc, sessionDoc) => {
  const issuedAt = reportDoc.generatedAt || reportDoc.createdAt;
  return {
    reportId: reportDoc._id?.toString?.() || null,
    sessionId: reportDoc.sessionId?.toString?.() || null,
    title:
      reportDoc.title ||
      inferSessionTitle(sessionDoc) ||
      "Clinical Consultation Summary",
    language: sessionDoc?.language || "en",
    status: sessionDoc?.status || "ENDED",
    issuedAt,
    aiGenerated: reportDoc.aiGenerated !== false,
    sessionTitle: inferSessionTitle(sessionDoc),
    diagnosisCount: Array.isArray(reportDoc.diagnosedIssues)
      ? reportDoc.diagnosedIssues.length
      : 0,
  };
};

export const listCaseReportsForUser = async (userId) => {
  if (!isValidObjectId(userId)) {
    return [];
  }

  const reports = await caseReportModel
    .find({ userId })
    .sort({ generatedAt: -1 })
    .lean();

  if (!reports.length) {
    return [];
  }

  const sessionIds = reports
    .map((report) => report.sessionId)
    .filter((id) => !!id);

  const sessions = await chatSessionModel
    .find({ _id: { $in: sessionIds } })
    .select("title language status createdAt")
    .lean();

  const sessionMap = new Map(
    sessions.map((session) => [session._id.toString(), session])
  );

  return reports.map((report) =>
    mapReportSummary(
      report,
      sessionMap.get(report.sessionId?.toString?.() || "") || null
    )
  );
};

export const presentCaseReport = (reportDoc, sessionDoc = null) => {
  if (!reportDoc) return null;

  const issuedAt = reportDoc.generatedAt || reportDoc.createdAt;
  const sessionTitle = inferSessionTitle(sessionDoc);

  return {
    reportId: reportDoc._id?.toString?.() || null,
    sessionId: reportDoc.sessionId?.toString?.() || null,
    userId: reportDoc.userId?.toString?.() || null,
    title: reportDoc.title || sessionTitle,
    summaryText: reportDoc.summaryText || "",
    issuedAt,
    aiGenerated: reportDoc.aiGenerated !== false,
    patientDetails: reportDoc.patientDetails || null,
    consultationSummary: reportDoc.consultationSummary || {},
    diagnosedIssues: reportDoc.diagnosedIssues || [],
    prescription: reportDoc.prescription || [],
    additionalNotes: reportDoc.additionalNotes || [],
    doctorRecommendation: reportDoc.doctorRecommendation || null,
    session: sessionDoc
      ? {
          sessionId: sessionDoc._id?.toString?.() || null,
          title: sessionTitle,
          language: sessionDoc.language || "en",
          status: sessionDoc.status || "ENDED",
          createdAt: sessionDoc.createdAt,
        }
      : null,
  };
};


