import express, { Request, Response, Router } from "express";
import ContentService from "../services/content.service.js";
import { ElementResponse } from "../models/types.js";
import { parseRequest, uuidParamsSchema } from "../schemas/request.schema.js";

const router: Router = express.Router();

const contentService: ContentService = new ContentService();

router.get("/:uuid", async (req: Request, res: Response) => {
  const { uuid } = parseRequest(uuidParamsSchema, req.params);

  const text: ElementResponse = await contentService.getContent(uuid);

  res.status(200).json(text);
});

export default router;
