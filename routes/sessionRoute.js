import express from "express";
import authUser from "../middlewares/authUser.js";
import {
  createSession,
  getSession,
  listSessions,
} from "../controllers/chatController.js";

const sessionRouter = express.Router();

sessionRouter.post("/", authUser, createSession);
sessionRouter.get("/", authUser, listSessions);
sessionRouter.get("/:sessionId", authUser, getSession);

export default sessionRouter;

