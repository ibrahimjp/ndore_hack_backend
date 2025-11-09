import mongoose from "mongoose";

const chatSchema = new mongoose.Schema({
  userId: { type: String, required: true },
  docId: { type: String, required: true },
  message: { type: String, required: true },
  sender: { type: String, required: true, enum: ["user", "doctor"] }, // who sent the message
  timestamp: { type: Date, default: Date.now },
  appointmentId: { type: String, default: null }, // optional: link to appointment if chat is related
});

const chatModel =
  mongoose.models.chat || mongoose.model("chat", chatSchema);

export default chatModel;

