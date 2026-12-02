import express, { Request, Response, Router } from "express";
import { z } from "zod";
import AnnotationService from "../services/annotation.service.js";
import { ElementResponse } from "../models/types.js";
import { commaListSchema, parseRequest } from "../schemas/request.schema.js";
import { uuidSchema } from "../schemas/requestFormats.schema.js";

const router: Router = express.Router();

const annotationService: AnnotationService = new AnnotationService();

/** The query of the annotation listing: the parent node and optionally the shape refs to limit it to */
const annotationsQuerySchema = z.object({ parent: uuidSchema, shapes: commaListSchema.optional() });

/**
 * Annotations of the node `parent` (a Content or Collection), in the element format. `shapes` (comma-separated shape
 * refs) limits them to the top-level annotations of these annotation shapes.
 */
router.get("/", async (req: Request, res: Response) => {
  const { parent, shapes } = parseRequest(annotationsQuerySchema, req.query);

  const annotations: ElementResponse = await annotationService.getAnnotations(parent, { shapes });

  res.status(200).json(annotations);
});

export default router;
