import express from "express";
import authUser from "../middlewares/authUser.js";
import {
  getReport,
  getReportForSessionController,
  listReports,
} from "../controllers/reportController.js";

const reportRouter = express.Router();

reportRouter.get("/", authUser, listReports);
reportRouter.get("/session/:sessionId", authUser, getReportForSessionController);
reportRouter.get("/:reportId", authUser, getReport);

export default reportRouter;


