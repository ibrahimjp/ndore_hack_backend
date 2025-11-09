import mongoose from "mongoose";

const patientDetailsSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true },
    age: { type: String, trim: true },
    gender: { type: String, trim: true },
    patientId: { type: String, trim: true },
    bloodGroup: { type: String, trim: true },
    weight: { type: String, trim: true },
    height: { type: String, trim: true },
    contact: { type: String, trim: true },
  },
  { _id: false }
);

const consultationSummarySchema = new mongoose.Schema(
  {
    chiefComplaint: { type: String, trim: true },
    history: { type: String, trim: true },
    examinationFindings: { type: String, trim: true },
  },
  { _id: false }
);

const diagnosedIssueSchema = new mongoose.Schema(
  {
    title: { type: String, trim: true },
    description: { type: String, trim: true },
  },
  { _id: false }
);

const prescriptionEntrySchema = new mongoose.Schema(
  {
    medicine: { type: String, trim: true },
    dosage: { type: String, trim: true },
    frequency: { type: String, trim: true },
    duration: { type: String, trim: true },
    instructions: { type: String, trim: true },
  },
  { _id: false }
);

const doctorRecommendationSchema = new mongoose.Schema(
  {
    specialty: { type: String, trim: true },
    description: { type: String, trim: true },
    urgency: { type: String, trim: true },
  },
  { _id: false }
);

const caseReportSchema = new mongoose.Schema(
  {
    sessionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "chatSession",
      required: true,
      index: true,
      unique: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    title: {
      type: String,
      trim: true,
    },
    summaryText: {
      type: String,
      trim: true,
    },
    patientDetails: {
      type: patientDetailsSchema,
      default: null,
    },
    consultationSummary: {
      type: consultationSummarySchema,
      default: () => ({}),
    },
    diagnosedIssues: {
      type: [diagnosedIssueSchema],
      default: [],
    },
    prescription: {
      type: [prescriptionEntrySchema],
      default: [],
    },
    additionalNotes: {
      type: [String],
      default: [],
    },
    doctorRecommendation: {
      type: doctorRecommendationSchema,
      default: null,
    },
    rawReport: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    generatedAt: {
      type: Date,
      default: Date.now,
    },
    aiGenerated: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

caseReportSchema.index({ userId: 1, generatedAt: -1 });

const caseReportModel =
  mongoose.models.caseReport || mongoose.model("caseReport", caseReportSchema);

export default caseReportModel;


