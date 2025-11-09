import http from "http";
import express from "express";
import cors from "cors";
import "dotenv/config";
import connectDB from "./config/mongodb.js";
import connectCloudinary from "./config/cloudinary.js";
import adminRouter from "./routes/adminRoute.js";
import doctorRouter from "./routes/doctorRoute.js";
import userRouter from "./routes/userRoute.js";
import sessionRouter from "./routes/sessionRoute.js";
import reportRouter from "./routes/reportRoute.js";
import createWebSocketServer from "./realtime/wsServer.js";

// app config
const app = express();
const port = process.env.PORT || 8000;
connectDB();
connectCloudinary();

// middlewares
app.use(express.json());
app.use(cors());

// api endpoints
app.use("/api/admin", adminRouter);
app.use("/api/doctor", doctorRouter);
app.use("/api/user", userRouter);
app.use("/api/sessions", sessionRouter);
app.use("/api/reports", reportRouter);

// default route
app.get("/", (req, res) => {
  res.json({
    message: "Welcome to Ebrahim JP's Doctor Appointment Booking System API 🚀",
    status: "API is running successfully",
    // frontend: "https://ebrahimjp-doctor-mern.vercel.app/",
    // admin_portal: "https://ebrahimjp-doctor-mern-admin.vercel.app/",
    // portfolio: "https://ebrahimjp.com/",
    // documentation: "https://ebrahimjp-doctor-api.onrender.com/api-docs",
  });
});

// 404 handler for unmatched routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
    path: req.originalUrl,
  });
});

const server = http.createServer(app);
createWebSocketServer(server);

server.listen(port, () =>
  console.log(`Server is running on PORT ${port}`)
);
