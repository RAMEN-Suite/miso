import express, { Request, Response, Router } from "express";
import ElementService from "../services/element.service.js";
import { WriteResponse } from "../models/types.js";
import { parseRequest } from "../schemas/request.schema.js";
import { WritePayload, writePayloadSchema } from "../schemas/requestFormats.schema.js";

const router: Router = express.Router();

const elementService: ElementService = new ElementService();

/**
 * Writes the changed nodes and relations of a graph in one transaction (create, update, delete, attach, remove).
 */
router.post("/", async (req: Request, res: Response) => {
  const payload: WritePayload = parseRequest(writePayloadSchema, req.body ?? {});
  const result: WriteResponse = await elementService.write(payload);

  res.status(200).json(result);
});

export default router;
