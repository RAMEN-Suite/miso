import express, { Request, Response, Router } from "express";
import ContentService from "../services/content.service.js";
import { ElementResponse } from "../models/types.js";
import { parseUuidFrom } from "../utils/helper.js";

const router: Router = express.Router();

const contentService: ContentService = new ContentService();

router.get("/:uuid", async (req: Request, res: Response) => {
  const uuid: string = parseUuidFrom(req.params, ["uuid"]);

  const text: ElementResponse = await contentService.getContent(uuid);

  res.status(200).json(text);
});

export default router;
