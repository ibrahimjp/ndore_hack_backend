import mongoose from "mongoose";

const chatMessageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ["user", "assistant", "system"],
      required: true,
    },
    type: {
      type: String,
      enum: ["text", "audio", "event"],
      default: "text",
    },
    text: {
      type: String,
      trim: true,
      default: "",
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
  },
  {
    _id: true,
    timestamps: {
      createdAt: true,
      updatedAt: false,
    },
  }
);

const chatSessionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    language: {
      type: String,
      default: "en",
      trim: true,
    },
    title: {
      type: String,
      default: "",
      trim: true,
    },
    summary: {
      type: String,
      default: "",
      trim: true,
    },
    reportId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "caseReport",
      default: null,
    },
    status: {
      type: String,
      enum: ["ACTIVE", "ENDED"],
      default: "ACTIVE",
      index: true,
    },
    messages: {
      type: [chatMessageSchema],
      default: [],
    },
  },
  {
    timestamps: true,
  }
);

chatSessionSchema.index({ userId: 1, updatedAt: -1 });

const chatSessionModel =
  mongoose.models.chatSession ||
  mongoose.model("chatSession", chatSessionSchema);

export default chatSessionModel;

