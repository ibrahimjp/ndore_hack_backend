import express from "express";
import {
  appointmentCancel,
  appointmentComplete,
  appointmentsDoctor,
  doctorDashboard,
  doctorList,
  doctorProfile,
  loginDoctor,
  signupDoctor,
  updateDoctorProfile,
  getDoctorChatHistory,
  getUserMessages,
  sendDoctorMessage,
  getDoctorSlots,
  updateDoctorSlots,
} from "../controllers/doctorController.js";
import authDoctor from "../middlewares/authDoctor.js";
import upload from "../middlewares/multer.js";

const doctorRouter = express.Router();

doctorRouter.get("/list", doctorList);
doctorRouter.post("/signup", signupDoctor);
doctorRouter.post("/login", loginDoctor);
doctorRouter.get("/appointments", authDoctor, appointmentsDoctor);
doctorRouter.post("/complete-appointment", authDoctor, appointmentComplete);
doctorRouter.post("/cancel-appointment", authDoctor, appointmentCancel);
doctorRouter.get("/dashboard", authDoctor, doctorDashboard);
doctorRouter.get("/profile", authDoctor, doctorProfile);
doctorRouter.post("/update-profile", authDoctor, upload.single("image"), updateDoctorProfile);
// Chat routes
doctorRouter.get("/chat-history", authDoctor, getDoctorChatHistory);
doctorRouter.get("/chat/:userId", authDoctor, getUserMessages);
doctorRouter.post("/send-message", authDoctor, sendDoctorMessage);
// Slots routes
doctorRouter.get("/slots", authDoctor, getDoctorSlots);
doctorRouter.post("/slots", authDoctor, updateDoctorSlots);

export default doctorRouter;
